import { describe, it, expect } from 'vitest'
import {
  CANONICAL_STATUS_LABELS,
  activateBrace,
  addConditionLabel,
  advanceBraceOnEndTurn,
  applyBootUpConditions,
  applyDisengageConditions,
  applyEjectConditions,
  applyShutDownConditions,
  canonicalizeStatusId,
  consumeBraceResistance,
  createIdleBraceState,
  dropHiddenCondition,
  evaluateStatusEffects,
  expandEffectiveStatuses,
  removeConditionByCanonical,
  type CanonicalStatusId,
  type CombatActionKey,
  type RollKind,
} from './statusRules.ts'

describe('statusRules', () => {
  describe('canonicalizeStatusId', () => {
    it('reconhece todos os rótulos PT-BR oficiais do StatusConditionsGrid', () => {
      const expected: Array<[string, CanonicalStatusId]> = [
        ['Engajado', 'engaged'],
        ['Exposto', 'exposed'],
        ['Escondido', 'hidden'],
        ['Invisível', 'invisible'],
        ['Prostrado', 'prone'],
        ['Desligado', 'shutdown'],
        ['Intangível', 'intangible'],
        ['Imobilizado', 'immobilized'],
        ['Impedido', 'impaired'],
        ['Bloqueado', 'jammed'],
        ['Travado em Mira', 'lockon'],
        ['Dilacerado', 'shredded'],
        ['Lento', 'slowed'],
        ['Atordoado', 'stunned'],
        ['Fora de Combate', 'downandout'],
      ]

      for (const [label, canonical] of expected) {
        expect(canonicalizeStatusId(label)).toBe(canonical)
        expect(CANONICAL_STATUS_LABELS[canonical]).toBe(label)
      }
    })

    it('reconhece aliases legados PT-BR e IDs em inglês com variações de caixa, acento e separador', () => {
      expect(canonicalizeStatusId('Oculto')).toBe('hidden')
      expect(canonicalizeStatusId('Caído')).toBe('prone')
      expect(canonicalizeStatusId('caido')).toBe('prone')
      expect(canonicalizeStatusId('Debilitado')).toBe('impaired')
      expect(canonicalizeStatusId('Interferido')).toBe('jammed')
      expect(canonicalizeStatusId('Congestionado')).toBe('jammed')
      expect(canonicalizeStatusId('Retalhado')).toBe('shredded')
      expect(canonicalizeStatusId('Estraçalhado')).toBe('shredded')
      expect(canonicalizeStatusId('Desacelerado')).toBe('slowed')
      expect(canonicalizeStatusId('Trava de Mira')).toBe('lockon')
      expect(canonicalizeStatusId('Mira Travada')).toBe('lockon')
      expect(canonicalizeStatusId('invisivel')).toBe('invisible')
      expect(canonicalizeStatusId('intangivel')).toBe('intangible')

      expect(canonicalizeStatusId('shut-down')).toBe('shutdown')
      expect(canonicalizeStatusId('shut_down')).toBe('shutdown')
      expect(canonicalizeStatusId('SHUT DOWN')).toBe('shutdown')
      expect(canonicalizeStatusId('slow')).toBe('slowed')
      expect(canonicalizeStatusId('lock_on')).toBe('lockon')
      expect(canonicalizeStatusId('lock-on')).toBe('lockon')
      expect(canonicalizeStatusId('  Lock   On ')).toBe('lockon')
      expect(canonicalizeStatusId('down-and-out')).toBe('downandout')
      expect(canonicalizeStatusId('down_and_out')).toBe('downandout')
      expect(canonicalizeStatusId('DOWN AND OUT')).toBe('downandout')
    })

    it('retorna null para status personalizados ou vazios', () => {
      expect(canonicalizeStatusId('')).toBeNull()
      expect(canonicalizeStatusId('   ')).toBeNull()
      expect(canonicalizeStatusId('Voando')).toBeNull()
      expect(canonicalizeStatusId('custom:Escudo Energético')).toBeNull()
      expect(canonicalizeStatusId('Zona de Perigo')).toBeNull()
    })
  })

  describe('expandEffectiveStatuses', () => {
    it('expande implicações oficiais de LANCER (shutdown/downandout -> stunned, prone -> slowed)', () => {
      const fromShutdown = expandEffectiveStatuses(['Desligado'])
      expect(fromShutdown.has('shutdown')).toBe(true)
      expect(fromShutdown.has('stunned')).toBe(true)

      const fromProne = expandEffectiveStatuses(['Prostrado'])
      expect(fromProne.has('prone')).toBe(true)
      expect(fromProne.has('slowed')).toBe(true)

      const fromDownAndOut = expandEffectiveStatuses(['Fora de Combate'])
      expect(fromDownAndOut.has('downandout')).toBe(true)
      expect(fromDownAndOut.has('stunned')).toBe(true)
    })

    it('ignora entradas customizadas e deduplica aliases', () => {
      const set = expandEffectiveStatuses(['Oculto', 'Escondido', 'custom:Marca', 'Caído'])
      expect([...set].sort()).toEqual(['hidden', 'prone', 'slowed'])
    })
  })

  describe('ciclo de vida do Suportar (Brace)', () => {
    it('percorre o ciclo completo: idle -> activate (efeito imediato) -> consumeResistance -> endTurn', () => {
      const idle = createIdleBraceState()
      expect(idle).toEqual({
        active: false,
        penaltyPending: false,
        penaltyActive: false,
        resistanceActive: false,
      })

      const activated = activateBrace()
      expect(activated).toEqual({
        active: true,
        penaltyPending: false,
        penaltyActive: true,
        resistanceActive: true,
      })

      // Após aplicar dano do ataque disparador, resistência temporária é consumida
      const afterHit = consumeBraceResistance(activated)
      expect(afterHit).toEqual({
        active: true,
        penaltyPending: false,
        penaltyActive: true,
        resistanceActive: false,
      })

      // Fim de turno: encerra o Suportar imediatamente após o turno penalizado
      const finished = advanceBraceOnEndTurn(afterHit)
      expect(finished).toEqual(idle)
    })

    it('trata null, undefined e estado idle com segurança', () => {
      expect(consumeBraceResistance(null)).toEqual(createIdleBraceState())
      expect(consumeBraceResistance(undefined)).toEqual(createIdleBraceState())
      expect(advanceBraceOnEndTurn(null)).toEqual(createIdleBraceState())
      expect(advanceBraceOnEndTurn(undefined)).toEqual(createIdleBraceState())
      expect(advanceBraceOnEndTurn(createIdleBraceState())).toEqual(createIdleBraceState())
    })
  })

  describe('evaluateStatusEffects — permissões de ações (canPerform)', () => {
    it('Fora de Combate (downandout) bloqueia todas as ações', () => {
      const ev = evaluateStatusEffects(['Fora de Combate'])
      const actions: CombatActionKey[] = [
        'move',
        'quick',
        'full',
        'boot_up',
        'dismount',
        'eject',
        'mount',
        'reaction',
        'free',
      ]
      for (const action of actions) {
        const res = ev.canPerform(action)
        expect(res.allowed).toBe(false)
        expect(res.reason).toBe('Fora de Combate')
      }
    })

    it('Desligado (shutdown) permite apenas boot_up, dismount e eject', () => {
      const ev = evaluateStatusEffects(['Desligado'])
      expect(ev.has('stunned')).toBe(true)

      expect(ev.canPerform('boot_up').allowed).toBe(true)
      expect(ev.canPerform('dismount').allowed).toBe(true)
      expect(ev.canPerform('eject').allowed).toBe(true)

      for (const blocked of ['mount', 'move', 'skirmish', 'overcharge', 'reaction', 'free'] as CombatActionKey[]) {
        const res = ev.canPerform(blocked)
        expect(res.allowed).toBe(false)
        expect(res.reason).toBe('Desligado: use Ligar (Ação Completa)')
      }
    })

    it('Atordoado (stunned) permite apenas mount, dismount, eject e boot_up', () => {
      const ev = evaluateStatusEffects(['Atordoado'])

      for (const allowed of ['mount', 'dismount', 'eject', 'boot_up'] as CombatActionKey[]) {
        expect(ev.canPerform(allowed).allowed).toBe(true)
      }

      for (const blocked of [
        'move',
        'boost',
        'quick',
        'full',
        'overcharge',
        'reaction',
        'free',
        'protocol',
        'skirmish',
        'brace',
        'overwatch',
      ] as CombatActionKey[]) {
        const res = ev.canPerform(blocked)
        expect(res.allowed).toBe(false)
        expect(res.reason).toBe('Atordoado: sem ações, movimento ou sobrecarga')
      }
    })

    it('Bloqueado (jammed) permite apenas move, boost, improvised_attack, grapple, ram e stand_up', () => {
      const ev = evaluateStatusEffects(['Bloqueado'])

      for (const allowed of [
        'move',
        'boost',
        'improvised_attack',
        'grapple',
        'ram',
        'stand_up',
      ] as CombatActionKey[]) {
        expect(ev.canPerform(allowed).allowed).toBe(true)
      }

      for (const blocked of [
        'skirmish',
        'barrage',
        'invade',
        'scan',
        'quick_tech',
        'full_tech',
        'lockon',
        'bolster',
        'reaction',
        'brace',
        'overwatch',
      ] as CombatActionKey[]) {
        const res = ev.canPerform(blocked)
        expect(res.allowed).toBe(false)
        expect(res.reason).toContain('Bloqueado')
      }
    })

    it('estado legado penaltyPending bloqueia apenas reações e é promovido no fim do turno', () => {
      const legacyPending = {
        active: true,
        penaltyPending: true,
        penaltyActive: false,
        resistanceActive: true,
      }
      const ev = evaluateStatusEffects([], legacyPending)

      expect(ev.isBraced).toBe(true)
      expect(ev.isBracedTurn).toBe(false)
      expect(ev.hasBraceResistance).toBe(true)

      for (const rx of ['reaction', 'brace', 'overwatch'] as CombatActionKey[]) {
        const res = ev.canPerform(rx)
        expect(res.allowed).toBe(false)
        expect(res.reason).toBe('Suportar: sem reações até o fim do próximo turno')
      }

      expect(ev.canPerform('move').allowed).toBe(true)
      expect(ev.canPerform('full').allowed).toBe(true)
      expect(ev.canPerform('overcharge').allowed).toBe(true)
      expect(ev.canPerform('free').allowed).toBe(true)

      const promoted = advanceBraceOnEndTurn(legacyPending)
      expect(promoted.penaltyActive).toBe(true)
      expect(advanceBraceOnEndTurn(promoted)).toEqual(createIdleBraceState())
    })

    it('activateBrace() aplica imediatamente o turno penalizado + resistência ativa e permite apenas ações rápidas simples', () => {
      const bracedTurn = activateBrace()
      const ev = evaluateStatusEffects([], bracedTurn)

      expect(ev.isBraced).toBe(true)
      expect(ev.isBracedTurn).toBe(true)
      expect(ev.hasBraceResistance).toBe(true)

      const allowedActions: CombatActionKey[] = [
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
      ]
      for (const action of allowedActions) {
        expect(ev.canPerform(action).allowed).toBe(true)
      }

      const blockedActions: CombatActionKey[] = [
        'move',
        'protocol',
        'full',
        'barrage',
        'full_tech',
        'disengage',
        'stabilize',
        'improvised_attack',
        'skill_check',
        'dismount',
        'mount',
        'boot_up',
        'quick2',
        'overcharge',
        'reaction',
        'brace',
        'overwatch',
        'free',
        'stand_up',
      ]
      for (const action of blockedActions) {
        const res = ev.canPerform(action)
        expect(res.allowed).toBe(false)
        expect(res.reason).toBe(
          'Suportar: apenas 1 Ação Rápida neste turno (sem movimento, reação ou sobrecarga)'
        )
      }
    })

    it('Imobilizado bloqueia move, boost e stand_up; Lento e Prostrado bloqueiam boost; Engajado bloqueia hide', () => {
      const imm = evaluateStatusEffects(['Imobilizado'])
      expect(imm.canPerform('move').allowed).toBe(false)
      expect(imm.canPerform('boost').allowed).toBe(false)
      expect(imm.canPerform('stand_up').allowed).toBe(false)
      expect(imm.canPerform('skirmish').allowed).toBe(true)

      const slowed = evaluateStatusEffects(['Lento'])
      expect(slowed.canPerform('boost').allowed).toBe(false)
      expect(slowed.canPerform('move').allowed).toBe(true)

      const prone = evaluateStatusEffects(['Prostrado'])
      expect(prone.has('slowed')).toBe(true)
      expect(prone.canPerform('boost').allowed).toBe(false)
      expect(prone.canPerform('stand_up').allowed).toBe(true)

      const engaged = evaluateStatusEffects(['Engajado'])
      expect(engaged.canPerform('hide').allowed).toBe(false)
      expect(engaged.canPerform('skirmish').allowed).toBe(true)
    })

    it('combina múltiplas restrições cumulativamente (ex.: Bloqueado + Imobilizado)', () => {
      const ev = evaluateStatusEffects(['Bloqueado', 'Imobilizado'])
      expect(ev.canPerform('move').allowed).toBe(false)
      expect(ev.canPerform('move').reason).toBe('Imobilizado: não pode mover ou levantar')
      expect(ev.canPerform('grapple').allowed).toBe(true)
      expect(ev.canPerform('skirmish').allowed).toBe(false)
      expect(ev.canPerform('skirmish').reason).toContain('Bloqueado')
    })
  })

  describe('evaluateStatusEffects — modificadores numéricos, evasão, auto-fail e badges', () => {
    it('calcula autoDifficulty para Impedido e Engajado corretamente', () => {
      const allKinds: RollKind[] = ['ranged', 'melee', 'tech', 'check', 'save']

      const impaired = evaluateStatusEffects(['Impedido'])
      for (const kind of allKinds) {
        expect(impaired.autoDifficulty(kind)).toEqual({
          difficulty: 1,
          reasons: ['Impedido +1 Dif.'],
        })
      }

      const engaged = evaluateStatusEffects(['Engajado'])
      expect(engaged.autoDifficulty('ranged')).toEqual({
        difficulty: 1,
        reasons: ['Engajado +1 Dif.'],
      })
      for (const nonRanged of ['melee', 'tech', 'check', 'save'] as RollKind[]) {
        expect(engaged.autoDifficulty(nonRanged)).toEqual({
          difficulty: 0,
          reasons: [],
        })
      }

      const both = evaluateStatusEffects(['Debilitado', 'Engajado'])
      expect(both.autoDifficulty('ranged')).toEqual({
        difficulty: 2,
        reasons: ['Impedido +1 Dif.', 'Engajado +1 Dif.'],
      })
      expect(both.autoDifficulty('melee')).toEqual({
        difficulty: 1,
        reasons: ['Impedido +1 Dif.'],
      })
    })

    it('limita Evasão a 5 e ativa auto-fail em Casco/Agilidade quando Atordoado ou Desligado', () => {
      const normal = evaluateStatusEffects([])
      expect(normal.effectiveEvasion(10)).toEqual({ value: 10, capped: false })
      expect(normal.autoFailsStat('hull')).toBe(false)
      expect(normal.autoFailsStat('agi')).toBe(false)

      const stunned = evaluateStatusEffects(['Atordoado'])
      expect(stunned.effectiveEvasion(10)).toEqual({ value: 5, capped: true })
      expect(stunned.effectiveEvasion(5)).toEqual({ value: 5, capped: false })
      expect(stunned.effectiveEvasion(4)).toEqual({ value: 4, capped: false })
      expect(stunned.autoFailsStat('hull')).toBe(true)
      expect(stunned.autoFailsStat('agi')).toBe(true)
      expect(stunned.autoFailsStat('sys')).toBe(false)
      expect(stunned.autoFailsStat('eng')).toBe(false)

      const shutdown = evaluateStatusEffects(['Desligado'])
      expect(shutdown.effectiveEvasion(8)).toEqual({ value: 5, capped: true })
      expect(shutdown.autoFailsStat('hull')).toBe(true)
      expect(shutdown.autoFailsStat('agi')).toBe(true)
      expect(shutdown.autoFailsStat('eng')).toBe(false)
    })

    it('expõe flags booleanas e activeSummaryBadges concisos', () => {
      const ev = evaluateStatusEffects(
        ['Exposto', 'Dilacerado', 'Escondido', 'Prostrado', 'Impedido', 'Bloqueado'],
        activateBrace()
      )

      expect(ev.isExposed).toBe(true)
      expect(ev.isShredded).toBe(true)
      expect(ev.isHidden).toBe(true)
      expect(ev.isProne).toBe(true)

      const labels = ev.activeSummaryBadges.map((b) => b.label)
      expect(labels).toContain('Suportar: Resistência ativa')
      expect(labels).toContain('Turno de Suportar (1 Rápida)')
      expect(labels).toContain('Impedido (+1 Dif.)')
      expect(labels).toContain('Bloqueado')

      const bracedAfterHitEval = evaluateStatusEffects(
        ['Atordoado'],
        consumeBraceResistance(activateBrace())
      )
      const bracedLabels = bracedAfterHitEval.activeSummaryBadges.map((b) => b.label)
      expect(bracedLabels).toContain('Turno de Suportar (1 Rápida)')
      expect(bracedLabels).toContain('Atordoado (Eva ≤ 5)')
      expect(bracedLabels).not.toContain('Suportar: Resistência ativa')
    })
  })

  describe('helpers de mutação de conditions', () => {
    it('addConditionLabel evita duplicatas por ID canônico e por texto customizado sem mutar entrada', () => {
      const original = ['Oculto', 'Voando']
      const afterDupAlias = addConditionLabel(original, 'Escondido')
      expect(afterDupAlias).toEqual(['Oculto', 'Voando'])
      expect(afterDupAlias).not.toBe(original)

      const afterDupCustom = addConditionLabel(original, '  voando ')
      expect(afterDupCustom).toEqual(['Oculto', 'Voando'])

      const afterAdd = addConditionLabel(original, 'Impedido')
      expect(afterAdd).toEqual(['Oculto', 'Voando', 'Impedido'])
      expect(original).toEqual(['Oculto', 'Voando'])
    })

    it('removeConditionByCanonical remove independentemente do alias usado', () => {
      expect(removeConditionByCanonical(['Debilitado', 'Engajado', 'impaired'], 'impaired')).toEqual([
        'Engajado',
      ])
    })

    it('dropHiddenCondition remove Escondido/Oculto/Hidden e reporta dropped', () => {
      expect(dropHiddenCondition(['Oculto', 'Engajado'])).toEqual({
        next: ['Engajado'],
        dropped: true,
      })
      expect(dropHiddenCondition(['Hidden'])).toEqual({
        next: [],
        dropped: true,
      })
      expect(dropHiddenCondition(['Engajado'])).toEqual({
        next: ['Engajado'],
        dropped: false,
      })
    })

    it('applyShutDownConditions remove Exposto e Travado em Mira e adiciona Desligado', () => {
      const next = applyShutDownConditions(['Exposto', 'Trava de Mira', 'Impedido'])
      expect(next).toEqual(['Impedido', 'Desligado'])

      // Não duplica Desligado se já estiver desligado
      expect(applyShutDownConditions(['shut_down', 'Exposto'])).toEqual(['shut_down'])
    })

    it('applyBootUpConditions remove Desligado e Atordoado', () => {
      expect(applyBootUpConditions(['Desligado', 'Atordoado', 'Impedido'])).toEqual(['Impedido'])
      expect(applyBootUpConditions(['shut-down', 'stunned'])).toEqual([])
    })

    it('applyDisengageConditions remove Engajado', () => {
      expect(applyDisengageConditions(['Engajado', 'Impedido'])).toEqual(['Impedido'])
      expect(applyDisengageConditions(['engaged'])).toEqual([])
    })

    it('applyEjectConditions adiciona Impedido sem duplicar alias existente', () => {
      expect(applyEjectConditions(['Engajado'])).toEqual(['Engajado', 'Impedido'])
      expect(applyEjectConditions(['Debilitado'])).toEqual(['Debilitado'])
    })
  })
})
