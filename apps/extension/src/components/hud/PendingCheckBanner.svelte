<script lang="ts">
  import {
    rollStructureCheck,
    rollStressCheck,
    rollLancerD20,
    resolveStructureRollStep,
    resolveStressRollStep,
    type StructureCheckOutcome,
    type StressCheckOutcome,
    type D20RollResult,
    type PendingCheck,
    type PendingCheckKind,
    type ReactorMeltdownState,
    type DestroyableTargetOption,
    type PendingResolutionEffect,
  } from '@lancer-lite/engine'
  import {
    buildD20VisualDice,
    emitDice3DRoll,
    isDice3DEnabled,
    type VisualDieSpec,
  } from '../../lib/dice3d/dice3dStore.ts'

  interface Props {
    actorName?: string
    pendingChecks: PendingCheck[]
    currentStructure: number
    maxStructure: number
    currentStress: number
    maxStress: number
    hullMod: number
    engMod: number
    impaired?: boolean
    destroyableTargets?: DestroyableTargetOption[]
    meltdown?: ReactorMeltdownState | null
    burnPromptOpen?: boolean
    burnAmount?: number
    readOnly?: boolean
    onResolveCheck: (
      checkId: string,
      kind: PendingCheckKind,
      title: string,
      detail: string,
      rolls: number[],
      effects: PendingResolutionEffect[]
    ) => void
    onDismissCheck: (checkId: string) => void
    onResolveBurn: (outcome: {
      passed: boolean
      skipped?: boolean
      rollTotal?: number
      detail?: string
    }) => void
    onCancelBurnPrompt?: () => void
  }

  let {
    actorName = 'Mecha',
    pendingChecks,
    currentStructure,
    maxStructure,
    currentStress,
    maxStress,
    hullMod,
    engMod,
    impaired = false,
    destroyableTargets = [],
    meltdown = null,
    burnPromptOpen = false,
    burnAmount = 0,
    readOnly = false,
    onResolveCheck,
    onDismissCheck,
    onResolveBurn,
    onCancelBurnPrompt,
  }: Props = $props()

  // Estado do overlay de Estrutura / Estresse
  let activeCheck = $state<PendingCheck | null>(null)
  let structureOutcome = $state<StructureCheckOutcome | null>(null)
  let stressOutcome = $state<StressCheckOutcome | null>(null)
  let traumaDie = $state<number | undefined>(undefined)
  let selectedTargetId = $state<string | undefined>(undefined)
  let hullCheckPassed = $state<boolean | undefined>(undefined)
  let engCheckPassed = $state<boolean | undefined>(undefined)
  let meltdownDie = $state<number | undefined>(undefined)
  let saveRoll = $state<D20RollResult | null>(null)

  // Estado do overlay de Queimadura (Fim de Turno)
  let burnRoll = $state<D20RollResult | null>(null)
  let burnPassed = $state<boolean | null>(null)

  // Fecha overlay se a pendência ativa for removida externamente
  $effect(() => {
    if (activeCheck && !pendingChecks.some((c) => c.id === activeCheck?.id)) {
      closeCheckOverlay()
    }
  })

  // Limpa estado local do prompt de Queimadura quando fechado
  $effect(() => {
    if (!burnPromptOpen) {
      burnRoll = null
      burnPassed = null
    }
  })

  function rollD6(): number {
    return Math.floor(Math.random() * 6) + 1
  }

  function emit3DRoll(
    title: string,
    dice: VisualDieSpec[],
    total?: number,
    isCrit = false
  ) {
    if (!isDice3DEnabled() || dice.length === 0) return
    void emitDice3DRoll({
      actorName: actorName || 'Mecha',
      title,
      total,
      isCrit,
      dice,
    })
  }

  function formatMod(mod: number): string {
    return mod >= 0 ? `+${mod}` : `${mod}`
  }

  function formatD20Detail(roll: D20RollResult): string {
    const parts = [`d20(${roll.rawD20})`]
    if (roll.modifier > 0) parts.push(`+${roll.modifier}`)
    else if (roll.modifier < 0) parts.push(`${roll.modifier}`)
    if (roll.accDiffValue > 0) parts.push(`+${roll.accDiffValue} [${roll.accDiffDice.join(',')}]`)
    else if (roll.accDiffValue < 0) parts.push(`${roll.accDiffValue} [${roll.accDiffDice.join(',')}]`)
    return `${parts.join(' ')} = ${roll.total}`
  }

  function diceCountFor(kind: PendingCheckKind): number {
    return kind === 'structure'
      ? Math.max(1, maxStructure - currentStructure)
      : Math.max(1, maxStress - currentStress)
  }

  function resetSubChoices() {
    traumaDie = undefined
    selectedTargetId = undefined
    hullCheckPassed = undefined
    engCheckPassed = undefined
    meltdownDie = undefined
    saveRoll = null
  }

  function startCheckRoll(check: PendingCheck) {
    if (readOnly) return
    activeCheck = check
    resetSubChoices()
    if (check.kind === 'structure') {
      stressOutcome = null
      structureOutcome = rollStructureCheck(currentStructure, maxStructure)
      emit3DRoll(
        `Estrutura: ${structureOutcome.title}`,
        structureOutcome.rolls.map((v) => ({ sides: 6 as const, value: v, role: 'heat' as const })),
        structureOutcome.lowest
      )
    } else {
      structureOutcome = null
      stressOutcome = rollStressCheck(currentStress, maxStress)
      emit3DRoll(
        `Estresse: ${stressOutcome.title}`,
        stressOutcome.rolls.map((v) => ({ sides: 6 as const, value: v, role: 'heat' as const })),
        stressOutcome.lowest
      )
    }
  }

  function rerollActiveCheck() {
    if (!activeCheck || readOnly) return
    startCheckRoll(activeCheck)
  }

  function closeCheckOverlay() {
    activeCheck = null
    structureOutcome = null
    stressOutcome = null
    resetSubChoices()
  }

  function dismissPending(checkId: string) {
    if (readOnly) return
    if (activeCheck?.id === checkId) {
      closeCheckOverlay()
    }
    onDismissCheck(checkId)
  }

  let structureResolution = $derived(
    activeCheck?.kind === 'structure' && structureOutcome
      ? resolveStructureRollStep(structureOutcome, currentStructure, destroyableTargets, {
          traumaDie,
          selectedTargetId,
          hullCheckPassed,
        })
      : null
  )

  let stressResolution = $derived(
    activeCheck?.kind === 'stress' && stressOutcome
      ? resolveStressRollStep(stressOutcome, currentStress, {
          engCheckPassed,
          meltdownDie,
        })
      : null
  )

  let activeOutcome = $derived(
    activeCheck?.kind === 'structure' ? structureOutcome : stressOutcome
  )

  let activeResolution = $derived(
    activeCheck?.kind === 'structure' ? structureResolution : stressResolution
  )

  let showTraumaSection = $derived(
    activeCheck?.kind === 'structure' &&
      structureOutcome?.resultKey === 'system_trauma' &&
      !structureResolution?.fallbackToDirectHit
  )

  let showHullCheckSection = $derived(
    activeCheck?.kind === 'structure' &&
      (structureOutcome?.resultKey === 'direct_hit_hull_save' ||
        (structureOutcome?.resultKey === 'system_trauma' &&
          Boolean(structureResolution?.fallbackToDirectHit) &&
          currentStructure === 2))
  )

  let showEngCheckSection = $derived(
    activeCheck?.kind === 'stress' && stressOutcome?.resultKey === 'meltdown_eng_save'
  )

  let showMeltdownDieSection = $derived(showEngCheckSection && engCheckPassed === false)

  let activeDescription = $derived.by(() => {
    if (!activeOutcome) return ''
    if (activeCheck?.kind === 'stress' && stressOutcome?.resultKey === 'meltdown_destroyed') {
      return 'O reator atinge estado crítico e entra em fusão ao final do seu próximo turno.'
    }
    return activeOutcome.detail
  })

  function handleRollTraumaDie() {
    if (readOnly) return
    const val = rollD6()
    traumaDie = val
    selectedTargetId = undefined
    emit3DRoll('Trauma de Sistema (1d6)', [{ sides: 6, value: val, role: 'dmg' }], val)
  }

  function handleRollHullCheck() {
    if (readOnly) return
    const roll = rollLancerD20({
      modifier: hullMod,
      difficulty: impaired ? 1 : 0,
    })
    saveRoll = roll
    hullCheckPassed = roll.total >= 10
    emit3DRoll(
      'Teste de Casco (Estrutura)',
      buildD20VisualDice(roll, 'check'),
      roll.total,
      roll.isCrit
    )
  }

  function handleRollEngCheck() {
    if (readOnly) return
    const roll = rollLancerD20({
      modifier: engMod,
      difficulty: impaired ? 1 : 0,
    })
    saveRoll = roll
    engCheckPassed = roll.total >= 10
    if (engCheckPassed) {
      meltdownDie = undefined
    }
    emit3DRoll(
      'Teste de Engenharia (Estresse)',
      buildD20VisualDice(roll, 'check'),
      roll.total,
      roll.isCrit
    )
  }

  function handleRollMeltdownDie() {
    if (readOnly) return
    const val = rollD6()
    meltdownDie = val
    emit3DRoll('Fusão do Reator (1d6)', [{ sides: 6, value: val, role: 'heat' }], val)
  }

  function handleApplyCheck() {
    if (!activeCheck || !activeOutcome || !activeResolution || !activeResolution.complete || readOnly) {
      return
    }
    onResolveCheck(
      activeCheck.id,
      activeCheck.kind,
      activeOutcome.title,
      activeResolution.summary,
      activeOutcome.rolls,
      activeResolution.effects
    )
    closeCheckOverlay()
  }

  function formatEffectLabel(effect: PendingResolutionEffect): string {
    switch (effect.type) {
      case 'status':
        return effect.duration === 'end_next_turn'
          ? `Condição: ${effect.label} (até fim do próx. turno)`
          : `Status: ${effect.label}`
      case 'destroy_mech':
        return 'Mecha Destruído'
      case 'reactor_meltdown':
        return `Fusão do Reator (${effect.turns} ${effect.turns === 1 ? 'turno' : 'turnos'})`
      case 'destroy_mount':
        return `Destruir Encaixe: ${effect.label}`
      case 'destroy_system':
        return `Destruir Sistema: ${effect.label}`
    }
  }

  function handleRollBurnEng() {
    if (readOnly) return
    const roll = rollLancerD20({
      modifier: engMod,
      difficulty: impaired ? 1 : 0,
    })
    burnRoll = roll
    burnPassed = roll.total >= 10
    emit3DRoll(
      'Engenharia (Queimadura)',
      buildD20VisualDice(roll, 'check'),
      roll.total,
      roll.isCrit
    )
  }

  function handleSkipBurn() {
    if (readOnly) return
    onResolveBurn({
      passed: false,
      skipped: true,
      detail: 'Teste de Queimadura ignorado ao finalizar turno.',
    })
    burnRoll = null
    burnPassed = null
  }

  function handleApplyBurn() {
    if (readOnly || burnPassed === null) return
    const passed = burnPassed
    const detail = burnRoll
      ? `Engenharia ${formatD20Detail(burnRoll)} — ${passed ? 'Sucesso' : 'Falha'}`
      : passed
        ? 'Teste de Queimadura: Sucesso'
        : `Teste de Queimadura: Falha (${burnAmount} QMD)`
    onResolveBurn({
      passed,
      rollTotal: burnRoll?.total,
      detail,
    })
    burnRoll = null
    burnPassed = null
  }
</script>

{#if (meltdown && meltdown.turnsRemaining > 0) || pendingChecks.length > 0}
  <div class="banner-stack" role="region" aria-label="Alertas de combate">
    {#if meltdown && meltdown.turnsRemaining > 0}
      <div class="alert-strip is-meltdown">
        <div class="alert-copy">
          <span class="alert-tag">FUSÃO</span>
          <span class="alert-title">
            Fusão do Reator em <strong class="mono">{meltdown.turnsRemaining}</strong>
            {meltdown.turnsRemaining === 1 ? 'turno' : 'turnos'}
          </span>
          <span class="alert-meta">
            {meltdown.source === 'self_destruct' ? 'Autodestruição' : 'Estresse'}
          </span>
        </div>
      </div>
    {/if}

    {#each pendingChecks as check (check.id)}
      <div
        class="alert-strip"
        class:is-structure={check.kind === 'structure'}
        class:is-stress={check.kind === 'stress'}
      >
        <div class="alert-copy">
          <span class="alert-tag">
            {check.kind === 'structure' ? 'ESTRUTURA' : 'ESTRESSE'}
          </span>
          <span class="alert-title">
            {check.kind === 'structure'
              ? 'Teste de Estrutura Pendente'
              : 'Teste de Superaquecimento Pendente'}
          </span>
          <span class="alert-meta mono">{diceCountFor(check.kind)}d6</span>
        </div>

        {#if !readOnly}
          <div class="alert-actions">
            <button
              type="button"
              class="btn btn-primary btn-xs"
              onclick={() => startCheckRoll(check)}
            >
              Rolar
            </button>
            <button
              type="button"
              class="dismiss-btn"
              title="Dispensar pendência"
              aria-label="Dispensar pendência"
              onclick={() => dismissPending(check.id)}
            >
              ×
            </button>
          </div>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<!-- Overlay de Resolução de Estrutura / Estresse -->
{#if activeCheck && activeOutcome && activeResolution}
  <div class="overlay-backdrop" role="dialog" aria-modal="true" aria-label="Resolução de teste">
    <div
      class="overlay-panel"
      class:accent-structure={activeCheck.kind === 'structure'}
      class:accent-stress={activeCheck.kind === 'stress'}
    >
      <div class="overlay-header">
        <div class="overlay-heading">
          <span class="overlay-overline">
            {activeCheck.kind === 'structure'
              ? 'TABELA DE DANO ESTRUTURAL'
              : 'TABELA DE SUPERAQUECIMENTO'}
          </span>
          <h3 class="overlay-title">{activeOutcome.title}</h3>
        </div>
        <button
          type="button"
          class="close-btn"
          title="Fechar"
          aria-label="Fechar"
          onclick={closeCheckOverlay}
        >
          ×
        </button>
      </div>

      <div class="overlay-body">
        <!-- Dados rolados -->
        <div class="dice-section">
          <div class="dice-meta">
            <span class="section-label">
              DADOS ROLADOS (<span class="mono">{activeOutcome.rolls.length}d6</span> · menor
              <strong class="mono">{activeOutcome.lowest}</strong>)
            </span>
            {#if activeOutcome.onesCount >= 2}
              <span class="badge badge-error">1 DUPLO</span>
            {/if}
            {#if !readOnly}
              <button type="button" class="btn btn-xs reroll-btn" onclick={rerollActiveCheck}>
                Rerolar
              </button>
            {/if}
          </div>
          <div class="dice-list">
            {#each activeOutcome.rolls as die, idx (idx)}
              <span
                class="die-chip mono"
                class:is-lowest={die === activeOutcome.lowest}
                class:is-critical-one={activeOutcome.onesCount >= 2 && die === 1}
              >
                {die}
              </span>
            {/each}
          </div>
        </div>

        <p class="outcome-desc">{activeDescription}</p>

        <!-- Sub-etapa: Trauma de Sistema -->
        {#if showTraumaSection}
          <div class="step-box">
            <div class="step-header">
              <span class="section-label">TRAUMA DE SISTEMA — SUB-ROLAGEM 1d6</span>
              <span class="step-hint">1–3 Encaixe · 4–6 Sistema</span>
            </div>
            <div class="step-row">
              <button
                type="button"
                class="btn btn-secondary btn-xs"
                disabled={readOnly}
                onclick={handleRollTraumaDie}
              >
                {traumaDie === undefined ? 'Rolar 1d6' : 'Rerolar 1d6'}
              </button>
              {#if traumaDie !== undefined}
                <span class="die-chip mono is-lowest">{traumaDie}</span>
                <span class="step-inline-text">
                  {traumaDie <= 3 ? 'Encaixe de Armas' : 'Sistema'}
                </span>
              {/if}
            </div>

            {#if structureResolution?.availableTargets && structureResolution.availableTargets.length > 0}
              <div class="target-picker">
                <div class="section-label">
                  {structureResolution.availableTargets[0]?.kind === 'mount'
                    ? 'ESCOLHA O ENCAIXE A DESTRUIR'
                    : 'ESCOLHA O SISTEMA A DESTRUIR'}
                </div>
                <div class="target-list">
                  {#each structureResolution.availableTargets as target (target.id)}
                    <button
                      type="button"
                      class="target-option"
                      class:is-selected={selectedTargetId === target.id}
                      disabled={readOnly}
                      onclick={() => (selectedTargetId = target.id)}
                    >
                      <span class="target-kind">
                        {target.kind === 'mount' ? 'ENCAIXE' : 'SISTEMA'}
                      </span>
                      <span class="target-label">{target.label}</span>
                    </button>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/if}

        {#if activeCheck.kind === 'structure' && structureResolution?.fallbackToDirectHit}
          <div class="notice-box">
            Nenhum equipamento destrutível restante — convertido em <strong>Acerto Direto</strong>.
          </div>
        {/if}

        <!-- Sub-etapa: Teste de Casco -->
        {#if showHullCheckSection}
          <div class="step-box">
            <div class="step-header">
              <span class="section-label">TESTE DE CASCO (CD 10)</span>
              {#if impaired}
                <span class="badge badge-warning">+1 DIF. (IMPEDIDO)</span>
              {/if}
            </div>
            <div class="step-row">
              <button
                type="button"
                class="btn btn-secondary btn-xs"
                disabled={readOnly}
                onclick={handleRollHullCheck}
              >
                Rolar Casco ({formatMod(hullMod)})
              </button>
              {#if saveRoll}
                <span class="roll-readout mono">{formatD20Detail(saveRoll)}</span>
              {/if}
            </div>
            <div class="choice-row">
              <button
                type="button"
                class="choice-btn is-pass"
                class:is-active={hullCheckPassed === true}
                disabled={readOnly}
                onclick={() => (hullCheckPassed = true)}
              >
                Sucesso
              </button>
              <button
                type="button"
                class="choice-btn is-fail"
                class:is-active={hullCheckPassed === false}
                disabled={readOnly}
                onclick={() => (hullCheckPassed = false)}
              >
                Falha
              </button>
            </div>
          </div>
        {/if}

        <!-- Sub-etapa: Teste de Engenharia (Estresse) -->
        {#if showEngCheckSection}
          <div class="step-box">
            <div class="step-header">
              <span class="section-label">TESTE DE ENGENHARIA (CD 10)</span>
              {#if impaired}
                <span class="badge badge-warning">+1 DIF. (IMPEDIDO)</span>
              {/if}
            </div>
            <div class="step-row">
              <button
                type="button"
                class="btn btn-secondary btn-xs"
                disabled={readOnly}
                onclick={handleRollEngCheck}
              >
                Rolar Engenharia ({formatMod(engMod)})
              </button>
              {#if saveRoll}
                <span class="roll-readout mono">{formatD20Detail(saveRoll)}</span>
              {/if}
            </div>
            <div class="choice-row">
              <button
                type="button"
                class="choice-btn is-pass"
                class:is-active={engCheckPassed === true}
                disabled={readOnly}
                onclick={() => {
                  engCheckPassed = true
                  meltdownDie = undefined
                }}
              >
                Sucesso
              </button>
              <button
                type="button"
                class="choice-btn is-fail"
                class:is-active={engCheckPassed === false}
                disabled={readOnly}
                onclick={() => (engCheckPassed = false)}
              >
                Falha
              </button>
            </div>
          </div>
        {/if}

        <!-- Sub-etapa: 1d6 de Fusão do Reator -->
        {#if showMeltdownDieSection}
          <div class="step-box">
            <div class="step-header">
              <span class="section-label">CONTAGEM DE FUSÃO (1d6 TURNOS)</span>
            </div>
            <div class="step-row">
              <button
                type="button"
                class="btn btn-secondary btn-xs"
                disabled={readOnly}
                onclick={handleRollMeltdownDie}
              >
                {meltdownDie === undefined ? 'Rolar 1d6' : 'Rerolar 1d6'}
              </button>
              {#if meltdownDie !== undefined}
                <span class="die-chip mono is-critical-one">{meltdownDie}</span>
                <span class="step-inline-text">
                  Fusão em {meltdownDie} {meltdownDie === 1 ? 'turno' : 'turnos'}
                </span>
              {/if}
            </div>
          </div>
        {/if}

        <!-- Resumo e Efeitos -->
        <div
          class="summary-box"
          class:is-destructive={activeResolution.effects.some(
            (e) =>
              e.type === 'destroy_mech' ||
              e.type === 'reactor_meltdown' ||
              e.type === 'destroy_mount' ||
              e.type === 'destroy_system'
          )}
        >
          <div class="summary-text">{activeResolution.summary}</div>
          {#if activeResolution.effects.length > 0}
            <div class="effects-list">
              {#each activeResolution.effects as eff, idx (idx)}
                <span class="effect-chip">{formatEffectLabel(eff)}</span>
              {/each}
            </div>
          {/if}
        </div>
      </div>

      <div class="overlay-footer">
        <button type="button" class="btn btn-xs" onclick={closeCheckOverlay}>
          Cancelar
        </button>
        <button
          type="button"
          class="btn btn-primary btn-xs"
          disabled={!activeResolution.complete || readOnly}
          onclick={handleApplyCheck}
        >
          Aplicar Resultado
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Overlay de Teste de Queimadura (Fim de Turno) -->
{#if burnPromptOpen}
  <div
    class="overlay-backdrop is-burn"
    role="dialog"
    aria-modal="true"
    aria-label="Teste de Queimadura"
  >
    <div class="overlay-panel accent-stress">
      <div class="overlay-header">
        <div class="overlay-heading">
          <span class="overlay-overline">FIM DE TURNO</span>
          <h3 class="overlay-title">Teste de Queimadura</h3>
        </div>
        {#if onCancelBurnPrompt}
          <button
            type="button"
            class="close-btn"
            title="Cancelar"
            aria-label="Cancelar"
            onclick={() => onCancelBurnPrompt?.()}
          >
            ×
          </button>
        {/if}
      </div>

      <div class="overlay-body">
        <div class="burn-highlight">
          <span class="burn-value mono">{burnAmount} QMD</span>
          <span class="burn-rule">
            Teste de Engenharia (CD 10). Sucesso zera a Queimadura; falha causa
            <strong class="mono">{burnAmount}</strong> de dano irredutível e mantém a Queimadura.
          </span>
        </div>

        <div class="step-box">
          <div class="step-header">
            <span class="section-label">TESTE DE ENGENHARIA (CD 10)</span>
            {#if impaired}
              <span class="badge badge-warning">+1 DIF. (IMPEDIDO)</span>
            {/if}
          </div>
          <div class="step-row">
            <button
              type="button"
              class="btn btn-secondary btn-xs"
              disabled={readOnly}
              onclick={handleRollBurnEng}
            >
              Rolar Engenharia ({formatMod(engMod)})
            </button>
            {#if burnRoll}
              <span class="roll-readout mono">{formatD20Detail(burnRoll)}</span>
            {/if}
          </div>

          <div class="choice-row">
            <button
              type="button"
              class="choice-btn is-pass"
              class:is-active={burnPassed === true}
              disabled={readOnly}
              onclick={() => (burnPassed = true)}
            >
              Sucesso
            </button>
            <button
              type="button"
              class="choice-btn is-fail"
              class:is-active={burnPassed === false}
              disabled={readOnly}
              onclick={() => (burnPassed = false)}
            >
              Falha
            </button>
          </div>
        </div>
      </div>

      <div class="overlay-footer">
        <button
          type="button"
          class="btn btn-xs"
          disabled={readOnly}
          onclick={handleSkipBurn}
        >
          Ignorar e Finalizar
        </button>
        <button
          type="button"
          class="btn btn-primary btn-xs"
          disabled={burnPassed === null || readOnly}
          onclick={handleApplyBurn}
        >
          Aplicar e Finalizar Turno
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .banner-stack {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
  }

  .alert-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--panel-border);
    border-radius: 0;
  }

  .alert-strip.is-structure {
    border-left-color: var(--warning);
  }

  .alert-strip.is-stress,
  .alert-strip.is-meltdown {
    border-left-color: var(--error);
  }

  .alert-strip.is-meltdown {
    background: var(--panel);
  }

  .alert-copy {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .alert-tag {
    padding: 1px 5px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    color: var(--stark);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .is-structure .alert-tag {
    border-color: var(--warning);
    color: var(--warning);
  }

  .is-stress .alert-tag,
  .is-meltdown .alert-tag {
    border-color: var(--error);
    color: var(--error);
  }

  .alert-title {
    font-size: 12px;
    font-weight: 700;
    color: var(--stark);
  }

  .alert-meta {
    font-size: 11px;
    color: var(--subtle);
  }

  .alert-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .dismiss-btn,
  .close-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--panel-border);
    border-radius: 0;
    background: var(--panel);
    color: var(--subtle);
    font-size: 16px;
    line-height: 1;
  }

  .dismiss-btn:hover,
  .close-btn:hover {
    background: var(--surface-hover);
    border-color: var(--subtle);
    color: var(--stark);
  }

  /* Overlay */
  .overlay-backdrop {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
    background: var(--bg);
    background: color-mix(in srgb, var(--bg) 86%, transparent);
  }

  .overlay-backdrop.is-burn {
    z-index: 95;
  }

  .overlay-panel {
    width: 100%;
    max-width: 460px;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-top: 3px solid var(--primary);
    border-radius: 0;
  }

  .overlay-panel.accent-structure {
    border-top-color: var(--warning);
  }

  .overlay-panel.accent-stress {
    border-top-color: var(--error);
  }

  .overlay-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
  }

  .overlay-heading {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .overlay-overline {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--subtle);
  }

  .overlay-title {
    margin: 0;
    font-size: 14px;
    font-weight: 800;
    color: var(--stark);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .overlay-body {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
  }

  .overlay-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px 12px;
    background: var(--panel);
    border-top: 1px solid var(--panel-border);
  }

  /* Dice section */
  .dice-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
  }

  .dice-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .section-label {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--subtle);
  }

  .reroll-btn {
    margin-left: auto;
  }

  .dice-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .die-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    height: 28px;
    padding: 0 6px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    color: var(--text);
    font-size: 13px;
    font-weight: 800;
    border-radius: 0;
  }

  .die-chip.is-lowest {
    border-color: var(--warning);
    color: var(--stark);
    background: var(--surface-hover);
  }

  .die-chip.is-critical-one {
    border-color: var(--error);
    background: var(--primary);
    color: var(--stark);
  }

  .outcome-desc {
    margin: 0;
    font-size: 12px;
    color: var(--text);
    line-height: 1.4;
  }

  /* Interactive steps */
  .step-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--secondary);
  }

  .step-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }

  .step-hint {
    font-size: 10px;
    color: var(--subtle);
  }

  .step-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .step-inline-text {
    font-size: 12px;
    font-weight: 600;
    color: var(--stark);
  }

  .roll-readout {
    padding: 3px 7px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    color: var(--highlight);
    font-size: 11px;
    font-weight: 700;
  }

  .choice-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .choice-btn {
    padding: 6px 10px;
    border: 1px solid var(--panel-border);
    border-radius: 0;
    background: var(--panel);
    color: var(--text);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .choice-btn:hover:not(:disabled) {
    background: var(--surface-hover);
    color: var(--stark);
  }

  .choice-btn.is-pass.is-active {
    background: var(--surface-hover);
    border-color: var(--success);
    color: var(--success);
  }

  .choice-btn.is-fail.is-active {
    background: var(--primary);
    border-color: var(--error);
    color: var(--stark);
  }

  /* Target picker */
  .target-picker {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 4px;
    border-top: 1px solid var(--panel-border);
  }

  .target-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .target-option {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--panel-border);
    border-radius: 0;
    color: var(--text);
    text-align: left;
  }

  .target-option:hover:not(:disabled) {
    background: var(--surface-hover);
    border-color: var(--subtle);
    color: var(--stark);
  }

  .target-option.is-selected {
    background: var(--panel);
    border-color: var(--error);
    border-left-color: var(--error);
    color: var(--stark);
  }

  .target-kind {
    padding: 1px 5px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--subtle);
    flex-shrink: 0;
  }

  .target-option.is-selected .target-kind {
    border-color: var(--error);
    color: var(--error);
  }

  .target-label {
    font-size: 12px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Notice & Summary */
  .notice-box {
    padding: 7px 8px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--warning);
    font-size: 11px;
    color: var(--highlight);
  }

  .summary-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--secondary);
  }

  .summary-box.is-destructive {
    border-left-color: var(--error);
  }

  .summary-text {
    font-size: 12px;
    font-weight: 600;
    color: var(--stark);
  }

  .effects-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .effect-chip {
    padding: 2px 6px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    color: var(--highlight);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  /* Badges */
  .badge {
    padding: 1px 5px;
    border: 1px solid var(--panel-border);
    background: var(--panel);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .badge-error {
    border-color: var(--error);
    color: var(--error);
  }

  .badge-warning {
    border-color: var(--warning);
    color: var(--warning);
  }

  /* Burn prompt */
  .burn-highlight {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--error);
  }

  .burn-value {
    padding: 4px 8px;
    background: var(--primary);
    border: 1px solid var(--error);
    color: var(--stark);
    font-size: 14px;
    font-weight: 800;
    flex-shrink: 0;
  }

  .burn-rule {
    font-size: 12px;
    color: var(--text);
    line-height: 1.35;
  }
</style>
