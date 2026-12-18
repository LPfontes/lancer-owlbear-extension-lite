import { describe, expect, it } from 'vitest'
import { createFreshTurnEconomy } from './rules.ts'
import {
  activateOverchargeInEconomy,
  applyBraceInEconomy,
  applyPrepareInEconomy,
  applyStabilizeEffects,
  canFireWeaponWithTags,
  canTakeEconomyAction,
  clearBraceInEconomy,
  createTurnEconomyForNextTurn,
  inspectWeaponTags,
  isActionDuplicateBlocked,
  isProtocolWindowOpen,
  normalizeTurnEconomy,
  releasePrepareInEconomy,
  rollConfiguredWeaponDamage,
  rollDamageWithOverkill,
  spendEconomyAction,
  calcLimitedMaxUses,
  isInDangerZone,
  isDestroyableEquipment,
  rollBatchRecharge,
} from './actionEconomy.ts'

function seqRng(values: number[]): () => number {
  let idx = 0
  return () => {
    const v = values[idx] ?? values[values.length - 1] ?? 0.5
    idx++
    return v
  }
}

describe('normalizeTurnEconomy', () => {
  it('preenche defaults seguros para entrada nula ou indefinida', () => {
    const eco = normalizeTurnEconomy(null)
    expect(eco).toEqual({
      moveUsed: false,
      fullUsed: false,
      quickRemaining: 2,
      reactionUsed: false,
      protocolUsed: false,
      overchargeUsed: false,
      overchargeStep: 0,
      braced: false,
      quickSlots: [false, false],
      inOvercharge: false,
      usedActionsThisTurn: [],
      reactionsUsedThisRound: [],
      prepared: false,
      disengaged: false,
      ejected: false,
    })
  })

  it('deriva quickSlots corretamente de registros legados (IndexedDB antigo)', () => {
    const freshLegacy = createFreshTurnEconomy(2)
    expect(normalizeTurnEconomy(freshLegacy).quickSlots).toEqual([false, false])
    expect(normalizeTurnEconomy(freshLegacy).overchargeStep).toBe(2)

    const oneQuickSpent = { ...freshLegacy, quickRemaining: 1 }
    expect(normalizeTurnEconomy(oneQuickSpent).quickSlots).toEqual([true, false])

    const fullSpent = { ...freshLegacy, fullUsed: true, quickRemaining: 0 }
    expect(normalizeTurnEconomy(fullSpent).quickSlots).toEqual([true, true])

    const bracedLegacy = { ...freshLegacy, braced: true, fullUsed: true, quickRemaining: 1 }
    expect(normalizeTurnEconomy(bracedLegacy).quickSlots).toEqual([false, true])
  })

  it('clona arrays de ações/reações preservando imutabilidade', () => {
    const used = ['skirmish']
    const reactions = ['overwatch']
    const norm = normalizeTurnEconomy({
      usedActionsThisTurn: used,
      reactionsUsedThisRound: reactions,
    })
    used.push('boost')
    reactions.push('brace')
    expect(norm.usedActionsThisTurn).toEqual(['skirmish'])
    expect(norm.reactionsUsedThisRound).toEqual(['overwatch'])
  })
})

describe('createTurnEconomyForNextTurn', () => {
  it('cria turno fresco preservando overchargeStep e ejected', () => {
    const prev = normalizeTurnEconomy({
      moveUsed: true,
      fullUsed: true,
      quickRemaining: 0,
      quickSlots: [true, true],
      protocolUsed: true,
      overchargeUsed: true,
      overchargeStep: 2,
      inOvercharge: true,
      usedActionsThisTurn: ['skirmish', 'boost'],
      reactionsUsedThisRound: ['overwatch'],
      prepared: true,
      disengaged: true,
      ejected: true,
    })

    const next = createTurnEconomyForNextTurn(prev)
    expect(next).toEqual({
      moveUsed: false,
      protocolUsed: false,
      fullUsed: false,
      quickRemaining: 2,
      quickSlots: [false, false],
      reactionUsed: false,
      overchargeUsed: false,
      overchargeStep: 2,
      braced: false,
      inOvercharge: false,
      usedActionsThisTurn: [],
      reactionsUsedThisRound: [],
      prepared: false,
      disengaged: false,
      ejected: true,
    })
  })

  it('aplica penalidade completa de Suportar (isBracedTurn = true)', () => {
    const prev = normalizeTurnEconomy({ overchargeStep: 1, ejected: false })
    const bracedTurn = createTurnEconomyForNextTurn(prev, { isBracedTurn: true })

    expect(bracedTurn).toEqual({
      moveUsed: true,
      protocolUsed: true,
      fullUsed: true,
      quickRemaining: 1,
      quickSlots: [false, true],
      reactionUsed: true,
      overchargeUsed: true,
      overchargeStep: 1,
      braced: true,
      inOvercharge: false,
      usedActionsThisTurn: [],
      reactionsUsedThisRound: [],
      prepared: false,
      disengaged: false,
      ejected: false,
    })

    // Permite 1 ação rápida, bloqueia o resto
    expect(canTakeEconomyAction(bracedTurn, 'skirmish', 'quick').allowed).toBe(true)
    expect(canTakeEconomyAction(bracedTurn, 'barrage', 'full').allowed).toBe(false)
    expect(canTakeEconomyAction(bracedTurn, 'proto', 'protocol').allowed).toBe(false)
    expect(canTakeEconomyAction(bracedTurn, 'overcharge', 'overcharge').allowed).toBe(false)
    expect(canTakeEconomyAction(bracedTurn, 'overwatch', 'reaction').allowed).toBe(false)
    expect(canTakeEconomyAction(bracedTurn, 'free_act', 'free').allowed).toBe(false)

    // Após gastar a única ação rápida, não pode fazer outra
    const afterQuick = spendEconomyAction(bracedTurn, 'skirmish', 'quick')
    expect(afterQuick.quickRemaining).toBe(0)
    expect(afterQuick.quickSlots).toEqual([true, true])
    expect(canTakeEconomyAction(afterQuick, 'boost', 'quick').allowed).toBe(false)
  })
})

describe('Janela de Protocolo, Duplicatas, Sobrecarga e Preparar', () => {
  it('abre e fecha corretamente a janela de Protocolo', () => {
    const fresh = normalizeTurnEconomy()
    expect(isProtocolWindowOpen(fresh)).toBe(true)
    expect(canTakeEconomyAction(fresh, 'act_proto', 'protocol').allowed).toBe(true)

    const moved = { ...fresh, moveUsed: true }
    expect(isProtocolWindowOpen(moved)).toBe(false)
    expect(canTakeEconomyAction(moved, 'act_proto', 'protocol')).toEqual({
      allowed: false,
      reason: 'Protocolo só pode ser usado no início do turno antes de mover ou agir',
    })

    const afterQuick = spendEconomyAction(fresh, 'skirmish', 'quick')
    expect(isProtocolWindowOpen(afterQuick)).toBe(false)

    const afterProto = spendEconomyAction(fresh, 'act_proto', 'protocol')
    expect(afterProto.protocolUsed).toBe(true)
    expect(afterProto.usedActionsThisTurn).toContain('act_proto')
    expect(isProtocolWindowOpen(afterProto)).toBe(false)
  })

  it('bloqueia ação duplicada no mesmo turno, exceto free, reaction e Sobrecarga', () => {
    const fresh = normalizeTurnEconomy()
    const afterSkirmish = spendEconomyAction(fresh, 'skirmish', 'quick')

    expect(afterSkirmish.quickRemaining).toBe(1)
    expect(afterSkirmish.quickSlots).toEqual([true, false])
    expect(afterSkirmish.fullUsed).toBe(false)
    expect(isActionDuplicateBlocked(afterSkirmish, 'skirmish', 'quick')).toBe(true)
    expect(isActionDuplicateBlocked(afterSkirmish, 'skirmish', 'free')).toBe(false)
    expect(isActionDuplicateBlocked(afterSkirmish, 'skirmish', 'reaction')).toBe(false)

    const blockedCheck = canTakeEconomyAction(afterSkirmish, 'skirmish', 'quick')
    expect(blockedCheck.allowed).toBe(false)
    expect(blockedCheck.reason).toBe('Ação já usada neste turno (use Sobrecarga para repetir)')

    // Outra ação rápida diferente é permitida
    expect(canTakeEconomyAction(afterSkirmish, 'boost', 'quick').allowed).toBe(true)

    // Ativar Sobrecarga permite repetir skirmish SEM gastar o segundo slot rápido!
    const overcharged = activateOverchargeInEconomy(afterSkirmish)
    expect(overcharged.overchargeStep).toBe(1)
    expect(overcharged.overchargeUsed).toBe(true)
    expect(overcharged.inOvercharge).toBe(true)
    expect(canTakeEconomyAction(overcharged, 'overcharge', 'overcharge')).toEqual({
      allowed: false,
      reason: 'Sobrecarga já usada neste turno',
    })
    expect(isActionDuplicateBlocked(overcharged, 'skirmish', 'quick')).toBe(false)
    expect(canTakeEconomyAction(overcharged, 'skirmish', 'quick').allowed).toBe(true)

    const afterOverchargeSkirmish = spendEconomyAction(overcharged, 'skirmish', 'quick')
    expect(afterOverchargeSkirmish.inOvercharge).toBe(false)
    expect(afterOverchargeSkirmish.quickRemaining).toBe(1)
    expect(afterOverchargeSkirmish.quickSlots).toEqual([true, false])
    expect(afterOverchargeSkirmish.protocolUsed).toBe(true)

    // Agora ainda pode usar a 2ª ação rápida normal (diferente)
    const afterBoost = spendEconomyAction(afterOverchargeSkirmish, 'boost', 'quick')
    expect(afterBoost.quickRemaining).toBe(0)
    expect(afterBoost.quickSlots).toEqual([true, true])
    expect(afterBoost.fullUsed).toBe(true)
  })

  it('aplica restrições de Suportar (Brace) imediatamente na economia atual', () => {
    const fresh = normalizeTurnEconomy()
    const bracedFresh = applyBraceInEconomy(fresh)
    expect(bracedFresh.braced).toBe(true)
    expect(bracedFresh.moveUsed).toBe(true)
    expect(bracedFresh.protocolUsed).toBe(true)
    expect(bracedFresh.fullUsed).toBe(true)
    expect(bracedFresh.overchargeUsed).toBe(true)
    expect(bracedFresh.inOvercharge).toBe(false)
    expect(bracedFresh.reactionUsed).toBe(true)
    expect(bracedFresh.quickRemaining).toBe(1)
    expect(bracedFresh.quickSlots).toEqual([false, true])
    expect(bracedFresh.reactionsUsedThisRound).toContain('act_brace')
    expect(canTakeEconomyAction(bracedFresh, 'skirmish', 'quick').allowed).toBe(true)
    expect(canTakeEconomyAction(bracedFresh, 'barrage', 'full').allowed).toBe(false)
    expect(canTakeEconomyAction(bracedFresh, 'overcharge', 'overcharge').allowed).toBe(false)

    // Se 1 rápida já foi gasta, mantém o slot restante disponível
    const afterOneQuick = spendEconomyAction(fresh, 'boost', 'quick')
    const bracedAfterOne = applyBraceInEconomy(afterOneQuick)
    expect(bracedAfterOne.quickRemaining).toBe(1)
    expect(bracedAfterOne.quickSlots).toEqual([true, false])

    // Se ambas as rápidas já foram gastas, mantém 0 rápidas
    const afterTwoQuicks = spendEconomyAction(afterOneQuick, 'scan', 'quick')
    const bracedEmpty = applyBraceInEconomy(afterTwoQuicks)
    expect(bracedEmpty.quickRemaining).toBe(0)
    expect(bracedEmpty.quickSlots).toEqual([true, true])

    // Remover Suportar restaura a economia
    const unbraced = clearBraceInEconomy(bracedFresh)
    expect(unbraced.braced).toBe(false)
    expect(unbraced.moveUsed).toBe(false)
    expect(unbraced.fullUsed).toBe(false)
    expect(unbraced.quickRemaining).toBe(2)
  })

  it('limita overchargeStep ao máximo de 3', () => {
    let eco = normalizeTurnEconomy({ overchargeStep: 2 })
    eco = activateOverchargeInEconomy(eco)
    expect(eco.overchargeStep).toBe(3)
    eco = activateOverchargeInEconomy({ ...eco, overchargeUsed: false, inOvercharge: false })
    expect(eco.overchargeStep).toBe(3)
  })

  it('consome ação completa e bloqueia ações adicionais', () => {
    const fresh = normalizeTurnEconomy()
    const afterFull = spendEconomyAction(fresh, 'barrage', 'full')
    expect(afterFull.fullUsed).toBe(true)
    expect(afterFull.quickRemaining).toBe(0)
    expect(afterFull.quickSlots).toEqual([true, true])
    expect(afterFull.protocolUsed).toBe(true)
    expect(afterFull.inOvercharge).toBe(false)
    expect(canTakeEconomyAction(afterFull, 'boost', 'quick').allowed).toBe(false)
    expect(canTakeEconomyAction(afterFull, 'stabilize', 'full').allowed).toBe(false)
  })

  it('controla reações por turno e reações repetidas na mesma rodada', () => {
    const fresh = normalizeTurnEconomy()
    expect(canTakeEconomyAction(fresh, 'overwatch', 'reaction').allowed).toBe(true)

    const afterOverwatch = spendEconomyAction(fresh, 'overwatch', 'reaction')
    expect(afterOverwatch.reactionUsed).toBe(true)
    expect(afterOverwatch.reactionsUsedThisRound).toContain('overwatch')
    expect(canTakeEconomyAction(afterOverwatch, 'brace', 'reaction').allowed).toBe(false)

    // Novo turno de outro ator libera reactionUsed, mas overwatch continua usada na rodada
    const otherActorTurn = { ...afterOverwatch, reactionUsed: false }
    expect(canTakeEconomyAction(otherActorTurn, 'overwatch', 'reaction').allowed).toBe(false)
    expect(canTakeEconomyAction(otherActorTurn, 'brace', 'reaction').allowed).toBe(true)
  })

  it('trava e libera Ação Preparada (Prepare)', () => {
    const fresh = normalizeTurnEconomy()
    const prepared = applyPrepareInEconomy(fresh)

    expect(prepared.prepared).toBe(true)
    expect(prepared.moveUsed).toBe(true)
    expect(prepared.fullUsed).toBe(true)
    expect(prepared.quickRemaining).toBe(0)
    expect(prepared.quickSlots).toEqual([true, true])
    expect(prepared.reactionUsed).toBe(true)
    expect(prepared.protocolUsed).toBe(true)
    expect(prepared.inOvercharge).toBe(false)

    expect(canTakeEconomyAction(prepared, 'skirmish', 'quick')).toEqual({
      allowed: false,
      reason: 'Ação Preparada ativa: libere ou dispare antes de agir',
    })
    expect(canTakeEconomyAction(prepared, 'overwatch', 'reaction').allowed).toBe(false)
    expect(canTakeEconomyAction(prepared, 'drop_free', 'free').allowed).toBe(true)

    const released = releasePrepareInEconomy(prepared)
    expect(released.prepared).toBe(false)
    expect(released.reactionUsed).toBe(false)
    expect(canTakeEconomyAction(released, 'overwatch', 'reaction').allowed).toBe(true)
  })
})

describe('applyStabilizeEffects', () => {
  it('Grupo 1 cool zera calor e remove Exposto/Exposed; Grupo 2 reload recarrega armas', () => {
    const input = {
      hp: 8,
      maxHp: 14,
      heat: 6,
      burn: 3,
      repairs: 4,
      conditions: ['Exposto', 'Debilitado', 'Exposed'],
      weaponStates: {
        w1: { loaded: false, destroyed: false },
        w2: { loaded: false, destroyed: true },
      },
    }

    const res = applyStabilizeEffects(input, 'cool', 'reload')
    expect(res.heat).toBe(0)
    expect(res.hp).toBe(8)
    expect(res.repairs).toBe(4)
    expect(res.burn).toBe(3)
    expect(res.conditions).toEqual(['Debilitado'])
    expect(res.weaponStates).toEqual({
      w1: { loaded: true, destroyed: false },
      w2: { loaded: true, destroyed: true },
    })
    expect(res.reloadedAll).toBe(true)
    expect(res.summary).toContain('Calor zerado')
    expect(res.summary).toContain('Armas recarregadas')
    // Imutabilidade
    expect(input.weaponStates.w1.loaded).toBe(false)
    expect(input.conditions).toHaveLength(3)
  })

  it('Grupo 1 heal gasta 1 reparo e restaura PV ao máximo; Grupo 2 clear_burn zera queimadura', () => {
    const res = applyStabilizeEffects(
      {
        hp: 3,
        maxHp: 12,
        heat: 4,
        burn: 5,
        repairs: 2,
        conditions: ['Debilitado'],
        weaponStates: {},
      },
      'heal',
      'clear_burn'
    )

    expect(res.hp).toBe(12)
    expect(res.repairs).toBe(1)
    expect(res.heat).toBe(4)
    expect(res.burn).toBe(0)
    expect(res.reloadedAll).toBe(false)
  })

  it('Grupo 1 heal não cura quando repairs === 0', () => {
    const res = applyStabilizeEffects(
      {
        hp: 3,
        maxHp: 12,
        heat: 2,
        burn: 0,
        repairs: 0,
        conditions: [],
        weaponStates: {},
      },
      'heal',
      'none'
    )

    expect(res.hp).toBe(3)
    expect(res.repairs).toBe(0)
  })

  it('Grupo 2 clear_self remove condição escolhida e clear_ally registra resumo', () => {
    const resSelf = applyStabilizeEffects(
      {
        hp: 10,
        maxHp: 10,
        heat: 2,
        burn: 0,
        repairs: 3,
        conditions: ['Interferido', 'Desacelerado'],
        weaponStates: {},
      },
      'cool',
      'clear_self',
      'Interferido'
    )
    expect(resSelf.conditions).toEqual(['Desacelerado'])
    expect(resSelf.summary).toContain('Interferido')

    const resAlly = applyStabilizeEffects(
      {
        hp: 10,
        maxHp: 10,
        heat: 2,
        burn: 0,
        repairs: 3,
        conditions: ['Interferido'],
        weaponStates: {},
      },
      'cool',
      'clear_ally'
    )
    expect(resAlly.conditions).toEqual(['Interferido'])
    expect(resAlly.summary).toContain('Condição removida de aliado adjacente')
  })
})

describe('inspectWeaponTags e canFireWeaponWithTags', () => {
  it('reconhece tags por ID tg_* e por nomes EN/PT-BR extraindo valores numéricos', () => {
    const summaryEn = inspectWeaponTags(
      [
        { id: 'tg_loading', name: 'Loading' },
        { id: 'tg_overkill', name: 'Overkill' },
        { id: 'tg_heat_self', name: 'Heat {VAL} (Self)', val: 2 },
        { id: 'tg_ordnance', name: 'Ordnance' },
        { id: 'tg_reliable', name: 'Reliable {VAL}', val: '3' },
        { id: 'tg_smart', name: 'Smart' },
        { id: 'tg_ap', name: 'Armor-Piercing (AP)' },
        { id: 'tg_accurate', name: 'Accurate' },
      ],
      'Superheavy'
    )

    expect(summaryEn).toMatchObject({
      loading: true,
      overkill: true,
      heatSelf: 2,
      ordnance: true,
      superheavy: true,
      reliable: 3,
      smart: true,
      ap: true,
      accurate: 1,
      inaccurate: 0,
      limited: 0,
      recharge: 0,
      dangerZone: false,
      indestructible: false,
      mod: false,
    })

    const summaryPt = inspectWeaponTags(
      [
        { id: '', name: 'Carregamento' },
        { id: '', name: 'Excesso' },
        { id: '', name: 'Calor 4 (Próprio)' },
        { id: '', name: 'Artilharia' },
        { id: '', name: 'Confiável 2' },
        { id: '', name: 'Inteligente' },
        { id: '', name: 'Perfurante' },
        { id: '', name: 'Imprecisa' },
      ],
      'Superpesada'
    )

    expect(summaryPt).toMatchObject({
      loading: true,
      overkill: true,
      heatSelf: 4,
      ordnance: true,
      superheavy: true,
      reliable: 2,
      smart: true,
      ap: true,
      accurate: 0,
      inaccurate: 1,
    })
  })

  it('valida disparos com Destroyed, Loading, Superheavy e Ordnance', () => {
    const fresh = normalizeTurnEconomy()

    // Destruída
    expect(
      canFireWeaponWithTags(inspectWeaponTags([]), {
        loaded: true,
        destroyed: true,
        mode: 'skirmish',
        economy: fresh,
      })
    ).toEqual({ allowed: false, reason: 'Arma destruída' })

    // Loading descarregada vs carregada
    const loadingTags = inspectWeaponTags([{ id: 'tg_loading', name: 'Carregamento' }])
    expect(
      canFireWeaponWithTags(loadingTags, {
        loaded: false,
        destroyed: false,
        mode: 'skirmish',
        economy: fresh,
      })
    ).toEqual({ allowed: false, reason: 'Descarregada (recarregue com Estabilizar)' })
    expect(
      canFireWeaponWithTags(loadingTags, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: fresh,
      }).allowed
    ).toBe(true)

    // Superheavy: bloqueia Skirmish/Overwatch, permite Barrage
    const superheavyTags = inspectWeaponTags([], 'Superheavy')
    expect(
      canFireWeaponWithTags(superheavyTags, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: fresh,
      })
    ).toEqual({ allowed: false, reason: 'Arma Superpesada só pode disparar em Barragem' })
    expect(
      canFireWeaponWithTags(superheavyTags, {
        loaded: true,
        destroyed: false,
        mode: 'overwatch',
        economy: fresh,
      }).allowed
    ).toBe(false)
    expect(
      canFireWeaponWithTags(superheavyTags, {
        loaded: true,
        destroyed: false,
        mode: 'barrage',
        economy: fresh,
      }).allowed
    ).toBe(true)

    // Ordnance: bloqueia Overwatch; permite início do turno ou Overcharge antes de mover/agir; bloqueia após mover ou agir
    const ordnanceTags = inspectWeaponTags([{ id: 'tg_ordnance', name: 'Artilharia' }])
    expect(
      canFireWeaponWithTags(ordnanceTags, {
        loaded: true,
        destroyed: false,
        mode: 'overwatch',
        economy: fresh,
      })
    ).toEqual({
      allowed: false,
      reason: 'Artilharia (Ordnance) não pode ser usada em Retaliar',
    })
    expect(
      canFireWeaponWithTags(ordnanceTags, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: fresh,
      }).allowed
    ).toBe(true)

    // Overcharge antes de mover/agir ainda permite Ordnance
    const overchargedBeforeAction = activateOverchargeInEconomy(fresh)
    expect(
      canFireWeaponWithTags(ordnanceTags, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: overchargedBeforeAction,
      }).allowed
    ).toBe(true)

    // Após gastar a ação de Overcharge (mesmo com 2 quicks restantes), Ordnance bloqueia
    const afterOverchargeAction = spendEconomyAction(overchargedBeforeAction, 'boost', 'quick')
    expect(
      canFireWeaponWithTags(ordnanceTags, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: afterOverchargeAction,
      })
    ).toEqual({
      allowed: false,
      reason: 'Artilharia (Ordnance) só pode disparar antes de mover ou agir',
    })

    // Após mover, Ordnance bloqueia
    expect(
      canFireWeaponWithTags(ordnanceTags, {
        loaded: true,
        destroyed: false,
        mode: 'barrage',
        economy: { ...fresh, moveUsed: true },
      }).allowed
    ).toBe(false)
  })
})

describe('rollDamageWithOverkill', () => {
  it('rola dano fixo sem dados', () => {
    const res = rollDamageWithOverkill('4', { overkill: true, crit: true })
    expect(res).toEqual({
      formula: '4',
      rolls: [],
      keptRolls: [],
      flatBonus: 4,
      total: 4,
      isCrit: true,
      overkillHeat: 0,
      rerolls: 0,
    })
  })

  it('não re-rola 1s quando overkill está desativado', () => {
    const res = rollDamageWithOverkill('2d6+1', { overkill: false }, seqRng([0.0, 0.5]))
    expect(res.rolls).toEqual([1, 4])
    expect(res.keptRolls).toEqual([1, 4])
    expect(res.total).toBe(6)
    expect(res.overkillHeat).toBe(0)
    expect(res.rerolls).toBe(0)
  })

  it('re-rola 1s em cadeia acumulando overkillHeat (inclusive em d3)', () => {
    // d6: 0.0 -> 1 (reroll #1), 0.05 -> 1 (reroll #2), 0.7 -> 5
    const resD6 = rollDamageWithOverkill('1d6+2', { overkill: true }, seqRng([0.0, 0.05, 0.7]))
    expect(resD6.rolls).toEqual([5])
    expect(resD6.keptRolls).toEqual([5])
    expect(resD6.flatBonus).toBe(2)
    expect(resD6.total).toBe(7)
    expect(resD6.overkillHeat).toBe(2)
    expect(resD6.rerolls).toBe(2)

    // d3: 0.1 -> 1 (reroll #1), 0.8 -> 3
    const resD3 = rollDamageWithOverkill('1d3', { overkill: true }, seqRng([0.1, 0.8]))
    expect(resD3.rolls).toEqual([3])
    expect(resD3.total).toBe(3)
    expect(resD3.overkillHeat).toBe(1)
    expect(resD3.rerolls).toBe(1)
  })

  it('combina crítico (dobro de dados mantendo metade maior) com overkill', () => {
    // 1d6+1 crit -> 2 dados: dado 1 tira 1 -> re-rola 6; dado 2 tira 2
    const res = rollDamageWithOverkill(
      '1d6+1',
      { crit: true, overkill: true },
      seqRng([0.0, 0.9, 0.2])
    )
    expect(res.isCrit).toBe(true)
    expect(res.rolls).toEqual([6, 2])
    expect(res.keptRolls).toEqual([6])
    expect(res.total).toBe(7)
    expect(res.overkillHeat).toBe(1)
    expect(res.rerolls).toBe(1)
  })

  it('respeita a guarda de segurança de 20 re-rolagens por dado contra RNG travado em 1', () => {
    const res = rollDamageWithOverkill('1d6', { overkill: true }, () => 0)
    expect(res.rolls).toEqual([1])
    expect(res.overkillHeat).toBe(20)
    expect(res.rerolls).toBe(20)
    expect(res.total).toBe(1)
  })
})

describe('rollConfiguredWeaponDamage', () => {
  it('aplica Confiável, Bônus, Overkill, Metade e noBonusDmg corretamente', () => {
    // 1d6 rola 1 (0.0 -> overkill +1 calor -> rerola 2 (0.2)) + Confiável 4 => 4, depois metade => ceil(4/2) = 2
    const halfWithReliable = rollConfiguredWeaponDamage(
      [{ type: 'Kinetic', val: '1d6' }],
      [{ type: 'Energy', val: '1d6' }],
      {
        overkill: true,
        hasReliable: true,
        reliableVal: 4,
        halfDamage: true,
        ap: true,
      },
      seqRng([0.0, 0.2, 0.8])
    )
    expect(halfWithReliable.lines[0].reliableApplied).toBe(true)
    expect(halfWithReliable.lines[0].total).toBe(2)
    expect(halfWithReliable.lines[0].overkillHeat).toBe(1)
    expect(halfWithReliable.lines[1].isBonus).toBe(true)
    expect(halfWithReliable.lines[1].total).toBe(3) // 5 halved ceil = 3
    expect(halfWithReliable.totalDamage).toBe(5)
    expect(halfWithReliable.totalOverkillHeat).toBe(1)
    expect(halfWithReliable.appliedTags).toContain('AP')
    expect(halfWithReliable.appliedTags).toContain('CONFIÁVEL 4')

    const noBonus = rollConfiguredWeaponDamage(
      [{ type: 'Kinetic', val: '3' }],
      [{ type: 'Bonus', val: '2d6' }],
      { noBonusDmg: true }
    )
    expect(noBonus.lines).toHaveLength(1)
    expect(noBonus.totalDamage).toBe(3)
  })
})

describe('automações de tags: Limitado, Zona de Perigo, Destruição e Recarga em lote', () => {
  it('calcula cargas máximas de Limitado (+floor(ENG/2)) e bloqueia arma sem cargas ou fora de Danger Zone', () => {
    expect(calcLimitedMaxUses(2, 0)).toBe(2)
    expect(calcLimitedMaxUses(2, 3)).toBe(3)
    expect(calcLimitedMaxUses(2, 4)).toBe(4)

    expect(isInDangerZone(3, 6)).toBe(true)
    expect(isInDangerZone(2, 6)).toBe(false)
    expect(isInDangerZone(3, 5)).toBe(true)

    const limitedTag = inspectWeaponTags([{ id: 'tg_limited', name: 'Limitado 2', val: 2 }])
    expect(limitedTag.limited).toBe(2)
    expect(
      canFireWeaponWithTags(limitedTag, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: createFreshTurnEconomy(),
        usesRemaining: 0,
      })
    ).toMatchObject({ allowed: false })

    const dzTag = inspectWeaponTags([{ id: 'tg_danger_zone', name: 'Zona de Perigo' }])
    expect(dzTag.dangerZone).toBe(true)
    expect(
      canFireWeaponWithTags(dzTag, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: createFreshTurnEconomy(),
        inDangerZone: false,
      })
    ).toMatchObject({ allowed: false })
    expect(
      canFireWeaponWithTags(dzTag, {
        loaded: true,
        destroyed: false,
        mode: 'skirmish',
        economy: createFreshTurnEconomy(),
        inDangerZone: true,
      })
    ).toEqual({ allowed: true })
  })

  it('filtra alvos destruíveis excluindo Indestrutível, Mod e Limitado esgotado', () => {
    expect(isDestroyableEquipment({ destroyed: false, tags: [{ id: 'tg_indestructible', name: 'Indestrutível' }] })).toBe(false)
    expect(isDestroyableEquipment({ destroyed: false, tags: [{ id: 'tg_mod', name: 'Mod' }] })).toBe(false)
    expect(
      isDestroyableEquipment({
        destroyed: false,
        tags: [{ id: 'tg_limited', name: 'Limitado 2', val: 2 }],
        usesRemaining: 0,
      })
    ).toBe(false)
    expect(
      isDestroyableEquipment({
        destroyed: false,
        tags: [{ id: 'tg_limited', name: 'Limitado 2', val: 2 }],
        usesRemaining: 1,
      })
    ).toBe(true)
  })

  it('rola uma única recarga 1d6 em lote e recarrega todos os itens <= roll', () => {
    const res = rollBatchRecharge(
      [
        { key: 'f1', name: 'Canhão 4+', threshold: 4, charged: false },
        { key: 'f2', name: 'Raio 5+', threshold: 5, charged: false },
        { key: 'f3', name: 'Super 6+', threshold: 6, charged: false },
        { key: 'f4', name: 'Já pronto', threshold: 4, charged: true },
      ],
      () => 0.7
    )
    expect(res.roll).toBe(5)
    expect(res.checkedCount).toBe(3)
    expect(res.rechargedKeys).toEqual(['f1', 'f2'])
  })
})
