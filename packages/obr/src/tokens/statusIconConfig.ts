import { LEGACY_ROOM_STATUS_ICONS_KEY, ROOM_STATUS_ICONS_KEY } from '../constants.ts'

export type BadgePlacement = 'right' | 'left' | 'bottom' | 'top' | 'center'

export interface RoomStatusIconsConfig {
  v: 1
  customUrls: Record<string, string>
  badgeScale: number
  placement: BadgePlacement
  centeredStatuses: Record<string, boolean>
  overlayScale: number
}

export const DEFAULT_BADGE_SCALE = 0.28
export const MIN_BADGE_SCALE = 0.18
export const MAX_BADGE_SCALE = 0.45

export const DEFAULT_OVERLAY_SCALE = 1.15
export const MIN_OVERLAY_SCALE = 0.6
export const MAX_OVERLAY_SCALE = 2.0

let currentConfig: RoomStatusIconsConfig = {
  v: 1,
  customUrls: {},
  badgeScale: DEFAULT_BADGE_SCALE,
  placement: 'right',
  centeredStatuses: {},
  overlayScale: DEFAULT_OVERLAY_SCALE,
}

export function getStatusIconsConfig(): RoomStatusIconsConfig {
  return currentConfig
}

export function setStatusIconsConfigLocal(config: RoomStatusIconsConfig): RoomStatusIconsConfig {
  currentConfig = sanitizeStatusIconsConfig(config)
  return currentConfig
}

export function sanitizeStatusIconsConfig(raw: unknown): RoomStatusIconsConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const rawUrls =
    obj.customUrls && typeof obj.customUrls === 'object'
      ? (obj.customUrls as Record<string, unknown>)
      : {}
  const customUrls: Record<string, string> = {}
  for (const [key, val] of Object.entries(rawUrls)) {
    if (typeof val === 'string' && val.trim().startsWith('http')) {
      customUrls[key.trim().toLowerCase()] = val.trim()
    }
  }

  const rawCentered =
    obj.centeredStatuses && typeof obj.centeredStatuses === 'object'
      ? (obj.centeredStatuses as Record<string, unknown>)
      : {}
  const centeredStatuses: Record<string, boolean> = {}
  for (const [key, val] of Object.entries(rawCentered)) {
    if (val === true) {
      centeredStatuses[key.trim().toLowerCase()] = true
    }
  }

  let badgeScale = DEFAULT_BADGE_SCALE
  if (typeof obj.badgeScale === 'number' && Number.isFinite(obj.badgeScale)) {
    badgeScale = Math.min(MAX_BADGE_SCALE, Math.max(MIN_BADGE_SCALE, obj.badgeScale))
  }

  let overlayScale = DEFAULT_OVERLAY_SCALE
  if (typeof obj.overlayScale === 'number' && Number.isFinite(obj.overlayScale)) {
    overlayScale = Math.min(MAX_OVERLAY_SCALE, Math.max(MIN_OVERLAY_SCALE, obj.overlayScale))
  }

  const validPlacements: BadgePlacement[] = ['right', 'left', 'bottom', 'top', 'center']
  const placement: BadgePlacement = validPlacements.includes(obj.placement as BadgePlacement)
    ? (obj.placement as BadgePlacement)
    : 'right'

  return {
    v: 1,
    customUrls,
    badgeScale,
    placement,
    centeredStatuses,
    overlayScale,
  }
}

export function isStatusCentered(
  statusId: string,
  config: RoomStatusIconsConfig = currentConfig
): boolean {
  if (config.placement === 'center') return true
  const normId = statusId.trim().toLowerCase()
  return Boolean(config.centeredStatuses?.[normId])
}

export function applyStatusIconsConfigFromMetadata(
  metadata: Record<string, unknown>
): boolean {
  const raw = metadata?.[ROOM_STATUS_ICONS_KEY] ?? metadata?.[LEGACY_ROOM_STATUS_ICONS_KEY]
  const next = sanitizeStatusIconsConfig(raw)
  const prev = currentConfig
  const changed =
    prev.badgeScale !== next.badgeScale ||
    prev.overlayScale !== next.overlayScale ||
    prev.placement !== next.placement ||
    JSON.stringify(prev.customUrls) !== JSON.stringify(next.customUrls) ||
    JSON.stringify(prev.centeredStatuses) !== JSON.stringify(next.centeredStatuses)

  currentConfig = next
  return changed
}
