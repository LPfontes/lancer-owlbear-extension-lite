import type { TurnActionEconomy } from './rules.ts'
import type { DamageRollResult, RngFn } from '../dice/diceRoller.ts'

export type EconomyActivation = 'quick' | 'full' | 'protocol' | 'reaction' | 'free'
export type EconomyCheckActivation = EconomyActivation | 'overcharge'

export interface ExtendedTurnEconomy extends TurnActionEconomy {
  quickSlots?: [boolean, boolean]
  inOvercharge?: boolean
  usedActionsThisTurn?: string[]
  reactionsUsedThisRound?: string[]
  prepared?: boolean
  disengaged?: boolean
  ejected?: boolean
}

export interface ActionCheckResult {
  allowed: boolean
  reason?: string
}

export type StabilizePrimaryChoice = 'cool' | 'heal'
export type StabilizeSecondaryChoice =
  | 'reload'
  | 'clear_burn'
  | 'clear_self'
  | 'clear_ally'
  | 'none'

export interface StabilizeWeaponState {
  loaded?: boolean
  destroyed?: boolean
}

export interface StabilizeInput {
  hp: number
  maxHp: number
  heat: number
  burn: number
  repairs: number
  conditions: string[]
  weaponStates: Record<string, StabilizeWeaponState>
}

export interface StabilizeResult {
  hp: number
  heat: number
  burn: number
  repairs: number
  conditions: string[]
  weaponStates: Record<string, StabilizeWeaponState>
  reloadedAll: boolean
  summary: string
}

export interface WeaponTagLike {
  id: string
  name: string
  val?: string | number
}

export interface WeaponTagSummary {
  loading: boolean
  overkill: boolean
  heatSelf: number
  ordnance: boolean
  superheavy: boolean
  reliable: number
  smart: boolean
  ap: boolean
  accurate: number
  inaccurate: number
  limited: number
  recharge: number
  dangerZone: boolean
  indestructible: boolean
  mod: boolean
  ai: boolean
  noCascade: boolean
  arcing: boolean
  seeking: boolean
  thrown: number
}

export type WeaponFireMode = 'skirmish' | 'barrage' | 'overwatch'

export interface OverkillDamageRollResult extends DamageRollResult {
  overkillHeat: number
  rerolls: number
}

const MAX_OVERKILL_REROLLS_PER_DIE = 20

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(value)))
}

function normalizeIdKey(value: string): string {
  return value.trim().toLowerCase()
}

function stripAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function rollDie(sides: number, rng: RngFn = Math.random): number {
  const r = Math.max(0, Math.min(0.999999999999, rng()))
  return Math.floor(r * sides) + 1
}

/**
 * Normaliza um objeto parcial/legado de economia de turno (compatível com IndexedDB antigo),
 * preenchendo defaults seguros e derivando `quickSlots` de `quickRemaining`/`fullUsed` quando ausente.
 * Convenção de `quickSlots`: `false` = livre, `true` = gasto.
 */
export function normalizeTurnEconomy(
  raw?: Partial<ExtendedTurnEconomy> | null
): Required<ExtendedTurnEconomy> {
  const braced = Boolean(raw?.braced)
  const fullUsed = Boolean(raw?.fullUsed)
  const hasQuickSlots = Array.isArray(raw?.quickSlots) && raw.quickSlots.length >= 2

  let quickRemaining: number
  if (typeof raw?.quickRemaining === 'number' && Number.isFinite(raw.quickRemaining)) {
    quickRemaining = clampInt(raw.quickRemaining, 0, 2)
  } else if (hasQuickSlots) {
    quickRemaining = (raw!.quickSlots![0] ? 0 : 1) + (raw!.quickSlots![1] ? 0 : 1)
  } else if (braced) {
    quickRemaining = 1
  } else if (fullUsed) {
    quickRemaining = 0
  } else {
    quickRemaining = 2
  }

  let quickSlots: [boolean, boolean]
  if (hasQuickSlots) {
    quickSlots = [Boolean(raw!.quickSlots![0]), Boolean(raw!.quickSlots![1])]
  } else if (braced) {
    quickSlots = quickRemaining >= 1 ? [false, true] : [true, true]
  } else if (fullUsed || quickRemaining <= 0) {
    quickSlots = [true, true]
  } else if (quickRemaining === 1) {
    quickSlots = [true, false]
  } else {
    quickSlots = [false, false]
  }

  const overchargeStep =
    typeof raw?.overchargeStep === 'number' && Number.isFinite(raw.overchargeStep)
      ? clampInt(raw.overchargeStep, 0, 3)
      : 0

  return {
    moveUsed: Boolean(raw?.moveUsed),
    fullUsed,
    quickRemaining,
    reactionUsed: Boolean(raw?.reactionUsed),
    protocolUsed: Boolean(raw?.protocolUsed),
    overchargeUsed: Boolean(raw?.overchargeUsed),
    overchargeStep,
    braced,
    quickSlots,
    inOvercharge: Boolean(raw?.inOvercharge),
    usedActionsThisTurn: Array.isArray(raw?.usedActionsThisTurn)
      ? [...raw.usedActionsThisTurn]
      : [],
    reactionsUsedThisRound: Array.isArray(raw?.reactionsUsedThisRound)
      ? [...raw.reactionsUsedThisRound]
      : [],
    prepared: Boolean(raw?.prepared),
    disengaged: Boolean(raw?.disengaged),
    ejected: Boolean(raw?.ejected),
  }
}

/**
 * Cria a economia do próximo turno preservando `overchargeStep` e `ejected`.
 * Em turno de Suportar (`isBracedTurn = true`), aplica todas as restrições oficiais de BRACE.
 */
export function createTurnEconomyForNextTurn(
  prev: ExtendedTurnEconomy,
  options?: { isBracedTurn?: boolean }
): Required<ExtendedTurnEconomy> {
  const base = normalizeTurnEconomy(prev)
  const isBracedTurn = Boolean(options?.isBracedTurn)

  if (isBracedTurn) {
    return {
      moveUsed: true,
      protocolUsed: true,
      fullUsed: true,
      quickRemaining: 1,
      quickSlots: [false, true],
      reactionUsed: true,
      overchargeUsed: true,
      overchargeStep: base.overchargeStep,
      braced: true,
      inOvercharge: false,
      usedActionsThisTurn: [],
      reactionsUsedThisRound: [],
      prepared: false,
      disengaged: false,
      ejected: base.ejected,
    }
  }

  return {
    moveUsed: false,
    protocolUsed: false,
    fullUsed: false,
    quickRemaining: 2,
    quickSlots: [false, false],
    reactionUsed: false,
    overchargeUsed: false,
    overchargeStep: base.overchargeStep,
    braced: false,
    inOvercharge: false,
    usedActionsThisTurn: [],
    reactionsUsedThisRound: [],
    prepared: false,
    disengaged: false,
    ejected: base.ejected,
  }
}

/**
 * Janela de Protocolo: só aberta no início do turno antes de mover, agir ou preparar.
 */
export function isProtocolWindowOpen(eco: ExtendedTurnEconomy): boolean {
  const n = normalizeTurnEconomy(eco)
  return (
    !n.protocolUsed &&
    !n.moveUsed &&
    !n.fullUsed &&
    n.quickRemaining >= 2 &&
    !n.quickSlots[0] &&
    !n.quickSlots[1] &&
    !n.prepared
  )
}

/**
 * Em LANCER, a mesma ação não pode ser executada 2x no mesmo turno,
 * exceto como `'free'`, `'reaction'` ou Ação Rápida concedida por Sobrecarga (`inOvercharge`).
 */
export function isActionDuplicateBlocked(
  eco: ExtendedTurnEconomy,
  actionId: string,
  activation: EconomyActivation
): boolean {
  const key = normalizeIdKey(actionId)
  if (!key) return false
  if (activation === 'free' || activation === 'reaction') return false
  const n = normalizeTurnEconomy(eco)
  if (n.inOvercharge && activation === 'quick') return false
  return n.usedActionsThisTurn.some((id) => normalizeIdKey(id) === key)
}

/**
 * Verifica se uma ação pode ser executada dado o estado atual da economia de turno.
 */
export function canTakeEconomyAction(
  eco: ExtendedTurnEconomy,
  actionId: string,
  activation: EconomyCheckActivation
): ActionCheckResult {
  const n = normalizeTurnEconomy(eco)

  if (n.prepared && activation !== 'free') {
    return {
      allowed: false,
      reason: 'Ação Preparada ativa: libere ou dispare antes de agir',
    }
  }

  switch (activation) {
    case 'free':
      if (n.braced) {
        return {
          allowed: false,
          reason: 'Turno de Suportar (Brace): ações livres não são permitidas',
        }
      }
      return { allowed: true }

    case 'protocol':
      if (!isProtocolWindowOpen(n)) {
        return {
          allowed: false,
          reason: 'Protocolo só pode ser usado no início do turno antes de mover ou agir',
        }
      }
      if (isActionDuplicateBlocked(n, actionId, 'protocol')) {
        return {
          allowed: false,
          reason: 'Ação já usada neste turno',
        }
      }
      return { allowed: true }

    case 'overcharge':
      if (n.braced) {
        return {
          allowed: false,
          reason: 'Turno de Suportar (Brace): Sobrecarga não permitida',
        }
      }
      if (n.overchargeUsed || n.inOvercharge) {
        return {
          allowed: false,
          reason: 'Sobrecarga já usada neste turno',
        }
      }
      return { allowed: true }

    case 'quick': {
      const hasQuickSlot = n.inOvercharge || ((n.braced || !n.fullUsed) && n.quickRemaining > 0)
      if (!hasQuickSlot) {
        return {
          allowed: false,
          reason: 'Sem Ações Rápidas disponíveis neste turno',
        }
      }
      if (isActionDuplicateBlocked(n, actionId, 'quick')) {
        return {
          allowed: false,
          reason: 'Ação já usada neste turno (use Sobrecarga para repetir)',
        }
      }
      return { allowed: true }
    }

    case 'full':
      if (n.fullUsed || n.quickRemaining < 2) {
        return {
          allowed: false,
          reason: 'Ação Completa indisponível neste turno',
        }
      }
      if (isActionDuplicateBlocked(n, actionId, 'full')) {
        return {
          allowed: false,
          reason: 'Ação já usada neste turno',
        }
      }
      return { allowed: true }

    case 'reaction': {
      if (n.braced) {
        return {
          allowed: false,
          reason: 'Turno de Suportar (Brace): reações indisponíveis',
        }
      }
      if (n.reactionUsed) {
        return {
          allowed: false,
          reason: 'Reação já usada neste turno',
        }
      }
      const key = normalizeIdKey(actionId)
      if (key && n.reactionsUsedThisRound.some((r) => normalizeIdKey(r) === key)) {
        return {
          allowed: false,
          reason: 'Esta reação já foi usada nesta rodada',
        }
      }
      return { allowed: true }
    }
  }
}

/**
 * Consome de forma imutável a ativação de uma ação na economia de turno.
 */
export function spendEconomyAction(
  eco: ExtendedTurnEconomy,
  actionId: string,
  activation: EconomyActivation
): Required<ExtendedTurnEconomy> {
  const n = normalizeTurnEconomy(eco)
  const trimmedId = actionId.trim()
  const nextUsed = trimmedId ? [...n.usedActionsThisTurn, trimmedId] : [...n.usedActionsThisTurn]

  switch (activation) {
    case 'quick': {
      if (n.inOvercharge) {
        return {
          ...n,
          inOvercharge: false,
          protocolUsed: true,
          usedActionsThisTurn: nextUsed,
        }
      }
      const nextSlots: [boolean, boolean] = [n.quickSlots[0], n.quickSlots[1]]
      if (!nextSlots[0]) nextSlots[0] = true
      else if (!nextSlots[1]) nextSlots[1] = true
      const nextQuickRemaining = Math.max(0, n.quickRemaining - 1)
      return {
        ...n,
        quickSlots: nextSlots,
        quickRemaining: nextQuickRemaining,
        fullUsed: nextQuickRemaining === 0 ? true : n.fullUsed,
        protocolUsed: true,
        usedActionsThisTurn: nextUsed,
      }
    }

    case 'full':
      return {
        ...n,
        fullUsed: true,
        quickRemaining: 0,
        quickSlots: [true, true],
        protocolUsed: true,
        inOvercharge: false,
        usedActionsThisTurn: nextUsed,
      }

    case 'protocol':
      return {
        ...n,
        protocolUsed: true,
        usedActionsThisTurn: nextUsed,
      }

    case 'reaction':
      return {
        ...n,
        reactionUsed: true,
        reactionsUsedThisRound: trimmedId
          ? [...n.reactionsUsedThisRound, trimmedId]
          : [...n.reactionsUsedThisRound],
        inOvercharge: false,
      }

    case 'free':
      return { ...n }
  }
}

/**
 * Ativa Sobrecarga (Overcharge): avança o contador (0..3), marca usada no turno
 * e concede a próxima Ação Rápida grátis (com permissão de repetir ação).
 */
export function activateOverchargeInEconomy(
  eco: ExtendedTurnEconomy
): Required<ExtendedTurnEconomy> {
  const n = normalizeTurnEconomy(eco)
  return {
    ...n,
    overchargeStep: Math.min(3, n.overchargeStep + 1),
    overchargeUsed: true,
    inOvercharge: true,
  }
}

/**
 * Aplica imediatamente as restrições de Suportar (Brace) na economia atual:
 * mantém no máximo 1 Ação Rápida disponível e bloqueia movimento, protocolo,
 * ação completa, sobrecarga e reações.
 */
export function applyBraceInEconomy(eco: ExtendedTurnEconomy): Required<ExtendedTurnEconomy> {
  const n = normalizeTurnEconomy(eco)
  const hasQuick = n.quickRemaining > 0
  const quickRemaining = hasQuick ? 1 : 0
  let quickSlots: [boolean, boolean]
  if (!hasQuick) {
    quickSlots = [true, true]
  } else if (n.quickSlots[0] && !n.quickSlots[1]) {
    quickSlots = [true, false]
  } else {
    quickSlots = [false, true]
  }
  const reactionsUsed = n.reactionsUsedThisRound.some(
    (entry) => normalizeIdKey(entry) === 'act_brace'
  )
    ? [...n.reactionsUsedThisRound]
    : [...n.reactionsUsedThisRound, 'act_brace']

  return {
    ...n,
    moveUsed: true,
    protocolUsed: true,
    fullUsed: true,
    quickRemaining,
    quickSlots,
    reactionUsed: true,
    overchargeUsed: true,
    inOvercharge: false,
    braced: true,
    reactionsUsedThisRound: reactionsUsed,
  }
}

/**
 * Remove manualmente as restrições de Suportar (Brace) na economia atual.
 */
export function clearBraceInEconomy(eco: ExtendedTurnEconomy): Required<ExtendedTurnEconomy> {
  const n = normalizeTurnEconomy(eco)
  if (!n.braced) return n
  const hadActions = n.usedActionsThisTurn.length > 0
  return {
    ...n,
    braced: false,
    moveUsed: false,
    protocolUsed: hadActions,
    fullUsed: hadActions,
    quickRemaining: hadActions ? Math.max(n.quickRemaining, 1) : 2,
    quickSlots: hadActions ? [true, false] : [false, false],
    reactionUsed: false,
    overchargeUsed: false,
  }
}

/**
 * Aplica Ação Preparada (Prepare): trava movimento, ações restantes e reações
 * até ser liberada ou disparada.
 */
export function applyPrepareInEconomy(eco: ExtendedTurnEconomy): Required<ExtendedTurnEconomy> {
  const n = normalizeTurnEconomy(eco)
  return {
    ...n,
    prepared: true,
    moveUsed: true,
    fullUsed: true,
    quickRemaining: 0,
    quickSlots: [true, true],
    reactionUsed: true,
    protocolUsed: true,
    inOvercharge: false,
  }
}

/**
 * Libera Ação Preparada (Prepare), devolvendo a disponibilidade de reação.
 */
export function releasePrepareInEconomy(eco: ExtendedTurnEconomy): Required<ExtendedTurnEconomy> {
  const n = normalizeTurnEconomy(eco)
  return {
    ...n,
    prepared: false,
    reactionUsed: false,
  }
}

/**
 * Aplica os efeitos oficiais de Estabilizar (Grupo 1 + Grupo 2) de forma imutável.
 */
export function applyStabilizeEffects(
  input: StabilizeInput,
  primary: StabilizePrimaryChoice,
  secondary: StabilizeSecondaryChoice,
  conditionToClear?: string
): StabilizeResult {
  let hp = input.hp
  let heat = input.heat
  let burn = input.burn
  let repairs = input.repairs
  let conditions = [...input.conditions]
  const weaponStates: Record<string, StabilizeWeaponState> = {}
  for (const [k, v] of Object.entries(input.weaponStates)) {
    weaponStates[k] = { ...v }
  }

  let reloadedAll = false
  const summaryParts: string[] = []

  // Grupo 1
  if (primary === 'cool') {
    heat = 0
    const beforeLen = conditions.length
    conditions = conditions.filter((c) => {
      const norm = stripAccents(c)
      return norm !== 'exposed' && norm !== 'exposto'
    })
    if (conditions.length < beforeLen) {
      summaryParts.push('Calor zerado e Exposto removido')
    } else {
      summaryParts.push('Calor zerado')
    }
  } else if (primary === 'heal') {
    if (repairs > 0) {
      repairs -= 1
      hp = input.maxHp
      summaryParts.push('1 Reparo gasto → PV restaurado ao máximo')
    } else {
      summaryParts.push('Sem reparos disponíveis')
    }
  }

  // Grupo 2
  if (secondary === 'reload') {
    for (const key of Object.keys(weaponStates)) {
      weaponStates[key] = { ...weaponStates[key], loaded: true }
    }
    reloadedAll = true
    summaryParts.push('Armas recarregadas')
  } else if (secondary === 'clear_burn') {
    burn = 0
    summaryParts.push('Queimadura limpa')
  } else if (secondary === 'clear_self') {
    const trimmed = conditionToClear?.trim()
    if (trimmed) {
      const target = stripAccents(trimmed)
      conditions = conditions.filter((c) => stripAccents(c) !== target)
      summaryParts.push(`Condição removida: ${trimmed}`)
    }
  } else if (secondary === 'clear_ally') {
    summaryParts.push('Condição removida de aliado adjacente')
  }

  return {
    hp,
    heat,
    burn,
    repairs,
    conditions,
    weaponStates,
    reloadedAll,
    summary: summaryParts.join(' · '),
  }
}

function extractTagNumber(tag: WeaponTagLike, fallback = 0): number {
  if (typeof tag.val === 'number' && Number.isFinite(tag.val)) {
    return Math.max(0, Math.trunc(tag.val))
  }
  if (typeof tag.val === 'string') {
    const match = tag.val.match(/\d+/)
    if (match) return Number.parseInt(match[0], 10)
  }
  if (typeof tag.name === 'string') {
    const match = tag.name.match(/\d+/)
    if (match) return Number.parseInt(match[0], 10)
  }
  return fallback
}

/**
 * Inspeciona tags (IDs `tg_*` e nomes em EN/PT-BR) e tamanho de uma arma LANCER,
 * devolvendo um resumo estruturado das tags relevantes ao combate ativo.
 */
export function inspectWeaponTags(
  tags: Array<WeaponTagLike>,
  size?: string
): WeaponTagSummary {
  const summary: WeaponTagSummary = {
    loading: false,
    overkill: false,
    heatSelf: 0,
    ordnance: false,
    superheavy: false,
    reliable: 0,
    smart: false,
    ap: false,
    accurate: 0,
    inaccurate: 0,
    limited: 0,
    recharge: 0,
    dangerZone: false,
    indestructible: false,
    mod: false,
    ai: false,
    noCascade: false,
    arcing: false,
    seeking: false,
    thrown: 0,
  }

  if (size) {
    const normSize = stripAccents(size)
    if (normSize.includes('superheavy') || /super[\s-]*pesad/.test(normSize)) {
      summary.superheavy = true
    }
  }

  for (const tag of tags ?? []) {
    const id = normalizeIdKey(tag.id || '')
    const name = stripAccents(tag.name || '')

    if (id === 'tg_loading' || /\bloading\b|\bcarregamento\b/.test(name)) {
      summary.loading = true
    }

    if (id === 'tg_overkill' || /\boverkill\b|\bexcesso\b/.test(name)) {
      summary.overkill = true
    }

    if (
      id === 'tg_heat_self' ||
      (/\bheat\b/.test(name) && /\bself\b/.test(name)) ||
      (/\bcalor\b/.test(name) && /\bproprio\b/.test(name))
    ) {
      summary.heatSelf += extractTagNumber(tag, 0)
    }

    if (id === 'tg_ordnance' || /\bordnance\b|\bartilharia\b/.test(name)) {
      summary.ordnance = true
    }

    if (id === 'tg_superheavy' || /superheavy|super[\s-]*pesad/.test(name)) {
      summary.superheavy = true
    }

    if (id === 'tg_reliable' || /\breliable\b|\bconfiavel\b/.test(name)) {
      const val = extractTagNumber(tag, 0)
      if (val > summary.reliable) summary.reliable = val
    }

    if (id === 'tg_smart' || /\bsmart\b|\binteligente\b/.test(name)) {
      summary.smart = true
    }

    if (id === 'tg_ap' || /\bap\b|armor[\s-]*piercing|\bperfurante\b/.test(name)) {
      summary.ap = true
    }

    if (id === 'tg_inaccurate' || /\binaccurate\b|\bimprecis[ao]\b/.test(name)) {
      summary.inaccurate += Math.max(1, extractTagNumber(tag, 1))
    } else if (id === 'tg_accurate' || /\baccurate\b|\bprecis[ao]\b/.test(name)) {
      summary.accurate += Math.max(1, extractTagNumber(tag, 1))
    }

    if (id === 'tg_limited' || /\blimited\b|\blimitado\b/.test(name)) {
      const val = extractTagNumber(tag, 1)
      if (val > summary.limited) summary.limited = val
    }

    if (id === 'tg_recharge' || /\brecharge\b|\brecarga\b/.test(name)) {
      const val = extractTagNumber(tag, 5)
      if (val > summary.recharge) summary.recharge = val
    }

    if (id === 'tg_danger_zone' || /danger[\s-]*zone|zona[\s-]*de[\s-]*perigo/.test(name)) {
      summary.dangerZone = true
    }

    if (id === 'tg_indestructible' || /indestructible|indestrutivel/.test(name)) {
      summary.indestructible = true
    }

    if (id === 'tg_mod' || /\bmod\b|\bmodificacao\b/.test(name)) {
      summary.mod = true
    }

    if (id === 'tg_ai' || /\bai\b|\bia\b/.test(name)) {
      summary.ai = true
    }

    if (id === 'tg_no_cascade' || /no[\s-]*cascade|sem[\s-]*cascata/.test(name)) {
      summary.noCascade = true
    }

    if (id === 'tg_arcing' || /\barcing\b|\barco\b/.test(name)) {
      summary.arcing = true
    }

    if (id === 'tg_seeking' || /\bseeking\b|\bguiad[ao]\b/.test(name)) {
      summary.seeking = true
    }

    if (id === 'tg_thrown' || /\bthrown\b|\barremessavel\b/.test(name)) {
      const val = extractTagNumber(tag, 5)
      if (val > summary.thrown) summary.thrown = val
    }
  }

  return summary
}

export const inspectEquipmentTags = inspectWeaponTags

/** Calcula cargas máximas de item Limitado: `base + floor(Engenharia / 2)`. */
export function calcLimitedMaxUses(baseLimited: number, eng: number): number {
  const base = Math.max(0, Math.trunc(baseLimited))
  if (base <= 0) return 0
  return base + Math.floor(Math.max(0, Math.trunc(eng)) / 2)
}

/** Verifica se o mecha/NPC está na Zona de Perigo (`Calor >= ceil(heatcap / 2)`). */
export function isInDangerZone(heat: number, heatcap: number): boolean {
  if (!Number.isFinite(heatcap) || heatcap <= 0) return false
  return heat >= Math.ceil(heatcap / 2)
}

/** Verifica se uma arma/sistema pode ser escolhido como alvo de destruição aleatória. */
export function isDestroyableEquipment(opts: {
  destroyed: boolean
  tags?: WeaponTagLike[]
  usesRemaining?: number
}): boolean {
  if (opts.destroyed) return false
  const summary = inspectWeaponTags(opts.tags ?? [])
  if (summary.indestructible || summary.mod) return false
  if (summary.limited > 0 && opts.usesRemaining !== undefined && opts.usesRemaining <= 0) {
    return false
  }
  return true
}

export interface RechargeCandidate {
  key: string
  name: string
  threshold: number
  charged: boolean
  destroyed?: boolean
}

export interface BatchRechargeResult {
  roll: number
  checkedCount: number
  rechargedKeys: string[]
  items: Array<{ key: string; name: string; threshold: number; recharged: boolean }>
}

/**
 * Regra oficial de Recarga X+: uma única rolagem de 1d6 no início do turno
 * testa todos os equipamentos/habilidades gastos simultaneamente.
 */
export function rollBatchRecharge(
  candidates: RechargeCandidate[],
  rng: RngFn = Math.random
): BatchRechargeResult {
  const pending = candidates.filter((c) => !c.charged && !c.destroyed && c.threshold > 0)
  if (pending.length === 0) {
    return { roll: 0, checkedCount: 0, rechargedKeys: [], items: [] }
  }
  const roll = rollDie(6, rng)
  const items = pending.map((c) => ({
    key: c.key,
    name: c.name,
    threshold: c.threshold,
    recharged: roll >= c.threshold,
  }))
  return {
    roll,
    checkedCount: items.length,
    rechargedKeys: items.filter((i) => i.recharged).map((i) => i.key),
    items,
  }
}

/**
 * Valida se uma arma pode ser disparada considerando suas tags (`LOADING`, `LIMITED`,
 * `DANGER ZONE`, `SUPERHEAVY`, `ORDNANCE`), estado atual (`loaded`, `destroyed`),
 * modo de ataque e economia de turno.
 */
export function canFireWeaponWithTags(
  summary: WeaponTagSummary,
  opts: {
    loaded: boolean
    destroyed: boolean
    mode: WeaponFireMode
    economy: ExtendedTurnEconomy
    usesRemaining?: number
    inDangerZone?: boolean
  }
): ActionCheckResult {
  if (opts.destroyed) {
    return { allowed: false, reason: 'Arma destruída' }
  }

  if (summary.loading && !opts.loaded) {
    return { allowed: false, reason: 'Descarregada (recarregue com Estabilizar)' }
  }

  if (summary.limited > 0 && opts.usesRemaining !== undefined && opts.usesRemaining <= 0) {
    return { allowed: false, reason: 'Sem cargas restantes (Limitado)' }
  }

  if (summary.dangerZone && opts.inDangerZone === false) {
    return { allowed: false, reason: 'Requer Zona de Perigo (Calor ≥ metade do cap)' }
  }

  if (summary.superheavy && (opts.mode === 'skirmish' || opts.mode === 'overwatch')) {
    return { allowed: false, reason: 'Arma Superpesada só pode disparar em Barragem' }
  }

  if (summary.ordnance) {
    if (opts.mode === 'overwatch') {
      return {
        allowed: false,
        reason: 'Artilharia (Ordnance) não pode ser usada em Retaliar',
      }
    }
    const n = normalizeTurnEconomy(opts.economy)
    const ordnanceWindowOpen =
      !n.moveUsed &&
      !n.fullUsed &&
      n.quickRemaining >= 2 &&
      !n.quickSlots[0] &&
      !n.quickSlots[1] &&
      !n.prepared &&
      n.usedActionsThisTurn.length === 0
    if (!ordnanceWindowOpen) {
      return {
        allowed: false,
        reason: 'Artilharia (Ordnance) só pode disparar antes de mover ou agir',
      }
    }
  }

  return { allowed: true }
}

/**
 * Rola expressão de dano LANCER com suporte completo a Crítico e Excesso (Overkill).
 * Em Overkill, qualquer dado que cair `1` (incluindo `d3`) soma `+1` em `overkillHeat`
 * e é re-rolado em loop até sair `> 1` (com limite de segurança de 20 re-rolagens por dado).
 */
export function rollDamageWithOverkill(
  expression: string,
  options: { crit?: boolean; overkill?: boolean } = {},
  rng: RngFn = Math.random
): OverkillDamageRollResult {
  const clean = expression.trim().toLowerCase().replace(/\s+/g, '')
  const isCrit = Boolean(options.crit)
  const overkill = Boolean(options.overkill)

  const match = clean.match(/^(\d+)?d(\d+)([+-]\d+)?$/)
  if (!match) {
    const flat = Number.parseInt(clean, 10)
    const total = Number.isFinite(flat) ? Math.max(0, flat) : 0
    return {
      formula: expression.trim() || '0',
      rolls: [],
      keptRolls: [],
      flatBonus: total,
      total,
      isCrit,
      overkillHeat: 0,
      rerolls: 0,
    }
  }

  const baseCount = Math.max(1, Number.parseInt(match[1] || '1', 10))
  const sides = Math.max(2, Number.parseInt(match[2], 10))
  const flatBonus = match[3] ? Number.parseInt(match[3], 10) : 0

  const rollCount = isCrit ? baseCount * 2 : baseCount
  const rolls: number[] = []
  let overkillHeat = 0
  let rerolls = 0

  for (let i = 0; i < rollCount; i++) {
    let val = rollDie(sides, rng)
    let dieRerolls = 0
    while (overkill && val === 1 && dieRerolls < MAX_OVERKILL_REROLLS_PER_DIE) {
      overkillHeat += 1
      rerolls += 1
      dieRerolls += 1
      val = rollDie(sides, rng)
    }
    rolls.push(val)
  }

  const sortedDesc = [...rolls].sort((a, b) => b - a)
  const keptRolls = isCrit ? sortedDesc.slice(0, baseCount) : rolls
  const total = Math.max(0, keptRolls.reduce((sum, n) => sum + n, 0) + flatBonus)

  return {
    formula: expression.trim(),
    rolls,
    keptRolls,
    flatBonus,
    total,
    isCrit,
    overkillHeat,
    rerolls,
  }
}

export interface DamageConfigRow {
  type: string
  val: string
}

export interface DamageRollConfig {
  isCrit?: boolean
  ap?: boolean
  overkill?: boolean
  paracausal?: boolean
  halfDamage?: boolean
  hasReliable?: boolean
  reliableVal?: number
  hasKnockback?: boolean
  knockbackVal?: number
  noBonusDmg?: boolean
  throttled?: boolean
}

export interface ConfiguredDamageLineResult {
  type: string
  isBonus: boolean
  formula: string
  total: number
  rolls: number[]
  keptRolls: number[]
  flatBonus: number
  overkillHeat: number
  rerolls: number
  reliableApplied: boolean
  halvedApplied: boolean
}

export interface ConfiguredDamageRollSummary {
  lines: ConfiguredDamageLineResult[]
  totalDamage: number
  totalOverkillHeat: number
  appliedTags: string[]
}

/**
 * Rola uma lista configurável de danos base e bônus de arma aplicando
 * Crítico, Excesso (Overkill), Confiável, Metade/Atenuado e tags ativas.
 */
export function rollConfiguredWeaponDamage(
  baseDamages: DamageConfigRow[],
  bonusDamages: DamageConfigRow[],
  config: DamageRollConfig = {},
  rng: RngFn = Math.random
): ConfiguredDamageRollSummary {
  const isCrit = Boolean(config.isCrit)
  const overkill = Boolean(config.overkill)
  const isHalved = Boolean(config.halfDamage || config.throttled)
  const reliableMin =
    config.hasReliable && Number.isFinite(Number(config.reliableVal))
      ? Math.max(0, Math.trunc(Number(config.reliableVal)))
      : 0

  const lines: ConfiguredDamageLineResult[] = []

  const processRow = (row: DamageConfigRow, isBonus: boolean) => {
    const formula = row.val.trim()
    if (!formula) return
    const res = rollDamageWithOverkill(formula, { crit: isCrit, overkill }, rng)
    let total = res.total
    let reliableApplied = false
    if (!isBonus && reliableMin > 0 && total < reliableMin) {
      total = reliableMin
      reliableApplied = true
    }
    if (isHalved) {
      total = Math.ceil(total / 2)
    }
    lines.push({
      type: row.type || 'Kinetic',
      isBonus,
      formula: res.formula,
      total,
      rolls: res.rolls,
      keptRolls: res.keptRolls,
      flatBonus: res.flatBonus,
      overkillHeat: res.overkillHeat,
      rerolls: res.rerolls,
      reliableApplied,
      halvedApplied: isHalved,
    })
  }

  for (const bd of baseDamages) {
    processRow(bd, false)
  }

  if (!config.noBonusDmg) {
    for (const bd of bonusDamages) {
      processRow(bd, true)
    }
  }

  const totalDamage = lines.reduce((sum, l) => sum + l.total, 0)
  const totalOverkillHeat = lines.reduce((sum, l) => sum + l.overkillHeat, 0)
  const appliedTags: string[] = []
  if (isCrit) appliedTags.push('CRÍTICO')
  if (config.ap) appliedTags.push('AP')
  if (overkill) appliedTags.push('EXCESSO')
  if (config.paracausal) appliedTags.push('PARACAUSAL')
  if (config.halfDamage) appliedTags.push('METADE')
  if (config.throttled) appliedTags.push('ATENUADO')
  if (config.hasReliable && reliableMin > 0) appliedTags.push(`CONFIÁVEL ${reliableMin}`)
  if (config.hasKnockback && Number(config.knockbackVal) > 0) {
    appliedTags.push(`EMPURRÃO ${Math.trunc(Number(config.knockbackVal))}`)
  }

  return {
    lines,
    totalDamage,
    totalOverkillHeat,
    appliedTags,
  }
}
