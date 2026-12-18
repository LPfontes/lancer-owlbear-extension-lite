import OBR, { buildImage, type Item, type KeyFilter } from '@owlbear-rodeo/sdk'
import {
  COMPCON_METADATA_KEY,
  LEGACY_TOKEN_STATUS_METADATA_KEY,
  MENU_BIND_TOKEN_ID,
  MENU_LINK_TRACKER_ID,
  MENU_OPEN_SHEET_ID,
  MENU_TOKEN_STATUS_ID,
  STATUS_MARKER_METADATA_KEY,
  TOKEN_STATUS_METADATA_KEY,
  TOKEN_STATUSES_KEY,
  TOKEN_TRACKER_SUMMARY_KEY,
  type TokenSheetBinding,
  type TokenTrackerSummary,
} from '../constants.ts'
import { valuesToSummary, sanitizeTokenTrackerSummary, summaryWriterId } from './tokenTrackerSummary.ts'
import { notifyTokenTrackersChanged, tokenTrackerService } from './tokenTrackerService.ts'
import {
  burnStatusMarkerId,
  sortStatusMarkers,
} from './statusIcons.ts'
import { isStatusMarkerItem, statusMarkerService } from './statusMarkerService.ts'

export interface TokenStatusItemMetadata {
  v: 1
  statuses: string[]
  updatedAt: number
  updatedBy?: string
}

export function readTokenBinding(item: Item): TokenSheetBinding | null {
  const raw = item.metadata?.[COMPCON_METADATA_KEY] as Partial<TokenSheetBinding> | undefined
  if (!raw || typeof raw !== 'object') return null
  if ((raw.sheetType === 'pilot' || raw.sheetType === 'npc') && typeof raw.sheetId === 'string') {
    return {
      sheetType: raw.sheetType,
      sheetId: raw.sheetId,
      name: typeof raw.name === 'string' ? raw.name : undefined,
      mechId: typeof raw.mechId === 'string' ? raw.mechId : undefined,
      combatantId: typeof raw.combatantId === 'string' ? raw.combatantId : undefined,
      side:
        raw.side === 'ally' || raw.side === 'enemy' || raw.side === 'neutral'
          ? raw.side
          : undefined,
      size: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : undefined,
    }
  }
  return null
}

/**
 * Lê os status/condições ativos do metadado do token, com compatibilidade total entre
 * `com.compcon.status_markers/active`, legado `com.lancer.status_markers/active` e `com.compcon.activemode/statuses`.
 */
export function readTokenStatuses(item: Item): string[] {
  const nativeMeta = item.metadata?.[TOKEN_STATUS_METADATA_KEY] as
    | Partial<TokenStatusItemMetadata>
    | undefined
  if (nativeMeta && Array.isArray(nativeMeta.statuses)) {
    return sortStatusMarkers(nativeMeta.statuses.map(String))
  }
  const legacyMeta = item.metadata?.[LEGACY_TOKEN_STATUS_METADATA_KEY] as
    | Partial<TokenStatusItemMetadata>
    | undefined
  if (legacyMeta && Array.isArray(legacyMeta.statuses)) {
    return sortStatusMarkers(legacyMeta.statuses.map(String))
  }
  const direct = item.metadata?.[TOKEN_STATUSES_KEY]
  if (Array.isArray(direct)) {
    return sortStatusMarkers(direct.map(String))
  }
  const legacy = (item.metadata?.[COMPCON_METADATA_KEY] as { statuses?: unknown } | undefined)
    ?.statuses
  if (Array.isArray(legacy)) {
    return sortStatusMarkers(legacy.map(String))
  }
  return []
}

/**
 * Monta a lista canônica de marcadores de status a partir de condições + cobertura + queimadura.
 */
export function buildMarkerStatusList(input: {
  conditions?: string[]
  cover?: 'none' | 'soft' | 'hard'
  burn?: number
}): string[] {
  const list: string[] = []
  if (input.cover === 'soft') list.push('softcover')
  else if (input.cover === 'hard') list.push('hardcover')

  if (Array.isArray(input.conditions)) {
    for (const c of input.conditions) {
      if (c && typeof c === 'string') list.push(c)
    }
  }

  if (typeof input.burn === 'number' && input.burn > 0) {
    list.push(burnStatusMarkerId(input.burn))
  }

  return sortStatusMarkers(list)
}

/**
 * Vincula um token do mapa a uma ficha de Piloto ou NPC (guardando apenas o link em `com.compcon.activemode`).
 */
export async function bindTokenToSheet(tokenId: string, binding: TokenSheetBinding): Promise<void> {
  if (!OBR.isAvailable) return
  const link: Record<string, unknown> = {
    sheetType: binding.sheetType,
    sheetId: binding.sheetId,
  }
  if (binding.name) link.name = binding.name
  if (binding.mechId) link.mechId = binding.mechId
  if (binding.combatantId) link.combatantId = binding.combatantId
  if (binding.side) link.side = binding.side
  if (typeof binding.size === 'number' && Number.isFinite(binding.size)) link.size = binding.size

  await OBR.scene.items.updateItems([tokenId], (items) => {
    for (const item of items) {
      item.metadata[COMPCON_METADATA_KEY] = { ...link }
    }
  })

  if (binding.statuses && binding.statuses.length > 0) {
    await updateTokenStatuses(tokenId, binding.statuses)
  }

  notifyTokenTrackersChanged({ tokenId, sheetId: binding.sheetId })
  await tokenTrackerService.refreshToken(tokenId).catch(() => {})
  await OBR.notification
    .show(`Token vinculado com sucesso a: ${binding.name || binding.sheetId}`)
    .catch(() => {})
}

/**
 * Desvincula um token de qualquer ficha e limpa marcadores, trackers locais e resumos órfãos.
 */
export async function unbindToken(tokenId: string): Promise<void> {
  if (!OBR.isAvailable) return
  await OBR.scene.items.updateItems([tokenId], (items) => {
    for (const item of items) {
      delete item.metadata[COMPCON_METADATA_KEY]
      delete item.metadata[TOKEN_TRACKER_SUMMARY_KEY]
    }
  })

  await statusMarkerService.clearTokenStatusMarkers(tokenId).catch(() => {})
  await tokenTrackerService.clearItems(tokenId).catch(() => {})
  notifyTokenTrackersChanged({ tokenId })
  await OBR.notification.show('Ficha desvinculada do token.').catch(() => {})
}

/**
 * Atualiza os status/condições no metadado do token e sincroniza imediatamente os ícones SVG no canvas.
 */
export async function updateTokenStatuses(
  tokenIds: string | string[],
  statuses: string[]
): Promise<void> {
  if (!OBR.isAvailable) return
  const ids = Array.isArray(tokenIds) ? tokenIds.filter(Boolean) : [tokenIds].filter(Boolean)
  if (ids.length === 0) return

  const clean = sortStatusMarkers(statuses)
  const playerId = await OBR.player.getId().catch(() => undefined)
  const now = Date.now()
  const payload: TokenStatusItemMetadata = {
    v: 1,
    statuses: clean,
    updatedAt: now,
    updatedBy: playerId,
  }

  await OBR.scene.items.updateItems(ids, (items) => {
    for (const item of items) {
      item.metadata[TOKEN_STATUS_METADATA_KEY] = payload
      item.metadata[TOKEN_STATUSES_KEY] = clean
      if (item.metadata[LEGACY_TOKEN_STATUS_METADATA_KEY] !== undefined) {
        item.metadata[LEGACY_TOKEN_STATUS_METADATA_KEY] = payload
      }
    }
  })

  await Promise.all(ids.map((id) => statusMarkerService.syncTokenStatusMarkers(id, clean)))
}

/**
 * Reconcilia marcadores visuais de status para todos os tokens da cena (no boot ou troca de config).
 */
export async function reconcileAllSceneTokenStatuses(): Promise<void> {
  if (!OBR.isAvailable) return
  try {
    const ready = await OBR.scene.isReady().catch(() => false)
    if (!ready) return
    const items = await OBR.scene.items.getItems(
      (item) => item.layer === 'CHARACTER' && !isStatusMarkerItem(item)
    )
    for (const item of items) {
      const statuses = readTokenStatuses(item)
      if (statuses.length > 0) {
        await statusMarkerService.syncTokenStatusMarkers(item.id, statuses)
      }
    }
  } catch {
    // ignore
  }
}

export async function findTokensForSheet(sheetId: string): Promise<Item[]> {
  if (!OBR.isAvailable) return []
  try {
    const ready = await OBR.scene.isReady()
    if (!ready) return []
    const target = sheetId.toLowerCase()
    const items = await OBR.scene.items.getItems((it) => {
      const b = readTokenBinding(it)
      if (!b) return false
      return (
        b.sheetId.toLowerCase() === target ||
        (b.mechId ? b.mechId.toLowerCase() === target : false) ||
        (b.combatantId ? b.combatantId.toLowerCase() === target : false)
      )
    })
    return items
  } catch {
    return []
  }
}

export interface TokenStatSyncInput {
  sheetId: string
  hp: number
  maxHp: number
  overshield: number
  heat: number
  maxHeat: number
  speed: number
  maxSpeed: number
  structure: number
  maxStructure: number
  stress: number
  maxStress: number
  conditions?: string[]
  cover?: 'none' | 'soft' | 'hard'
  burn?: number
  source?: 'encounter' | 'sheet'
  writerId?: string
}

/**
 * Grava o resumo compacto `com.compcon.activemode/trackers` (apenas os 6 números + versão/escritor/timestamp)
 * em cada token vinculado à ficha e dispara o redesenho local (`OBR.scene.local`).
 * Se `conditions`/`cover`/`burn` forem informados, também sincroniza os ícones de status no canvas.
 */
export async function syncTokenTrackerStats(input: TokenStatSyncInput): Promise<void> {
  if (!OBR.isAvailable) return
  const tokens = await findTokensForSheet(input.sheetId)
  if (tokens.length === 0) return

  let writer = input.writerId
  if (!writer) {
    const role = (await OBR.player.getRole().catch(() => 'PLAYER')) as 'GM' | 'PLAYER'
    const playerId = await OBR.player.getId().catch(() => '')
    writer = summaryWriterId(role, input.source ?? 'sheet', playerId)
  }

  const now = Date.now()
  const summary: TokenTrackerSummary = valuesToSummary(
    {
      pv: { current: input.hp, max: Math.max(1, input.maxHp) },
      overshield: { current: input.overshield, max: input.overshield },
      heat: { current: input.heat, max: input.maxHeat },
      speed: { current: input.speed, max: input.maxSpeed },
      structure: { current: input.structure, max: Math.max(1, input.maxStructure) },
      stress: { current: input.stress, max: input.maxStress },
    },
    writer,
    now
  )

  const formattedStats = {
    hp: { current: summary.pv[0], max: summary.pv[1] },
    heat: { current: summary.heat[0], max: summary.heat[1] },
    structure: { current: summary.st[0], max: summary.st[1] },
    stress: { current: summary.ss[0], max: summary.ss[1] },
    overshield: { current: summary.ov, max: summary.ov },
    speed: { current: summary.sp[0], max: summary.sp[1] },
  }

  await OBR.scene.items.updateItems(
    tokens.map((t) => t.id),
    (items) => {
      for (const it of items) {
        const currentMeta = (it.metadata[COMPCON_METADATA_KEY] as Record<string, unknown>) || {}
        it.metadata[COMPCON_METADATA_KEY] = {
          ...currentMeta,
          stats: formattedStats,
          lastUpdated: now,
        }
        it.metadata[TOKEN_TRACKER_SUMMARY_KEY] = summary
      }
    }
  )

  // Se status/cobertura/queimadura foram fornecidos, sincroniza os marcadores visuais
  if (
    input.conditions !== undefined ||
    input.cover !== undefined ||
    input.burn !== undefined
  ) {
    const markers = buildMarkerStatusList({
      conditions: input.conditions,
      cover: input.cover,
      burn: input.burn,
    })
    await updateTokenStatuses(
      tokens.map((t) => t.id),
      markers
    )
  }

  notifyTokenTrackersChanged({ sheetId: input.sheetId })
  await tokenTrackerService.refreshTokensForSheet(input.sheetId).catch(() => {})
}

// =========================================================================
// CRIAÇÃO DE TOKEN (lógica portada de obrBridge.ts do Lancer-Owlbear-Extension)
// =========================================================================

export function isKnownNoCorsHost(url: string): boolean {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase()
    return host.endsWith('cloudfront.net') || host.endsWith('compcon.app')
  } catch {
    return false
  }
}

export function defaultTokenImageUrl(type: 'pilot' | 'npc'): string {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : ''
  const path = type === 'pilot' ? '/img/pilot/nodata.webp' : '/img/npc/nodata.webp'
  return origin + path
}

export function resolveTokenImageUrl(
  portrait: string | undefined | null,
  type: 'pilot' | 'npc'
): string {
  const raw = typeof portrait === 'string' ? portrait.trim() : ''
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) {
    return defaultTokenImageUrl(type)
  }
  try {
    const base = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : undefined
    const u = base ? new URL(raw, base) : new URL(raw)
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href
  } catch {
    // URL inválida
  }
  if (raw.startsWith('/') && typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin + raw
  }
  return defaultTokenImageUrl(type)
}

export function buildProxiedImageUrl(url: string, apiBaseUrl?: string): string | null {
  try {
    const base =
      (apiBaseUrl && apiBaseUrl.trim().replace(/\/$/, '')) ||
      (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '')
    if (!base) return null
    const u = new URL(url)
    if (typeof window !== 'undefined' && window.location?.origin && u.origin === window.location.origin) {
      return null
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return `${base}/api/image?url=${encodeURIComponent(url)}`
  } catch {
    return null
  }
}

function inferImageMime(url: string): string {
  const clean = url.split(/[?#]/)[0].toLowerCase()
  if (clean.endsWith('.svg')) return 'image/svg+xml'
  if (clean.endsWith('.webp')) return 'image/webp'
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg'
  if (clean.endsWith('.gif')) return 'image/gif'
  if (clean.endsWith('.avif')) return 'image/avif'
  return 'image/png'
}

async function fetchImageBlob(url: string): Promise<{ ok: boolean; blob?: Blob }> {
  try {
    const signal =
      typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
        ? AbortSignal.timeout(6000)
        : undefined
    const res = await fetch(url, { method: 'GET', mode: 'cors', redirect: 'follow', signal })
    if (!res.ok) return { ok: false }
    const blob = await res.blob()
    return { ok: true, blob }
  } catch {
    return { ok: false }
  }
}

function getBlobDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const fallback = { width: 512, height: 512 }
    if (typeof window === 'undefined' || typeof Image === 'undefined') {
      resolve(fallback)
      return
    }
    let settled = false
    const done = (width: number, height: number) => {
      if (!settled) {
        settled = true
        resolve({ width: width || 512, height: height || 512 })
      }
    }
    try {
      const objectUrl = URL.createObjectURL(blob)
      const img = new Image()
      const timer = setTimeout(() => {
        URL.revokeObjectURL(objectUrl)
        done(512, 512)
      }, 4000)
      img.onload = () => {
        clearTimeout(timer)
        URL.revokeObjectURL(objectUrl)
        done(img.naturalWidth || 512, img.naturalHeight || 512)
      }
      img.onerror = () => {
        clearTimeout(timer)
        URL.revokeObjectURL(objectUrl)
        done(512, 512)
      }
      img.src = objectUrl
    } catch {
      done(512, 512)
    }
  })
}

async function viewportCenter(): Promise<{ x: number; y: number }> {
  try {
    const [pos, scale, width, height] = await Promise.all([
      OBR.viewport.getPosition(),
      OBR.viewport.getScale(),
      OBR.viewport.getWidth(),
      OBR.viewport.getHeight(),
    ])
    const s = scale || 1
    return { x: (width / 2 - pos.x) / s, y: (height / 2 - pos.y) / s }
  } catch {
    return { x: 0, y: 0 }
  }
}

export function calculateTokenScale(
  imageWidth: number,
  imageHeight: number,
  rawSize: number,
  dpi: number
): number {
  const safeSize = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 1
  const safeDpi = Number.isFinite(dpi) && dpi > 0 ? dpi : 150
  const w = imageWidth > 0 ? imageWidth : 512
  const h = imageHeight > 0 ? imageHeight : 512
  const maxPx = safeSize * safeDpi
  return Math.min(maxPx / w, maxPx / h)
}

export interface SpawnTokenOptions {
  sheetId: string
  sheetType: 'pilot' | 'npc'
  name: string
  size?: number
  side?: 'ally' | 'enemy' | 'neutral'
  imageUrl?: string
  apiBaseUrl?: string
  mechId?: string
  combatantId?: string
  initialStats?: {
    hp: number
    maxHp: number
    overshield: number
    heat: number
    maxHeat: number
    speed: number
    maxSpeed: number
    structure: number
    maxStructure: number
    stress: number
    maxStress: number
  }
  conditions?: string[]
  cover?: 'none' | 'soft' | 'hard'
  burn?: number
}

/**
 * Cria um token na cena do Owlbear Rodeo para uma ficha de Piloto ou NPC, seguindo a
 * mesma lógica de `obrBridge.createTokenForSheet`:
 * - Evita duplicar: se já existe token vinculado à ficha/mecha, seleciona e notifica.
 * - Resolve retrato HTTP(S) com suporte a proxy CORS (`/api/image`) e fallback `nodata.webp`.
 * - Escala uniformemente para caber em `rawSize * dpi` mantendo a proporção.
 * - Grava metadados `com.compcon.activemode` e `com.compcon.activemode/trackers` (v1).
 */
export async function spawnTokenForSheet(options: SpawnTokenOptions): Promise<string | null> {
  if (!OBR.isAvailable) return null
  try {
    const ready = await OBR.scene.isReady().catch(() => false)
    if (!ready) return null

    // 1. Evita duplicar token existente para a mesma ficha/mecha
    const existing = await OBR.scene.items.getItems((item) => {
      const meta = item.metadata?.[COMPCON_METADATA_KEY] as Partial<TokenSheetBinding> | undefined
      if (!meta) return false
      if (meta.sheetId === options.sheetId) return true
      if (options.mechId && meta.mechId === options.mechId) return true
      return false
    })
    if (existing.length > 0) {
      await OBR.player.select([existing[0].id]).catch(() => {})
      await OBR.notification.show(`Token já existe na cena: ${options.name}`).catch(() => {})
      return existing[0].id
    }

    // 2. Resolve imagem com proxy CORS para CloudFront/COMPCON e fallback para nodata.webp
    let imageUrl = resolveTokenImageUrl(options.imageUrl, options.sheetType)
    let tokenUrl = imageUrl
    let fetched: { ok: boolean; blob?: Blob } = { ok: false }

    if (isKnownNoCorsHost(imageUrl)) {
      const proxied = buildProxiedImageUrl(imageUrl, options.apiBaseUrl)
      if (proxied) {
        tokenUrl = proxied
        fetched = await fetchImageBlob(proxied)
      }
    } else {
      fetched = await fetchImageBlob(imageUrl)
      if (!fetched.ok) {
        const proxied = buildProxiedImageUrl(imageUrl, options.apiBaseUrl)
        if (proxied) {
          tokenUrl = proxied
          fetched = await fetchImageBlob(proxied)
        }
      }
    }

    if (!fetched.ok) {
      imageUrl = defaultTokenImageUrl(options.sheetType)
      tokenUrl = imageUrl
      fetched = await fetchImageBlob(imageUrl)
    }

    const dims =
      fetched.ok && fetched.blob
        ? await getBlobDimensions(fetched.blob)
        : { width: 512, height: 512 }
    const mime = (fetched.ok && fetched.blob && fetched.blob.type) || inferImageMime(imageUrl)

    const rawSize = options.size && options.size > 0 ? options.size : 1
    const dpi = (await OBR.scene.grid.getDpi().catch(() => 150)) || 150
    const w = dims.width || 512
    const h = dims.height || 512
    const s = calculateTokenScale(w, h, rawSize, dpi)

    const now = Date.now()
    const role = (await OBR.player.getRole().catch(() => 'PLAYER')) as 'GM' | 'PLAYER'
    const playerId = await OBR.player.getId().catch(() => 'local')

    const initialStatsObj = options.initialStats
      ? {
          hp: { current: options.initialStats.hp, max: Math.max(1, options.initialStats.maxHp) },
          heat: { current: options.initialStats.heat, max: options.initialStats.maxHeat },
          structure: {
            current: options.initialStats.structure,
            max: Math.max(1, options.initialStats.maxStructure),
          },
          stress: { current: options.initialStats.stress, max: options.initialStats.maxStress },
          overshield: {
            current: options.initialStats.overshield,
            max: options.initialStats.overshield,
          },
          speed: { current: options.initialStats.speed, max: options.initialStats.maxSpeed },
        }
      : undefined

    const initialSummary = initialStatsObj
      ? valuesToSummary(
          {
            pv: initialStatsObj.hp,
            heat: initialStatsObj.heat,
            structure: initialStatsObj.structure,
            stress: initialStatsObj.stress,
            overshield: initialStatsObj.overshield,
            speed: initialStatsObj.speed,
          },
          summaryWriterId(role, 'sheet', playerId),
          now
        )
      : undefined

    const token = buildImage(
      { width: w, height: h, mime, url: tokenUrl },
      { offset: { x: w / 2, y: h / 2 }, dpi }
    )
      .name(options.name)
      .position(await viewportCenter())
      .scale({ x: s, y: s })
      .layer('CHARACTER')
      .metadata({
        [COMPCON_METADATA_KEY]: {
          sheetType: options.sheetType,
          sheetId: options.sheetId,
          name: options.name,
          ...(options.mechId ? { mechId: options.mechId } : {}),
          ...(options.combatantId ? { combatantId: options.combatantId } : {}),
          ...(options.side ? { side: options.side } : {}),
          size: rawSize,
          ...(initialStatsObj ? { stats: initialStatsObj, lastUpdated: now } : {}),
        },
        ...(initialSummary ? { [TOKEN_TRACKER_SUMMARY_KEY]: initialSummary } : {}),
      })
      .build()

    await OBR.scene.items.addItems([token])
    await OBR.player.select([token.id]).catch(() => {})

    if (
      options.conditions?.length ||
      (options.cover && options.cover !== 'none') ||
      (options.burn && options.burn > 0)
    ) {
      const markers = buildMarkerStatusList({
        conditions: options.conditions,
        cover: options.cover,
        burn: options.burn,
      })
      if (markers.length > 0) {
        await updateTokenStatuses(token.id, markers)
      }
    }

    notifyTokenTrackersChanged({ tokenId: token.id, sheetId: options.sheetId })
    await tokenTrackerService.refreshToken(token.id).catch(() => {})
    await OBR.notification.show(`Token criado: ${options.name}`).catch(() => {})
    return token.id
  } catch {
    return null
  }
}

// =========================================================================
// MENUS DE CONTEXTO (paridade completa com Lancer-Owlbear-Extension)
// =========================================================================

export interface ContextMenuCallbacks {
  onOpenSheet: (binding: TokenSheetBinding, tokenId: string) => void | Promise<void>
  onBindToken: (tokenId: string) => void | Promise<void>
  onOpenStatus: (tokenIds: string[]) => void | Promise<void>
  onLinkToTracker: (items: Item[]) => void | Promise<void>
}

export async function registerObrContextMenus(callbacks: ContextMenuCallbacks): Promise<void> {
  if (!OBR.isAvailable) return

  const origin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : ''
  const compconIconUrl = `${origin}/icon.svg`
  const statusIconUrl = `${origin}/status-icons/lockon.svg`

  const notStatusMarker: KeyFilter = {
    key: ['metadata', STATUS_MARKER_METADATA_KEY],
    value: undefined,
    operator: '==',
  }

  // 1. Estados e Condições LANCER (suporta 1 ou vários tokens)
  await OBR.contextMenu.create({
    id: MENU_TOKEN_STATUS_ID,
    icons: [
      {
        icon: statusIconUrl,
        label: 'Estados e Condições',
        filter: {
          roles: ['GM', 'PLAYER'],
          min: 1,
          every: [{ key: 'layer', value: 'CHARACTER' }, notStatusMarker],
        },
      },
    ],
    onClick: async (context) => {
      const ids = context.items.filter((i) => !isStatusMarkerItem(i)).map((i) => i.id)
      if (ids.length > 0) await callbacks.onOpenStatus(ids)
    },
  })

  // 3. Vincular / Desvincular Ficha LANCER
  await OBR.contextMenu.create({
    id: MENU_BIND_TOKEN_ID,
    icons: [
      {
        icon: compconIconUrl,
        label: 'Vincular Ficha LANCER',
        filter: {
          roles: ['GM', 'PLAYER'],
          min: 1,
          max: 1,
          every: [{ key: 'layer', value: 'CHARACTER' }, notStatusMarker],
        },
      },
    ],
    onClick: async (context) => {
      const item = context.items[0]
      if (item) await callbacks.onBindToken(item.id)
    },
  })

  // 4. Abrir Ficha LANCER (apenas tokens já vinculados)
  await OBR.contextMenu.create({
    id: MENU_OPEN_SHEET_ID,
    icons: [
      {
        icon: compconIconUrl,
        label: 'Abrir Ficha LANCER',
        filter: {
          roles: ['GM', 'PLAYER'],
          min: 1,
          max: 1,
          every: [{ key: 'layer', value: 'CHARACTER' }],
          some: [
            {
              key: ['metadata', COMPCON_METADATA_KEY, 'sheetId'],
              value: undefined,
              operator: '!=',
            },
          ],
        },
      },
    ],
    onClick: async (context) => {
      const item = context.items[0]
      if (!item) return
      const binding = readTokenBinding(item)
      if (binding) {
        await callbacks.onOpenSheet(binding, item.id)
      }
    },
  })

  // 5. Vincular ao Combat Tracker (exclusivo do GM)
  await OBR.contextMenu.create({
    id: MENU_LINK_TRACKER_ID,
    icons: [
      {
        icon: compconIconUrl,
        label: 'Vincular ao Combat Tracker',
        filter: {
          roles: ['GM'],
          min: 1,
          every: [{ key: 'layer', value: 'CHARACTER' }, notStatusMarker],
        },
      },
    ],
    onClick: async (context) => {
      const valid = context.items.filter((i) => !isStatusMarkerItem(i))
      if (valid.length > 0) {
        await callbacks.onLinkToTracker(valid)
      }
    },
  })
}

export { sanitizeTokenTrackerSummary }
