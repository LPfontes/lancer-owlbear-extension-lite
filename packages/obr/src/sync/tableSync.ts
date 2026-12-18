import OBR from '@owlbear-rodeo/sdk'
import {
  CHANNEL_TABLE_SYNC,
  LOCAL_IPC_CHANNEL,
  SCENE_SYNC_STATE_KEY,
} from '../constants.ts'
import {
  BroadcastChunkReassembler,
  compactSheetForSync,
  compressStringToBase64,
  decompressBase64ToString,
  encodeBroadcastChunks,
  isBroadcastChunkEnvelope,
} from './obrSyncCodec.ts'

export interface SyncedSheetEntry {
  id: string
  type: 'pilot' | 'npc'
  name: string
  ownerId?: string
  updatedAt: number
  data: Record<string, unknown>
}

export interface CombatantTrackerItem {
  id: string
  sheetId: string
  sheetType: 'pilot' | 'npc'
  name: string
  side: 'ally' | 'enemy' | 'neutral'
  activations: number
  activationsLeft: number
  acted: boolean
  hp: number
  maxHp: number
  heat: number
  maxHeat: number
  structure: number
  maxStructure: number
  stress: number
  maxStress: number
  overshield: number
  burn: number
  armor: number
  evasion: number
  edef: number
  conditions: string[]
  tokenId?: string
  destroyed?: boolean
  reinforcement?: boolean
}

export interface SyncedTrackerSnapshot {
  encounterName: string
  round: number
  activeTurnId: string | null
  combatants: CombatantTrackerItem[]
  updatedAt: number
}

export interface CombatStatDelta {
  sheetId: string
  sheetType: 'pilot' | 'npc'
  hp?: number
  maxHp?: number
  heat?: number
  maxHeat?: number
  structure?: number
  maxStructure?: number
  stress?: number
  maxStress?: number
  overshield?: number
  burn?: number
  conditions?: string[]
  updatedAt: number
}

export type TableSyncWireMessage =
  | { kind: 'sheet_upsert'; senderTabId: string; entry: SyncedSheetEntry }
  | { kind: 'sheet_delete'; senderTabId: string; sheetId: string }
  | { kind: 'combat_delta'; senderTabId: string; delta: CombatStatDelta }
  | { kind: 'tracker_snapshot'; senderTabId: string; snapshot: SyncedTrackerSnapshot }

export interface TableSyncSnapshotState {
  sheets: Record<string, SyncedSheetEntry>
  tracker: SyncedTrackerSnapshot | null
}

export type TableSyncListener = (state: TableSyncSnapshotState) => void

interface SceneSyncEnvelope {
  v: 1
  compressed: boolean
  payload: string
  updatedAt: number
}

const TAB_ID = `sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

/**
 * Native Owlbear Table Sync:
 * - Real-time updates via OBR.broadcast (chunked gzip <= 9 kB)
 * - Same-origin cross-iframe sync via BroadcastChannel
 * - Persistent snapshot via OBR.scene.setMetadata (GM only, 1500 ms debounce)
 */
export class TableSyncClient {
  private sheets: Record<string, SyncedSheetEntry> = {}
  private tracker: SyncedTrackerSnapshot | null = null
  private listeners = new Set<TableSyncListener>()
  private reassembler = new BroadcastChunkReassembler()
  private localChannel?: BroadcastChannel
  private unsubBroadcast?: () => void
  private unsubScene?: () => void
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private started = false
  private role: 'GM' | 'PLAYER' = 'PLAYER'
  private lastSceneUpdatedAt = 0

  getState(): TableSyncSnapshotState {
    return { sheets: this.sheets, tracker: this.tracker }
  }

  subscribe(listener: TableSyncListener): () => void {
    this.listeners.add(listener)
    listener(this.getState())
    return () => {
      this.listeners.delete(listener)
    }
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true

    if (typeof BroadcastChannel !== 'undefined') {
      this.localChannel = new BroadcastChannel(LOCAL_IPC_CHANNEL)
      this.localChannel.onmessage = (ev) => {
        const data = ev.data as { scope?: string; msg?: TableSyncWireMessage } | undefined
        if (data?.scope === 'table_sync' && data.msg) {
          this.applyWireMessage(data.msg, false)
        }
      }
    }

    if (!OBR.isAvailable) return

    await new Promise<void>((resolve) => {
      OBR.onReady(async () => {
        try {
          this.role = await OBR.player.getRole()
        } catch {
          this.role = 'PLAYER'
        }

        await this.loadSceneSnapshot()

        this.unsubBroadcast = OBR.broadcast.onMessage(CHANNEL_TABLE_SYNC, async (event) => {
          const raw = event.data
          if (isBroadcastChunkEnvelope(raw)) {
            const assembled = await this.reassembler.ingest<TableSyncWireMessage>(raw)
            if (assembled) this.applyWireMessage(assembled, true)
            return
          }
          if (raw && typeof raw === 'object' && 'kind' in raw) {
            this.applyWireMessage(raw as TableSyncWireMessage, true)
          }
        })

        this.unsubScene = OBR.scene.onMetadataChange(async (meta) => {
          const env = meta[SCENE_SYNC_STATE_KEY] as SceneSyncEnvelope | undefined
          if (env && env.updatedAt > this.lastSceneUpdatedAt) {
            await this.hydrateSceneEnvelope(env)
          }
        })

        resolve()
      })
    })
  }

  stop(): void {
    this.unsubBroadcast?.()
    this.unsubScene?.()
    this.localChannel?.close()
    if (this.persistTimer) clearTimeout(this.persistTimer)
    this.started = false
  }

  async publishSheet(entry: SyncedSheetEntry): Promise<void> {
    const compacted: SyncedSheetEntry = {
      ...entry,
      data: compactSheetForSync(entry.data, entry.type),
      updatedAt: entry.updatedAt || Date.now(),
    }
    const msg: TableSyncWireMessage = { kind: 'sheet_upsert', senderTabId: TAB_ID, entry: compacted }
    this.applyWireMessage(msg, false)
    await this.dispatchWireMessage(msg)
  }

  async deleteSheet(sheetId: string): Promise<void> {
    const msg: TableSyncWireMessage = { kind: 'sheet_delete', senderTabId: TAB_ID, sheetId }
    this.applyWireMessage(msg, false)
    await this.dispatchWireMessage(msg)
  }

  async publishCombatDelta(delta: CombatStatDelta): Promise<void> {
    const msg: TableSyncWireMessage = { kind: 'combat_delta', senderTabId: TAB_ID, delta }
    this.applyWireMessage(msg, false)
    await this.dispatchWireMessage(msg)
  }

  async publishTrackerSnapshot(snapshot: SyncedTrackerSnapshot): Promise<void> {
    const msg: TableSyncWireMessage = { kind: 'tracker_snapshot', senderTabId: TAB_ID, snapshot }
    this.applyWireMessage(msg, false)
    await this.dispatchWireMessage(msg)
  }

  private async dispatchWireMessage(msg: TableSyncWireMessage): Promise<void> {
    const serialized = JSON.stringify(msg)
    const plainMsg = JSON.parse(serialized) as TableSyncWireMessage
    this.localChannel?.postMessage({ scope: 'table_sync', msg: plainMsg })

    if (OBR.isAvailable) {
      try {
        if (serialized.length <= 8000) {
          await OBR.broadcast.sendMessage(CHANNEL_TABLE_SYNC, plainMsg, { destination: 'REMOTE' })
        } else {
          const chunks = await encodeBroadcastChunks(plainMsg)
          for (const chunk of chunks) {
            await OBR.broadcast.sendMessage(CHANNEL_TABLE_SYNC, chunk, { destination: 'REMOTE' })
          }
        }
      } catch {
        // ignore if room disconnected
      }
    }

    if (this.role === 'GM') {
      this.scheduleScenePersist()
    }
  }

  private applyWireMessage(msg: TableSyncWireMessage, fromRemote: boolean): void {
    if (fromRemote && msg.senderTabId === TAB_ID) return

    let changed = false

    if (msg.kind === 'sheet_upsert') {
      const existing = this.sheets[msg.entry.id]
      if (!existing || msg.entry.updatedAt >= existing.updatedAt) {
        this.sheets = { ...this.sheets, [msg.entry.id]: msg.entry }
        changed = true
      }
    } else if (msg.kind === 'sheet_delete') {
      if (this.sheets[msg.sheetId]) {
        const next = { ...this.sheets }
        delete next[msg.sheetId]
        this.sheets = next
        changed = true
      }
    } else if (msg.kind === 'tracker_snapshot') {
      if (!this.tracker || msg.snapshot.updatedAt >= this.tracker.updatedAt) {
        this.tracker = msg.snapshot
        changed = true
      }
    } else if (msg.kind === 'combat_delta') {
      if (this.tracker) {
        const idx = this.tracker.combatants.findIndex((c) => c.sheetId === msg.delta.sheetId)
        if (idx >= 0) {
          const prev = this.tracker.combatants[idx]
          const nextItem: CombatantTrackerItem = {
            ...prev,
            hp: msg.delta.hp ?? prev.hp,
            maxHp: msg.delta.maxHp ?? prev.maxHp,
            heat: msg.delta.heat ?? prev.heat,
            maxHeat: msg.delta.maxHeat ?? prev.maxHeat,
            structure: msg.delta.structure ?? prev.structure,
            maxStructure: msg.delta.maxStructure ?? prev.maxStructure,
            stress: msg.delta.stress ?? prev.stress,
            maxStress: msg.delta.maxStress ?? prev.maxStress,
            overshield: msg.delta.overshield ?? prev.overshield,
            burn: msg.delta.burn ?? prev.burn,
            conditions: msg.delta.conditions ?? prev.conditions,
          }
          const nextCombatants = [...this.tracker.combatants]
          nextCombatants[idx] = nextItem
          this.tracker = {
            ...this.tracker,
            combatants: nextCombatants,
            updatedAt: Math.max(this.tracker.updatedAt, msg.delta.updatedAt),
          }
          changed = true
        }
      }
    }

    if (changed) {
      this.notify()
      if (this.role === 'GM' && fromRemote) {
        this.scheduleScenePersist()
      }
    }
  }

  private notify(): void {
    const state = this.getState()
    for (const l of this.listeners) l(state)
  }

  private async loadSceneSnapshot(): Promise<void> {
    try {
      const ready = await OBR.scene.isReady()
      if (!ready) return
      const meta = await OBR.scene.getMetadata()
      const env = meta[SCENE_SYNC_STATE_KEY] as SceneSyncEnvelope | undefined
      if (env) await this.hydrateSceneEnvelope(env)
    } catch {
      // ignore
    }
  }

  private async hydrateSceneEnvelope(env: SceneSyncEnvelope): Promise<void> {
    if (!env || env.v !== 1 || typeof env.payload !== 'string') return
    try {
      const json = await decompressBase64ToString(env.payload, env.compressed)
      const parsed = JSON.parse(json) as Partial<TableSyncSnapshotState>
      this.lastSceneUpdatedAt = env.updatedAt
      if (parsed.sheets && typeof parsed.sheets === 'object') {
        this.sheets = { ...this.sheets, ...parsed.sheets }
      }
      if (parsed.tracker) {
        if (!this.tracker || parsed.tracker.updatedAt >= this.tracker.updatedAt) {
          this.tracker = parsed.tracker
        }
      }
      this.notify()
    } catch {
      // Ignore corrupt scene metadata
    }
  }

  private scheduleScenePersist(): void {
    if (!OBR.isAvailable || this.role !== 'GM') return
    if (this.persistTimer) clearTimeout(this.persistTimer)
    this.persistTimer = setTimeout(async () => {
      try {
        const ready = await OBR.scene.isReady()
        if (!ready) return
        const now = Date.now()
        const json = JSON.stringify({ sheets: this.sheets, tracker: this.tracker })
        const { compressed, payload } = await compressStringToBase64(json)
        this.lastSceneUpdatedAt = now
        const envelope: SceneSyncEnvelope = {
          v: 1,
          compressed,
          payload,
          updatedAt: now,
        }
        await OBR.scene.setMetadata({ [SCENE_SYNC_STATE_KEY]: envelope })
      } catch {
        // ignore
      }
    }, 1500)
  }
}
