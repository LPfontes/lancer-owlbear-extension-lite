<script lang="ts">
  import '../../styles/rollDialog.css'
  import {
    rollLancerD20,
    type ActiveTalentView,
    type CombatActionKey,
    type D20RollResult,
  } from '@lancer-lite/engine'
  import { buildD20VisualDice, type VisualDieSpec } from '../../lib/dice3d/dice3dStore.ts'

  export interface RollModOption {
    id: string
    label: string
    delta: number
    defaultChecked?: boolean
    note?: string
  }

  export interface GenericD20RollConfig {
    id: string
    kicker: string
    title: string
    subtitle?: string
    effectText?: string
    modifierLabel: string
    baseModifier: number
    category: 'attack' | 'check'
    dieRole: 'd20' | 'check'
    initialAccDiff?: number
    accentTone?: 'quick' | 'full' | 'default'
    accOptions?: RollModOption[]
    diffOptions?: RollModOption[]
    dropsHidden?: boolean
    spendAction?: {
      actionId: string
      actionKey: CombatActionKey
      slot: 'quick' | 'full'
    }
  }

  interface Props {
    config: GenericD20RollConfig
    talents?: ActiveTalentView[]
    pilotCallsign: string
    onRollPublished?: (payload: {
      category: 'attack' | 'check'
      title: string
      detail: string
      rollTotal: number
      rollBreakdown: string
      isCrit: boolean
      actorName: string
      visualDice?: VisualDieSpec[]
      rollResult: D20RollResult
    }) => void | Promise<void>
    onClose: () => void
  }

  let {
    config,
    talents = [],
    pilotCallsign,
    onRollPublished,
    onClose,
  }: Props = $props()

  interface TalentAdjState {
    id: string
    name: string
    rank: number
    ranks: ActiveTalentView['ranks']
    acc: number
    diff: number
    expanded: boolean
  }

  let flatAdjust = $state(0)
  let manualAccDiff = $state(0)
  let checkedAccIds = $state<Record<string, boolean>>({})
  let checkedDiffIds = $state<Record<string, boolean>>({})
  let talentAdjustments = $state<TalentAdjState[]>([])
  let showTalents = $state(false)
  let lastResult = $state<D20RollResult | null>(null)
  let initializedKey = ''

  $effect(() => {
    const key = config.id
    if (key !== initializedKey) {
      initializedKey = key
      flatAdjust = 0
      manualAccDiff = config.initialAccDiff ?? 0
      lastResult = null
      const accMap: Record<string, boolean> = {}
      for (const opt of config.accOptions ?? []) {
        accMap[opt.id] = Boolean(opt.defaultChecked)
      }
      checkedAccIds = accMap

      const diffMap: Record<string, boolean> = {}
      for (const opt of config.diffOptions ?? []) {
        diffMap[opt.id] = Boolean(opt.defaultChecked)
      }
      checkedDiffIds = diffMap

      talentAdjustments = talents.map((t) => ({
        id: t.id,
        name: t.name,
        rank: t.rank,
        ranks: t.ranks,
        acc: 0,
        diff: 0,
        expanded: false,
      }))
      showTalents = false
    }
  })

  const totalFlatModifier = $derived(config.baseModifier + flatAdjust)

  const netAccDiff = $derived.by(() => {
    let net = manualAccDiff
    for (const opt of config.accOptions ?? []) {
      if (checkedAccIds[opt.id]) net += opt.delta
    }
    for (const opt of config.diffOptions ?? []) {
      if (checkedDiffIds[opt.id]) net += opt.delta
    }
    for (const t of talentAdjustments) {
      net += t.acc - t.diff
    }
    return net
  })

  function formatSigned(val: number): string {
    return val >= 0 ? `+${val}` : `${val}`
  }

  function formatRollDetail(res: D20RollResult): string {
    const basePart = `d20(${res.rawD20}) + ${config.modifierLabel}(${formatSigned(res.modifier)})`
    const accPart =
      res.netAccDiff !== 0
        ? ` + ${res.netAccDiff > 0 ? 'P' : 'Dif'}(${formatSigned(res.accDiffValue)} [${res.accDiffDice.join(',')}])`
        : ''
    const notes: string[] = []
    for (const opt of [...(config.accOptions ?? []), ...(config.diffOptions ?? [])]) {
      const active = opt.delta >= 0 ? checkedAccIds[opt.id] : checkedDiffIds[opt.id]
      if (active && opt.note) notes.push(opt.note)
    }
    const notesStr = notes.length > 0 ? ` · [${notes.join(' · ')}]` : ''
    const effectPart = config.effectText ? ` · ${config.effectText}` : ''
    return `${basePart}${accPart} = ${res.total}${notesStr}${effectPart}`
  }

  async function executeRoll() {
    const res = rollLancerD20({
      modifier: totalFlatModifier,
      accuracy: netAccDiff > 0 ? netAccDiff : 0,
      difficulty: netAccDiff < 0 ? Math.abs(netAccDiff) : 0,
    })
    lastResult = res

    const detail = formatRollDetail(res)
    if (onRollPublished) {
      await onRollPublished({
        category: config.category,
        title: `${config.title}${config.spendAction ? ` (${config.spendAction.slot === 'quick' ? 'Ação Rápida' : 'Ação Completa'})` : ''}`,
        detail,
        rollTotal: res.total,
        rollBreakdown: detail,
        isCrit: res.isCrit,
        actorName: pilotCallsign,
        visualDice: buildD20VisualDice(res, config.dieRole),
        rollResult: res,
      })
    }
  }

  const accOpts = $derived(config.accOptions ?? [])
  const diffOpts = $derived(config.diffOptions ?? [])
  const hasAnyOptions = $derived(accOpts.length > 0 || diffOpts.length > 0)
  const hasSingleCol = $derived(accOpts.length === 0 || diffOpts.length === 0)
</script>

<div class="rdlg-backdrop" role="dialog" aria-modal="true" aria-label={config.title}>
  <div
    class="rdlg-card"
    class:is-quick={config.accentTone === 'quick'}
    class:is-full={config.accentTone === 'full'}
  >
    <header class="rdlg-header">
      <div class="rdlg-title-wrap">
        <span class="rdlg-kicker mono">{config.kicker}</span>
        <h3 class="rdlg-title">{config.title}</h3>
      </div>
      <button type="button" class="rdlg-close" aria-label="Fechar" onclick={onClose}>×</button>
    </header>

    <div class="rdlg-body">
      {#if config.subtitle}
        <div class="rdlg-mini-profile">
          <span class="rdlg-mp-name">{config.title}</span>
          <span class="rdlg-mp-sep">//</span>
          <span class="rdlg-mp-meta">{config.subtitle}</span>
        </div>
      {/if}

      {#if config.effectText}
        <div class="rdlg-effect-note">{config.effectText}</div>
      {/if}

      <!-- Modificador Fixo -->
      <div class="rdlg-section">
        <div class="rdlg-section-label">Modificador Fixo</div>
        <div class="rdlg-flat-row">
          <div class="rdlg-flat-stat">
            <span class="rdlg-flat-lbl">{config.modifierLabel}:</span>
            <strong class="rdlg-flat-val mono">{formatSigned(config.baseModifier)}</strong>
          </div>
          <div class="rdlg-adj-ctrl">
            <span class="rdlg-adj-lbl">Ajuste Manual:</span>
            <button
              type="button"
              class="rdlg-btn-step mono"
              aria-label="Diminuir bônus"
              onclick={() => flatAdjust--}
            >
              -
            </button>
            <span class="rdlg-adj-val mono">{formatSigned(flatAdjust)}</span>
            <button
              type="button"
              class="rdlg-btn-step mono"
              aria-label="Aumentar bônus"
              onclick={() => flatAdjust++}
            >
              +
            </button>
          </div>
          <div class="rdlg-flat-total">
            <span class="rdlg-flat-lbl">Total:</span>
            <strong class="rdlg-total-val mono">{formatSigned(totalFlatModifier)}</strong>
          </div>
        </div>
      </div>

      <!-- Condições P/Dif configuráveis -->
      {#if hasAnyOptions}
        <div class="rdlg-section">
          <div class="rdlg-acc-diff-grid" class:is-single={hasSingleCol}>
            {#if accOpts.length > 0}
              <div class="rdlg-acc-col">
                <div class="rdlg-col-hdr rdlg-col-acc">+ Precisão</div>
                {#each accOpts as opt (opt.id)}
                  <label class="rdlg-chk-row">
                    <input type="checkbox" bind:checked={checkedAccIds[opt.id]} />
                    <span>{opt.label}</span>
                  </label>
                {/each}
              </div>
            {/if}

            {#if diffOpts.length > 0}
              <div class="rdlg-diff-col">
                <div class="rdlg-col-hdr rdlg-col-diff">- Dificuldade</div>
                {#each diffOpts as opt (opt.id)}
                  <label class="rdlg-chk-row">
                    <input type="checkbox" bind:checked={checkedDiffIds[opt.id]} />
                    <span>{opt.label}</span>
                  </label>
                {/each}
              </div>
            {/if}
          </div>
        </div>
      {/if}

      <!-- Ajuste Manual P/Dif + Saldo -->
      <div class="rdlg-manual-net-row">
        <div class="rdlg-manual-box">
          <button
            type="button"
            class="rdlg-btn-step mono"
            title="Adicionar Dificuldade"
            onclick={() => manualAccDiff--}
          >
            -
          </button>
          <div class="rdlg-manual-center">
            <span class="rdlg-manual-lbl">AJUSTE MANUAL</span>
            <strong
              class="rdlg-manual-val mono"
              class:is-acc={manualAccDiff > 0}
              class:is-diff={manualAccDiff < 0}
            >
              {manualAccDiff > 0
                ? `+${manualAccDiff} Precisão`
                : manualAccDiff < 0
                  ? `${manualAccDiff} Dificuldade`
                  : '0'}
            </strong>
          </div>
          <button
            type="button"
            class="rdlg-btn-step mono"
            title="Adicionar Precisão"
            onclick={() => manualAccDiff++}
          >
            +
          </button>
        </div>

        <div
          class="rdlg-net-badge mono"
          class:is-acc={netAccDiff > 0}
          class:is-diff={netAccDiff < 0}
        >
          {netAccDiff > 0
            ? `+${netAccDiff} PRECISÃO`
            : netAccDiff < 0
              ? `${Math.abs(netAccDiff)} DIFICULDADE`
              : '0 (NEUTRO)'}
        </div>
      </div>

      <!-- Talentos do Piloto -->
      {#if talentAdjustments.length > 0}
        <div class="rdlg-section">
          <button
            type="button"
            class="rdlg-talent-toggle"
            onclick={() => (showTalents = !showTalents)}
          >
            <span>TALENTOS DE {pilotCallsign.toUpperCase()} ({talentAdjustments.length})</span>
            <span class="mono">{showTalents ? '▲' : '▼'}</span>
          </button>
          {#if showTalents}
            <div class="rdlg-talent-list">
              {#each talentAdjustments as t (t.id)}
                <div class="rdlg-talent-item">
                  <div class="rdlg-talent-top">
                    <button
                      type="button"
                      class="rdlg-talent-name-btn"
                      onclick={() => (t.expanded = !t.expanded)}
                    >
                      <span class="rdlg-talent-name">{t.name}</span>
                      <span class="rdlg-talent-rank mono">R{t.rank}</span>
                    </button>
                    <div class="rdlg-talent-adj">
                      <span class="rdlg-t-lbl rdlg-t-acc">+P</span>
                      <button
                        type="button"
                        class="rdlg-btn-xs-step mono"
                        disabled={t.acc <= 0}
                        onclick={() => (t.acc = Math.max(0, t.acc - 1))}
                      >-</button>
                      <span class="mono">+{t.acc}</span>
                      <button
                        type="button"
                        class="rdlg-btn-xs-step mono"
                        onclick={() => t.acc++}
                      >+</button>

                      <span class="rdlg-t-lbl rdlg-t-diff">-D</span>
                      <button
                        type="button"
                        class="rdlg-btn-xs-step mono"
                        disabled={t.diff <= 0}
                        onclick={() => (t.diff = Math.max(0, t.diff - 1))}
                      >-</button>
                      <span class="mono">-{t.diff}</span>
                      <button
                        type="button"
                        class="rdlg-btn-xs-step mono"
                        onclick={() => t.diff++}
                      >+</button>
                    </div>
                  </div>
                  {#if t.expanded && t.ranks.length > 0}
                    <div class="rdlg-talent-ranks">
                      {#each t.ranks as rk (rk.rank)}
                        <div>
                          <strong>R{rk.rank}{rk.name ? ` · ${rk.name}` : ''}:</strong>
                          <span>{rk.description}</span>
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/if}

      <!-- Resultado -->
      {#if lastResult}
        <div class="rdlg-roll-banner" class:is-crit={lastResult.isCrit}>
          <div class="rdlg-rb-kicker">
            {config.category === 'attack' ? 'RESULTADO DO ATAQUE' : 'RESULTADO DO TESTE'}
          </div>
          <div class="rdlg-rb-total mono">
            Total: {lastResult.total}
            {#if lastResult.isCrit}
              <span class="rdlg-rb-crit">[CRÍTICO]</span>
            {/if}
          </div>
          <div class="rdlg-rb-detail mono">{formatRollDetail(lastResult)}</div>
        </div>
      {/if}
    </div>

    <footer class="rdlg-footer">
      <button type="button" class="rdlg-btn-cancel" onclick={onClose}>
        {lastResult ? 'Fechar' : 'Cancelar'}
      </button>
      <div class="rdlg-footer-right">
        <button type="button" class="rdlg-btn-roll" onclick={() => void executeRoll()}>
          Rolar
        </button>
        {#if lastResult}
          <button type="button" class="rdlg-btn-finish" onclick={onClose}>
            Concluir
          </button>
        {/if}
      </div>
    </footer>
  </div>
</div>
