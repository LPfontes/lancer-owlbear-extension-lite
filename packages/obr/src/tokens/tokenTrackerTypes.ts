import {
  TOKEN_TRACKER_ITEM_METADATA_KEY,
  TOKEN_TRACKER_ITEM_SLOT_KEY,
  TOKEN_TRACKER_SUMMARY_KEY,
  TOKEN_TRACKER_SUMMARY_VERSION,
  type TokenTrackerSummary,
} from '../constants.ts'

export {
  TOKEN_TRACKER_ITEM_METADATA_KEY,
  TOKEN_TRACKER_ITEM_SLOT_KEY,
  TOKEN_TRACKER_SUMMARY_KEY,
  TOKEN_TRACKER_SUMMARY_VERSION,
}
export type { TokenTrackerSummary }

/** Formas que o serviço sabe desenhar no mapa. */
export type TokenTrackerKind = 'bar' | 'number' | 'squares'

/** Slot lógico do painel. A ordem de `LANCER_TOKEN_TRACKER_SLOTS` é de cima para baixo no mapa. */
export type TokenTrackerSlotId = 'pv' | 'overshield' | 'heat' | 'speed' | 'structure' | 'stress'

/** Lado do combatente — mesma taxonomia do tracker de iniciativa. */
export type TokenTrackerSide = 'ally' | 'enemy' | 'neutral'

export interface TokenTrackerSlot {
  id: TokenTrackerSlotId
  kind: TokenTrackerKind
  label: string
  color: string
  pairWith?: TokenTrackerSlotId
  placement?: 'panel' | 'top-left'
  icon?: string
}

export interface TokenTrackerValue {
  current: number
  max: number
}

export type TokenTrackerValues = Partial<Record<TokenTrackerSlotId, TokenTrackerValue>>
export type TokenTrackerValueSource = 'sheet' | 'token'
export type TokenTrackerValueOrigins = Partial<Record<TokenTrackerSlotId, TokenTrackerValueSource>>

export const TOKEN_TRACKER_LOCAL_PREFS_ID = 'token_tracker_prefs'

export interface TokenTrackerPlayerVisibility {
  allies: boolean
  enemies: boolean
  neutral: boolean
  hiddenCombatantIds: string[]
}

export interface TokenTrackerConfig {
  enabled: boolean
  invertSquares: boolean
  maxSquares: number
  panelGap: number
  showBlindagemWhenZero: boolean
  slots: Partial<Record<TokenTrackerSlotId, boolean>>
  playerVisibility: TokenTrackerPlayerVisibility
}

export const DEFAULT_TOKEN_TRACKER_CONFIG: TokenTrackerConfig = {
  enabled: true,
  invertSquares: false,
  maxSquares: 12,
  panelGap: 0,
  showBlindagemWhenZero: false,
  slots: {},
  playerVisibility: {
    allies: true,
    enemies: false,
    neutral: true,
    hiddenCombatantIds: [],
  },
}

export interface TokenTrackerLocalPrefs {
  id: typeof TOKEN_TRACKER_LOCAL_PREFS_ID
  watchlist: string[]
  muted: string[]
}

export const DEFAULT_TOKEN_TRACKER_LOCAL_PREFS: TokenTrackerLocalPrefs = {
  id: TOKEN_TRACKER_LOCAL_PREFS_ID,
  watchlist: [],
  muted: [],
}

/**
 * Receita LANCER na ordem exata de cima para baixo no painel abaixo do token:
 * Estrutura (quadrados), PV (barra) + Blindagem (bolha à direita), Estresse (quadrados), Calor (barra).
 * Movimento fica no badge do canto superior esquerdo do token com ícone SVG.
 */
export const LANCER_TOKEN_TRACKER_SLOTS: TokenTrackerSlot[] = [
  { id: 'structure', kind: 'squares', label: 'Estrutura', color: '#afafafff' },
  { id: 'pv', kind: 'bar', label: 'PV', color: '#4dc47cff' },
  { id: 'overshield', kind: 'number', label: 'Blindagem', color: '#3c86fdff', pairWith: 'pv' },
  { id: 'stress', kind: 'squares', label: 'Estresse', color: '#ca2326ff' },
  { id: 'heat', kind: 'bar', label: 'Calor', color: '#c89017ff' },
  {
    id: 'speed',
    kind: 'number',
    label: 'Movimento',
    color: '#ffffffff',
    placement: 'top-left',
    icon: 'speed',
  },
]

export const TOKEN_TRACKER_SLOT_ORDER: TokenTrackerSlotId[] = LANCER_TOKEN_TRACKER_SLOTS.map(
  (slot) => slot.id
)
