<script lang="ts">
  import { rollDamageExpression, rollLancerD20, type DamageType } from '@lancer-lite/engine'
  import { localizeDamageType } from '../../lib/lancerTerms.ts'
  import {
    DICE_THEMES,
    DICE_THEME_ORDER,
    DIE_PREVIEW_URLS,
    type DiceThemeId,
    type SupportedDieSides,
  } from '../../lib/dice3d/diceMeshes.ts'
  import {
    getDice3DTheme,
    setDice3DTheme,
    type VisualDieSpec,
  } from '../../lib/dice3d/dice3dStore.ts'

  export type DicePoolCounts = Record<SupportedDieSides, number>

  export type ManualRollType =
    | 'roll'
    | 'attack'
    | 'check'
    | 'damage:Kinetic'
    | 'damage:Energy'
    | 'damage:Explosive'
    | 'damage:Burn'
    | 'damage:Heat'
    | 'structure'
    | 'heat'

  export interface ManualRollPayload {
    title: string
    detail: string
    total: number
    isCrit: boolean
    hidden: boolean
    category: 'roll' | 'attack' | 'check' | 'damage' | 'structure' | 'heat'
    damageType?: DamageType
    visualDice: VisualDieSpec[]
  }

  interface RecentManualRoll {
    id: string
    label: string
    counts: DicePoolCounts
    bonus: number
    accDiff: number
    rollType?: ManualRollType
  }

  interface Props {
    onRoll: (payload: ManualRollPayload) => void | Promise<void>
    onPoolChange?: (summary: {
      hasDice: boolean
      label: string
      hidden: boolean
    }) => void
  }

  let { onRoll, onPoolChange }: Props = $props()

  const DIE_ORDER: SupportedDieSides[] = [4, 6, 8, 10, 12, 20, 100]
  const HISTORY_KEY = 'lancer_lite_manual_dice_history'

  let theme = $state<DiceThemeId>(getDice3DTheme())
  let counts = $state<DicePoolCounts>({
    4: 0,
    6: 0,
    8: 0,
    10: 0,
    12: 0,
    20: 0,
    100: 0,
  })
  let bonus = $state(0)
  let accDiff = $state(0)
  let hiddenRoll = $state(false)
  let activeMenu = $state<'extras' | 'history' | null>(null)
  let history = $state<RecentManualRoll[]>(loadHistory())

  function loadHistory(): RecentManualRoll[] {
    try {
      const raw = localStorage.getItem(HISTORY_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed.slice(0, 8) : []
    } catch {
      return []
    }
  }

  function saveHistory(list: RecentManualRoll[]) {
    history = list.slice(0, 8)
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history))
    } catch {
      // ignore storage errors
    }
  }

  const totalDiceCount = $derived(
    DIE_ORDER.reduce((sum, s) => sum + (counts[s] ?? 0), 0)
  )

  const poolLabel = $derived(formatPoolLabel(counts, bonus, accDiff))

  $effect(() => {
    onPoolChange?.({
      hasDice: totalDiceCount > 0,
      label: poolLabel,
      hidden: hiddenRoll,
    })
  })

  function formatPoolLabel(c: DicePoolCounts, b: number, ad: number): string {
    const parts: string[] = []
    for (const s of DIE_ORDER) {
      const qty = c[s] ?? 0
      if (qty > 0) parts.push(`${qty}d${s}`)
    }
    if (b > 0) parts.push(`+${b}`)
    else if (b < 0) parts.push(`${b}`)
    if (ad > 0) parts.push(`+${ad}P`)
    else if (ad < 0) parts.push(`${ad}D`)
    return parts.join(' ')
  }

  function cycleTheme() {
    const idx = DICE_THEME_ORDER.indexOf(theme)
    const next = DICE_THEME_ORDER[(idx + 1) % DICE_THEME_ORDER.length]
    theme = next
    setDice3DTheme(next)
  }

  function incrementDie(sides: SupportedDieSides) {
    counts = { ...counts, [sides]: Math.min(12, (counts[sides] ?? 0) + 1) }
  }

  function decrementDie(sides: SupportedDieSides, ev?: MouseEvent) {
    ev?.preventDefault()
    const cur = counts[sides] ?? 0
    if (cur <= 0) return
    counts = { ...counts, [sides]: cur - 1 }
  }

  export function clearSelection() {
    counts = { 4: 0, 6: 0, 8: 0, 10: 0, 12: 0, 20: 0, 100: 0 }
    bonus = 0
    accDiff = 0
  }

  function resolveManualRollMeta(rollType: ManualRollType): {
    category: ManualRollPayload['category']
    damageType?: DamageType
    titlePrefix: string
    shortTag?: string
  } {
    if (rollType.startsWith('damage:')) {
      const damageType = rollType.slice('damage:'.length) as DamageType
      const localized = localizeDamageType(damageType)
      return {
        category: 'damage',
        damageType,
        titlePrefix: `Dano ${localized}`,
        shortTag: localized,
      }
    }
    switch (rollType) {
      case 'attack':
        return { category: 'attack', titlePrefix: 'Ataque' }
      case 'check':
        return { category: 'check', titlePrefix: 'Teste' }
      case 'structure':
        return { category: 'structure', titlePrefix: 'Estrutura' }
      case 'heat':
        return { category: 'heat', titlePrefix: 'Calor' }
      default:
        return { category: 'roll', titlePrefix: 'Rolagem' }
    }
  }

  function executePool(
    c: DicePoolCounts,
    b: number,
    ad: number,
    recordHistory: boolean,
    rollType: ManualRollType = 'roll'
  ) {
    const countTotal = DIE_ORDER.reduce((sum, s) => sum + (c[s] ?? 0), 0)
    if (countTotal === 0) return

    const label = formatPoolLabel(c, b, ad)
    const meta = resolveManualRollMeta(rollType)
    const visualDice: VisualDieSpec[] = []
    const rollParts: string[] = []
    let diceSum = 0
    let isCrit = false

    // If rolling a single d20 (plus optional acc/diff), use official LANCER d20 resolver
    const onlyOneD20 =
      (c[20] ?? 0) === 1 &&
      DIE_ORDER.every((s) => s === 20 || (c[s] ?? 0) === 0)

    if (onlyOneD20) {
      const res = rollLancerD20({
        modifier: b,
        accuracy: ad > 0 ? ad : 0,
        difficulty: ad < 0 ? Math.abs(ad) : 0,
      })
      diceSum = res.total
      isCrit = res.isCrit
      visualDice.push({ sides: 20, value: res.rawD20, role: 'd20' })
      const modRole = res.netAccDiff >= 0 ? 'acc' : 'diff'
      for (const d of res.accDiffDice) {
        visualDice.push({ sides: 6, value: d, role: modRole })
      }
      const accTxt =
        res.accDiffDice.length > 0
          ? ` ${res.netAccDiff >= 0 ? '+' : '-'} d6[${res.accDiffDice.join(',')}]`
          : ''
      const bonusTxt = b !== 0 ? ` ${b >= 0 ? '+' : ''}${b}` : ''
      rollParts.push(`d20(${res.rawD20})${bonusTxt}${accTxt}`)
    } else {
      for (const s of DIE_ORDER) {
        const qty = c[s] ?? 0
        if (qty <= 0) continue
        if (s === 100) {
          const vals: number[] = []
          for (let i = 0; i < qty; i++) {
            const tens = Math.floor(Math.random() * 10) * 10
            const val = tens === 0 ? 100 : tens
            vals.push(val)
            visualDice.push({ sides: 100, value: tens === 0 ? 0 : tens, role: 'd20' })
            diceSum += val
          }
          rollParts.push(`d100[${vals.join('+')}]`)
        } else {
          const r = rollDamageExpression(`${qty}d${s}`)
          diceSum += r.total
          if (s === 20 && r.keptRolls.some((v) => v >= 20)) isCrit = true
          for (const v of r.keptRolls) {
            visualDice.push({
              sides: s,
              value: v,
              role: s === 20 ? 'd20' : 'dmg',
            })
          }
          rollParts.push(`d${s}[${r.keptRolls.join('+')}]`)
        }
      }

      if (b !== 0) {
        diceSum += b
        rollParts.push(b > 0 ? `+${b}` : `${b}`)
      }

      if (ad !== 0) {
        const absAd = Math.abs(ad)
        const adDice: number[] = []
        for (let i = 0; i < absAd; i++) {
          const v = Math.floor(Math.random() * 6) + 1
          adDice.push(v)
          visualDice.push({ sides: 6, value: v, role: ad > 0 ? 'acc' : 'diff' })
        }
        const high = Math.max(...adDice)
        diceSum += ad > 0 ? high : -high
        rollParts.push(`${ad > 0 ? '+' : '-'}d6[${adDice.join(',')}]`)
      }
    }

    const histLabel = rollType === 'roll' ? label : `${meta.titlePrefix} · ${label}`
    if (recordHistory) {
      const entry: RecentManualRoll = {
        id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: histLabel,
        counts: { ...c },
        bonus: b,
        accDiff: ad,
        rollType,
      }
      const deduped = history.filter((h) => h.label !== histLabel)
      saveHistory([entry, ...deduped])
    }

    clearSelection()
    activeMenu = null

    const typeSuffix = meta.shortTag ? ` · ${meta.shortTag}` : ''
    void onRoll({
      title: `${meta.titlePrefix} · ${label}`,
      detail: `${rollParts.join(' ')}${typeSuffix} (${label})`,
      total: diceSum,
      isCrit,
      hidden: hiddenRoll,
      category: meta.category,
      damageType: meta.damageType,
      visualDice,
    })
  }

  export function rollSelected(rollType: ManualRollType = 'roll') {
    executePool(counts, bonus, accDiff, true, rollType)
  }

  function rerollFromHistory(item: RecentManualRoll) {
    executePool(item.counts, item.bonus, item.accDiff, false, item.rollType ?? 'roll')
  }
</script>

<aside class="dice-sidebar" aria-label="Selecionador de dados">
  <!-- Tema / Set -->
  <button
    type="button"
    class="sb-icon-btn sb-theme-btn"
    style:border-bottom-color={DICE_THEMES[theme].d20.body}
    title={`Tema dos dados 3D: ${DICE_THEMES[theme].label} (clique para alternar)`}
    aria-label="Mudar tema dos dados"
    onclick={cycleTheme}
  >
    <img src={DIE_PREVIEW_URLS[20]} alt="" class="sb-die-img is-small" />
    <span class="sb-theme-tag mono">{DICE_THEMES[theme].shortLabel}</span>
  </button>

  <hr class="sb-div" />

  <!-- Botões d4..d100 com badges -->
  <div class="sb-dice-col">
    {#each DIE_ORDER as sides (sides)}
      {@const qty = counts[sides] ?? 0}
      <div class="sb-die-wrap">
        <button
          type="button"
          class="sb-die-btn"
          class:is-selected={qty > 0}
          title={`d${sides} (clique +1 · botão direito -1)`}
          aria-label={`Adicionar d${sides}`}
          onclick={() => incrementDie(sides)}
          oncontextmenu={(e) => decrementDie(sides, e)}
        >
          <img src={DIE_PREVIEW_URLS[sides]} alt={`d${sides}`} class="sb-die-img" />
        </button>
        {#if qty > 0}
          <span class="sb-badge mono">{qty}</span>
        {/if}
      </div>
    {/each}
  </div>

  <hr class="sb-div" />

  <!-- Ocultar Rolagem (Olho) -->
  <button
    type="button"
    class="sb-icon-btn"
    class:is-active={hiddenRoll}
    title={hiddenRoll ? 'Rolagem Oculta (Sussurro GM)' : 'Rolagem Visível para Todos'}
    aria-label={hiddenRoll ? 'Mostrar Rolagem' : 'Ocultar Rolagem'}
    onclick={() => (hiddenRoll = !hiddenRoll)}
  >
    {#if hiddenRoll}
      <svg viewBox="0 0 24 24" class="sb-svg">
        <path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46A11.804 11.804 0 0 0 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78 3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z" />
      </svg>
    {:else}
      <svg viewBox="0 0 24 24" class="sb-svg">
        <path d="M12 4C7 4 2.73 7.11 1 11.5 2.73 15.89 7 19 12 19s9.27-3.11 11-7.5C21.27 7.11 17 4 12 4zm0 12.5c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z" />
      </svg>
    {/if}
  </button>

  <!-- Bônus Fixo & Precisão/Dificuldade (+/-) -->
  <button
    type="button"
    class="sb-icon-btn mono"
    class:is-active={activeMenu === 'extras' || bonus !== 0 || accDiff !== 0}
    title="Modificador Fixo e Precisão/Dificuldade (+/-)"
    aria-label="Modificadores"
    onclick={() => (activeMenu = activeMenu === 'extras' ? null : 'extras')}
  >
    <span class="sb-plusminus">+/-</span>
  </button>

  <!-- Histórico -->
  <button
    type="button"
    class="sb-icon-btn"
    class:is-active={activeMenu === 'history'}
    title="Histórico de Rolagens Manuais"
    aria-label="Histórico"
    onclick={() => (activeMenu = activeMenu === 'history' ? null : 'history')}
  >
    <svg viewBox="0 0 24 24" class="sb-svg">
      <path d="M14.73 13.31c1.13-1.55 1.63-3.58.98-5.74-.68-2.23-2.57-3.98-4.85-4.44-4.65-.93-8.66 3.09-7.72 7.73.46 2.29 2.21 4.18 4.44 4.85 2.16.65 4.19.15 5.74-.98l5.56 5.56c.39.39 1.02.39 1.41 0 .39-.39.39-1.02 0-1.41l-5.56-5.57zM9.5 14C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" />
      <path d="M10.29 8.44 9.5 6l-.79 2.44H6.25l2.01 1.59-.77 2.47 2.01-1.53 2.01 1.53-.77-2.47 2.01-1.59z" />
    </svg>
  </button>

  {#if activeMenu === 'extras'}
    <div class="sb-popover" role="dialog" aria-label="Modificadores">
      <div class="pop-hdr">
        <span>Modificadores</span>
        <button type="button" class="pop-close" onclick={() => (activeMenu = null)}>×</button>
      </div>
      <div class="pop-row">
        <span class="pop-lbl">Bônus (+/-)</span>
        <div class="pop-ctrl">
          <button type="button" class="step-btn mono" onclick={() => bonus--}>-</button>
          <span class="step-val mono">{bonus >= 0 ? `+${bonus}` : bonus}</span>
          <button type="button" class="step-btn mono" onclick={() => bonus++}>+</button>
        </div>
      </div>
      <div class="pop-row">
        <span class="pop-lbl">Prec / Dif</span>
        <div class="pop-ctrl">
          <button type="button" class="step-btn mono" onclick={() => (accDiff = Math.max(-6, accDiff - 1))}>-</button>
          <span class="step-val mono">
            {accDiff > 0 ? `+${accDiff}P` : accDiff < 0 ? `${Math.abs(accDiff)}D` : '0'}
          </span>
          <button type="button" class="step-btn mono" onclick={() => (accDiff = Math.min(6, accDiff + 1))}>+</button>
        </div>
      </div>
    </div>
  {:else if activeMenu === 'history'}
    <div class="sb-popover" role="dialog" aria-label="Histórico">
      <div class="pop-hdr">
        <span>Histórico</span>
        <button type="button" class="pop-close" onclick={() => (activeMenu = null)}>×</button>
      </div>
      {#if history.length === 0}
        <div class="pop-empty">Nenhuma rolagem recente.</div>
      {:else}
        <div class="hist-list">
          {#each history as item (item.id)}
            <div class="hist-row">
              <button
                type="button"
                class="hist-roll-btn mono"
                onclick={() => rerollFromHistory(item)}
              >
                {item.label}
              </button>
              <button
                type="button"
                class="hist-del"
                title="Remover"
                onclick={() => saveHistory(history.filter((h) => h.id !== item.id))}
              >
                ×
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</aside>

<style>
  .dice-sidebar {
    position: relative;
    width: 46px;
    flex-shrink: 0;
    background: var(--surface);
    border-right: 1px solid var(--panel-border);
    padding: 6px 4px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    overflow-y: auto;
    overflow-x: visible;
  }

  .sb-div {
    width: 30px;
    border: none;
    border-top: 1px solid var(--panel-border);
    margin: 2px 0;
  }

  .sb-dice-col {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }

  .sb-die-wrap {
    position: relative;
    width: 34px;
    height: 34px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .sb-die-btn {
    width: 34px;
    height: 34px;
    padding: 2px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .sb-die-btn:hover {
    background: var(--surface-hover);
    border-color: var(--panel-border);
  }

  .sb-die-btn.is-selected {
    background: var(--panel);
    border-color: var(--secondary);
  }

  .sb-die-img {
    width: 28px;
    height: 28px;
    object-fit: contain;
    display: block;
  }

  .sb-die-img.is-small {
    width: 20px;
    height: 20px;
  }

  .sb-badge {
    position: absolute;
    top: -2px;
    right: -2px;
    min-width: 15px;
    height: 15px;
    padding: 0 3px;
    background: var(--primary);
    border: 1px solid var(--stark);
    color: var(--stark);
    font-size: 9px;
    font-weight: 800;
    line-height: 13px;
    text-align: center;
    pointer-events: none;
  }

  .sb-icon-btn {
    width: 34px;
    height: 28px;
    padding: 0;
    background: transparent;
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--subtle);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .sb-icon-btn:hover {
    background: var(--surface-hover);
    color: var(--stark);
  }

  .sb-icon-btn.is-active {
    background: var(--panel);
    border-color: var(--warning);
    color: var(--warning);
  }

  .sb-theme-btn {
    height: auto;
    padding: 3px 2px;
    border-bottom-width: 2px;
    flex-direction: column;
    gap: 1px;
  }

  .sb-theme-tag {
    font-size: 8px;
    font-weight: 800;
    color: var(--text);
  }

  .sb-svg {
    width: 18px;
    height: 18px;
    fill: currentColor;
  }

  .sb-plusminus {
    font-size: 11px;
    font-weight: 800;
  }

  .sb-popover {
    position: fixed;
    left: 52px;
    bottom: 64px;
    width: 210px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-top: 2px solid var(--secondary);
    z-index: 150;
    display: flex;
    flex-direction: column;
  }

  .pop-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 8px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--stark);
  }

  .pop-close {
    border: 1px solid var(--panel-border);
    background: var(--bg);
    color: var(--stark);
    width: 20px;
    height: 20px;
    font-weight: 800;
  }

  .pop-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 8px;
    border-bottom: 1px solid var(--panel-border);
    font-size: 11px;
  }

  .pop-row:last-child {
    border-bottom: none;
  }

  .pop-lbl {
    color: var(--text);
    font-weight: 600;
  }

  .pop-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .step-btn {
    width: 22px;
    height: 22px;
    border: 1px solid var(--panel-border);
    background: var(--panel);
    color: var(--stark);
    font-weight: 800;
  }

  .step-val {
    min-width: 28px;
    text-align: center;
    font-weight: 700;
    color: var(--stark);
  }

  .pop-empty {
    padding: 10px;
    font-size: 11px;
    color: var(--subtle);
    text-align: center;
  }

  .hist-list {
    display: flex;
    flex-direction: column;
    max-height: 180px;
    overflow-y: auto;
  }

  .hist-row {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--panel-border);
  }

  .hist-row:last-child {
    border-bottom: none;
  }

  .hist-roll-btn {
    flex: 1 1 auto;
    padding: 6px 8px;
    border: none;
    background: transparent;
    color: var(--stark);
    text-align: left;
    font-size: 11px;
    font-weight: 700;
  }

  .hist-roll-btn:hover {
    background: var(--surface-hover);
  }

  .hist-del {
    width: 24px;
    height: 26px;
    border: none;
    border-left: 1px solid var(--panel-border);
    background: transparent;
    color: var(--subtle);
    font-weight: 800;
  }

  .hist-del:hover {
    color: var(--error);
  }
</style>
