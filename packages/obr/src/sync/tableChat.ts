import OBR from '@owlbear-rodeo/sdk'
import {
  CHANNEL_TABLE_CHAT,
  LOCAL_IPC_CHANNEL,
  SCENE_TABLE_CHAT_KEY,
  STORAGE_KEY_UNREAD_CHAT,
} from '../constants.ts'
import type { TableChatMessage } from './chatCommands.ts'

export const MAX_CHAT_HISTORY = 120

export interface TableChatWirePayload {
  kind: 'message' | 'clear'
  senderTabId: string
  message?: TableChatMessage
  timestamp: number
}

export interface TableChatListener {
  onMessage?: (msg: TableChatMessage) => void
  onHistory?: (messages: TableChatMessage[]) => void
  onClear?: () => void
}

const TAB_ID = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

/**
 * Checks whether a given chat message should be visible to the current viewer.
 */
export function isChatMessageVisible(
  msg: TableChatMessage,
  viewerId: string,
  viewerRole: 'GM' | 'PLAYER'
): boolean {
  if (!msg.whisperTo) return true
  if (msg.senderId === viewerId) return true
  if (msg.whisperTo === 'GM' && viewerRole === 'GM') return true
  return msg.whisperTo === viewerId
}

/**
 * Lightweight, framework-agnostic Table Chat client using OBR.broadcast,
 * OBR.scene metadata (GM persists history), and same-origin BroadcastChannel.
 */
export class TableChatClient {
  private messages: TableChatMessage[] = []
  private seenIds = new Set<string>()
  private listeners = new Set<TableChatListener>()
  private unsubObrBroadcast?: () => void
  private unsubSceneMeta?: () => void
  private localChannel?: BroadcastChannel
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private started = false
  private role: 'GM' | 'PLAYER' = 'PLAYER'
  private isBadgeWriter = false

  constructor(options?: { isBadgeWriter?: boolean }) {
    this.isBadgeWriter = Boolean(options?.isBadgeWriter)
  }

  getHistory(): TableChatMessage[] {
    return this.messages
  }

  subscribe(listener: TableChatListener): () => void {
    this.listeners.add(listener)
    listener.onHistory?.(this.messages)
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
        const data = ev.data as { scope?: string; payload?: TableChatWirePayload } | undefined
        if (data?.scope === 'table_chat' && data.payload) {
          this.handleWirePayload(data.payload, false)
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

        await this.loadFromSceneMetadata()

        this.unsubObrBroadcast = OBR.broadcast.onMessage(CHANNEL_TABLE_CHAT, (event) => {
          const payload = event.data as TableChatWirePayload | undefined
          if (payload) this.handleWirePayload(payload, true)
        })

        this.unsubSceneMeta = OBR.scene.onMetadataChange((meta) => {
          const raw = meta[SCENE_TABLE_CHAT_KEY]
          if (Array.isArray(raw)) {
            this.mergeHistory(raw as TableChatMessage[])
          }
        })

        resolve()
      })
    })
  }

  stop(): void {
    this.unsubObrBroadcast?.()
    this.unsubSceneMeta?.()
    this.localChannel?.close()
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.started = false
  }

  async sendMessage(message: TableChatMessage): Promise<void> {
    this.appendMessage(message, false)

    const payload: TableChatWirePayload = {
      kind: 'message',
      senderTabId: TAB_ID,
      message,
      timestamp: Date.now(),
    }

    this.localChannel?.postMessage({ scope: 'table_chat', payload })

    if (OBR.isAvailable) {
      try {
        await OBR.broadcast.sendMessage(CHANNEL_TABLE_CHAT, payload, { destination: 'REMOTE' })
      } catch {
        // Ignore when scene/room isn't connected yet
      }
    }

    if (this.role === 'GM') {
      this.schedulePersistToScene()
    }
  }

  async clearHistory(): Promise<void> {
    this.messages = []
    this.seenIds.clear()
    for (const l of this.listeners) l.onClear?.()

    const payload: TableChatWirePayload = {
      kind: 'clear',
      senderTabId: TAB_ID,
      timestamp: Date.now(),
    }
    this.localChannel?.postMessage({ scope: 'table_chat', payload })

    if (OBR.isAvailable) {
      try {
        await OBR.broadcast.sendMessage(CHANNEL_TABLE_CHAT, payload, { destination: 'REMOTE' })
      } catch {
        // ignore
      }
      if (this.role === 'GM') {
        try {
          await OBR.scene.setMetadata({ [SCENE_TABLE_CHAT_KEY]: [] })
        } catch {
          // ignore
        }
      }
    }
  }

  async resetUnreadBadge(): Promise<void> {
    try {
      localStorage.setItem(STORAGE_KEY_UNREAD_CHAT, '0')
    } catch {
      // ignore
    }
    if (OBR.isAvailable) {
      try {
        await OBR.action.setBadgeText(undefined)
      } catch {
        // ignore
      }
    }
  }

  private handleWirePayload(payload: TableChatWirePayload, fromRemote: boolean): void {
    if (payload.senderTabId === TAB_ID) return
    if (payload.kind === 'clear') {
      this.messages = []
      this.seenIds.clear()
      for (const l of this.listeners) l.onClear?.()
      return
    }
    if (payload.kind === 'message' && payload.message) {
      this.appendMessage(payload.message, fromRemote)
      if (this.role === 'GM' && fromRemote) {
        this.schedulePersistToScene()
      }
    }
  }

  private appendMessage(msg: TableChatMessage, fromRemote: boolean): void {
    if (this.seenIds.has(msg.id)) return
    this.seenIds.add(msg.id)
    this.messages = [...this.messages, msg].slice(-MAX_CHAT_HISTORY)

    for (const l of this.listeners) {
      l.onMessage?.(msg)
      l.onHistory?.(this.messages)
    }

    if (fromRemote && this.isBadgeWriter) {
      void this.incrementUnreadBadge()
    }
  }

  private mergeHistory(incoming: TableChatMessage[]): void {
    let changed = false
    const byId = new Map<string, TableChatMessage>()
    for (const m of this.messages) byId.set(m.id, m)
    for (const m of incoming) {
      if (m && typeof m.id === 'string' && !byId.has(m.id)) {
        byId.set(m.id, m)
        this.seenIds.add(m.id)
        changed = true
      }
    }
    if (!changed && incoming.length === 0 && this.messages.length > 0) {
      this.messages = []
      this.seenIds.clear()
      for (const l of this.listeners) l.onHistory?.([])
      return
    }
    if (!changed) return

    this.messages = [...byId.values()]
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-MAX_CHAT_HISTORY)
    for (const l of this.listeners) l.onHistory?.(this.messages)
  }

  private async loadFromSceneMetadata(): Promise<void> {
    try {
      const ready = await OBR.scene.isReady()
      if (!ready) return
      const meta = await OBR.scene.getMetadata()
      const raw = meta[SCENE_TABLE_CHAT_KEY]
      if (Array.isArray(raw)) {
        this.mergeHistory(raw as TableChatMessage[])
      }
    } catch {
      // Scene not loaded yet
    }
  }

  private schedulePersistToScene(): void {
    if (!OBR.isAvailable || this.role !== 'GM') return
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(async () => {
      try {
        const ready = await OBR.scene.isReady()
        if (!ready) return
        await OBR.scene.setMetadata({
          [SCENE_TABLE_CHAT_KEY]: this.messages.slice(-MAX_CHAT_HISTORY),
        })
      } catch {
        // ignore
      }
    }, 1000)
  }

  private async incrementUnreadBadge(): Promise<void> {
    if (!OBR.isAvailable) return
    try {
      const isOpen = await OBR.action.isOpen()
      if (isOpen) return
      const prev = Number(localStorage.getItem(STORAGE_KEY_UNREAD_CHAT) ?? '0') || 0
      const next = Math.min(99, prev + 1)
      localStorage.setItem(STORAGE_KEY_UNREAD_CHAT, String(next))
      await OBR.action.setBadgeText(next >= 99 ? '99+' : String(next))
      await OBR.action.setBadgeBackgroundColor('#dd5562')
    } catch {
      // ignore
    }
  }
}
