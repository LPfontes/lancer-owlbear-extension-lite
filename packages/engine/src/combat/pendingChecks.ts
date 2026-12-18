import {
  previewCombatDamage,
  type CombatVitalState,
  type DamageInput,
  type DamagePreview,
} from './rules.ts'
import type { StressCheckOutcome, StructureCheckOutcome } from '../dice/diceRoller.ts'

export type PendingCheckKind = 'structure' | 'stress'

export interface PendingCheck {
  id: string
  kind: PendingCheckKind
}

export interface ReactorMeltdownState {
  turnsRemaining: number
  source: 'stress' | 'self_destruct'
}

export interface DestroyableTargetOption {
  id: string
  kind: 'mount' | 'system'
  label: string
  weaponKeys?: string[]
  systemId?: string
}

export type PendingResolutionEffect =
  | { type: 'status'; label: string; duration?: 'end_next_turn' | 'until_cleared' }
  | { type: 'destroy_mech' }
  | { type: 'reactor_meltdown'; turns: number }
  | { type: 'destroy_mount'; optionId: string; weaponKeys: string[]; label: string }
  | { type: 'destroy_system'; optionId: string; systemId: string; label: string }

export interface DamageResolutionOptions {
  isNpc?: boolean
  idFactory?: () => string
}

export interface DamageResolutionResult {
  preview: DamagePreview
  next: CombatVitalState
  pendingChecks: PendingCheck[]
  destroyed: boolean
  applyExposed: boolean
  meltdownTurns: number | null
}

export interface StructureResolutionChoices {
  traumaDie?: number
  selectedTargetId?: string
  hullCheckPassed?: boolean
}

export interface StructureResolutionStepResult {
  complete: boolean
  effects: PendingResolutionEffect[]
  summary: string
  needsHullCheck?: boolean
  needsTraumaDie?: boolean
  needsTargetChoice?: 'mount' | 'system'
  availableTargets?: DestroyableTargetOption[]
  traumaDie?: number
  fallbackToDirectHit?: boolean
}

export interface StressResolutionChoices {
  engCheckPassed?: boolean
  meltdownDie?: number
}

export interface StressResolutionStepResult {
  complete: boolean
  effects: PendingResolutionEffect[]
  summary: string
  needsEngCheck?: boolean
  needsMeltdownDie?: boolean
}

export interface BurnEndTurnResult {
  passed: boolean
  damageApplied: number
  next: CombatVitalState
  pendingChecks: PendingCheck[]
  destroyed: boolean
  summary: string
}

let fallbackCheckSeq = 0

function createPendingCheckId(idFactory?: () => string): string {
  if (idFactory) return idFactory()
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  fallbackCheckSeq += 1
  return `chk_${Date.now()}_${fallbackCheckSeq}`
}

function enqueueChecks(
  kind: PendingCheckKind,
  count: number,
  idFactory?: () => string
): PendingCheck[] {
  const list: PendingCheck[] = []
  for (let i = 0; i < count; i++) {
    list.push({ id: createPendingCheckId(idFactory), kind })
  }
  return list
}

/**
 * Aplica dano ou calor respeitando regras oficiais de LANCER para Estrutura,
 * Estresse de Reator e diferenciação entre atores com 1 vs múltiplos pontos.
 */
export function applyDamageWithRules(
  state: CombatVitalState,
  input: DamageInput,
  options?: DamageResolutionOptions
): DamageResolutionResult {
  const rawPreview = previewCombatDamage(state, input)
  const next: CombatVitalState = { ...rawPreview.next }
  const preview: DamagePreview = { ...rawPreview, next }

  if (preview.effectiveAmount === 0) {
    return {
      preview,
      next,
      pendingChecks: [],
      destroyed: false,
      applyExposed: false,
      meltdownTurns: null,
    }
  }

  // Regra de Calor / Estresse
  if (input.type === 'Heat') {
    const isSingleStressActor = state.maxStress <= 1
    if (isSingleStressActor) {
      const exceededCap = state.heatcap > 0 && state.heat + preview.heatAdded > state.heatcap
      if (exceededCap) {
        next.heat = state.heatcap
        next.stress = state.stress
        preview.stressLost = 0
        return {
          preview,
          next,
          pendingChecks: [],
          destroyed: false,
          applyExposed: true,
          meltdownTurns: null,
        }
      }
      return {
        preview,
        next,
        pendingChecks: [],
        destroyed: false,
        applyExposed: false,
        meltdownTurns: null,
      }
    }

    const pendingChecks = enqueueChecks('stress', preview.stressLost, options?.idFactory)
    const meltdownTurns = preview.stressLost > 0 && next.stress === 0 ? 1 : null
    return {
      preview,
      next,
      pendingChecks,
      destroyed: false,
      applyExposed: false,
      meltdownTurns,
    }
  }

  // Regra de Dano em PV / Estrutura
  const isSingleStructureActor = state.maxStructure <= 1
  if (isSingleStructureActor) {
    const reachedZeroHp = next.hp <= 0 && (preview.hpDamage > 0 || state.hp === 0)
    if (reachedZeroHp) {
      next.hp = 0
      next.structure = 0
      return {
        preview,
        next,
        pendingChecks: [],
        destroyed: true,
        applyExposed: false,
        meltdownTurns: null,
      }
    }
    return {
      preview,
      next,
      pendingChecks: [],
      destroyed: false,
      applyExposed: false,
      meltdownTurns: null,
    }
  }

  const pendingChecks = enqueueChecks('structure', preview.structureLost, options?.idFactory)
  const destroyed = next.structure === 0 && (preview.structureLost > 0 || preview.hpDamage > 0)
  return {
    preview,
    next,
    pendingChecks,
    destroyed,
    applyExposed: false,
    meltdownTurns: null,
  }
}

/**
 * Aplica calor respeitando regras de Estresse/Exposto (Sobrecarga, Overkill, Calor Próprio).
 */
export function applyHeatWithRules(
  state: CombatVitalState,
  heatAmount: number,
  options?: {
    isNpc?: boolean
    resistant?: boolean
    paracausal?: boolean
    idFactory?: () => string
  }
): DamageResolutionResult {
  return applyDamageWithRules(
    state,
    {
      amount: heatAmount,
      type: 'Heat',
      resistant: options?.resistant,
      paracausal: options?.paracausal,
    },
    { isNpc: options?.isNpc, idFactory: options?.idFactory }
  )
}

function resolveDirectHitByStructure(
  currentStructure: number,
  hullCheckPassed?: boolean,
  options?: { fallbackToDirectHit?: boolean; traumaDie?: number }
): StructureResolutionStepResult {
  const prefix = options?.fallbackToDirectHit
    ? 'Trauma de Sistema sem alvos válidos → '
    : ''

  if (currentStructure <= 1) {
    return {
      complete: true,
      effects: [{ type: 'destroy_mech' }],
      summary: `${prefix}Acerto Direto (≤1 Estrutura restante): mecha destruído.`,
      fallbackToDirectHit: options?.fallbackToDirectHit,
      traumaDie: options?.traumaDie,
    }
  }

  if (currentStructure === 2) {
    if (hullCheckPassed === undefined) {
      return {
        complete: false,
        needsHullCheck: true,
        effects: [],
        summary: `${prefix}Acerto Direto (2 Estruturas restantes): realize um Teste de Casco (CD 10).`,
        fallbackToDirectHit: options?.fallbackToDirectHit,
        traumaDie: options?.traumaDie,
      }
    }
    if (hullCheckPassed) {
      return {
        complete: true,
        effects: [{ type: 'status', label: 'Atordoado', duration: 'end_next_turn' }],
        summary: `${prefix}Sucesso no Teste de Casco: mecha fica Atordoado até o final do próximo turno.`,
        fallbackToDirectHit: options?.fallbackToDirectHit,
        traumaDie: options?.traumaDie,
      }
    }
    return {
      complete: true,
      effects: [{ type: 'destroy_mech' }],
      summary: `${prefix}Falha no Teste de Casco: mecha destruído.`,
      fallbackToDirectHit: options?.fallbackToDirectHit,
      traumaDie: options?.traumaDie,
    }
  }

  return {
    complete: true,
    effects: [{ type: 'status', label: 'Atordoado', duration: 'end_next_turn' }],
    summary: `${prefix}Acerto Direto: mecha fica Atordoado até o final do próximo turno.`,
    fallbackToDirectHit: options?.fallbackToDirectHit,
    traumaDie: options?.traumaDie,
  }
}

/**
 * Resolve interativamente um resultado da Tabela de Dano Estrutural (LANCER Core).
 */
export function resolveStructureRollStep(
  outcome: StructureCheckOutcome,
  currentStructure: number,
  targets: DestroyableTargetOption[],
  choices?: StructureResolutionChoices
): StructureResolutionStepResult {
  switch (outcome.resultKey) {
    case 'crushing_hit':
      return {
        complete: true,
        effects: [{ type: 'destroy_mech' }],
        summary: 'Golpe Esmagador (1 duplo): mecha destruído imediatamente.',
      }

    case 'direct_hit_destroyed':
      return {
        complete: true,
        effects: [{ type: 'destroy_mech' }],
        summary: 'Acerto Direto (≤1 Estrutura restante): mecha destruído.',
      }

    case 'direct_hit_stunned':
      return {
        complete: true,
        effects: [{ type: 'status', label: 'Atordoado', duration: 'end_next_turn' }],
        summary: 'Acerto Direto: mecha fica Atordoado até o final do próximo turno.',
      }

    case 'direct_hit_hull_save':
      return resolveDirectHitByStructure(2, choices?.hullCheckPassed)

    case 'glancing_blow':
      return {
        complete: true,
        effects: [{ type: 'status', label: 'Impedido', duration: 'end_next_turn' }],
        summary: 'Golpe de Raspão: mecha fica Impedido até o final do próximo turno.',
      }

    case 'system_trauma': {
      const mounts = targets.filter((t) => t.kind === 'mount')
      const systems = targets.filter((t) => t.kind === 'system')

      // Nenhum alvo destrutível em encaixes nem sistemas -> fallback para Acerto Direto
      if (mounts.length === 0 && systems.length === 0) {
        return resolveDirectHitByStructure(currentStructure, choices?.hullCheckPassed, {
          fallbackToDirectHit: true,
          traumaDie: choices?.traumaDie,
        })
      }

      const die = choices?.traumaDie
      if (die === undefined || !Number.isInteger(die) || die < 1 || die > 6) {
        return {
          complete: false,
          needsTraumaDie: true,
          effects: [],
          summary: 'Trauma de Sistema: role 1d6 (1–3 destrói um encaixe; 4–6 destrói um sistema).',
        }
      }

      const rolledKind: 'mount' | 'system' = die <= 3 ? 'mount' : 'system'
      const targetKind: 'mount' | 'system' =
        rolledKind === 'mount'
          ? mounts.length > 0
            ? 'mount'
            : 'system'
          : systems.length > 0
            ? 'system'
            : 'mount'

      const availableTargets = targetKind === 'mount' ? mounts : systems
      const selected = choices?.selectedTargetId
        ? availableTargets.find((t) => t.id === choices.selectedTargetId)
        : undefined

      if (!selected) {
        const targetLabel = targetKind === 'mount' ? 'um encaixe' : 'um sistema'
        const fallbackNote =
          targetKind !== rolledKind
            ? ` (sem opções de ${rolledKind === 'mount' ? 'encaixe' : 'sistema'}, redirecionado)`
            : ''
        return {
          complete: false,
          needsTargetChoice: targetKind,
          availableTargets,
          traumaDie: die,
          effects: [],
          summary: `Trauma de Sistema (1d6 = ${die}): escolha ${targetLabel} para destruir${fallbackNote}.`,
        }
      }

      if (selected.kind === 'mount') {
        return {
          complete: true,
          traumaDie: die,
          availableTargets,
          effects: [
            {
              type: 'destroy_mount',
              optionId: selected.id,
              weaponKeys: selected.weaponKeys ?? [],
              label: selected.label,
            },
          ],
          summary: `Trauma de Sistema (1d6 = ${die}): encaixe destruído — ${selected.label}.`,
        }
      }

      return {
        complete: true,
        traumaDie: die,
        availableTargets,
        effects: [
          {
            type: 'destroy_system',
            optionId: selected.id,
            systemId: selected.systemId ?? selected.id,
            label: selected.label,
          },
        ],
        summary: `Trauma de Sistema (1d6 = ${die}): sistema destruído — ${selected.label}.`,
      }
    }
  }
}

/**
 * Resolve interativamente um resultado da Tabela de Superaquecimento / Estresse (LANCER Core).
 */
export function resolveStressRollStep(
  outcome: StressCheckOutcome,
  _currentStress: number,
  choices?: StressResolutionChoices
): StressResolutionStepResult {
  switch (outcome.resultKey) {
    case 'irreversible_meltdown':
      return {
        complete: true,
        effects: [{ type: 'reactor_meltdown', turns: 1 }],
        summary: 'Colapso Irreversível (1 duplo): Fusão do Reator ao final do próximo turno.',
      }

    case 'meltdown_destroyed':
      return {
        complete: true,
        effects: [{ type: 'reactor_meltdown', turns: 1 }],
        summary: 'Fusão do Reator (1 Estresse restante): Fusão do Reator ao final do próximo turno.',
      }

    case 'meltdown_eng_save': {
      if (choices?.engCheckPassed === undefined) {
        return {
          complete: false,
          needsEngCheck: true,
          effects: [],
          summary: 'Fusão do Reator (2 Estresses restantes): realize um Teste de Engenharia (CD 10).',
        }
      }

      if (choices.engCheckPassed) {
        return {
          complete: true,
          effects: [{ type: 'status', label: 'Exposto', duration: 'until_cleared' }],
          summary: 'Sucesso no Teste de Engenharia: mecha fica Exposto até Estabilizar.',
        }
      }

      const die = choices.meltdownDie
      if (die === undefined || !Number.isInteger(die) || die < 1 || die > 6) {
        return {
          complete: false,
          needsMeltdownDie: true,
          effects: [],
          summary:
            'Falha no Teste de Engenharia: role 1d6 para definir em quantos turnos ocorre a Fusão do Reator.',
        }
      }

      return {
        complete: true,
        effects: [{ type: 'reactor_meltdown', turns: die }],
        summary: `Falha no Teste de Engenharia: Fusão do Reator em ${die} ${die === 1 ? 'turno' : 'turnos'}.`,
      }
    }

    case 'meltdown_exposed':
      return {
        complete: true,
        effects: [{ type: 'status', label: 'Exposto', duration: 'until_cleared' }],
        summary: 'Sobrecarga de Reator: mecha fica Exposto até Estabilizar.',
      }

    case 'destabilized_power_plant':
      return {
        complete: true,
        effects: [{ type: 'status', label: 'Exposto', duration: 'until_cleared' }],
        summary: 'Usina Desestabilizada: mecha fica Exposto até Estabilizar.',
      }

    case 'emergency_shunt':
      return {
        complete: true,
        effects: [{ type: 'status', label: 'Impedido', duration: 'end_next_turn' }],
        summary: 'Desvio de Emergência: mecha fica Impedido até o final do próximo turno.',
      }
  }
}

/**
 * Resolve o Teste de Queimadura ao final do turno (Engenharia CD 10).
 * - Sucesso: zera burn sem causar dano.
 * - Falha: mantém burn e aplica dano irredutível (absorvido por Overshield antes de PV,
 *   ignorando Armadura/Resistência e podendo causar perda de Estrutura).
 */
export function resolveBurnEndTurn(
  state: CombatVitalState,
  passed: boolean,
  options?: DamageResolutionOptions
): BurnEndTurnResult {
  const burnValue = Math.max(0, Math.trunc(state.burn))
  if (burnValue === 0) {
    return {
      passed,
      damageApplied: 0,
      next: { ...state, burn: 0 },
      pendingChecks: [],
      destroyed: false,
      summary: 'Nenhuma Queimadura ativa ao final do turno.',
    }
  }

  if (passed) {
    return {
      passed: true,
      damageApplied: 0,
      next: { ...state, burn: 0 },
      pendingChecks: [],
      destroyed: false,
      summary: `Sucesso no Teste de Queimadura: ${burnValue} QMD removida.`,
    }
  }

  // Dano irredutível: ignora Armadura, Resistência e Exposto; Overshield absorve antes de PV;
  // não re-empilha burn (mantém state.burn inalterado).
  const resolved = applyDamageWithRules(
    state,
    {
      amount: burnValue,
      type: 'Variable',
      ap: true,
      paracausal: true,
      resistant: false,
      exposed: false,
    },
    options
  )

  return {
    passed: false,
    damageApplied: burnValue,
    next: { ...resolved.next, burn: burnValue },
    pendingChecks: resolved.pendingChecks,
    destroyed: resolved.destroyed,
    summary: `Falha no Teste de Queimadura: sofreu ${burnValue} de dano irredutível (${burnValue} QMD mantida).`,
  }
}
