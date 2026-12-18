export type CanonicalStatusId =
  | 'engaged'
  | 'exposed'
  | 'hidden'
  | 'invisible'
  | 'prone'
  | 'shutdown'
  | 'intangible'
  | 'immobilized'
  | 'impaired'
  | 'jammed'
  | 'lockon'
  | 'shredded'
  | 'slowed'
  | 'stunned'
  | 'downandout'

export type CombatActionKey =
  | 'move'
  | 'boost'
  | 'protocol'
  | 'full'
  | 'quick'
  | 'quick1'
  | 'quick2'
  | 'overcharge'
  | 'reaction'
  | 'free'
  | 'skirmish'
  | 'barrage'
  | 'invade'
  | 'scan'
  | 'full_tech'
  | 'quick_tech'
  | 'lockon'
  | 'bolster'
  | 'hide'
  | 'search'
  | 'prepare'
  | 'eject'
  | 'dismount'
  | 'mount'
  | 'shut_down'
  | 'boot_up'
  | 'disengage'
  | 'stabilize'
  | 'improvised_attack'
  | 'skill_check'
  | 'grapple'
  | 'ram'
  | 'brace'
  | 'overwatch'
  | 'self_destruct'
  | 'stand_up'

export type RollKind = 'ranged' | 'melee' | 'tech' | 'check' | 'save'

export type StatCheckKey = 'hull' | 'agi' | 'sys' | 'eng'

export interface BraceState {
  active: boolean
  penaltyPending: boolean
  penaltyActive: boolean
  resistanceActive: boolean
}

export interface ActionPermission {
  allowed: boolean
  reason?: string
}

export interface DifficultyResult {
  difficulty: number
  reasons: string[]
}

export interface EvasionResult {
  value: number
  capped: boolean
}

export interface StatusSummaryBadge {
  id: string
  label: string
  tone: 'warning' | 'error' | 'info'
}

export interface StatusEvaluation {
  effectiveStatuses: Set<CanonicalStatusId>
  has: (id: CanonicalStatusId) => boolean
  isBraced: boolean
  isBracedTurn: boolean
  hasBraceResistance: boolean
  canPerform: (action: CombatActionKey) => ActionPermission
  autoDifficulty: (kind: RollKind) => DifficultyResult
  effectiveEvasion: (baseEvasion: number) => EvasionResult
  autoFailsStat: (stat: StatCheckKey) => boolean
  isExposed: boolean
  isShredded: boolean
  isHidden: boolean
  isProne: boolean
  activeSummaryBadges: StatusSummaryBadge[]
}

export const CANONICAL_STATUS_LABELS: Record<CanonicalStatusId, string> = {
  engaged: 'Engajado',
  exposed: 'Exposto',
  hidden: 'Escondido',
  invisible: 'Invisível',
  prone: 'Prostrado',
  shutdown: 'Desligado',
  intangible: 'Intangível',
  immobilized: 'Imobilizado',
  impaired: 'Impedido',
  jammed: 'Bloqueado',
  lockon: 'Travado em Mira',
  shredded: 'Dilacerado',
  slowed: 'Lento',
  stunned: 'Atordoado',
  downandout: 'Fora de Combate',
}

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-_\s]+/g, ' ')
    .trim()
}

const STATUS_ALIAS_MAP: Record<string, CanonicalStatusId> = {
  // engaged
  engaged: 'engaged',
  engajado: 'engaged',
  // exposed
  exposed: 'exposed',
  exposto: 'exposed',
  // hidden
  hidden: 'hidden',
  escondido: 'hidden',
  oculto: 'hidden',
  // invisible
  invisible: 'invisible',
  invisivel: 'invisible',
  // prone
  prone: 'prone',
  prostrado: 'prone',
  caido: 'prone',
  // shutdown
  shutdown: 'shutdown',
  'shut down': 'shutdown',
  desligado: 'shutdown',
  // intangible
  intangible: 'intangible',
  intangivel: 'intangible',
  // immobilized
  immobilized: 'immobilized',
  imobilizado: 'immobilized',
  // impaired
  impaired: 'impaired',
  impedido: 'impaired',
  debilitado: 'impaired',
  // jammed
  jammed: 'jammed',
  bloqueado: 'jammed',
  interferido: 'jammed',
  congestionado: 'jammed',
  // lockon
  lockon: 'lockon',
  'lock on': 'lockon',
  'travado em mira': 'lockon',
  'trava de mira': 'lockon',
  'mira travada': 'lockon',
  // shredded
  shredded: 'shredded',
  dilacerado: 'shredded',
  retalhado: 'shredded',
  estracalhado: 'shredded',
  // slowed
  slowed: 'slowed',
  slow: 'slowed',
  lento: 'slowed',
  desacelerado: 'slowed',
  lentificado: 'slowed',
  // stunned
  stunned: 'stunned',
  atordoado: 'stunned',
  // downandout
  downandout: 'downandout',
  'down and out': 'downandout',
  'fora de combate': 'downandout',
  foradecombate: 'downandout',
}

const STATUS_IMPLICATIONS: Partial<Record<CanonicalStatusId, CanonicalStatusId[]>> = {
  shutdown: ['stunned'],
  prone: ['slowed'],
  downandout: ['stunned'],
}

export function canonicalizeStatusId(raw: string): CanonicalStatusId | null {
  if (typeof raw !== 'string') return null
  const normalized = normalizeToken(raw)
  if (!normalized) return null
  return STATUS_ALIAS_MAP[normalized] ?? STATUS_ALIAS_MAP[normalized.replace(/\s+/g, '')] ?? null
}

export function expandEffectiveStatuses(conditions: string[]): Set<CanonicalStatusId> {
  const result = new Set<CanonicalStatusId>()
  for (const entry of conditions) {
    const id = canonicalizeStatusId(entry)
    if (!id) continue
    result.add(id)
    const implied = STATUS_IMPLICATIONS[id]
    if (implied) {
      for (const imp of implied) {
        result.add(imp)
      }
    }
  }
  return result
}

export function createIdleBraceState(): BraceState {
  return {
    active: false,
    penaltyPending: false,
    penaltyActive: false,
    resistanceActive: false,
  }
}

export function activateBrace(): BraceState {
  return {
    active: true,
    penaltyPending: false,
    penaltyActive: true,
    resistanceActive: true,
  }
}

export function consumeBraceResistance(brace?: BraceState | null): BraceState {
  if (!brace) return createIdleBraceState()
  return {
    active: brace.active,
    penaltyPending: brace.penaltyPending,
    penaltyActive: brace.penaltyActive,
    resistanceActive: false,
  }
}

export function advanceBraceOnEndTurn(brace?: BraceState | null): BraceState {
  if (!brace?.active) return createIdleBraceState()
  if (brace.penaltyPending || !brace.penaltyActive) {
    return {
      active: true,
      penaltyPending: false,
      penaltyActive: true,
      resistanceActive: false,
    }
  }
  return createIdleBraceState()
}

const SHUTDOWN_ALLOWED = new Set<CombatActionKey>(['boot_up', 'dismount', 'eject'])

const STUNNED_ALLOWED = new Set<CombatActionKey>(['mount', 'dismount', 'eject', 'boot_up'])

const JAMMED_ALLOWED = new Set<CombatActionKey>([
  'move',
  'boost',
  'improvised_attack',
  'grapple',
  'ram',
  'stand_up',
])

const BRACED_TURN_ALLOWED = new Set<CombatActionKey>([
  'quick',
  'quick1',
  'skirmish',
  'boost',
  'invade',
  'scan',
  'quick_tech',
  'lockon',
  'bolster',
  'hide',
  'search',
  'prepare',
  'eject',
  'shut_down',
  'grapple',
  'ram',
  'self_destruct',
])

const BRACED_REACTIONS = new Set<CombatActionKey>(['reaction', 'brace', 'overwatch'])

const IMMOBILIZED_DENIED = new Set<CombatActionKey>(['move', 'boost', 'stand_up'])

export function evaluateStatusEffects(
  conditions: string[],
  brace?: BraceState | null
): StatusEvaluation {
  const effectiveStatuses = expandEffectiveStatuses(conditions)
  const has = (id: CanonicalStatusId): boolean => effectiveStatuses.has(id)

  const isBraced = Boolean(brace?.active)
  const isBracedTurn = Boolean(brace?.active && brace.penaltyActive)
  const hasBraceResistance = Boolean(brace?.active && brace.resistanceActive)

  const canPerform = (action: CombatActionKey): ActionPermission => {
    if (has('downandout')) {
      return { allowed: false, reason: 'Fora de Combate' }
    }

    if (has('shutdown') && !SHUTDOWN_ALLOWED.has(action)) {
      return { allowed: false, reason: 'Desligado: use Ligar (Ação Completa)' }
    }

    if (has('stunned') && !STUNNED_ALLOWED.has(action)) {
      return { allowed: false, reason: 'Atordoado: sem ações, movimento ou sobrecarga' }
    }

    if (has('jammed') && !JAMMED_ALLOWED.has(action)) {
      return {
        allowed: false,
        reason: 'Bloqueado: apenas Mover, Impulsionar, Improvisar, Agarrar ou Investir',
      }
    }

    if (isBracedTurn && !BRACED_TURN_ALLOWED.has(action)) {
      return {
        allowed: false,
        reason: 'Suportar: apenas 1 Ação Rápida neste turno (sem movimento, reação ou sobrecarga)',
      }
    }

    if (isBraced && BRACED_REACTIONS.has(action)) {
      return {
        allowed: false,
        reason: 'Suportar: sem reações até o fim do próximo turno',
      }
    }

    if (has('immobilized') && IMMOBILIZED_DENIED.has(action)) {
      return { allowed: false, reason: 'Imobilizado: não pode mover ou levantar' }
    }

    if (has('slowed') && action === 'boost') {
      return { allowed: false, reason: 'Lento: não pode Impulsionar' }
    }

    if (has('engaged') && action === 'hide') {
      return { allowed: false, reason: 'Engajado: não pode se Esconder' }
    }

    return { allowed: true }
  }

  const autoDifficulty = (kind: RollKind): DifficultyResult => {
    let difficulty = 0
    const reasons: string[] = []
    if (has('impaired')) {
      difficulty += 1
      reasons.push('Impedido +1 Dif.')
    }
    if (has('engaged') && kind === 'ranged') {
      difficulty += 1
      reasons.push('Engajado +1 Dif.')
    }
    return { difficulty, reasons }
  }

  const effectiveEvasion = (baseEvasion: number): EvasionResult => {
    if (has('stunned')) {
      return {
        value: Math.min(baseEvasion, 5),
        capped: baseEvasion > 5,
      }
    }
    return {
      value: baseEvasion,
      capped: false,
    }
  }

  const autoFailsStat = (stat: StatCheckKey): boolean => {
    if (!has('stunned')) return false
    return stat === 'hull' || stat === 'agi'
  }

  const activeSummaryBadges: StatusSummaryBadge[] = []

  if (hasBraceResistance) {
    activeSummaryBadges.push({
      id: 'brace_resistance',
      label: 'Suportar: Resistência ativa',
      tone: 'info',
    })
  }
  if (isBracedTurn) {
    activeSummaryBadges.push({
      id: 'brace_turn',
      label: 'Turno de Suportar (1 Rápida)',
      tone: 'warning',
    })
  } else if (isBraced) {
    activeSummaryBadges.push({
      id: 'brace_no_reaction',
      label: 'Suportar: Sem Reações',
      tone: 'warning',
    })
  }

  if (has('downandout')) {
    activeSummaryBadges.push({ id: 'downandout', label: 'Fora de Combate', tone: 'error' })
  }
  if (has('shutdown')) {
    activeSummaryBadges.push({ id: 'shutdown', label: 'Desligado (Eva ≤ 5)', tone: 'error' })
  } else if (has('stunned') && !has('downandout')) {
    activeSummaryBadges.push({ id: 'stunned', label: 'Atordoado (Eva ≤ 5)', tone: 'error' })
  }
  if (has('jammed')) {
    activeSummaryBadges.push({ id: 'jammed', label: 'Bloqueado', tone: 'error' })
  }
  if (has('exposed')) {
    activeSummaryBadges.push({ id: 'exposed', label: 'Exposto (2× Dano)', tone: 'error' })
  }
  if (has('shredded')) {
    activeSummaryBadges.push({ id: 'shredded', label: 'Dilacerado', tone: 'error' })
  }
  if (has('impaired')) {
    activeSummaryBadges.push({ id: 'impaired', label: 'Impedido (+1 Dif.)', tone: 'warning' })
  }
  if (has('engaged')) {
    activeSummaryBadges.push({ id: 'engaged', label: 'Engajado (+1 Dif. Dist.)', tone: 'warning' })
  }
  if (has('immobilized')) {
    activeSummaryBadges.push({ id: 'immobilized', label: 'Imobilizado', tone: 'warning' })
  }
  if (has('prone')) {
    activeSummaryBadges.push({ id: 'prone', label: 'Prostrado (Lento)', tone: 'warning' })
  } else if (has('slowed')) {
    activeSummaryBadges.push({ id: 'slowed', label: 'Lento', tone: 'warning' })
  }
  if (has('lockon')) {
    activeSummaryBadges.push({ id: 'lockon', label: 'Travado em Mira', tone: 'warning' })
  }
  if (has('hidden')) {
    activeSummaryBadges.push({ id: 'hidden', label: 'Escondido', tone: 'info' })
  }
  if (has('invisible')) {
    activeSummaryBadges.push({ id: 'invisible', label: 'Invisível (50% Erro)', tone: 'info' })
  }
  if (has('intangible')) {
    activeSummaryBadges.push({ id: 'intangible', label: 'Intangível', tone: 'info' })
  }

  return {
    effectiveStatuses,
    has,
    isBraced,
    isBracedTurn,
    hasBraceResistance,
    canPerform,
    autoDifficulty,
    effectiveEvasion,
    autoFailsStat,
    isExposed: has('exposed'),
    isShredded: has('shredded'),
    isHidden: has('hidden'),
    isProne: has('prone'),
    activeSummaryBadges,
  }
}

export function addConditionLabel(conditions: string[], label: string): string[] {
  const trimmed = label.trim()
  if (!trimmed) return [...conditions]

  const canonical = canonicalizeStatusId(trimmed)
  if (canonical) {
    const exists = conditions.some((entry) => canonicalizeStatusId(entry) === canonical)
    return exists ? [...conditions] : [...conditions, trimmed]
  }

  const normalized = normalizeToken(trimmed)
  const exists = conditions.some((entry) => normalizeToken(entry) === normalized)
  return exists ? [...conditions] : [...conditions, trimmed]
}

export function removeConditionByCanonical(
  conditions: string[],
  id: CanonicalStatusId
): string[] {
  return conditions.filter((entry) => canonicalizeStatusId(entry) !== id)
}

export function dropHiddenCondition(conditions: string[]): { next: string[]; dropped: boolean } {
  const next = removeConditionByCanonical(conditions, 'hidden')
  return { next, dropped: next.length !== conditions.length }
}

export function applyShutDownConditions(conditions: string[]): string[] {
  let next = removeConditionByCanonical(conditions, 'exposed')
  next = removeConditionByCanonical(next, 'lockon')
  return addConditionLabel(next, CANONICAL_STATUS_LABELS.shutdown)
}

export function applyBootUpConditions(conditions: string[]): string[] {
  let next = removeConditionByCanonical(conditions, 'shutdown')
  next = removeConditionByCanonical(next, 'stunned')
  return next
}

export function applyDisengageConditions(conditions: string[]): string[] {
  return removeConditionByCanonical(conditions, 'engaged')
}

export function applyEjectConditions(conditions: string[]): string[] {
  return addConditionLabel(conditions, CANONICAL_STATUS_LABELS.impaired)
}
