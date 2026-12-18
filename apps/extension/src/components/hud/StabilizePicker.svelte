<script lang="ts">
  type StabilizePrimaryChoice = 'cool' | 'heal'
  type StabilizeSecondaryChoice =
    | 'reload'
    | 'clear_burn'
    | 'clear_self'
    | 'clear_ally'
    | 'none'

  interface Props {
    repairs: number
    heat: number
    burn: number
    conditions: string[]
    hasUnloadedWeapons?: boolean
    readOnly?: boolean
    onConfirm: (
      primary: StabilizePrimaryChoice,
      secondary: StabilizeSecondaryChoice,
      conditionToClear?: string
    ) => void
    onCancel: () => void
  }

  let {
    repairs,
    heat,
    burn,
    conditions,
    hasUnloadedWeapons = false,
    readOnly = false,
    onConfirm,
    onCancel,
  }: Props = $props()

  let primary = $state<StabilizePrimaryChoice>('cool')
  let secondary = $state<StabilizeSecondaryChoice>('reload')
  let selectedCondition = $state('')

  let effectivePrimary = $derived<StabilizePrimaryChoice>(
    primary === 'heal' && repairs <= 0 ? 'cool' : primary
  )

  let effectiveCondition = $derived(
    selectedCondition && conditions.includes(selectedCondition)
      ? selectedCondition
      : (conditions[0] ?? '')
  )

  let canConfirm = $derived(
    !readOnly && (secondary !== 'clear_self' || effectiveCondition.length > 0)
  )

  function handleConfirm() {
    if (!canConfirm) return
    const cond = secondary === 'clear_self' ? effectiveCondition || undefined : undefined
    onConfirm(effectivePrimary, secondary, cond)
  }
</script>

<div class="stabilize-picker" role="dialog" aria-label="Estabilizar">
  <div class="picker-header">
    <div class="picker-title-row">
      <span class="picker-title">ESTABILIZAR</span>
      <span class="picker-tag">AÇÃO COMPLETA</span>
    </div>
    <div class="picker-metrics mono">
      <span>CAL {heat}</span>
      <span>REP {repairs}</span>
      <span>QMD {burn}</span>
    </div>
  </div>

  <div class="picker-body">
    <fieldset class="choice-group" disabled={readOnly}>
      <legend class="group-legend">GRUPO 1 · ESCOLHA 1</legend>

      <label class="choice-option" class:selected={effectivePrimary === 'cool'}>
        <input
          type="radio"
          name="stabilize-primary"
          value="cool"
          checked={effectivePrimary === 'cool'}
          onchange={() => (primary = 'cool')}
        />
        <span class="choice-text">
          <span class="choice-main">Resfriar Calor + limpar Exposto</span>
          <span class="choice-meta mono">CAL {heat} → 0</span>
        </span>
      </label>

      <label
        class="choice-option"
        class:selected={effectivePrimary === 'heal'}
        class:disabled={repairs <= 0}
      >
        <input
          type="radio"
          name="stabilize-primary"
          value="heal"
          disabled={readOnly || repairs <= 0}
          checked={effectivePrimary === 'heal'}
          onchange={() => (primary = 'heal')}
        />
        <span class="choice-text">
          <span class="choice-main">1 Reparo → PV Máx</span>
          <span class="choice-meta mono">
            {repairs > 0 ? `Disponíveis: ${repairs}` : 'Sem reparos'}
          </span>
        </span>
      </label>
    </fieldset>

    <fieldset class="choice-group" disabled={readOnly}>
      <legend class="group-legend">GRUPO 2 · ESCOLHA 1</legend>

      <label class="choice-option" class:selected={secondary === 'reload'}>
        <input
          type="radio"
          name="stabilize-secondary"
          value="reload"
          checked={secondary === 'reload'}
          onchange={() => (secondary = 'reload')}
        />
        <span class="choice-text">
          <span class="choice-main">Recarregar armas</span>
          {#if hasUnloadedWeapons}
            <span class="choice-badge">DESCARREGADA</span>
          {/if}
        </span>
      </label>

      <label class="choice-option" class:selected={secondary === 'clear_burn'}>
        <input
          type="radio"
          name="stabilize-secondary"
          value="clear_burn"
          checked={secondary === 'clear_burn'}
          onchange={() => (secondary = 'clear_burn')}
        />
        <span class="choice-text">
          <span class="choice-main">Limpar Queimadura ({burn})</span>
          {#if burn > 0}
            <span class="choice-meta mono">QMD → 0</span>
          {/if}
        </span>
      </label>

      <div
        class="choice-option choice-option-stack"
        class:selected={secondary === 'clear_self'}
        class:disabled={conditions.length === 0}
      >
        <label class="choice-inline-label">
          <input
            type="radio"
            name="stabilize-secondary"
            value="clear_self"
            disabled={readOnly || conditions.length === 0}
            checked={secondary === 'clear_self'}
            onchange={() => (secondary = 'clear_self')}
          />
          <span class="choice-text">
            <span class="choice-main">Limpar condição (em si)</span>
            {#if conditions.length === 0}
              <span class="choice-meta">Nenhuma ativa</span>
            {/if}
          </span>
        </label>

        {#if conditions.length > 0 && secondary === 'clear_self'}
          <select
            class="input condition-select"
            aria-label="Condição a limpar"
            value={effectiveCondition}
            disabled={readOnly}
            onchange={(e) => (selectedCondition = (e.currentTarget as HTMLSelectElement).value)}
          >
            {#each conditions as cond (cond)}
              <option value={cond}>{cond}</option>
            {/each}
          </select>
        {/if}
      </div>

      <label class="choice-option" class:selected={secondary === 'clear_ally'}>
        <input
          type="radio"
          name="stabilize-secondary"
          value="clear_ally"
          checked={secondary === 'clear_ally'}
          onchange={() => (secondary = 'clear_ally')}
        />
        <span class="choice-text">
          <span class="choice-main">Limpar condição (aliado adj.)</span>
        </span>
      </label>
    </fieldset>
  </div>

  <div class="picker-footer">
    <button type="button" class="btn btn-xs" onclick={onCancel}>Cancelar</button>
    <button
      type="button"
      class="btn btn-primary btn-xs"
      disabled={!canConfirm}
      onclick={handleConfirm}
    >
      Confirmar Estabilizar
    </button>
  </div>
</div>

<style>
  .stabilize-picker {
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--stark);
  }

  .picker-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
  }

  .picker-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .picker-title {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--stark);
  }

  .picker-tag {
    padding: 1px 5px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--text);
  }

  .picker-metrics {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 10px;
    font-weight: 700;
    color: var(--subtle);
  }

  .picker-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
  }

  .choice-group {
    margin: 0;
    padding: 0;
    border: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .group-legend {
    padding: 0 0 2px;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--subtle);
  }

  .choice-option {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--panel-border);
    border-radius: 0;
    cursor: pointer;
    user-select: none;
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }

  .choice-option:hover:not(.disabled) {
    background: var(--surface-hover);
    border-color: var(--subtle);
  }

  .choice-option.selected {
    background: var(--panel);
    border-color: var(--secondary);
    border-left-color: var(--primary);
  }

  .choice-option.disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .choice-option-stack {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }

  .choice-inline-label {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: inherit;
  }

  .choice-option input[type='radio'] {
    margin: 0;
    accent-color: var(--primary);
    flex-shrink: 0;
  }

  .choice-text {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex: 1 1 auto;
    min-width: 0;
  }

  .choice-main {
    font-size: 12px;
    font-weight: 600;
    color: var(--stark);
  }

  .choice-meta {
    font-size: 10px;
    color: var(--subtle);
    white-space: nowrap;
  }

  .choice-badge {
    padding: 1px 5px;
    border: 1px solid var(--warning);
    color: var(--warning);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.06em;
    white-space: nowrap;
  }

  .condition-select {
    padding: 4px 6px;
    font-size: 11px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--stark);
  }

  .picker-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    padding: 6px 8px;
    background: var(--bg);
    border-top: 1px solid var(--panel-border);
  }
</style>
