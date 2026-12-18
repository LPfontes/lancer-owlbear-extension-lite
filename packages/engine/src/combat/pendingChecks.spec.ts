import { describe, it, expect } from 'vitest'
import type { CombatVitalState } from './rules.ts'
import type { StressCheckOutcome, StructureCheckOutcome } from '../dice/diceRoller.ts'
import {
  applyDamageWithRules,
  applyHeatWithRules,
  resolveBurnEndTurn,
  resolveStressRollStep,
  resolveStructureRollStep,
  type DestroyableTargetOption,
} from './pendingChecks.ts'

function makeMechState(overrides: Partial<CombatVitalState> = {}): CombatVitalState {
  return {
    hp: 10,
    maxHp: 10,
    armor: 2,
    overshield: 0,
    burn: 0,
    heat: 0,
    heatcap: 6,
    structure: 4,
    maxStructure: 4,
    stress: 4,
    maxStress: 4,
    repairs: 4,
    maxRepairs: 4,
    ...overrides,
  }
}

function makeNpcState(overrides: Partial<CombatVitalState> = {}): CombatVitalState {
  return {
    hp: 10,
    maxHp: 10,
    armor: 1,
    overshield: 0,
    burn: 0,
    heat: 0,
    heatcap: 6,
    structure: 1,
    maxStructure: 1,
    stress: 1,
    maxStress: 1,
    repairs: 0,
    maxRepairs: 0,
    ...overrides,
  }
}

function makeStructureOutcome(
  resultKey: StructureCheckOutcome['resultKey'],
  rolls: number[] = [1]
): StructureCheckOutcome {
  return {
    rolls,
    lowest: Math.min(...rolls),
    onesCount: rolls.filter((r) => r === 1).length,
    resultKey,
    title: resultKey,
    detail: resultKey,
  }
}

function makeStressOutcome(
  resultKey: StressCheckOutcome['resultKey'],
  rolls: number[] = [1]
): StressCheckOutcome {
  return {
    rolls,
    lowest: Math.min(...rolls),
    onesCount: rolls.filter((r) => r === 1).length,
    resultKey,
    title: resultKey,
    detail: resultKey,
  }
}

describe('pendingChecks — automação de Estrutura, Estresse e Queimadura', () => {
  describe('applyDamageWithRules e applyHeatWithRules', () => {
    it('destrói NPC com maxStructure <= 1 ao chegar em 0 PV sem enfileirar pendingChecks', () => {
      const npc = makeNpcState({ hp: 6, armor: 1, structure: 1, maxStructure: 1 })

      // Dano insuficiente para zerar PV
      const partial = applyDamageWithRules(npc, { amount: 4, type: 'Kinetic' }, { isNpc: true })
      expect(partial.next.hp).toBe(3)
      expect(partial.next.structure).toBe(1)
      expect(partial.destroyed).toBe(false)
      expect(partial.pendingChecks).toEqual([])

      // Dano suficiente para zerar PV (7 - 1 armadura = 6)
      const lethal = applyDamageWithRules(npc, { amount: 7, type: 'Kinetic' }, { isNpc: true })
      expect(lethal.next.hp).toBe(0)
      expect(lethal.next.structure).toBe(0)
      expect(lethal.destroyed).toBe(true)
      expect(lethal.pendingChecks).toEqual([])
    })

    it('trava calor no heatcap e aplica Exposto em NPC com maxStress <= 1 sem enfileirar check de estresse', () => {
      const npc = makeNpcState({ heat: 4, heatcap: 6, stress: 1, maxStress: 1 })

      // Atingir exatamente heatcap não dispara Exposto
      const atCap = applyHeatWithRules(npc, 2, { isNpc: true })
      expect(atCap.next.heat).toBe(6)
      expect(atCap.next.stress).toBe(1)
      expect(atCap.applyExposed).toBe(false)
      expect(atCap.pendingChecks).toEqual([])

      // Exceder heatcap trava heat = heatcap, mantém stress e marca applyExposed
      const overCap = applyHeatWithRules(npc, 5, { isNpc: true })
      expect(overCap.next.heat).toBe(6)
      expect(overCap.next.stress).toBe(1)
      expect(overCap.applyExposed).toBe(true)
      expect(overCap.pendingChecks).toEqual([])
      expect(overCap.meltdownTurns).toBeNull()
    })

    it('enfileira 1 PendingCheck por ponto de Estrutura perdido em ator com maxStructure > 1', () => {
      let seq = 0
      const mech = makeMechState({ hp: 10, maxHp: 10, armor: 0, structure: 4, maxStructure: 4 })

      // 22 de dano em 10 PV → perde 2 Estruturas (4 -> 2), sobra 8 PV
      const res = applyDamageWithRules(
        mech,
        { amount: 22, type: 'Kinetic' },
        { idFactory: () => `s_${++seq}` }
      )
      expect(res.next.structure).toBe(2)
      expect(res.next.hp).toBe(8)
      expect(res.destroyed).toBe(false)
      expect(res.pendingChecks).toEqual([
        { id: 's_1', kind: 'structure' },
        { id: 's_2', kind: 'structure' },
      ])

      // Zerar última estrutura marca destroyed = true
      const last = applyDamageWithRules(
        makeMechState({ hp: 5, maxHp: 10, armor: 0, structure: 1, maxStructure: 4 }),
        { amount: 5, type: 'Kinetic' },
        { idFactory: () => `s_${++seq}` }
      )
      expect(last.next.structure).toBe(0)
      expect(last.next.hp).toBe(0)
      expect(last.destroyed).toBe(true)
      expect(last.pendingChecks).toEqual([{ id: 's_3', kind: 'structure' }])
    })

    it('enfileira 1 PendingCheck por ponto de Estresse perdido e agenda fusão em 1 turno ao chegar a 0 Estresse', () => {
      let seq = 0
      const mech = makeMechState({ heat: 4, heatcap: 6, stress: 4, maxStress: 4 })

      // +9 calor sobre 4 (heatcap 6): 13 -> -6 (stress 3, heat 7) -> -6 (stress 2, heat 1)
      const res = applyHeatWithRules(mech, 9, { idFactory: () => `h_${++seq}` })
      expect(res.next.stress).toBe(2)
      expect(res.next.heat).toBe(1)
      expect(res.meltdownTurns).toBeNull()
      expect(res.pendingChecks).toEqual([
        { id: 'h_1', kind: 'stress' },
        { id: 'h_2', kind: 'stress' },
      ])

      // Último estresse (1 -> 0) dispara meltdownTurns = 1
      const finalStress = applyHeatWithRules(
        makeMechState({ heat: 4, heatcap: 6, stress: 1, maxStress: 4 }),
        4,
        { idFactory: () => `h_${++seq}` }
      )
      expect(finalStress.next.stress).toBe(0)
      expect(finalStress.meltdownTurns).toBe(1)
      expect(finalStress.pendingChecks).toEqual([{ id: 'h_3', kind: 'stress' }])
    })

    it('respeita resistência e paracausal em applyHeatWithRules', () => {
      const mech = makeMechState({ heat: 2, heatcap: 6, stress: 4, maxStress: 4 })

      // 5 calor resistente → ceil(5/2) = 3 → heat = 5, sem estresse
      const resisted = applyHeatWithRules(mech, 5, { resistant: true })
      expect(resisted.next.heat).toBe(5)
      expect(resisted.pendingChecks).toEqual([])

      // 5 calor paracausal ignora resistência → 2 + 5 = 7 > 6 → 1 estresse
      const paracausal = applyHeatWithRules(mech, 5, { resistant: true, paracausal: true })
      expect(paracausal.next.stress).toBe(3)
      expect(paracausal.next.heat).toBe(1)
      expect(paracausal.pendingChecks).toHaveLength(1)
    })
  })

  describe('resolveStructureRollStep', () => {
    const targets: DestroyableTargetOption[] = [
      { id: 'mnt_0', kind: 'mount', label: 'Principal: Rifle de Assalto', weaponKeys: ['0:0'] },
      { id: 'mnt_1', kind: 'mount', label: 'Pesado: Metralhadora Pesada', weaponKeys: ['1:0'] },
      { id: 'sys_0', kind: 'system', label: 'Chicote Ferroso', systemId: 'ms_ferrous_lash' },
    ]

    it('resolve Golpe Esmagador, Acerto Direto (destruído / atordoado) e Golpe de Raspão', () => {
      const crushing = resolveStructureRollStep(makeStructureOutcome('crushing_hit', [1, 1]), 2, targets)
      expect(crushing.complete).toBe(true)
      expect(crushing.effects).toEqual([{ type: 'destroy_mech' }])

      const destroyed = resolveStructureRollStep(makeStructureOutcome('direct_hit_destroyed', [1]), 1, targets)
      expect(destroyed.complete).toBe(true)
      expect(destroyed.effects).toEqual([{ type: 'destroy_mech' }])

      const stunned = resolveStructureRollStep(makeStructureOutcome('direct_hit_stunned', [1]), 3, targets)
      expect(stunned.complete).toBe(true)
      expect(stunned.effects).toEqual([{ type: 'status', label: 'Atordoado', duration: 'end_next_turn' }])

      const glancing = resolveStructureRollStep(makeStructureOutcome('glancing_blow', [5]), 3, targets)
      expect(glancing.complete).toBe(true)
      expect(glancing.effects).toEqual([{ type: 'status', label: 'Impedido', duration: 'end_next_turn' }])
    })

    it('resolve Acerto Direto com 2 Estruturas (Teste de Casco pendente, sucesso e falha)', () => {
      const outcome = makeStructureOutcome('direct_hit_hull_save', [1, 4])

      const pending = resolveStructureRollStep(outcome, 2, targets)
      expect(pending.complete).toBe(false)
      expect(pending.needsHullCheck).toBe(true)
      expect(pending.effects).toEqual([])

      const passed = resolveStructureRollStep(outcome, 2, targets, { hullCheckPassed: true })
      expect(passed.complete).toBe(true)
      expect(passed.effects).toEqual([{ type: 'status', label: 'Atordoado', duration: 'end_next_turn' }])

      const failed = resolveStructureRollStep(outcome, 2, targets, { hullCheckPassed: false })
      expect(failed.complete).toBe(true)
      expect(failed.effects).toEqual([{ type: 'destroy_mech' }])
    })

    it('resolve Trauma de Sistema: 1d6 -> encaixe (1-3) ou sistema (4-6) e escolha do alvo', () => {
      const outcome = makeStructureOutcome('system_trauma', [3])

      // Precisa do dado de trauma
      const step1 = resolveStructureRollStep(outcome, 3, targets)
      expect(step1.complete).toBe(false)
      expect(step1.needsTraumaDie).toBe(true)

      // 1-3 escolhe encaixe
      const stepMount = resolveStructureRollStep(outcome, 3, targets, { traumaDie: 2 })
      expect(stepMount.complete).toBe(false)
      expect(stepMount.needsTargetChoice).toBe('mount')
      expect(stepMount.availableTargets).toHaveLength(2)

      const chosenMount = resolveStructureRollStep(outcome, 3, targets, {
        traumaDie: 2,
        selectedTargetId: 'mnt_1',
      })
      expect(chosenMount.complete).toBe(true)
      expect(chosenMount.effects).toEqual([
        {
          type: 'destroy_mount',
          optionId: 'mnt_1',
          weaponKeys: ['1:0'],
          label: 'Pesado: Metralhadora Pesada',
        },
      ])

      // 4-6 escolhe sistema
      const stepSystem = resolveStructureRollStep(outcome, 3, targets, { traumaDie: 5 })
      expect(stepSystem.complete).toBe(false)
      expect(stepSystem.needsTargetChoice).toBe('system')
      expect(stepSystem.availableTargets).toHaveLength(1)

      const chosenSystem = resolveStructureRollStep(outcome, 3, targets, {
        traumaDie: 5,
        selectedTargetId: 'sys_0',
      })
      expect(chosenSystem.complete).toBe(true)
      expect(chosenSystem.effects).toEqual([
        {
          type: 'destroy_system',
          optionId: 'sys_0',
          systemId: 'ms_ferrous_lash',
          label: 'Chicote Ferroso',
        },
      ])
    })

    it('faz fallback entre encaixe/sistema e para Acerto Direto quando não há alvos destrutíveis', () => {
      const outcome = makeStructureOutcome('system_trauma', [4])
      const onlySystems = targets.filter((t) => t.kind === 'system')
      const onlyMounts = targets.filter((t) => t.kind === 'mount')

      // Rolou 1 (mount), só tem system → fallback para system
      const fallbackSys = resolveStructureRollStep(outcome, 3, onlySystems, { traumaDie: 1 })
      expect(fallbackSys.complete).toBe(false)
      expect(fallbackSys.needsTargetChoice).toBe('system')
      expect(fallbackSys.availableTargets).toEqual(onlySystems)

      // Rolou 6 (system), só tem mount → fallback para mount
      const fallbackMount = resolveStructureRollStep(outcome, 3, onlyMounts, { traumaDie: 6 })
      expect(fallbackMount.complete).toBe(false)
      expect(fallbackMount.needsTargetChoice).toBe('mount')
      expect(fallbackMount.availableTargets).toEqual(onlyMounts)

      // Sem alvos em nenhum → Acerto Direto por Estrutura restante
      const noTargets3 = resolveStructureRollStep(outcome, 3, [])
      expect(noTargets3.complete).toBe(true)
      expect(noTargets3.fallbackToDirectHit).toBe(true)
      expect(noTargets3.effects).toEqual([{ type: 'status', label: 'Atordoado', duration: 'end_next_turn' }])

      const noTargets2 = resolveStructureRollStep(outcome, 2, [])
      expect(noTargets2.complete).toBe(false)
      expect(noTargets2.needsHullCheck).toBe(true)
      expect(noTargets2.fallbackToDirectHit).toBe(true)

      const noTargets2Fail = resolveStructureRollStep(outcome, 2, [], { hullCheckPassed: false })
      expect(noTargets2Fail.complete).toBe(true)
      expect(noTargets2Fail.effects).toEqual([{ type: 'destroy_mech' }])

      const noTargets1 = resolveStructureRollStep(outcome, 1, [])
      expect(noTargets1.complete).toBe(true)
      expect(noTargets1.effects).toEqual([{ type: 'destroy_mech' }])
    })
  })

  describe('resolveStressRollStep', () => {
    it('resolve Colapso Irreversível e Fusão (1 Estresse restante) em 1 turno', () => {
      const irrev = resolveStressRollStep(makeStressOutcome('irreversible_meltdown', [1, 1]), 2)
      expect(irrev.complete).toBe(true)
      expect(irrev.effects).toEqual([{ type: 'reactor_meltdown', turns: 1 }])

      const lastStress = resolveStressRollStep(makeStressOutcome('meltdown_destroyed', [1]), 1)
      expect(lastStress.complete).toBe(true)
      expect(lastStress.effects).toEqual([{ type: 'reactor_meltdown', turns: 1 }])
    })

    it('resolve Fusão com 2 Estresses (Teste de Engenharia -> Exposto ou 1d6 turnos)', () => {
      const outcome = makeStressOutcome('meltdown_eng_save', [1, 5])

      const pending = resolveStressRollStep(outcome, 2)
      expect(pending.complete).toBe(false)
      expect(pending.needsEngCheck).toBe(true)

      const passed = resolveStressRollStep(outcome, 2, { engCheckPassed: true })
      expect(passed.complete).toBe(true)
      expect(passed.effects).toEqual([{ type: 'status', label: 'Exposto', duration: 'until_cleared' }])

      const failedNeedDie = resolveStressRollStep(outcome, 2, { engCheckPassed: false })
      expect(failedNeedDie.complete).toBe(false)
      expect(failedNeedDie.needsMeltdownDie).toBe(true)

      const failedWithDie = resolveStressRollStep(outcome, 2, {
        engCheckPassed: false,
        meltdownDie: 4,
      })
      expect(failedWithDie.complete).toBe(true)
      expect(failedWithDie.effects).toEqual([{ type: 'reactor_meltdown', turns: 4 }])
    })

    it('resolve Sobrecarga, Usina Desestabilizada e Desvio de Emergência', () => {
      const exposed1 = resolveStressRollStep(makeStressOutcome('meltdown_exposed', [1]), 3)
      expect(exposed1.complete).toBe(true)
      expect(exposed1.effects).toEqual([{ type: 'status', label: 'Exposto', duration: 'until_cleared' }])

      const exposed2 = resolveStressRollStep(makeStressOutcome('destabilized_power_plant', [3]), 3)
      expect(exposed2.complete).toBe(true)
      expect(exposed2.effects).toEqual([{ type: 'status', label: 'Exposto', duration: 'until_cleared' }])

      const shunt = resolveStressRollStep(makeStressOutcome('emergency_shunt', [6]), 3)
      expect(shunt.complete).toBe(true)
      expect(shunt.effects).toEqual([{ type: 'status', label: 'Impedido', duration: 'end_next_turn' }])
    })
  })

  describe('resolveBurnEndTurn', () => {
    it('zera burn sem dano ao passar no teste de Engenharia', () => {
      const mech = makeMechState({ hp: 8, burn: 5, armor: 2, overshield: 2 })
      const res = resolveBurnEndTurn(mech, true)
      expect(res.passed).toBe(true)
      expect(res.damageApplied).toBe(0)
      expect(res.next.burn).toBe(0)
      expect(res.next.hp).toBe(8)
      expect(res.next.overshield).toBe(2)
      expect(res.pendingChecks).toEqual([])
      expect(res.destroyed).toBe(false)
    })

    it('mantém burn e aplica dano irredutível (absorvido por overshield, ignora armadura) ao falhar', () => {
      const mech = makeMechState({ hp: 10, maxHp: 10, armor: 3, overshield: 2, burn: 6 })
      const res = resolveBurnEndTurn(mech, false)
      expect(res.passed).toBe(false)
      expect(res.damageApplied).toBe(6)
      // 6 dano irredutível: ignora armor 3, overshield absorve 2, sobra 4 no PV (10 -> 6), burn mantido em 6
      expect(res.next.overshield).toBe(0)
      expect(res.next.hp).toBe(6)
      expect(res.next.burn).toBe(6)
      expect(res.pendingChecks).toEqual([])
      expect(res.destroyed).toBe(false)
    })

    it('pode causar perda de Estrutura e enfileirar PendingCheck ao falhar em Queimadura', () => {
      let seq = 0
      const mech = makeMechState({ hp: 4, maxHp: 10, armor: 4, overshield: 1, burn: 6, structure: 4, maxStructure: 4 })
      const res = resolveBurnEndTurn(mech, false, { idFactory: () => `b_${++seq}` })
      // 6 dano: overshield absorve 1 -> 5 dano -> zera 4 PV -> perde 1 Estrutura, restaura 10 PV e desconta 1 -> 9 PV
      expect(res.next.structure).toBe(3)
      expect(res.next.hp).toBe(9)
      expect(res.next.burn).toBe(6)
      expect(res.pendingChecks).toEqual([{ id: 'b_1', kind: 'structure' }])
      expect(res.destroyed).toBe(false)
    })

    it('destrói NPC com maxStructure = 1 ao falhar em Queimadura letal sem enfileirar check', () => {
      const npc = makeNpcState({ hp: 4, armor: 3, burn: 4, structure: 1, maxStructure: 1 })
      const res = resolveBurnEndTurn(npc, false, { isNpc: true })
      expect(res.next.hp).toBe(0)
      expect(res.next.structure).toBe(0)
      expect(res.next.burn).toBe(4)
      expect(res.destroyed).toBe(true)
      expect(res.pendingChecks).toEqual([])
    })
  })
})
