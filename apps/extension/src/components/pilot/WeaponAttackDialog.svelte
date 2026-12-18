<script lang="ts">
  import '../../styles/rollDialog.css'
  import {
    inspectWeaponTags,
    rollLancerD20,
    type ActiveTalentView,
    type ActiveWeaponView,
    type D20RollResult,
  } from '@lancer-lite/engine'
  import { buildD20VisualDice, type VisualDieSpec } from '../../lib/dice3d/dice3dStore.ts'
  import { formatDamageListPt, formatRangeListPt } from '../../lib/lancerTerms.ts'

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
      return formatRangeListPt(weapon.range)
    }
    return isTechAttack ? `Sensores ${sensorRange}` : 'Alcance 10'
  })

  const damageString = $derived.by(() => {
    if (weapon.damage.length > 0) {
      return formatDamageListPt(weapon.damage)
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

<div class="rdlg-backdrop" role="dialog" aria-modal="true" aria-label={`Ataque: ${weapon.name}`}>
  <div class="rdlg-card">
    <header class="rdlg-header">
      <div class="rdlg-title-wrap">
        <span class="rdlg-kicker mono">{isTechAttack ? 'ATAQUE TECNOLÓGICO' : 'ATAQUE DE ARMA'}</span>
        <h3 class="rdlg-title">{weapon.name}</h3>
      </div>
      <button type="button" class="rdlg-close" aria-label="Fechar" onclick={onClose}>×</button>
    </header>

    <div class="rdlg-body">
      <!-- Mini perfil da arma -->
      <div class="rdlg-mini-profile">
        <span class="rdlg-mp-name">{weapon.name}</span>
        <span class="rdlg-mp-sep">//</span>
        <span class="rdlg-mp-meta">{rangeString}</span>
        <span class="rdlg-mp-sep">//</span>
        <span class="rdlg-mp-dmg">{damageString}</span>
      </div>
      {#if tagSummary.arcing || tagSummary.seeking || tagSummary.thrown > 0 || tagSummary.ordnance || tagSummary.reliable > 0 || tagSummary.dangerZone || tagSummary.ap || tagSummary.overkill}
        <div class="tactical-tags mono">
          {#if tagSummary.arcing}<span class="ttag">Arco (ignora LoS)</span>{/if}
          {#if tagSummary.seeking}<span class="ttag">Guiada (ignora cobertura/LoS)</span>{/if}
          {#if tagSummary.thrown > 0}<span class="ttag">Arremessável {tagSummary.thrown}</span>{/if}
          {#if tagSummary.ordnance}<span class="ttag">Artilharia</span>{/if}
          {#if tagSummary.ap}<span class="ttag">AP</span>{/if}
          {#if tagSummary.reliable > 0}<span class="ttag">Confiável {tagSummary.reliable}</span>{/if}
          {#if tagSummary.overkill}<span class="ttag">Excesso</span>{/if}
          {#if tagSummary.dangerZone}<span class="ttag">Zona de Perigo</span>{/if}
        </div>
      {/if}

      <!-- Modificador fixo -->
      <div class="rdlg-section">
        <div class="rdlg-section-label">Modificador Fixo</div>
        <div class="rdlg-flat-row">
          <div class="rdlg-flat-stat">
            <span class="rdlg-flat-lbl">{isTechAttack ? 'Ataque Tec.' : 'Brio'}:</span>
            <strong class="rdlg-flat-val mono">{formatSigned(baseModifier)}</strong>
          </div>
          <div class="rdlg-adj-ctrl">
            <span class="rdlg-adj-lbl">Ajuste Manual:</span>
            <button type="button" class="rdlg-btn-step mono" aria-label="Diminuir bônus" onclick={() => flatAdjust--}>-</button>
            <span class="rdlg-adj-val mono">{formatSigned(flatAdjust)}</span>
            <button type="button" class="rdlg-btn-step mono" aria-label="Aumentar bônus" onclick={() => flatAdjust++}>+</button>
          </div>
          <div class="rdlg-flat-total">
            <span class="rdlg-flat-lbl">Total:</span>
            <strong class="rdlg-total-val mono">{formatSigned(totalFlatModifier)}</strong>
          </div>
        </div>
      </div>

      <!-- Precisão & Dificuldade -->
      <div class="rdlg-section">
        <div class="rdlg-acc-diff-grid">
          <div class="rdlg-acc-col">
            <div class="rdlg-col-hdr rdlg-col-acc">+ Precisão</div>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={accMods.accurate} />
              <span>Precisa (+{Math.max(1, tagSummary.accurate)} P)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={accMods.smart} />
              <span>Inteligente (Def-E)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={accMods.seeking} />
              <span>Guiada (ignora cobertura)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={accMods.lockOn} />
              <span>Trava de Mira (+1 P)</span>
            </label>
          </div>

          <div class="rdlg-diff-col">
            <div class="rdlg-col-hdr rdlg-col-diff">- Dificuldade</div>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={diffMods.inaccurate} />
              <span>Imprecisa (+{Math.max(1, tagSummary.inaccurate)} Dif)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={diffMods.impaired} />
              <span>Impedido (+1 Dif)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={diffMods.engaged} />
              <span>Engajado (+1 Dif)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={diffMods.lightCover} />
              <span>Cobertura Leve (+1 Dif)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={diffMods.heavyCover} />
              <span>Cobertura Pesada (+2 Dif)</span>
            </label>
            <label class="rdlg-chk-row">
              <input type="checkbox" bind:checked={diffMods.bracedTarget} />
              <span>Alvo Suportando (+1 Dif)</span>
            </label>
          </div>
        </div>
      </div>

      <!-- Ajuste manual P/Dif + Saldo total -->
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
              {manualAccDiff > 0 ? `+${manualAccDiff} Precisão` : manualAccDiff < 0 ? `${manualAccDiff} Dificuldade` : '0'}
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

      <!-- Talentos do Piloto (opcional colapsável para não poluir em janelas compactas) -->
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

      <!-- Resultado da Rolagem -->
      {#if lastResult}
        <div class="rdlg-roll-banner" class:is-crit={lastResult.isCrit}>
          <div class="rdlg-rb-kicker">RESULTADO DO ATAQUE</div>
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
      <button type="button" class="rdlg-btn-cancel" onclick={onClose}>Cancelar</button>
      <div class="rdlg-footer-right">
        <button type="button" class="rdlg-btn-roll" onclick={() => void executeRoll()}>
          Rolar
        </button>
        {#if lastResult}
          <button type="button" class="rdlg-btn-finish" onclick={finishAndClose}>
            Concluir
          </button>
        {/if}
      </div>
    </footer>
  </div>
</div>

<style>
  .tactical-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .ttag {
    padding: 1px 6px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    color: var(--text);
    font-size: 10px;
  }
</style>
