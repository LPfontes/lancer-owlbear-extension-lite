import OBR, { type Item, type Metadata } from '@owlbear-rodeo/sdk'
import {
  COMPCON_METADATA_KEY,
  LOCAL_IPC_CHANNEL,
  TOKEN_TRACKER_ATTACHMENT_KEY,
  TOKEN_TRACKER_ROOM_CONFIG_KEY,
  TOKEN_TRACKER_SUMMARY_KEY,
} from '../constants.ts'
import {
  DEFAULT_TOKEN_TRACKER_CONFIG,
  type TokenTrackerConfig,
  type TokenTrackerLocalPrefs,
  type TokenTrackerSide,
  type TokenTrackerValues,
} from './tokenTrackerTypes.ts'
import {
  bindingFromMetadata,
  buildTrackerSignature,
  evaluateTokenRender,
  mergeTrackerValues,
  type TokenTrackerBinding,
  type TokenTrackerRenderReason,
} from './tokenTrackerModel.ts'
import { isCombatantHidden, normalizeSide, sanitizeTokenTrackerConfig } from './tokenTrackerPolicy.ts'
import {
  sanitizeTokenTrackerSummary,
  summaryToValues,
  valuesToSummary,
  writerRank,
} from './tokenTrackerSummary.ts'
import { layoutTokenTrackers } from './tokenTrackerLayout.ts'
import { buildTokenTrackerItems, isTokenTrackerItem } from './tokenTrackerRender.ts'
import { getTokenOwnBounds } from './statusMarkerService.ts'
import {
  isTokenTracked,
  loadLocalTrackerPrefs,
  pruneWatchlist,
  saveLocalTrackerPrefs,
} from './tokenTrackerWatchlist.ts'

export const TOKEN_TRACKER_REFRESH_DEBOUNCE_MS = 160

export interface ResolvedTokenActorData {
  values: TokenTrackerValues
  side: TokenTrackerSide | 'unknown'
  hiddenFromPlayers?: boolean
  rank: number
}

export type TokenActorResolver = (
  binding: TokenTrackerBinding
) => Promise<ResolvedTokenActorData | null> | ResolvedTokenActorData | null

export interface TokenTrackerTokenDescription {
  tokenId: string
  name: string
  binding: TokenTrackerBinding
  side: TokenTrackerSide | 'unknown'
  hasValues: boolean
  localValues: boolean
  tracked: boolean
  hiddenForPlayers: boolean
  reason: TokenTrackerRenderReason
}

/**
 * Serviço de Token Trackers LANCER usando `OBR.scene.local`.
 *
 * Desenha Estrutura (quadrados), PV + Blindagem (barra + bolha), Estresse (quadrados),
 * Calor (barra) e Movimento (badge no canto superior esquerdo com ícone SVG), respeitando
 * a política de visibilidade da sala (`allies`/`enemies`/`neutral`/`hiddenCombatantIds`)
 * e a watchlist local desta janela.
 */
export class TokenTrackerService {
  private started = false
  private role: 'GM' | 'PLAYER' = 'PLAYER'
  private config: TokenTrackerConfig = {
    ...DEFAULT_TOKEN_TRACKER_CONFIG,
    slots: {},
    playerVisibility: { ...DEFAULT_TOKEN_TRACKER_CONFIG.playerVisibility, hiddenCombatantIds: [] },
  }
  private prefs: TokenTrackerLocalPrefs = loadLocalTrackerPrefs()
  private unsubscribes: Array<() => void> = []
  private queues = new Map<string, Promise<void>>()
  private signatures = new Map<string, string>()
  private pendingRefresh = new Set<string>()
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private actorResolver: TokenActorResolver | null = null
  private localChannel?: BroadcastChannel
  private changeListeners = new Set<() => void>()

  public setActorResolver(resolver: TokenActorResolver | null): void {
    this.actorResolver = resolver
  }

  public subscribe(listener: () => void): () => void {
    this.changeListeners.add(listener)
    return () => {
      this.changeListeners.delete(listener)
    }
  }

  private emitChange(): void {
    for (const l of this.changeListeners) {
      try {
        l()
      } catch {
        // ignore
      }
    }
  }

  public getConfig(): TokenTrackerConfig {
    return this.config
  }

  public getPrefs(): TokenTrackerLocalPrefs {
    return this.prefs
  }

  public async setPrefs(prefs: TokenTrackerLocalPrefs, persist = true): Promise<void> {
    this.prefs = prefs
    if (persist) saveLocalTrackerPrefs(prefs)
    this.emitChange()
    if (this.started) {
      this.scheduleRefreshAll()
    } else {
      notifyTokenTrackersChanged()
    }
  }

  public async saveRoomConfig(config: TokenTrackerConfig): Promise<void> {
    const sanitized = sanitizeTokenTrackerConfig(config)
    this.config = sanitized
    this.emitChange()
    if (OBR.isAvailable) {
      try {
        await OBR.room.setMetadata({
          [TOKEN_TRACKER_ROOM_CONFIG_KEY]: JSON.parse(JSON.stringify(sanitized)),
        })
      } catch {
        // ignore
      }
    }
    if (this.started) {
      this.scheduleRefreshAll()
    } else {
      notifyTokenTrackersChanged()
    }
  }

  public async loadRoomConfig(): Promise<TokenTrackerConfig> {
    if (!OBR.isAvailable) return this.config
    try {
      const metadata = await OBR.room.getMetadata()
      await this.applyRoomConfig(metadata)
    } catch {
      // ignore
    }
    return this.config
  }

  public async start(): Promise<void> {
    if (this.started || !OBR.isAvailable) return
    this.started = true

    this.prefs = loadLocalTrackerPrefs()
    await this.syncRole()
    await this.loadRoomConfig()

    const onItems = OBR.scene.items.onChange((items) => {
      this.onSceneItemsChanged(items)
    })
    const onReady = OBR.scene.onReadyChange((isReady) => {
      if (isReady) {
        void this.cleanupLegacyItems()
        void this.refreshAll()
      } else {
        this.reset()
      }
    })
    const onPlayer = OBR.player.onChange(async () => {
      await this.syncRole()
      void this.refreshAll()
    })
    const onRoomMetadata = OBR.room.onMetadataChange((metadata) => {
      void this.applyRoomConfig(metadata)
    })

    this.unsubscribes.push(onItems, onReady, onPlayer, onRoomMetadata)

    if (typeof BroadcastChannel !== 'undefined') {
      this.localChannel = new BroadcastChannel(LOCAL_IPC_CHANNEL)
      this.localChannel.onmessage = (ev) => {
        const data = ev.data as
          | { scope?: string; sheetId?: string; tokenId?: string }
          | undefined
        if (!data) return
        if (data.scope === 'token_trackers_refresh') {
          this.prefs = loadLocalTrackerPrefs()
          if (data.tokenId) void this.refreshToken(data.tokenId)
          else if (data.sheetId) void this.refreshTokensForSheet(data.sheetId)
          else this.scheduleRefreshAll()
        }
      }
    }

    if (await OBR.scene.isReady().catch(() => false)) {
      await this.cleanupLegacyItems()
      await this.refreshAll()
    }
  }

  public stop(): void {
    for (const unsub of this.unsubscribes) {
      try {
        unsub()
      } catch {
        // ignore
      }
    }
    this.unsubscribes = []
    this.localChannel?.close()
    this.localChannel = undefined
    if (this.refreshTimer) clearTimeout(this.refreshTimer)
    this.refreshTimer = null
    this.reset()
    this.started = false
  }

  private reset(): void {
    this.signatures.clear()
    this.queues.clear()
    this.pendingRefresh.clear()
  }

  private async syncRole(): Promise<void> {
    try {
      this.role = await OBR.player.getRole()
    } catch {
      this.role = 'PLAYER'
    }
  }

  private async applyRoomConfig(metadata: Metadata): Promise<void> {
    const next = sanitizeTokenTrackerConfig(metadata?.[TOKEN_TRACKER_ROOM_CONFIG_KEY])
    const changed = JSON.stringify(next) !== JSON.stringify(this.config)
    this.config = next
    if (changed) {
      this.emitChange()
      if (this.started) this.scheduleRefreshAll()
    }
  }

  private onSceneItemsChanged(items: Item[]): void {
    if (!this.started) return
    for (const item of items) {
      if (item.layer === 'ATTACHMENT' || item.layer === 'TEXT') continue
      const binding = bindingFromMetadata(item.metadata?.[COMPCON_METADATA_KEY])
      if (!binding) {
        if (this.signatures.has(item.id)) this.pendingRefresh.add(item.id)
        continue
      }
      this.pendingRefresh.add(item.id)
    }
    this.schedulePendingRefresh()
  }

  public scheduleRefreshAll(): void {
    if (!this.started) {
      notifyTokenTrackersChanged()
      return
    }
    this.pendingRefresh.add('*')
    this.schedulePendingRefresh()
  }

  private schedulePendingRefresh(): void {
    if (!this.started || this.refreshTimer) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null
      const ids = [...this.pendingRefresh]
      this.pendingRefresh.clear()
      if (ids.includes('*')) {
        void this.refreshAll()
      } else {
        for (const id of ids) {
          void this.refreshToken(id)
        }
      }
    }, TOKEN_TRACKER_REFRESH_DEBOUNCE_MS)
  }

  public refreshToken(tokenId: string): Promise<void> {
    if (!this.started) return Promise.resolve()
    const previous = this.queues.get(tokenId) ?? Promise.resolve()
    const next = previous
      .catch(() => {})
      .then(async () => {
        await this.applyTokenTrackers(tokenId)
        this.emitChange()
      })
      .catch(() => {})
      .finally(() => {
        if (this.queues.get(tokenId) === next) this.queues.delete(tokenId)
      })
    this.queues.set(tokenId, next)
    return next
  }

  public async refreshTokensForSheet(sheetId: string): Promise<void> {
    if (!this.started || !OBR.isAvailable || !(await OBR.scene.isReady().catch(() => false))) return
    const tokens = await this.getBoundTokens()
    const target = sheetId.toLowerCase()
    for (const token of tokens) {
      const binding = bindingFromMetadata(token.metadata?.[COMPCON_METADATA_KEY])
      if (!binding) continue
      const bSheet = binding.sheetId.toLowerCase()
      const bMech = (binding.mechId ?? '').toLowerCase()
      if (bSheet === target || (bMech && bMech === target)) {
        await this.refreshToken(token.id)
      }
    }
  }

  public async refreshAll(): Promise<void> {
    if (!this.started || !OBR.isAvailable || !(await OBR.scene.isReady().catch(() => false))) return
    const tokens = await this.getBoundTokens()
    const pruned = pruneWatchlist(
      this.prefs,
      tokens.map((t) => t.id)
    )
    if (pruned !== this.prefs) {
      this.prefs = pruned
      saveLocalTrackerPrefs(pruned)
    }
    for (const token of tokens) {
      await this.refreshToken(token.id)
    }
  }

  private async getBoundTokens(): Promise<Item[]> {
    const items = await OBR.scene.items.getItems().catch(() => [] as Item[])
    return items.filter(
      (item) => bindingFromMetadata(item.metadata?.[COMPCON_METADATA_KEY]) !== null
    )
  }

  private extractSummaryFromToken(token: Item) {
    let summary = sanitizeTokenTrackerSummary(token.metadata?.[TOKEN_TRACKER_SUMMARY_KEY])
    if (!summary) {
      const compConMeta = token.metadata?.[COMPCON_METADATA_KEY] as
        | {
            stats?: {
              hp?: { current: number; max: number }
              heat?: { current: number; max: number }
              structure?: { current: number; max: number }
              stress?: { current: number; max: number }
              overshield?: { current: number; max: number }
              speed?: { current: number; max: number }
            }
            lastUpdated?: number
          }
        | undefined
      if (compConMeta?.stats) {
        summary = valuesToSummary(
          {
            pv: compConMeta.stats.hp,
            heat: compConMeta.stats.heat,
            structure: compConMeta.stats.structure,
            stress: compConMeta.stats.stress,
            overshield: compConMeta.stats.overshield,
            speed: compConMeta.stats.speed,
          },
          'token/metadata',
          compConMeta.lastUpdated || Date.now()
        )
      }
    }
    return summary
  }

  public async describeToken(token: Item): Promise<TokenTrackerTokenDescription | null> {
    const binding = bindingFromMetadata(token.metadata?.[COMPCON_METADATA_KEY])
    if (!binding) return null

    const resolved = this.actorResolver ? await this.actorResolver(binding) : null
    const localValues = resolved?.values ?? null
    const side = resolved?.side ?? normalizeSide(binding.side ?? (binding.sheetType === 'pilot' ? 'ally' : 'unknown'))
    const hiddenFromPlayers = resolved?.hiddenFromPlayers === true
    const rank = resolved?.rank ?? 0

    const summary = this.extractSummaryFromToken(token)
    const fromToken = summary ? summaryToValues(summary) : null
    const summaryWins = !!summary && (writerRank(summary.w) > rank || (rank === 0 && !!fromToken))
    const merged = mergeTrackerValues(summaryWins ? null : localValues, fromToken)

    const tracked = isTokenTracked({
      tokenId: token.id,
      hasValues: merged.hasValues,
      prefs: this.prefs,
    })

    const decision = evaluateTokenRender({
      role: this.role,
      side,
      hiddenFromPlayers,
      combatantId: binding.combatantId ?? null,
      isTracked: tracked,
      hasValues: merged.hasValues,
      config: this.config,
    })

    const hiddenForPlayers =
      this.role === 'GM'
        ? isCombatantHidden(
            binding.combatantId ?? null,
            hiddenFromPlayers,
            this.config.playerVisibility
          )
        : false

    return {
      tokenId: token.id,
      name: token.name || binding.name || binding.sheetId,
      binding,
      side,
      hasValues: merged.hasValues,
      localValues: localValues !== null && Object.keys(localValues).length > 0,
      tracked,
      hiddenForPlayers,
      reason: decision.reason,
    }
  }

  public async describeTokens(): Promise<TokenTrackerTokenDescription[]> {
    if (!OBR.isAvailable || !(await OBR.scene.isReady().catch(() => false))) return []
    const tokens = await this.getBoundTokens()
    const descriptions: TokenTrackerTokenDescription[] = []
    for (const token of tokens) {
      const desc = await this.describeToken(token)
      if (desc) descriptions.push(desc)
    }
    return descriptions
  }

  private async applyTokenTrackers(tokenId: string): Promise<void> {
    if (!this.started || !OBR.isAvailable || !(await OBR.scene.isReady().catch(() => false))) return

    const token = (await OBR.scene.items.getItems([tokenId]).catch(() => [] as Item[]))[0]
    if (!token) {
      await this.clearItems(tokenId)
      this.signatures.delete(tokenId)
      return
    }

    const binding = bindingFromMetadata(token.metadata?.[COMPCON_METADATA_KEY])
    if (!binding) {
      await this.clearItems(tokenId)
      this.signatures.delete(tokenId)
      return
    }

    const resolved = this.actorResolver ? await this.actorResolver(binding) : null
    const localValues = resolved?.values ?? null
    const side = resolved?.side ?? normalizeSide(binding.side ?? (binding.sheetType === 'pilot' ? 'ally' : 'unknown'))
    const hiddenFromPlayers = resolved?.hiddenFromPlayers === true
    const rank = resolved?.rank ?? 0

    const summary = this.extractSummaryFromToken(token)
    const fromToken = summary ? summaryToValues(summary) : null
    const summaryWins = !!summary && (writerRank(summary.w) > rank || (rank === 0 && !!fromToken))
    const merged = mergeTrackerValues(summaryWins ? null : localValues, fromToken)

    const tracked = isTokenTracked({
      tokenId,
      hasValues: merged.hasValues,
      prefs: this.prefs,
    })

    const decision = evaluateTokenRender({
      role: this.role,
      side,
      hiddenFromPlayers,
      combatantId: binding.combatantId ?? null,
      isTracked: tracked,
      hasValues: merged.hasValues,
      config: this.config,
    })

    if (!decision.render) {
      await this.clearItems(tokenId)
      this.signatures.delete(tokenId)
      return
    }

    const rawBounds = await OBR.scene.items.getItemBounds([tokenId]).catch(() => null)
    if (!rawBounds) {
      await this.clearItems(tokenId)
      return
    }
    const sceneDpi = (await OBR.scene.grid.getDpi().catch(() => 150)) || 150
    const bounds = getTokenOwnBounds(token, sceneDpi, rawBounds)

    const { commands } = layoutTokenTrackers({
      bounds,
      values: merged.values,
      config: this.config,
    })

    const signature = [
      buildTrackerSignature(merged.values, this.config),
      token.visible ? '1' : '0',
      [
        Math.round(bounds.min.x),
        Math.round(bounds.min.y),
        Math.round(bounds.max.x),
        Math.round(bounds.max.y),
      ].join(','),
    ].join('|')

    if (this.signatures.get(tokenId) === signature) {
      return
    }
    this.signatures.set(tokenId, signature)

    const wanted = buildTokenTrackerItems(tokenId, commands, {
      visible: token.visible,
      sceneDpi,
    })
    await this.syncItems(tokenId, wanted)
  }

  private async syncItems(tokenId: string, wanted: Item[]): Promise<void> {
    const existing = await OBR.scene.local.getItemAttachments([tokenId]).catch(() => [] as Item[])
    const ours = existing.filter(isTokenTrackerItem)
    const desiredById = new Map(wanted.map((item) => [item.id, item]))
    const existingIds = new Set(ours.map((item) => item.id))

    const toDelete = ours.filter((item) => !desiredById.has(item.id)).map((item) => item.id)
    const toUpdate = ours.filter((item) => desiredById.has(item.id)).map((item) => item.id)
    const toAdd = wanted.filter((item) => !existingIds.has(item.id))

    if (toDelete.length) {
      await OBR.scene.local.deleteItems(toDelete).catch(() => {})
    }

    if (toUpdate.length) {
      await OBR.scene.local
        .updateItems(toUpdate, (drafts) => {
          for (const draft of drafts) {
            const desired = desiredById.get(draft.id)
            if (desired) Object.assign(draft, desired)
          }
        })
        .catch(() => {})
    }

    if (toAdd.length) {
      await OBR.scene.local.addItems(toAdd).catch(() => {})
    }
  }

  public async clearItems(tokenId: string): Promise<void> {
    if (!OBR.isAvailable) return
    const existing = await OBR.scene.local.getItemAttachments([tokenId]).catch(() => [] as Item[])
    const ours = existing.filter(isTokenTrackerItem).map((item) => item.id)
    if (!ours.length) return
    await OBR.scene.local.deleteItems(ours).catch(() => {})
  }

  public async clearSummary(tokenId: string): Promise<void> {
    if (!OBR.isAvailable) return
    await OBR.scene.items
      .updateItems([tokenId], (items) => {
        for (const item of items) {
          delete item.metadata[TOKEN_TRACKER_SUMMARY_KEY]
        }
      })
      .catch(() => {})
  }

  /** Limpa itens órfãos locais e também antigos itens `lite_hud` gravados na cena compartilhada. */
  public async cleanupLegacyItems(): Promise<void> {
    if (!OBR.isAvailable || !(await OBR.scene.isReady().catch(() => false))) return
    try {
      const localItems = await OBR.scene.local.getItems().catch(() => [] as Item[])
      const orphans = localItems.filter(isTokenTrackerItem).filter((item) => !item.attachedTo)
      if (orphans.length) {
        await OBR.scene.local.deleteItems(orphans.map((item) => item.id)).catch(() => {})
      }

      // Remove old shared-scene `lite_hud` tracker bars from previous Lite version
      const legacyShared = await OBR.scene.items
        .getItems((it) => it.metadata?.[TOKEN_TRACKER_ATTACHMENT_KEY] === 'lite_hud')
        .catch(() => [] as Item[])
      if (legacyShared.length > 0) {
        await OBR.scene.items.deleteItems(legacyShared.map((i) => i.id)).catch(() => {})
      }
    } catch {
      // ignore
    }
  }
}

export const tokenTrackerService = new TokenTrackerService()

/** Notifica todos os iframes da mesma origem para redesenharem os trackers locais. */
export function notifyTokenTrackersChanged(detail?: { sheetId?: string; tokenId?: string }): void {
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(LOCAL_IPC_CHANNEL)
    ch.postMessage({
      scope: 'token_trackers_refresh',
      sheetId: detail?.sheetId,
      tokenId: detail?.tokenId,
    })
    ch.close()
  }
}
