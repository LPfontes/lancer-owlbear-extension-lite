<script lang="ts">
  import {
    inspectWeaponTags,
    rollConfiguredWeaponDamage,
    type ActiveWeaponView,
    type ConfiguredDamageRollSummary,
    type DamageConfigRow,
    type DamageType,
  } from '@lancer-lite/engine'
  import type { ChatDamagePayload } from '@lancer-lite/obr'
  import { buildDamageVisualDice, type VisualDieSpec } from '../../lib/dice3d/dice3dStore.ts'
  import {
    formatDamageListPt,
    formatRangeListPt,
    localizeDamageType,
  } from '../../lib/lancerTerms.ts'

  interface Props {
    weapon: ActiveWeaponView
    initialCrit?: boolean
    readOnly?: boolean
    onPublishRoll?: (payload: {
      category: 'damage'
      title: string
      detail: string
      rollTotal: number
      rollBreakdown: string
      isCrit: boolean
      overkillHeat: number
      damageData?: ChatDamagePayload
      visualDice?: VisualDieSpec[]
    }) => void | Promise<void>
    onClose: () => void
  }

  let {
    weapon,
    initialCrit = false,
    readOnly = false,
    onPublishRoll,
    onClose,
  }: Props = $props()

  const DAMAGE_TYPE_OPTIONS = [
    { value: 'Kinetic', label: 'Cinético' },
    { value: 'Energy', label: 'Energia' },
    { value: 'Explosive', label: 'Explosivo' },
    { value: 'Heat', label: 'Calor' },
    { value: 'Burn', label: 'Queimadura' },
    { value: 'Variable', label: 'Variável' },
  ]

  const tagSummary = $derived(inspectWeaponTags(weapon.tags, weapon.size))

  let baseDamages = $state<DamageConfigRow[]>([])
  let bonusDamages = $state<DamageConfigRow[]>([])

  let config = $state({
    isCrit: false,
    ap: false,
    overkill: false,
    paracausal: false,
    halfDamage: false,
    hasReliable: false,
    reliableVal: 2,
    hasKnockback: false,
    knockbackVal: 1,
    noBonusDmg: false,
    throttled: false,
  })

  let lastSummary = $state<ConfiguredDamageRollSummary | null>(null)
  let initializedKey = ''

  function extractNum(rawVal: string | number | undefined, fallbackName: string, def = 1): number {
    if (typeof rawVal === 'number' && Number.isFinite(rawVal)) return rawVal
    if (typeof rawVal === 'string') {
      const m = rawVal.match(/-?\d+/)
      if (m) return Number.parseInt(m[0], 10)
    }
    const nm = fallbackName.match(/-?\d+/)
    return nm ? Number.parseInt(nm[0], 10) : def
  }

  $effect(() => {
    const key = `${weapon.id}_${weapon.instanceKey ?? ''}_${initialCrit ? 'crit' : 'std'}`
    if (key !== initializedKey) {
      initializedKey = key
      baseDamages =
        weapon.damage.length > 0
          ? weapon.damage.map((d) => ({ type: d.type || 'Kinetic', val: String(d.val || '1d6') }))
          : [{ type: 'Kinetic', val: '1d6' }]
      bonusDamages = []

      const paracausal = weapon.tags.some(
        (t) => t.id.toLowerCase() === 'tg_paracausal' || /paracausal/i.test(t.name)
      )
      const kbTag = weapon.tags.find(
        (t) => t.id.toLowerCase() === 'tg_knockback' || /knockback|empurr[aã]o/i.test(t.name)
      )

      config = {
        isCrit: Boolean(initialCrit),
        ap: tagSummary.ap,
        overkill: tagSummary.overkill,
        paracausal,
        halfDamage: false,
        hasReliable: tagSummary.reliable > 0,
        reliableVal: tagSummary.reliable > 0 ? tagSummary.reliable : 2,
        hasKnockback: Boolean(kbTag),
        knockbackVal: kbTag ? Math.max(1, extractNum(kbTag.val, kbTag.name, 1)) : 1,
        noBonusDmg: false,
        throttled: false,
      }
      lastSummary = null
    }
  })

  const rangeString = $derived(formatRangeListPt(weapon.range, 'Alcance 10'))

  const damageSummaryString = $derived(formatDamageListPt(weapon.damage, '1d6 Cinético'))

  function addBaseDamage() {
    baseDamages = [...baseDamages, { type: 'Kinetic', val: '1d6' }]
  }

  function removeBaseDamage(idx: number) {
    if (baseDamages.length <= 1) return
    baseDamages = baseDamages.filter((_, i) => i !== idx)
  }

  function addBonusDamage() {
    bonusDamages = [...bonusDamages, { type: 'Kinetic', val: '1d6' }]
  }

  function removeBonusDamage(idx: number) {
    bonusDamages = bonusDamages.filter((_, i) => i !== idx)
  }

  function formatLineDetail(line: ConfiguredDamageRollSummary['lines'][number]): string {
    const label = `${localizeDamageType(line.type)}${line.isBonus ? ' (Bônus)' : ''}`
    const flatPart = line.flatBonus ? `${line.flatBonus >= 0 ? '+' : ''}${line.flatBonus}` : ''
    let dicePart = line.formula
    if (line.rolls.length > line.keptRolls.length && line.keptRolls.length > 0) {
      dicePart = `Crít. [${line.rolls.join(', ')}] → [${line.keptRolls.join('+')}]${flatPart} (${line.formula})`
    } else if (line.keptRolls.length > 0) {
      dicePart = `[${line.keptRolls.join('+')}]${flatPart} (${line.formula})`
    }
    const mods: string[] = []
    if (line.reliableApplied) mods.push('Confiável')
    if (line.halvedApplied) mods.push('½')
    if (line.overkillHeat > 0) mods.push(`Excesso +${line.overkillHeat} Calor`)
    const modStr = mods.length > 0 ? ` [${mods.join(', ')}]` : ''
    return `${label}: ${dicePart}${modStr} = ${line.total}`
  }

  function normalizeDamageType(rawType: string): DamageType {
    const clean = rawType.trim().toLowerCase()
    if (clean === 'energy' || clean === 'energia') return 'Energy'
    if (clean === 'explosive' || clean === 'explosivo') return 'Explosive'
    if (clean === 'burn' || clean === 'queimadura') return 'Burn'
    if (clean === 'heat' || clean === 'calor') return 'Heat'
    if (clean === 'variable' || clean === 'variável' || clean === 'variavel') return 'Variable'
    return 'Kinetic'
  }

  async function applyReliableOnMiss() {
    const baseMin = Math.max(0, Math.trunc(Number(config.hasReliable ? config.reliableVal : tagSummary.reliable)))
    if (baseMin <= 0) return
    const isHalved = Boolean(config.halfDamage || config.throttled)
    const finalDmg = isHalved ? Math.ceil(baseMin / 2) : baseMin
    const baseType = localizeDamageType(baseDamages[0]?.type || 'Kinetic')
    const tags: string[] = [`CONFIÁVEL ${baseMin}`]
    if (config.ap) tags.push('AP')
    if (config.paracausal) tags.push('PARACAUSAL')
    if (config.halfDamage) tags.push('METADE')
    if (config.throttled) tags.push('ATENUADO')
    const detail = `${baseType}: Confiável (no erro${isHalved ? ', ½' : ''}) = ${finalDmg} · [${tags.join(' · ')}]`

    lastSummary = {
      lines: [
        {
          type: baseDamages[0]?.type || 'Kinetic',
          isBonus: false,
          formula: String(baseMin),
          total: finalDmg,
          rolls: [],
          keptRolls: [],
          flatBonus: finalDmg,
          overkillHeat: 0,
          rerolls: 0,
          reliableApplied: true,
          halvedApplied: isHalved,
        },
      ],
      totalDamage: finalDmg,
      totalOverkillHeat: 0,
      appliedTags: tags,
    }

    if (onPublishRoll) {
      await onPublishRoll({
        category: 'damage',
        title: `Dano Confiável (Erro): ${weapon.name}`,
        detail,
        rollTotal: finalDmg,
        rollBreakdown: detail,
        isCrit: false,
        overkillHeat: 0,
        damageData: {
          lines: [{ amount: finalDmg, type: normalizeDamageType(baseDamages[0]?.type || 'Kinetic') }],
          ap: config.ap,
          paracausal: config.paracausal,
        },
      })
    }
  }

  async function executeRoll() {
    const summary = rollConfiguredWeaponDamage(baseDamages, bonusDamages, config)
    lastSummary = summary

    if (summary.lines.length === 0) return

    const detailParts = summary.lines.map(formatLineDetail)
    const tagsStr = summary.appliedTags.length > 0 ? ` · [${summary.appliedTags.join(' · ')}]` : ''
    const detail = `${detailParts.join(' + ')}${tagsStr}`
    const titlePrefix = config.isCrit ? 'Dano (CRÍTICO)' : 'Dano'

    if (onPublishRoll) {
      const damageLines = summary.lines
        .filter((l) => l.total > 0)
        .map((l) => ({ amount: l.total, type: normalizeDamageType(l.type) }))
      await onPublishRoll({
        category: 'damage',
        title: `${titlePrefix}: ${weapon.name}`,
        detail,
        rollTotal: summary.totalDamage,
        rollBreakdown: detail,
        isCrit: config.isCrit,
        overkillHeat: summary.totalOverkillHeat,
        damageData:
          damageLines.length > 0
            ? {
                lines: damageLines,
                ap: config.ap,
                paracausal: config.paracausal,
              }
            : undefined,
        visualDice: buildDamageVisualDice(summary.lines),
      })
    }
  }
</script>

<div class="dlg-backdrop" role="dialog" aria-modal="true" aria-label={`Dano: ${weapon.name}`}>
  <div class="dlg-card">
    <header class="dlg-header">
      <div class="dlg-title-wrap">
        <span class="dlg-kicker mono">ROLAGEM DE DANO</span>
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
        <span class="mp-dmg">{damageSummaryString}</span>
      </div>

      <div class="dmg-columns">
        <!-- Coluna esquerda: Dano Base + Dano Bônus -->
        <div class="dmg-left">
          <div class="hud-section">
            <div class="section-label">
              <span>Dano Base</span>
              <button type="button" class="btn-add" onclick={addBaseDamage}>+ Adicionar</button>
            </div>
            <div class="rows-wrap">
              {#each baseDamages as bd, idx (idx)}
                <div class="dmg-row">
                  <select class="dmg-select" bind:value={bd.type}>
                    {#each DAMAGE_TYPE_OPTIONS as opt (opt.value)}
                      <option value={opt.value}>{opt.label}</option>
                    {/each}
                  </select>
                  <input
                    type="text"
                    class="dmg-input mono"
                    bind:value={bd.val}
                    placeholder="ex: 1d6+1"
                  />
                  {#if baseDamages.length > 1}
                    <button
                      type="button"
                      class="btn-del"
                      title="Remover"
                      onclick={() => removeBaseDamage(idx)}
                    >
                      ×
                    </button>
                  {/if}
                </div>
              {/each}
            </div>
          </div>

          <div class="hud-section">
            <div class="section-label">
              <span>Dano Bônus</span>
              <button type="button" class="btn-add is-warn" onclick={addBonusDamage}>+ Adicionar</button>
            </div>
            <div class="rows-wrap">
              {#if bonusDamages.length === 0}
                <div class="empty-bonus">Nenhum dano bônus</div>
              {:else}
                {#each bonusDamages as bd, idx (idx)}
                  <div class="dmg-row">
                    <select class="dmg-select" bind:value={bd.type}>
                      {#each DAMAGE_TYPE_OPTIONS as opt (opt.value)}
                        <option value={opt.value}>{opt.label}</option>
                      {/each}
                    </select>
                    <input
                      type="text"
                      class="dmg-input mono"
                      bind:value={bd.val}
                      placeholder="ex: 1d6"
                    />
                    <button
                      type="button"
                      class="btn-del"
                      title="Remover"
                      onclick={() => removeBonusDamage(idx)}
                    >
                      ×
                    </button>
                  </div>
                {/each}
              {/if}
            </div>
          </div>
        </div>

        <!-- Coluna direita: Configuração -->
        <div class="hud-section dmg-config">
          <div class="section-label">Configuração</div>
          <div class="config-list">
            <label class="chk-row">
              <input type="checkbox" bind:checked={config.isCrit} />
              <span>Acerto Crítico (2× dados, maior metade)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={config.ap} />
              <span>AP (Ignora Armadura)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={config.overkill} />
              <span>Excesso (rerola 1 → +1 Calor)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={config.paracausal} />
              <span>Paracausal (Irredutível)</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={config.halfDamage} />
              <span>Metade do Dano (Resistência)</span>
            </label>

            <div class="chk-num-row">
              <label class="chk-row">
                <input type="checkbox" bind:checked={config.hasReliable} />
                <span>Confiável</span>
              </label>
              {#if config.hasReliable}
                <input
                  type="number"
                  min="1"
                  max="20"
                  class="num-input mono"
                  bind:value={config.reliableVal}
                />
              {/if}
            </div>

            <div class="chk-num-row">
              <label class="chk-row">
                <input type="checkbox" bind:checked={config.hasKnockback} />
                <span>Empurrão</span>
              </label>
              {#if config.hasKnockback}
                <input
                  type="number"
                  min="1"
                  max="20"
                  class="num-input mono"
                  bind:value={config.knockbackVal}
                />
              {/if}
            </div>

            <label class="chk-row">
              <input type="checkbox" bind:checked={config.noBonusDmg} />
              <span>Sem Dano Bônus</span>
            </label>
            <label class="chk-row">
              <input type="checkbox" bind:checked={config.throttled} />
              <span>Atenuado (Throttled · ½ dano)</span>
            </label>
          </div>
        </div>
      </div>

      <!-- Resultado da Rolagem -->
      {#if lastSummary}
        <div class="roll-banner" class:is-crit={config.isCrit}>
          <div class="rb-kicker">
            {config.isCrit ? 'RESULTADO DO DANO CRÍTICO (2× DADOS · MAIORES MANTIDOS)' : 'RESULTADO DO DANO'}
          </div>
          <div class="rb-total mono">
            Total: {lastSummary.totalDamage} Dano
            {#if lastSummary.totalOverkillHeat > 0}
              <span class="rb-heat">(+{lastSummary.totalOverkillHeat} Calor Excesso)</span>
            {/if}
          </div>
          <div class="rb-lines">
            {#each lastSummary.lines as line, idx (idx)}
              <div class="rb-line mono">{formatLineDetail(line)}</div>
            {/each}
          </div>
          {#if lastSummary.appliedTags.length > 0}
            <div class="rb-tags">
              {#each lastSummary.appliedTags as tag (tag)}
                <span class="rb-tag mono">{tag}</span>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>

    <footer class="dlg-footer">
      <button type="button" class="btn-cancel" onclick={onClose}>Cancelar</button>
      <div class="footer-right">
        {#if tagSummary.reliable > 0 || config.hasReliable}
          <button
            type="button"
            class="btn-reliable"
            title="Aplica o dano mínimo Confiável mesmo ao errar o ataque (sem Knockback)"
            onclick={() => void applyReliableOnMiss()}
          >
            Confiável ({config.hasReliable ? config.reliableVal : tagSummary.reliable}) · Erro
          </button>
        {/if}
        <button
          type="button"
          class="btn-roll"
          disabled={readOnly && false}
          onclick={() => void executeRoll()}
        >
          Rolar
        </button>
        {#if lastSummary}
          <button type="button" class="btn-finish" onclick={onClose}>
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
    max-width: 560px;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-top: 3px solid var(--error);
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
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.08em;
  }

  .dlg-title {
    margin: 0;
    font-size: 14px;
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

  .dmg-columns {
    display: grid;
    grid-template-columns: 1.1fr 1fr;
    gap: 8px;
  }

  @media (max-width: 500px) {
    .dmg-columns {
      grid-template-columns: 1fr;
    }
  }

  .dmg-left {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .section-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px;
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--subtle);

  }

  .btn-add {
    border: 1px solid var(--panel-border);
    background: var(--panel);
    padding: 2px 6px;
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
  }

  .btn-add:hover {
    background: var(--surface-hover);
  }

  .rows-wrap {
    padding: 7px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .empty-bonus {
    font-size: 11px;
    color: var(--subtle);
    text-align: center;
    padding: 6px 0;
  }

  .dmg-row {
    display: grid;
    grid-template-columns: minmax(90px, 1fr) minmax(70px, 1fr) auto;
    gap: 5px;
    align-items: center;
  }

  .dmg-select,
  .dmg-input,
  .num-input {
    height: 26px;
    padding: 2px 6px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--stark);
    font-size: 11px;
  }

  .num-input {
    width: 54px;
    height: 22px;
  }

  .btn-del {
    width: 24px;
    height: 26px;
    border: 1px solid var(--panel-border);
    background: var(--panel);
    color: var(--error);
    font-size: 13px;
    font-weight: 800;
  }

  .btn-del:hover {
    background: var(--surface-hover);
  }

  .dmg-config {
    display: flex;
    flex-direction: column;
  }

  .config-list {
    padding: 7px 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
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
    accent-color: var(--error);
    margin: 0;
  }

  .chk-num-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .roll-banner {
    padding: 8px 10px;
    background: var(--panel);
    border: 1px solid var(--error);
    border-left: 3px solid var(--error);
  }

  .rb-kicker {
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: var(--error);
  }

  .roll-banner.is-crit {
    border-color: var(--warning);
    border-left-color: var(--warning);
  }

  .roll-banner.is-crit .rb-kicker {
    color: var(--warning);
  }

  .rb-total {
    font-size: 17px;
    font-weight: 800;
    color: var(--stark);
    margin: 2px 0;
  }

  .rb-heat {
    margin-left: 6px;
    font-size: 11px;
    color: var(--warning);
  }

  .rb-lines {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .rb-line {
    font-size: 11px;
    color: var(--text);
  }

  .rb-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 5px;
  }

  .rb-tag {
    padding: 1px 5px;
    border: 1px solid var(--panel-border);
    background: var(--bg);
    font-size: 9px;
    font-weight: 800;
    color: var(--highlight);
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
  .btn-reliable,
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

  .btn-reliable {
    background: var(--surface);
    color: var(--warning);
    border-color: var(--warning);
    padding: 6px 10px;
  }

  .btn-reliable:hover {
    background: var(--surface-hover);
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
    border-color: var(--error);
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
