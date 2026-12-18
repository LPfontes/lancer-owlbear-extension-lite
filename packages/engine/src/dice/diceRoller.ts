export type RngFn = () => number

export interface D20RollResult {
  rawD20: number
  modifier: number
  accuracy: number
  difficulty: number
  netAccDiff: number
  accDiffDice: number[]
  accDiffValue: number
  total: number
  isCrit: boolean
  formula: string
}

export interface DamageRollResult {
  formula: string
  rolls: number[]
  keptRolls: number[]
  flatBonus: number
  total: number
  isCrit: boolean
}

function rollDie(sides: number, rng: RngFn = Math.random): number {
  return Math.floor(rng() * sides) + 1
}

/**
 * Rola um teste padrão de LANCER: 1d20 + modificador + Precisão/Dificuldade (maior de Nd6).
 */
export function rollLancerD20(
  options: {
    modifier?: number
    accuracy?: number
    difficulty?: number
    critThreshold?: number
  } = {},
  rng: RngFn = Math.random
): D20RollResult {
  const modifier = Math.trunc(options.modifier ?? 0)
  const accuracy = Math.max(0, Math.trunc(options.accuracy ?? 0))
  const difficulty = Math.max(0, Math.trunc(options.difficulty ?? 0))
  const critThreshold = options.critThreshold ?? 20

  const rawD20 = rollDie(20, rng)
  const netAccDiff = accuracy - difficulty
  const count = Math.abs(netAccDiff)
  const accDiffDice: number[] = []
  for (let i = 0; i < count; i++) {
    accDiffDice.push(rollDie(6, rng))
  }
  const highest = accDiffDice.length > 0 ? Math.max(...accDiffDice) : 0
  const accDiffValue = netAccDiff > 0 ? highest : netAccDiff < 0 ? -highest : 0
  const total = rawD20 + modifier + accDiffValue

  const parts = ['1d20']
  if (modifier > 0) parts.push(`+${modifier}`)
  else if (modifier < 0) parts.push(`${modifier}`)
  if (netAccDiff > 0) parts.push(`+${netAccDiff}acc`)
  else if (netAccDiff < 0) parts.push(`${netAccDiff}diff`)

  return {
    rawD20,
    modifier,
    accuracy,
    difficulty,
    netAccDiff,
    accDiffDice,
    accDiffValue,
    total,
    isCrit: total >= critThreshold,
    formula: parts.join(' '),
  }
}

/**
 * Rola uma expressão de dano LANCER (ex: "2d6+3", "1d3", "4").
 * Em acerto crítico (LANCER Core), rola o dobro dos dados e mantém a metade maior.
 */
export function rollDamageExpression(
  expression: string,
  options: { crit?: boolean; overkill?: boolean } = {},
  rng: RngFn = Math.random
): DamageRollResult {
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
    }
  }

  const baseCount = Math.max(1, Number.parseInt(match[1] || '1', 10))
  const sides = Math.max(2, Number.parseInt(match[2], 10))
  const flatBonus = match[3] ? Number.parseInt(match[3], 10) : 0

  const rollCount = isCrit ? baseCount * 2 : baseCount
  const rolls: number[] = []
  for (let i = 0; i < rollCount; i++) {
    let val = rollDie(sides, rng)
    // Regra Overkill: re-rola 1 uma vez (para fins de valor de dado; calor +1 tratado na UI)
    if (overkill && val === 1) {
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
  }
}

export interface StructureCheckOutcome {
  rolls: number[]
  lowest: number
  onesCount: number
  resultKey:
    | 'crushing_hit'
    | 'direct_hit_destroyed'
    | 'direct_hit_stunned'
    | 'direct_hit_hull_save'
    | 'system_trauma'
    | 'glancing_blow'
  title: string
  detail: string
}

/** Tabela oficial de Dano Estrutural (LANCER Core Book). */
export function rollStructureCheck(
  currentStructure: number,
  maxStructure: number,
  rng: RngFn = Math.random
): StructureCheckOutcome {
  const diceCount = Math.max(1, maxStructure - currentStructure)
  const rolls = Array.from({ length: diceCount }, () => rollDie(6, rng))
  const lowest = Math.min(...rolls)
  const onesCount = rolls.filter(r => r === 1).length

  if (onesCount >= 2) {
    return {
      rolls,
      lowest,
      onesCount,
      resultKey: 'crushing_hit',
      title: 'Golpe Esmagador (1 duplo)',
      detail: 'Seu mecha é destruído imediatamente (destroços).',
    }
  }
  if (lowest === 1) {
    if (currentStructure <= 1) {
      return {
        rolls,
        lowest,
        onesCount,
        resultKey: 'direct_hit_destroyed',
        title: 'Acerto Direto (1 Estrutura restante)',
        detail: 'Seu mecha é destruído.',
      }
    }
    if (currentStructure === 2) {
      return {
        rolls,
        lowest,
        onesCount,
        resultKey: 'direct_hit_hull_save',
        title: 'Acerto Direto (2 Estruturas restantes)',
        detail: 'Faça um Teste de Casco; se falhar, o mecha é destruído. Se passar, fica Atordoado até o fim do próximo turno.',
      }
    }
    return {
      rolls,
      lowest,
      onesCount,
      resultKey: 'direct_hit_stunned',
      title: 'Acerto Direto',
      detail: 'Seu mecha fica Atordoado até o final do seu próximo turno.',
    }
  }
  if (lowest <= 4) {
    return {
      rolls,
      lowest,
      onesCount,
      resultKey: 'system_trauma',
      title: 'Trauma de Sistema',
      detail: 'Role 1d6: 1–3 destrói todos os sistemas/armas de um encaixe à sua escolha; 4–6 destrói um sistema à sua escolha.',
    }
  }
  return {
    rolls,
    lowest,
    onesCount,
    resultKey: 'glancing_blow',
    title: 'Golpe de Raspão',
    detail: 'Sistemas de emergência absorvem o impacto: você fica Debilitado até o final do seu próximo turno.',
  }
}

export interface StressCheckOutcome {
  rolls: number[]
  lowest: number
  onesCount: number
  resultKey:
    | 'irreversible_meltdown'
    | 'meltdown_destroyed'
    | 'meltdown_eng_save'
    | 'meltdown_exposed'
    | 'destabilized_power_plant'
    | 'emergency_shunt'
  title: string
  detail: string
}

/** Tabela oficial de Superaquecimento / Estresse de Reator (LANCER Core Book). */
export function rollStressCheck(
  currentStress: number,
  maxStress: number,
  rng: RngFn = Math.random
): StressCheckOutcome {
  const diceCount = Math.max(1, maxStress - currentStress)
  const rolls = Array.from({ length: diceCount }, () => rollDie(6, rng))
  const lowest = Math.min(...rolls)
  const onesCount = rolls.filter(r => r === 1).length

  if (onesCount >= 2) {
    return {
      rolls,
      lowest,
      onesCount,
      resultKey: 'irreversible_meltdown',
      title: 'Colapso Irreversível (1 duplo)',
      detail: 'O reator entra em colapso crítico e explode no final do seu próximo turno.',
    }
  }
  if (lowest === 1) {
    if (currentStress <= 1) {
      return {
        rolls,
        lowest,
        onesCount,
        resultKey: 'meltdown_destroyed',
        title: 'Colapso de Reator (1 Estresse restante)',
        detail: 'O reator entra em colapso imediato e explode em 1d6 turnos (mínimo 1).',
      }
    }
    if (currentStress === 2) {
      return {
        rolls,
        lowest,
        onesCount,
        resultKey: 'meltdown_eng_save',
        title: 'Colapso de Reator (2 Estresses restantes)',
        detail: 'Faça um Teste de Engenharia; em falha, o reator entra em colapso ao fim do próximo turno. Em sucesso, fica Exposto.',
      }
    }
    return {
      rolls,
      lowest,
      onesCount,
      resultKey: 'meltdown_exposed',
      title: 'Sobrecarga de Reator',
      detail: 'Você fica Exposto até realizar a ação Estabilizar.',
    }
  }
  if (lowest <= 4) {
    return {
      rolls,
      lowest,
      onesCount,
      resultKey: 'destabilized_power_plant',
      title: 'Usina Desestabilizada',
      detail: 'Você fica Exposto até realizar a ação Estabilizar.',
    }
  }
  return {
    rolls,
    lowest,
    onesCount,
    resultKey: 'emergency_shunt',
    title: 'Desvio de Emergência',
    detail: 'Sistemas de ventilação seguram o pico: você fica Debilitado até o final do seu próximo turno.',
  }
}
