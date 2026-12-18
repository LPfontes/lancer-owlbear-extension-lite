import {
  TOKEN_TRACKER_SLOT_ORDER,
  type TokenTrackerConfig,
  type TokenTrackerSide,
  type TokenTrackerSlotId,
  type TokenTrackerValueOrigins,
  type TokenTrackerValues,
} from './tokenTrackerTypes.ts'
import { isCombatantHidden, isSideAllowed } from './tokenTrackerPolicy.ts'

export function toTrackerInt(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.trunc(n))
}

export interface MergedTrackerValues {
  values: TokenTrackerValues
  origins: TokenTrackerValueOrigins
  hasValues: boolean
}

export function mergeTrackerValues(
  local: TokenTrackerValues | null | undefined,
  fromToken: TokenTrackerValues | null | undefined
): MergedTrackerValues {
  const values: TokenTrackerValues = {}
  const origins: TokenTrackerValueOrigins = {}

  for (const slot of TOKEN_TRACKER_SLOT_ORDER) {
    const localValue = local?.[slot]
    if (localValue) {
      values[slot] = localValue
      origins[slot] = 'sheet'
      continue
    }
    const tokenValue = fromToken?.[slot]
    if (tokenValue) {
      values[slot] = tokenValue
      origins[slot] = 'token'
    }
  }

  return { values, origins, hasValues: Object.keys(values).length > 0 }
}

export function buildTrackerSignature(
  values: TokenTrackerValues,
  config: TokenTrackerConfig
): string {
  const slots = TOKEN_TRACKER_SLOT_ORDER.map((slot) => {
    const value = values[slot]
    return value ? `${slot}:${value.current}/${value.max}` : `${slot}:-`
  })

  const slotFlags = TOKEN_TRACKER_SLOT_ORDER.map((slot) =>
    config.slots[slot] === false ? '0' : '1'
  )
  const options = [
    config.enabled ? 1 : 0,
    config.invertSquares ? 1 : 0,
    config.maxSquares,
    config.panelGap,
    config.showBlindagemWhenZero ? 1 : 0,
  ]

  return [...slots, `|${options.join(',')}`, `|${slotFlags.join('')}`].join(' ')
}

export type TokenTrackerRenderReason =
  | 'ok'
  | 'disabled'
  | 'not-tracked'
  | 'hidden-from-players'
  | 'side-blocked'
  | 'no-data'

export interface TokenRenderInput {
  role: 'GM' | 'PLAYER'
  side: TokenTrackerSide | 'unknown'
  hiddenFromPlayers?: boolean
  combatantId?: string | null
  isTracked: boolean
  hasValues: boolean
  config: TokenTrackerConfig
}

export interface TokenRenderDecision {
  render: boolean
  reason: TokenTrackerRenderReason
}

export function evaluateTokenRender(input: TokenRenderInput): TokenRenderDecision {
  if (!input.config.enabled) return { render: false, reason: 'disabled' }
  if (!input.isTracked) return { render: false, reason: 'not-tracked' }

  if (input.role !== 'GM') {
    const hidden = isCombatantHidden(
      input.combatantId,
      input.hiddenFromPlayers,
      input.config.playerVisibility
    )
    if (hidden) return { render: false, reason: 'hidden-from-players' }
    if (!isSideAllowed(input.side, input.config.playerVisibility)) {
      return { render: false, reason: 'side-blocked' }
    }
  }

  if (!input.hasValues) return { render: false, reason: 'no-data' }

  return { render: true, reason: 'ok' }
}

export function canRenderToken(input: TokenRenderInput): boolean {
  return evaluateTokenRender(input).render
}

export interface TokenTrackerBinding {
  sheetType?: 'pilot' | 'npc'
  sheetId: string
  name?: string
  mechId?: string
  combatantId?: string
  side?: TokenTrackerSide
}

export function bindingFromMetadata(metadata: unknown): TokenTrackerBinding | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const raw = metadata as Record<string, unknown>

  const sheetId = typeof raw.sheetId === 'string' ? raw.sheetId.trim() : ''
  if (!sheetId) return null

  const binding: TokenTrackerBinding = { sheetId }
  if (raw.sheetType === 'pilot' || raw.sheetType === 'npc') binding.sheetType = raw.sheetType
  if (typeof raw.name === 'string' && raw.name) binding.name = raw.name
  if (typeof raw.mechId === 'string' && raw.mechId) binding.mechId = raw.mechId
  if (typeof raw.combatantId === 'string' && raw.combatantId) binding.combatantId = raw.combatantId
  if (raw.side === 'ally' || raw.side === 'enemy' || raw.side === 'neutral') binding.side = raw.side
  return binding
}

export function hasAnyTrackerValue(values: TokenTrackerValues | null | undefined): boolean {
  if (!values) return false
  for (const slot of TOKEN_TRACKER_SLOT_ORDER) {
    const value = values[slot]
    if (!value) continue
    if (value.current > 0 || value.max > 0) return true
  }
  return false
}

export function scoreTrackerValues(values: TokenTrackerValues | null | undefined): number {
  if (!values) return 0
  let score = 0
  for (const slot of TOKEN_TRACKER_SLOT_ORDER) {
    const value = values[slot]
    if (!value) continue
    if (value.max > 0) score += 2
    else if (value.current > 0) score += 1
  }
  return score
}
