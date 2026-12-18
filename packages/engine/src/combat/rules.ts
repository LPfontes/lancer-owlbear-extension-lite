export type DamageType = 'Kinetic' | 'Explosive' | 'Energy' | 'Burn' | 'Heat' | 'Variable'

export interface CombatVitalState {
  hp: number
  maxHp: number
  armor: number
  overshield: number
  burn: number
  heat: number
  heatcap: number
  structure: number
  maxStructure: number
  stress: number
  maxStress: number
  repairs: number
  maxRepairs: number
}

export interface DamageInput {
  amount: number
  type: DamageType
  ap?: boolean
  paracausal?: boolean
  resistant?: boolean
  exposed?: boolean
  shredded?: boolean
}

export interface DamagePreview {
  effectiveAmount: number
  armorAbsorbed: number
  overshieldAbsorbed: number
  hpDamage: number
  heatAdded: number
  burnAdded: number
  structureLost: number
  stressLost: number
  next: CombatVitalState
}

export const OVERCHARGE_COSTS = ['1', '1d3', '1d6', '1d6+4'] as const

export interface TurnActionEconomy {
  moveUsed: boolean
  fullUsed: boolean
  quickRemaining: number
  reactionUsed: boolean
  protocolUsed: boolean
  overchargeUsed: boolean
  overchargeStep: number // 0..3
  braced: boolean
}

export function createFreshTurnEconomy(overchargeStep = 0): TurnActionEconomy {
  return {
    moveUsed: false,
    fullUsed: false,
    quickRemaining: 2,
    reactionUsed: false,
    protocolUsed: false,
    overchargeUsed: false,
    overchargeStep: Math.max(0, Math.min(3, overchargeStep)),
    braced: false,
  }
}

export function previewCombatDamage(
  state: CombatVitalState,
  input: DamageInput
): DamagePreview {
  const next: CombatVitalState = { ...state }
  const raw = Math.max(0, Math.trunc(input.amount))
  if (raw === 0) {
    return {
      effectiveAmount: 0,
      armorAbsorbed: 0,
      overshieldAbsorbed: 0,
      hpDamage: 0,
      heatAdded: 0,
      burnAdded: 0,
      structureLost: 0,
      stressLost: 0,
      next,
    }
  }

  // Calor entra na trilha de Calor/Estresse (não reduz PV)
  if (input.type === 'Heat') {
    let effectiveHeat = raw
    if (input.resistant && !input.paracausal) {
      effectiveHeat = Math.ceil(effectiveHeat / 2)
    }
    let totalHeat = next.heat + effectiveHeat
    let stressLost = 0
    if (next.heatcap > 0) {
      while (totalHeat > next.heatcap && next.stress > 0) {
        stressLost++
        next.stress = Math.max(0, next.stress - 1)
        totalHeat -= next.heatcap
      }
      if (next.stress === 0) {
        totalHeat = Math.min(totalHeat, next.heatcap)
      }
    }
    next.heat = Math.max(0, totalHeat)
    return {
      effectiveAmount: effectiveHeat,
      armorAbsorbed: 0,
      overshieldAbsorbed: 0,
      hpDamage: 0,
      heatAdded: effectiveHeat,
      burnAdded: 0,
      structureLost: 0,
      stressLost,
      next,
    }
  }

  let dmg = raw

  // Exposto dobra dano cinético, explosivo e energético antes de armadura/resistência
  if (
    input.exposed &&
    (input.type === 'Kinetic' || input.type === 'Explosive' || input.type === 'Energy')
  ) {
    dmg *= 2
  }

  // Armadura (ignorada por AP, Queimadura, Paracausal ou Retalhado/Shredded)
  const ignoresArmor = Boolean(input.ap || input.paracausal || input.shredded || input.type === 'Burn')
  const armorAbsorbed = ignoresArmor ? 0 : Math.min(next.armor, dmg)
  dmg = Math.max(0, dmg - armorAbsorbed)

  // Resistência (metade arredondada para cima; ignorada por Paracausal ou Shredded)
  if (input.resistant && !input.paracausal && !input.shredded) {
    dmg = Math.ceil(dmg / 2)
  }

  // Sobreescudo absorve dano normal (também absorve Burn inicial segundo ERRATA LANCER,
  // mas Queimadura continua empilhando burn se restar dano ou sempre empilha o valor efetivo)
  const overshieldAbsorbed = Math.min(next.overshield, dmg)
  next.overshield = Math.max(0, next.overshield - overshieldAbsorbed)
  const hpDamage = Math.max(0, dmg - overshieldAbsorbed)

  const burnAdded = input.type === 'Burn' ? dmg : 0
  if (burnAdded > 0) {
    next.burn += burnAdded
  }

  let remainingDamage = hpDamage
  let structureLost = 0
  while (remainingDamage > 0 && (next.hp > 0 || next.structure > 0)) {
    if (remainingDamage < next.hp) {
      next.hp -= remainingDamage
      remainingDamage = 0
    } else {
      remainingDamage -= next.hp
      next.hp = 0
      if (next.structure > 1) {
        structureLost++
        next.structure -= 1
        next.hp = next.maxHp
      } else {
        structureLost += next.structure > 0 ? 1 : 0
        next.structure = 0
        remainingDamage = 0
      }
    }
  }

  return {
    effectiveAmount: dmg,
    armorAbsorbed,
    overshieldAbsorbed,
    hpDamage,
    heatAdded: 0,
    burnAdded,
    structureLost,
    stressLost: 0,
    next,
  }
}

export const LANCER_CONDITIONS = [
  { id: 'dangerzone', label: 'Zona de Perigo', kind: 'status' },
  { id: 'engaged', label: 'Engajado', kind: 'status' },
  { id: 'exposed', label: 'Exposto', kind: 'status' },
  { id: 'hidden', label: 'Oculto', kind: 'status' },
  { id: 'invisible', label: 'Invisível', kind: 'status' },
  { id: 'prone', label: 'Caído', kind: 'status' },
  { id: 'shut_down', label: 'Desligado', kind: 'status' },
  { id: 'immobilized', label: 'Imobilizado', kind: 'condition' },
  { id: 'impaired', label: 'Debilitado', kind: 'condition' },
  { id: 'jammed', label: 'Interferido', kind: 'condition' },
  { id: 'lockon', label: 'Travado em Mira', kind: 'condition' },
  { id: 'shredded', label: 'Retalhado', kind: 'condition' },
  { id: 'slowed', label: 'Desacelerado', kind: 'condition' },
  { id: 'stunned', label: 'Atordoado', kind: 'condition' },
] as const
