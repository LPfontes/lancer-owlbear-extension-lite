<script lang="ts">
  import {
    inspectWeaponTags,
    rollLancerD20,
    type ActiveTalentView,
    type ActiveWeaponView,
    type D20RollResult,
  } from '@lancer-lite/engine'
  import { buildD20VisualDice, type VisualDieSpec } from '../../lib/dice3d/dice3dStore.ts'

  interface Props {
    weapon: ActiveWeaponView
    grit: number
    techAttack: number
    sensorRange: number
    impaired?: boolean
    engaged?: boolean
    talents?: ActiveTalentView[]
    pilotCallsign: string
    onRollPublished?: (payload: {
      category: 'attack'
      title: string
      detail: string
      rollTotal: number
      rollBreakdown: string
      isCrit: boolean
      actorName: string
      visualDice?: VisualDieSpec[]
    }) => void | Promise<void>
    onFinish?: () => void
    onClose: () => void
  }

  let {
    weapon,
    grit,
    techAttack,
    sensorRange,
    impaired = false,
    engaged = false,
    talents = [],
    pilotCallsign,
    onRollPublished,
    onFinish,
    onClose,
  }: Props = $props()

  const tagSummary = $derived(inspectWeaponTags(weapon.tags, weapon.size))
  const isTechAttack = $derived(
    /tech|tec/i.test(weapon.weaponType) ||
      /tech|tec/i.test(weapon.size) ||
      weapon.tags.some((t) => t.id === 'tg_tech' || /invas[aã]o|tech/i.test(t.name))
  )
  const isRanged = $derived.by(() => {
    if (isTechAttack) return false
    if (/melee|corpo/i.test(weapon.weaponType)) return false
    if (weapon.range.length > 0 && weapon.range.every((r) => /threat|amea/i.test(r.type))) return false
    return true
  })

  const baseModifier = $derived(isTechAttack ? techAttack : grit)
  let flatAdjust = $state(0)
  const totalFlatModifier = $derived(baseModifier + flatAdjust)

  const hasSeekingTag = $derived(
    weapon.tags.some(
      (t) =>
        t.id.toLowerCase() === 'tg_seeking' ||
        /seeking|guiad[ao]/i.test(t.name)
    )
  )

  let accMods = $state({
    accurate: false,
    smart: false,
    seeking: false,
    lockOn: false,
  })

  let diffMods = $state({
    inaccurate: false,
    impaired: false,
    engaged: false,
    lightCover: false,
    heavyCover: false,
    bracedTarget: false,
  })

  let manualAccDiff = $state(0)

  interface TalentAdjState {
    id: string
    name: string
    rank: number
    ranks: ActiveTalentView['ranks']
    acc: number
    diff: number
    expanded: boolean
  }

  let talentAdjustments = $state<TalentAdjState[]>([])
  let showTalents = $state(false)
  let lastResult = $state<D20RollResult | null>(null)
  let initializedKey = ''

  $effect(() => {
    const key = `${weapon.id}_${weapon.instanceKey ?? ''}`
    if (key !== initializedKey) {
      initializedKey = key
      flatAdjust = 0
      manualAccDiff = 0
      lastResult = null
      accMods = {
        accurate: tagSummary.accurate > 0,
        smart: tagSummary.smart,
        seeking: hasSeekingTag,
        lockOn: false,
      }
      diffMods = {
        inaccurate: tagSummary.inaccurate > 0,
        impaired: Boolean(impaired),
        engaged: Boolean(engaged && isRanged),
        lightCover: false,
        heavyCover: false,
        bracedTarget: false,
      }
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

  const netAccDiff = $derived.by(() => {
    let acc = 0
    let diff = 0

    if (accMods.accurate) acc += Math.max(1, tagSummary.accurate)
    if (accMods.lockOn) acc += 1

    if (diffMods.inaccurate) diff += Math.max(1, tagSummary.inaccurate)
    if (diffMods.impaired) diff += 1
    if (diffMods.engaged) diff += 1
    if (diffMods.lightCover) diff += 1
    if (diffMods.heavyCover) diff += 2
    if (diffMods.bracedTarget) diff += 1

    if (manualAccDiff > 0) acc += manualAccDiff
    else if (manualAccDiff < 0) diff += Math.abs(manualAccDiff)

    for (const t of talentAdjustments) {
      acc += t.acc
      diff += t.diff
    }

    return acc - diff
  })

  const rangeString = $derived.by(() => {
    if (weapon.range.length > 0) {
      return weapon.range.map((r) => `${r.type} ${r.val}`).join(', ')
    }
    return isTechAttack ? `Sensores ${sensorRange}` : 'Alcance 10'
  })

  const damageString = $derived.by(() => {
    if (weapon.damage.length > 0) {
      return weapon.damage.map((d) => `${d.val} ${d.type}`).join(' + ')
    }
    return isTechAttack ? 'Calor 2' : 'Dano'
  })

  function formatSigned(val: number): string {
    return val >= 0 ? `+${val}` : `${val}`
  }

  function formatRollDetail(res: D20RollResult): string {
    const basePart = `d20(${res.rawD20}) + ${baseModifier >= 0 ? `Bônus(+${res.modifier})` : `Bônus(${res.modifier})`}`
    const accPart =
      res.netAccDiff !== 0
        ? ` + ${res.netAccDiff > 0 ? 'P' : 'Dif'}(${formatSigned(res.accDiffValue)} [${res.accDiffDice.join(',')}])`
        : ''
    const notes: string[] = []
    if (accMods.smart) notes.push('Alvo: Def-E')
    if (accMods.seeking) notes.push('Guiada')
    if (accMods.lockOn) notes.push('Trava de Mira')
    if (diffMods.lightCover) notes.push('Cobertura Leve')
    if (diffMods.heavyCover) notes.push('Cobertura Pesada')
    if (diffMods.bracedTarget) notes.push('Alvo Suportando')
    if (tagSummary.reliable > 0) notes.push(`Confiável ${tagSummary.reliable}`)
    const notesStr = notes.length > 0 ? ` · [${notes.join(' · ')}]` : ''
    return `${basePart}${accPart} = ${res.total} | ${rangeString} | ${damageString}${notesStr}`
  }

  async function executeRoll() {
    const res = rollLancerD20({
      modifier: totalFlatModifier,
      accuracy: netAccDiff > 0 ? netAccDiff : 0,
      difficulty: netAccDiff < 0 ? Math.abs(netAccDiff) : 0,
    })
    lastResult = res

    const detail = formatRollDetail(res)
    const labelPrefix = isTechAttack ? 'Ataque Tecnológico' : 'Ataque'
    if (onRollPublished) {
      await onRollPublished({
        category: 'attack',
        title: `${labelPrefix}: ${weapon.name}`,
        detail,
        rollTotal: res.total,
        rollBreakdown: detail,
        isCrit: res.isCrit,
        actorName: pilotCallsign,
        visualDice: buildD20VisualDice(res, 'd20'),
      })
    }
  }

  function finishAndClose() {
    onFinish?.()
    onClose()
  }
</script>

<div class="dlg-backdrop" role="dialog" aria-modal="true" aria-label={`Ataque: ${weapon.name}`}>
  <div class="dlg-card">
    <header class="dlg-header">
      <div class="dlg-title-wrap">
        <span class="dlg-kicker mono">{isTechAttack ? 'ATAQUE TECNOLÓGICO' : 'ATAQUE DE ARMA'}</span>
        <h3 class="dlg-title">{weapon.name}</h3>
      </div>
      <button type="button" class="dlg-close" aria-label="Fechar" onclick={onClose}>×</button>
    </header>

    <div class="dlg-body">
      <!-- Mini perfil da arma -->
      <div class="mini-profile">
        <span class="mp-name">{weapon.name}</span>
        <span class="mp-sep">//</span>
        <span class="mp-meta">{rangeString}</span>
        <span class="mp-sep">//</span>
        <span class="mp-dmg">{damageString}</span>
      </div>

      <!-- Modificador fixo -->
      <div class="hud-section">
        <div class="section-label">Modificador Fixo</div>
        <div class="flat-row">
          <div class="flat-stat">
            <span class="flat-lbl">{isTechAttack ? 'Ataque Tec.' : 'Brio'}:</span>
            <strong class="flat-val mono">{formatSigned(baseModifier)}</strong>
          </div>
          <div class="adj-ctrl">
            <span class="adj-lbl">Ajuste Manual:</span>
            <button type="button" class="btn-step mono" aria-label="Diminuir bônus" onclick={() => flatAdjust--}>-</button>
            <span class="adj-val mono">{formatSigned(flatAdjust)}</span>
            <button type="button" class="btn-step mono" aria-label="Aumentar bônus" onclick={() => flatAdjust++}>+</button>
          </div>
          <div class="flat-total">
            <span class="flat-lbl">Total:</span>
            <strong class="total-val mono">{formatSigned(totalFlatModifier)}</strong>
          </div>
        </div>
      </div>

      <!-- Precisão & Dificuldade -->
      <div class="hud-section">
        <div class="acc-diff-grid">
          <div class="acc-col">
            <div class="col-hdr col-acc">+ Precisão</div>
            <label class="chk-row">
              <input type="checkbox" bind:checked={accMods.accurate} />
              <span>Precisa (+{Math.max(1, tagSummary.accurate)} P)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={accMods.smart} />
              <span>Inteligente (Def-E)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={accMods.seeking} />
              <span>Guiada (ignora cobertura)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={accMods.lockOn} />
              <span>Trava de Mira (+1 P)</span>
            </label>
          </div>

          <div class="diff-col">
            <div class="col-hdr col-diff">- Dificuldade</div>
            <label class="chk-row">
              <input type="checkbox" bind:checked={diffMods.inaccurate} />
              <span>Imprecisa (+{Math.max(1, tagSummary.inaccurate)} Dif)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={diffMods.impaired} />
              <span>Impedido (+1 Dif)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={diffMods.engaged} />
              <span>Engajado (+1 Dif)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={diffMods.lightCover} />
              <span>Cobertura Leve (+1 Dif)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={diffMods.heavyCover} />
              <span>Cobertura Pesada (+2 Dif)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={diffMods.bracedTarget} />
              <span>Alvo Suportando (+1 Dif)</span>
            </label>
          </div>
        </div>
      </div>

      <!-- Ajuste manual P/Dif + Saldo total -->
      <div class="manual-net-row">
        <div class="hud-section manual-box">
          <button
            type="button"
            class="btn-step mono"
            title="Adicionar Dificuldade"
            onclick={() => manualAccDiff--}
          >
            -
          </button>
          <div class="manual-center">
            <span class="manual-lbl">AJUSTE MANUAL</span>
            <strong
              class="manual-val mono"
              class:is-acc={manualAccDiff > 0}
              class:is-diff={manualAccDiff < 0}
            >
              {manualAccDiff > 0 ? `+${manualAccDiff} Precisão` : manualAccDiff < 0 ? `${manualAccDiff} Dificuldade` : '0'}
            </strong>
          </div>
          <button
            type="button"
            class="btn-step mono"
            title="Adicionar Precisão"
            onclick={() => manualAccDiff++}
          >
            +
          </button>
        </div>

        <div
          class="net-badge mono"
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

      <!-- Talentos do Piloto (opcional colapsável para não poluir em janelas compactas) -->
      {#if talentAdjustments.length > 0}
        <div class="hud-section">
          <button
            type="button"
            class="talent-toggle"
            onclick={() => (showTalents = !showTalents)}
          >
            <span>TALENTOS DE {pilotCallsign.toUpperCase()} ({talentAdjustments.length})</span>
            <span class="mono">{showTalents ? '▲' : '▼'}</span>
          </button>
          {#if showTalents}
            <div class="talent-list">
              {#each talentAdjustments as t (t.id)}
                <div class="talent-item">
                  <div class="talent-top">
                    <button
                      type="button"
                      class="talent-name-btn"
                      onclick={() => (t.expanded = !t.expanded)}
                    >
                      <span class="talent-name">{t.name}</span>
                      <span class="talent-rank mono">R{t.rank}</span>
                    </button>
                    <div class="talent-adj">
                      <span class="t-lbl t-acc">+P</span>
                      <button
                        type="button"
                        class="btn-xs-step mono"
                        disabled={t.acc <= 0}
                        onclick={() => (t.acc = Math.max(0, t.acc - 1))}
                      >-</button>
                      <span class="mono">+{t.acc}</span>
                      <button
                        type="button"
                        class="btn-xs-step mono"
                        onclick={() => t.acc++}
                      >+</button>

                      <span class="t-lbl t-diff">-D</span>
                      <button
                        type="button"
                        class="btn-xs-step mono"
                        disabled={t.diff <= 0}
                        onclick={() => (t.diff = Math.max(0, t.diff - 1))}
                      >-</button>
                      <span class="mono">-{t.diff}</span>
                      <button
                        type="button"
                        class="btn-xs-step mono"
                        onclick={() => t.diff++}
                      >+</button>
                    </div>
                  </div>
                  {#if t.expanded && t.ranks.length > 0}
                    <div class="talent-ranks">
                      {#each t.ranks as rk (rk.rank)}
                        <div class="rk-line">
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

      <!-- Resultado da Rolagem -->
      {#if lastResult}
        <div class="roll-banner" class:is-crit={lastResult.isCrit}>
          <div class="rb-kicker">RESULTADO DO ATAQUE</div>
          <div class="rb-total mono">
            Total: {lastResult.total}
            {#if lastResult.isCrit}
              <span class="rb-crit">[CRÍTICO]</span>
            {/if}
          </div>
          <div class="rb-detail mono">{formatRollDetail(lastResult)}</div>
        </div>
      {/if}
    </div>

    <footer class="dlg-footer">
      <button type="button" class="btn-cancel" onclick={onClose}>Cancelar</button>
      <div class="footer-right">
        <button type="button" class="btn-roll" onclick={() => void executeRoll()}>
          Rolar
        </button>
        {#if lastResult}
          <button type="button" class="btn-finish" onclick={finishAndClose}>
            Concluir
          </button>
        {/if}
      </div>
    </footer>
  </div>
</div>

<style>
  .dlg-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.72);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 10px;
    z-index: 120;
  }

  .dlg-card {
    width: 100%;
    max-width: 520px;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-top: 3px solid var(--secondary);
    border-radius: 0;
    color: var(--stark);
  }

  .dlg-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
  }

  .dlg-title-wrap {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .dlg-kicker {
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: var(--secondary);
  }

  .dlg-title {
    margin: 0;
    font-size: 13px;
    font-weight: 800;
    color: var(--stark);
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dlg-close {
    width: 24px;
    height: 24px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
    color: var(--stark);
    font-size: 15px;
    font-weight: 700;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .dlg-close:hover {
    background: var(--surface-hover);
  }

  .dlg-body {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
  }

  .mini-profile {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    font-size: 11px;
  }

  .mp-name {
    font-weight: 800;
    color: var(--stark);
  }

  .mp-sep {
    color: var(--subtle);
  }

  .mp-meta {
    color: var(--subtle);
  }

  .mp-dmg {
    color: var(--accent);
    font-weight: 700;
  }

  .hud-section {
    border: 1px solid var(--panel-border);
    background: var(--bg);
  }

  .section-label {
    padding: 4px 8px;
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--subtle);
    border-bottom: 1px solid var(--panel-border);
    background: var(--surface);
  }

  .flat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 7px 8px;
    font-size: 12px;
  }

  .flat-stat,
  .adj-ctrl,
  .flat-total {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .flat-lbl,
  .adj-lbl {
    color: var(--subtle);
    font-size: 11px;
  }

  .flat-val {
    color: var(--accent);
  }

  .total-val {
    color: var(--primary);
    font-size: 13px;
  }

  .btn-step {
    width: 24px;
    height: 24px;
    border: 1px solid var(--panel-border);
    background: var(--panel);
    color: var(--stark);
    font-size: 13px;
    font-weight: 800;
  }

  .btn-step:hover {
    background: var(--surface-hover);
  }

  .adj-val {
    min-width: 24px;
    text-align: center;
    font-weight: 700;
  }

  .acc-diff-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }

  .acc-col,
  .diff-col {
    padding: 7px 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .acc-col {
    border-right: 1px solid var(--panel-border);
  }

  .col-hdr {
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 2px;
  }

  .col-acc {
    color: var(--success);
  }

  .col-diff {
    color: var(--error);
  }

  .chk-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text);
    cursor: pointer;
  }

  .chk-row input {
    accent-color: var(--secondary);
    margin: 0;
  }

  .manual-net-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    align-items: stretch;
  }

  .manual-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 8px;
  }

  .manual-center {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }

  .manual-lbl {
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--subtle);
  }

  .manual-val {
    font-size: 12px;
    color: var(--stark);
  }

  .manual-val.is-acc,
  .net-badge.is-acc {
    color: var(--success);
    border-color: var(--success);
  }

  .manual-val.is-diff,
  .net-badge.is-diff {
    color: var(--error);
    border-color: var(--error);
  }

  .net-badge {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 6px 8px;
    border: 1px solid var(--panel-border);
    background: var(--panel);
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: var(--text);
  }

  .talent-toggle {
    width: 100%;
    padding: 6px 8px;
    border: none;
    background: var(--surface);
    color: var(--text);
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.06em;
    display: flex;
    align-items: center;
    justify-content: space-between;
    text-align: left;
  }

  .talent-toggle:hover {
    background: var(--surface-hover);
  }

  .talent-list {
    border-top: 1px solid var(--panel-border);
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .talent-item {
    border: 1px solid var(--panel-border);
    background: var(--surface);
    padding: 5px 7px;
  }

  .talent-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .talent-name-btn {
    border: none;
    background: transparent;
    padding: 0;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    text-align: left;
  }

  .talent-name {
    font-size: 11px;
    font-weight: 700;
    color: var(--stark);
  }

  .talent-rank {
    font-size: 10px;
    padding: 1px 4px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    color: var(--accent);
  }

  .talent-adj {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
  }

  .t-lbl {
    font-weight: 800;
    margin-left: 4px;
  }

  .t-acc {
    color: var(--success);
  }

  .t-diff {
    color: var(--error);
  }

  .btn-xs-step {
    width: 20px;
    height: 20px;
    border: 1px solid var(--panel-border);
    background: var(--panel);
    color: var(--stark);
    font-size: 11px;
    font-weight: 800;
  }

  .btn-xs-step:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .talent-ranks {
    margin-top: 5px;
    padding-top: 5px;
    border-top: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    color: var(--text);
  }

  .roll-banner {
    padding: 8px 10px;
    background: var(--panel);
    border: 1px solid var(--secondary);
    border-left: 3px solid var(--secondary);
  }

  .roll-banner.is-crit {
    border-color: var(--warning);
    border-left-color: var(--warning);
  }

  .rb-kicker {
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: var(--subtle);
  }

  .rb-total {
    font-size: 18px;
    font-weight: 800;
    color: var(--stark);
    margin: 2px 0;
  }

  .rb-crit {
    margin-left: 6px;
    font-size: 12px;
    color: var(--warning);
  }

  .rb-detail {
    font-size: 11px;
    color: var(--text);
  }

  .dlg-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    background: var(--panel);
    border-top: 1px solid var(--panel-border);
  }

  .footer-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .btn-cancel,
  .btn-roll,
  .btn-finish {
    padding: 6px 12px;
    border: 1px solid var(--panel-border);
    border-radius: 0;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .btn-cancel {
    background: var(--surface);
    color: var(--subtle);
  }

  .btn-cancel:hover {
    background: var(--surface-hover);
    color: var(--stark);
  }

  .btn-roll {
    background: var(--primary);
    border-color: var(--accent);
    color: var(--stark);
  }

  .btn-roll:hover {
    background: var(--active);
  }

  .btn-finish {
    background: var(--surface);
    border-color: var(--success);
    color: var(--success);
  }

  .btn-finish:hover {
    background: var(--surface-hover);
  }
</style>
