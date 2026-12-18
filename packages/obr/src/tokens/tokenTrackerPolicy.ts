import {
  DEFAULT_TOKEN_TRACKER_CONFIG,
  TOKEN_TRACKER_SLOT_ORDER,
  type TokenTrackerConfig,
  type TokenTrackerPlayerVisibility,
  type TokenTrackerSide,
  type TokenTrackerSlotId,
} from './tokenTrackerTypes.ts'

export const MAX_HIDDEN_COMBATANTS = 120

export const DEFAULT_PLAYER_VISIBILITY: TokenTrackerPlayerVisibility = {
  allies: true,
  enemies: false,
  neutral: true,
  hiddenCombatantIds: [],
}

function toBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function normalizeSide(value: unknown): TokenTrackerSide | 'unknown' {
  if (value === 'ally' || value === 'enemy' || value === 'neutral') return value
  return 'unknown'
}

export function sanitizePlayerVisibility(value: unknown): TokenTrackerPlayerVisibility {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_PLAYER_VISIBILITY, hiddenCombatantIds: [] }
  }

  const raw = value as Partial<TokenTrackerPlayerVisibility>
  const hidden: string[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw.hiddenCombatantIds)) {
    for (const entry of raw.hiddenCombatantIds) {
      if (hidden.length >= MAX_HIDDEN_COMBATANTS) break
      if (typeof entry !== 'string') continue
      const id = entry.trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      hidden.push(id)
    }
  }

  return {
    allies: toBoolean(raw.allies, DEFAULT_PLAYER_VISIBILITY.allies),
    enemies: toBoolean(raw.enemies, DEFAULT_PLAYER_VISIBILITY.enemies),
    neutral: toBoolean(raw.neutral, DEFAULT_PLAYER_VISIBILITY.neutral),
    hiddenCombatantIds: hidden,
  }
}

export function isSideAllowed(
  side: TokenTrackerSide | 'unknown',
  visibility: TokenTrackerPlayerVisibility
): boolean {
  switch (side) {
    case 'ally':
      return visibility.allies
    case 'enemy':
      return visibility.enemies
    case 'neutral':
    case 'unknown':
    default:
      return visibility.neutral
  }
}

export function isCombatantHidden(
  combatantId: string | null | undefined,
  hiddenFromPlayers: boolean | undefined,
  visibility: TokenTrackerPlayerVisibility
): boolean {
  if (hiddenFromPlayers === true) return true
  if (!combatantId) return false
  return visibility.hiddenCombatantIds.includes(combatantId)
}

const MAX_SQUARES_LIMIT = 40
const MAX_PANEL_GAP = 30

export function sanitizeTokenTrackerConfig(value: unknown): TokenTrackerConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {
      ...DEFAULT_TOKEN_TRACKER_CONFIG,
      slots: {},
      playerVisibility: { ...DEFAULT_PLAYER_VISIBILITY, hiddenCombatantIds: [] },
    }
  }

  const raw = value as Partial<TokenTrackerConfig>
  const slots: Partial<Record<TokenTrackerSlotId, boolean>> = {}
  if (raw.slots && typeof raw.slots === 'object' && !Array.isArray(raw.slots)) {
    for (const slot of TOKEN_TRACKER_SLOT_ORDER) {
      const flag = (raw.slots as Record<string, unknown>)[slot]
      if (typeof flag === 'boolean') slots[slot] = flag
    }
  }

  const maxSquaresRaw = Number(raw.maxSquares)
  const panelGapRaw = Number(raw.panelGap)

  return {
    enabled: toBoolean(raw.enabled, DEFAULT_TOKEN_TRACKER_CONFIG.enabled),
    invertSquares: toBoolean(raw.invertSquares, DEFAULT_TOKEN_TRACKER_CONFIG.invertSquares),
    maxSquares: Number.isFinite(maxSquaresRaw)
      ? Math.min(Math.max(Math.trunc(maxSquaresRaw), 1), MAX_SQUARES_LIMIT)
      : DEFAULT_TOKEN_TRACKER_CONFIG.maxSquares,
    panelGap: Number.isFinite(panelGapRaw)
      ? Math.min(Math.max(panelGapRaw, -MAX_PANEL_GAP), MAX_PANEL_GAP)
      : DEFAULT_TOKEN_TRACKER_CONFIG.panelGap,
    showBlindagemWhenZero: toBoolean(
      raw.showBlindagemWhenZero,
      DEFAULT_TOKEN_TRACKER_CONFIG.showBlindagemWhenZero
    ),
    slots,
    playerVisibility: sanitizePlayerVisibility(raw.playerVisibility),
  }
}
