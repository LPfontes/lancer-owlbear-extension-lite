<script lang="ts">
  import {
    applyDamageWithRules,
    type CombatVitalState,
    type DamageResolutionResult,
    type DamageType,
  } from '@lancer-lite/engine'

  type CoverLevel = 'none' | 'soft' | 'hard'

  interface Props {
    name: string
    ribbonTitle?: string
    subtitle?: string
    portraitUrl?: string
    size: number
    speed: number
    armor: number
    evasion: number
    edef: number
    saveTarget: number
    sensors: number
    grit?: number
    hull: number
    agility: number
    systems: number
    engineering: number
    hp: number
    maxHp: number
    overshield: number
    burn: number
    heat: number
    maxHeat: number
    structure: number
    maxStructure: number
    stress: number
    maxStress: number
    repairs?: number
    maxRepairs?: number
    cover?: CoverLevel
    exposed?: boolean
    shredded?: boolean
    isNpc?: boolean
    braceResistant?: boolean
    evasionCapped?: boolean
    readOnly?: boolean
    onRollStat?: (label: string, mod: number) => void
    onChangeStat?: (field: string, value: number) => void
    onChangeCover?: (cover: CoverLevel) => void
    onApplyDamage?: (next: CombatVitalState, summary: string, result: DamageResolutionResult) => void
  }

  let {
    name,
    ribbonTitle,
    subtitle = '',
    portraitUrl = '',
    size,
    speed,
    armor,
    evasion,
    edef,
    saveTarget,
    sensors,
    grit,
    hull,
    agility,
    systems,
    engineering,
    hp,
    maxHp,
    overshield,
    burn,
    heat,
    maxHeat,
    structure,
    maxStructure,
    stress,
    maxStress,
    repairs,
    maxRepairs,
    cover = 'none',
    exposed = false,
    shredded = false,
    isNpc = false,
    braceResistant = false,
    evasionCapped = false,
    readOnly = false,
    onRollStat,
    onChangeStat,
    onChangeCover,
    onApplyDamage,
  }: Props = $props()

  let showDamagePanel = $state(false)
  let showEditPanel = $state(false)
  let dmgAmount = $state(0)
  let dmgType = $state<DamageType>('Kinetic')
  let dmgAp = $state(false)
  let dmgResistant = $state(false)

  let hpPercent = $derived(maxHp > 0 ? Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100))) : 0)
  let heatPercent = $derived(
    maxHeat > 0 ? Math.max(0, Math.min(100, Math.round((heat / maxHeat) * 100))) : 0
  )
  let inDangerZone = $derived(maxHeat > 0 && heat >= Math.ceil(maxHeat / 2))

  let currentVitals = $derived<CombatVitalState>({
    hp,
    maxHp,
    armor,
    overshield,
    burn,
    heat,
    heatcap: maxHeat,
    structure,
    maxStructure,
    stress,
    maxStress,
    repairs: repairs ?? 0,
    maxRepairs: maxRepairs ?? 0,
  })

  let dmgResult = $derived(
    applyDamageWithRules(
      currentVitals,
      {
        amount: dmgAmount,
        type: dmgType,
        ap: dmgAp,
        resistant: dmgResistant || braceResistant,
        exposed,
        shredded,
      },
      { isNpc }
    )
  )
  let dmgPreview = $derived(dmgResult.preview)

  let structureSlots = $derived(Array.from({ length: Math.max(0, maxStructure) }, (_, i) => i + 1))
  let stressSlots = $derived(Array.from({ length: Math.max(0, maxStress) }, (_, i) => i + 1))

  function formatSize(val: number): string {
    if (val === 0.5) return '1/2'
    return String(val)
  }

  function handleNumberInput(field: string, ev: Event, min = 0, max = 999) {
    if (readOnly) return
    const input = ev.currentTarget as HTMLInputElement
    const parsed = Number(input.value)
    if (!Number.isFinite(parsed)) return
    const clamped = Math.max(min, Math.min(max, Math.trunc(parsed)))
    onChangeStat?.(field, clamped)
  }

  function handlePipClick(field: 'structure' | 'stress', clickedVal: number, currentVal: number) {
    if (readOnly) return
    const next = clickedVal === currentVal ? Math.max(0, clickedVal - 1) : clickedVal
    onChangeStat?.(field, next)
  }

  function step(field: string, current: number, delta: number, min = 0, max = 999) {
    if (readOnly) return
    const next = Math.max(min, Math.min(max, current + delta))
    if (next !== current) onChangeStat?.(field, next)
  }

  function applyDamageNow() {
    if (readOnly || dmgAmount <= 0) return
    const res = dmgResult
    const prev = res.preview
    const typeLabel: Record<DamageType, string> = {
      Kinetic: 'Cinético',
      Energy: 'Energia',
      Explosive: 'Explosivo',
      Burn: 'Queimadura',
      Heat: 'Calor',
      Variable: 'Variável',
    }
    const parts = [`${dmgAmount} ${typeLabel[dmgType]}`]
    if (dmgAp) parts.push('AP')
    if (braceResistant && !dmgResistant) parts.push('Resist. (Suportar)')
    else if (dmgResistant) parts.push('Resist.')
    if (prev.armorAbsorbed > 0) parts.push(`-${prev.armorAbsorbed} Armadura`)
    if (prev.overshieldAbsorbed > 0) parts.push(`-${prev.overshieldAbsorbed} BLI`)
    if (prev.structureLost > 0) parts.push(`-${prev.structureLost} Estrutura!`)
    if (prev.stressLost > 0) parts.push(`-${prev.stressLost} Estresse!`)
    if (res.applyExposed) parts.push('EXPOSTO!')
    if (res.destroyed) parts.push('DESTRUÍDO!')

    if (onApplyDamage) {
      onApplyDamage(res.next, parts.join(' · '), res)
    } else {
      onChangeStat?.('hp', res.next.hp)
      onChangeStat?.('overshield', res.next.overshield)
      onChangeStat?.('burn', res.next.burn)
      onChangeStat?.('heat', res.next.heat)
      onChangeStat?.('structure', res.next.structure)
      onChangeStat?.('stress', res.next.stress)
    }
    dmgAmount = 0
    showDamagePanel = false
  }
</script>

<div class="hud-wrapper">
  <!-- COBERTURA -->
  <div class="cover-box">
    <div class="section-overline">COBERTURA</div>
    <div class="cover-toggle" role="group" aria-label="Cobertura">
      <button
        type="button"
        class="cover-btn"
        class:active={cover === 'none'}
        disabled={readOnly}
        onclick={() => onChangeCover?.('none')}
      >
        NENHUM
      </button>
      <button
        type="button"
        class="cover-btn"
        class:active={cover === 'soft'}
        disabled={readOnly}
        onclick={() => onChangeCover?.('soft')}
      >
        LEVE
      </button>
      <button
        type="button"
        class="cover-btn"
        class:active={cover === 'hard'}
        disabled={readOnly}
        onclick={() => onChangeCover?.('hard')}
      >
        PESADA
      </button>
    </div>
  </div>

  <!-- LANCER FOUNDRY HUD -->
  <section class="lancer-foundry-hud">
    <div class="lancer-hud-ribbon">
      <div class="ribbon-text">{ribbonTitle || name}</div>
      {#if subtitle}
        <div class="ribbon-sub">{subtitle}</div>
      {/if}
    </div>

    <div class="lancer-hud-body">
      <div class="tactical-grid-bg" aria-hidden="true"></div>

      <!-- Top 3-column tactical row: Combat Stats | Hex Avatar + Size/Speed | HASE Honeycomb -->
      <div class="avatar-hase-section">
        <div class="combat-stats-col">
          <div class="stat-col" title="Armadura">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="stat-icon">
              <path
                d="M8.68,785.23c0,0-0.27,4.91-0.91,7.27c-0.6,2.23-1.33,4.52-2.72,6.36c-1.18,1.54-2.73,2.73-4.55,3.63 c-1.82-0.91-3.37-2.09-4.55-3.63c-1.4-1.84-2.12-4.14-2.73-6.36c-0.64-2.36-0.91-7.27-0.91-7.27c3.64,0,8.18-2.73,8.18-2.73 S5.05,785.23,8.68,785.23z M0.5,800.46c4.72-3.26,5.86-8.5,6.18-13.57c-1.78-0.44-3.39-0.76-6.18-2.42V800.46z"
              />
            </svg>
            <div class="stat-meta">
              <span class="stat-number mono">{armor}</span>
              <div class="stat-red-line"></div>
              <span class="stat-label">ARMADURA</span>
            </div>
          </div>

          <div class="stat-col" title={evasionCapped ? 'Evasão limitada a 5 (Atordoado)' : 'Evasão'}>
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="stat-icon">
              <path
                d="M0.5,802.5l-3-3l7-7l-7-7l3-3l10,10L0.5,802.5L0.5,802.5z M-4.5,797.5l-5-5l5-5L-3,789l-3.5,3.5L-3,796L-4.5,797.5 L-4.5,797.5z"
              />
            </svg>
            <div class="stat-meta">
              <span class="stat-number mono" class:stat-capped={evasionCapped}>{evasion}</span>
              <div class="stat-red-line"></div>
              <span class="stat-label">EVASÃO</span>
            </div>
          </div>

          <div class="stat-col" title="Defesa Eletrônica">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="stat-icon">
              <path
                d="M0.5,782.5l0.55,0.31l8.11,4.69v10l-8.66,5l-8.66-5v-10L0.5,782.5z M0.5,785.02l-6.48,3.75l6.48,3.74l6.48-3.74L0.5,785.02z"
              />
            </svg>
            <div class="stat-meta">
              <span class="stat-number mono">{edef}</span>
              <div class="stat-red-line"></div>
              <span class="stat-label">DEFESA-E</span>
            </div>
          </div>

          <div class="stat-col" title="Alvo de Salvaguarda">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="stat-icon">
              <path
                d="M0.5,802.5l-8.66-5v-10l8.66-5l8.66,5v10L0.5,802.5z M-6.43,796.5H7.43l-6.93-12 M0.5,794.5c-1.1,0-2-0.9-2-2l0,0l0,0l0,0 c0-1.1,0.9-2,2-2l0,0c1.1,0,2,0.9,2,2l0,0l0,0l0,0C2.5,793.6,1.6,794.5,0.5,794.5L0.5,794.5z"
              />
            </svg>
            <div class="stat-meta">
              <span class="stat-number mono">{saveTarget}</span>
              <div class="stat-red-line"></div>
              <span class="stat-label">TESTE</span>
            </div>
          </div>

          <div class="stat-col" title="Alcance de Sensores">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="stat-icon">
              <path
                d="M0.37,783.4c2.14-0.03,4.29,0.62,6.1,1.97c2.85,2.12,4.3,5.54,3.99,8.95H8.64c0.32-2.84-0.87-5.71-3.26-7.48 c-2.97-2.2-7.03-2.15-9.93,0.13c-2.28,1.79-3.39,4.59-3.08,7.35h-1.83c-0.3-3.31,1.06-6.65,3.78-8.78 C-3.91,784.14-1.77,783.43,0.37,783.4L0.37,783.4z M0.46,787.04c1.37-0.01,2.75,0.42,3.9,1.29c1.87,1.42,2.75,3.73,2.42,5.98H4.95 c0.35-1.69-0.28-3.46-1.7-4.53c-1.65-1.25-3.92-1.23-5.56,0.04c-1.38,1.08-1.99,2.83-1.65,4.49h-1.83c-0.32-2.22,0.53-4.5,2.36-5.93 C-2.28,787.5-0.91,787.05,0.46,787.04L0.46,787.04z M3.23,793.41c0,1.19-0.78,2.25-1.92,2.6v2.86l1.92,1.82v0.91h-5.46v-0.91 l1.92-1.82v-2.85c-1.14-0.36-1.92-1.41-1.92-2.61c0-1.51,1.22-2.73,2.73-2.73C2.01,790.68,3.23,791.9,3.23,793.41z"
              />
            </svg>
            <div class="stat-meta">
              <span class="stat-number mono">{sensors}</span>
              <div class="stat-red-line"></div>
              <span class="stat-label">SENSORES</span>
            </div>
          </div>
        </div>

        <div class="avatar-wrapper">
          <div class="badges-top-left">
            <div class="badge-size-hex" title="Tamanho">
              <svg viewBox="0 0 54 60" class="badge-svg">
                <polygon points="27,2 52,16 52,44 27,58 2,44 2,16" class="badge-poly" />
              </svg>
              <div class="badge-size-content">
                <span class="badge-size-label">SIZE</span>
                <span class="badge-size-val mono">{formatSize(size)}</span>
              </div>
            </div>

            <div class="badge-speed-row" title="Velocidade">
              <svg viewBox="0 0 24 24" class="badge-speed-icon">
                <path
                  d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M11 8L16 12L11 16V13.5H8V10.5H11V8Z"
                />
              </svg>
              <span class="badge-speed-val mono">{speed}</span>
            </div>
          </div>

          <div class="token-hex-container">
            <div class="token-hex-outer">
              <div class="token-hex-inner">
                {#if portraitUrl}
                  <img src={portraitUrl} alt={name} class="token-img" />
                {:else}
                  <div class="token-fallback">{name.slice(0, 2).toUpperCase()}</div>
                {/if}
              </div>
            </div>
          </div>
        </div>

        <div class="hase-cluster" class:no-grit={grit === undefined}>
          {#if grit !== undefined}
            <button
              type="button"
              class="hase-hex-btn hase-grit"
              onclick={() => onRollStat?.('Brio', grit)}
              title="Rolar 1d20 + Brio"
            >
              <svg viewBox="0 0 54 62" class="hase-svg">
                <polygon points="27,2 52,16 52,46 27,60 2,46 2,16" class="hase-poly" />
              </svg>
              <div class="hase-content">
                <span class="hase-label">BRIO</span>
                <span class="hase-val mono">{grit}</span>
              </div>
            </button>
          {/if}

          <button
            type="button"
            class="hase-hex-btn hase-hull"
            onclick={() => onRollStat?.('Casco', hull)}
            title="Rolar Teste de Casco"
          >
            <svg viewBox="0 0 46 54" class="hase-svg">
              <polygon points="23,2 44,14 44,40 23,52 2,40 2,14" class="hase-poly" />
            </svg>
            <div class="hase-content">
              <span class="hase-label">CAS</span>
              <span class="hase-val mono">{hull}</span>
            </div>
          </button>

          <button
            type="button"
            class="hase-hex-btn hase-agi"
            onclick={() => onRollStat?.('Agilidade', agility)}
            title="Rolar Teste de Agilidade"
          >
            <svg viewBox="0 0 46 54" class="hase-svg">
              <polygon points="23,2 44,14 44,40 23,52 2,40 2,14" class="hase-poly" />
            </svg>
            <div class="hase-content">
              <span class="hase-label">AGI</span>
              <span class="hase-val mono">{agility}</span>
            </div>
          </button>

          <button
            type="button"
            class="hase-hex-btn hase-sys"
            onclick={() => onRollStat?.('Sistemas', systems)}
            title="Rolar Teste de Sistemas"
          >
            <svg viewBox="0 0 46 54" class="hase-svg">
              <polygon points="23,2 44,14 44,40 23,52 2,40 2,14" class="hase-poly" />
            </svg>
            <div class="hase-content">
              <span class="hase-label">SIS</span>
              <span class="hase-val mono">{systems}</span>
            </div>
          </button>

          <button
            type="button"
            class="hase-hex-btn hase-eng"
            onclick={() => onRollStat?.('Engenharia', engineering)}
            title="Rolar Teste de Engenharia"
          >
            <svg viewBox="0 0 46 54" class="hase-svg">
              <polygon points="23,2 44,14 44,40 23,52 2,40 2,14" class="hase-poly" />
            </svg>
            <div class="hase-content">
              <span class="hase-label">ENG</span>
              <span class="hase-val mono">{engineering}</span>
            </div>
          </button>
        </div>
      </div>

      <!-- PV Slanted Bar + BLI / QMD Mini Boxes -->
      <div class="damage-bars-row">
        <div class="pv-bar-group" title="Pontos de Vida">
          <span class="pv-header-label">PV</span>
          <div class="slanted-bar-track">
            <div class="slanted-bar-fill" style="width: {hpPercent}%;"></div>
            <div class="bar-text-overlay">
              <input
                type="number"
                min="0"
                max={maxHp}
                value={hp}
                disabled={readOnly}
                class="bar-value-input mono"
                aria-label="PV atual"
                onchange={(e) => handleNumberInput('hp', e, 0, maxHp)}
              />
              <span class="bar-divider">/</span>
              <span class="bar-max-val mono">{maxHp}</span>
            </div>
          </div>
        </div>

        <div class="stat-mini-box bli-box" title="Blindagem / Sobreescudo">
          <input
            type="number"
            min="0"
            max="99"
            value={overshield}
            disabled={readOnly}
            class="mini-box-input mono"
            aria-label="Blindagem"
            onchange={(e) => handleNumberInput('overshield', e, 0, 99)}
          />
          <span class="mini-box-label">BLI</span>
        </div>

        <div class="stat-mini-box qmd-box" title="Queimadura">
          <input
            type="number"
            min="0"
            max="99"
            value={burn}
            disabled={readOnly}
            class="mini-box-input mono"
            aria-label="Queimadura"
            onchange={(e) => handleNumberInput('burn', e, 0, 99)}
          />
          <span class="mini-box-label">QMD</span>
        </div>
      </div>

      <!-- Heat Bar + Structure / Reactor Stress Slanted Pips -->
      <div class="mech-bars-container">
        {#if maxHeat > 0}
          <div class="damage-bars-row">
            <div class="pv-bar-group" title={inDangerZone ? 'Calor (Zona de Perigo)' : 'Calor'}>
              <span class="pv-header-label" class:dz-label={inDangerZone}>CAL</span>
              <div class="slanted-bar-track heat-track" class:danger-zone={inDangerZone}>
                <div class="slanted-bar-fill heat-fill" style="width: {heatPercent}%;"></div>
                <div class="bar-text-overlay">
                  <input
                    type="number"
                    min="0"
                    max={maxHeat + 20}
                    value={heat}
                    disabled={readOnly}
                    class="bar-value-input mono"
                    aria-label="Calor atual"
                    onchange={(e) => handleNumberInput('heat', e, 0, maxHeat + 20)}
                  />
                  <span class="bar-divider">/</span>
                  <span class="bar-max-val mono">{maxHeat}</span>
                </div>
              </div>
            </div>
          </div>
        {/if}

        <div class="vital-pips-container">
          <span class="vital-pips-label">ESTRUTURA:</span>
          <div class="pips-row">
            {#each structureSlots as val (val)}
              <button
                type="button"
                class="pip pip-structure"
                class:active={val <= structure}
                disabled={readOnly}
                title={`Definir Estrutura para ${val}`}
                onclick={() => handlePipClick('structure', val, structure)}
              ></button>
            {/each}
          </div>
        </div>

        {#if maxStress > 0}
          <div class="vital-pips-container">
            <span class="vital-pips-label">ESTRESSE:</span>
            <div class="pips-row">
              {#each stressSlots as val (val)}
                <button
                  type="button"
                  class="pip pip-stress"
                  class:active={val <= stress}
                  disabled={readOnly}
                  title={`Definir Estresse para ${val}`}
                  onclick={() => handlePipClick('stress', val, stress)}
                ></button>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <!-- SOFRER DANO Tactical Button -->
      {#if !readOnly}
        <div class="hud-controls-row">
          <button
            type="button"
            class="cc-action-bar"
            onclick={() => {
              showDamagePanel = !showDamagePanel
              if (showDamagePanel) showEditPanel = false
            }}
          >
            <span class="corner-light" aria-hidden="true"></span>
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="bar-icon">
              <path
                d="M4.79,782.5l-0.62,5.42l1.93-1.06l-1.57,3.05c-0.78-1.13-2.09-1.87-3.56-1.87c-2.39,0-4.33,1.94-4.33,4.33 c0,1.29,0.56,2.45,1.46,3.24l-2.84,1.23l1.1-2.52l-5.77-0.66l5.3-1.87l-3.43-2.25h3.93l-4.4-6.98l5.46,4.48l0.13-3.06l2.93,3.55 L1.3,784l0.93,2.87L4.79,782.5L4.79,782.5z M10.42,787.72L8.38,790l-3,1.08l2.16-2.44L10.42,787.72z M5.3,792.44l2.07,1.15 l-1.83,0.2l3.2,3.99l-3.79-2.03l3.46,6.73l-5.23-5.36l-0.26,3.01l-1.13-3.51C3.77,796.24,5.26,794.52,5.3,792.44L5.3,792.44z M-1.23,796.1c0.51,0.3,1.08,0.5,1.69,0.57l-3.14,5.71L-1.23,796.1L-1.23,796.1z M0.99,797.45L0.99,797.45l0.48,2.51l-0.81,2.54 l-0.53-2.67L0.99,797.45z M-4.51,798.01l-1.45,2.03l-2.2,0.52l1.37-1.89L-4.51,798.01z"
              />
            </svg>
            <span class="bar-label">SOFRER DANO</span>
          </button>
        </div>

        {#if showDamagePanel}
          <div class="inline-drawer">
            <div class="drawer-row">
              <input
                type="number"
                min="0"
                max="999"
                class="input mono dmg-input"
                placeholder="Dano"
                bind:value={dmgAmount}
              />
              <select class="input dmg-select" bind:value={dmgType}>
                <option value="Kinetic">Cinético</option>
                <option value="Energy">Energia</option>
                <option value="Explosive">Explosivo</option>
                <option value="Heat">Calor</option>
                <option value="Burn">Queimadura</option>
              </select>
              <button type="button" class="btn btn-primary btn-xs" disabled={dmgAmount <= 0} onclick={applyDamageNow}>
                Aplicar
              </button>
            </div>
            {#if braceResistant}
              <div class="brace-resist-note">Suportar ativo: ½ dano neste ataque</div>
            {/if}
            <div class="drawer-flags">
              <label class="flag-check">
                <input type="checkbox" bind:checked={dmgAp} />
                <span>AP (Ignora Armadura)</span>
              </label>
              <label class="flag-check">
                <input type="checkbox" bind:checked={dmgResistant} />
                <span>Resistente (½)</span>
              </label>
            </div>
            {#if dmgAmount > 0}
              <div class="dmg-preview mono">
                Resultado: PV {dmgPreview.next.hp}/{maxHp}
                {#if dmgPreview.armorAbsorbed > 0} · Armadura -{dmgPreview.armorAbsorbed}{/if}
                {#if dmgPreview.overshieldAbsorbed > 0} · BLI -{dmgPreview.overshieldAbsorbed}{/if}
                {#if dmgPreview.heatAdded > 0} · CAL {dmgPreview.next.heat}/{maxHeat}{/if}
                {#if dmgPreview.burnAdded > 0} · QMD +{dmgPreview.burnAdded}{/if}
                {#if dmgPreview.structureLost > 0} · ESTRUTURA -{dmgPreview.structureLost}{/if}
                {#if dmgPreview.stressLost > 0} · ESTRESSE -{dmgPreview.stressLost}{/if}
                {#if dmgResult.applyExposed} · EXPOSTO!{/if}
                {#if dmgResult.destroyed} · DESTRUÍDO!{/if}
              </div>
            {/if}
          </div>
        {/if}
      {/if}
    </div>

    <!-- EDITAR ATRIBUTOS (bottom-right tactical tab) -->
    {#if !readOnly}
      <div class="edit-row">
        <button
          type="button"
          class="edit-attrs-btn"
          onclick={() => {
            showEditPanel = !showEditPanel
            if (showEditPanel) showDamagePanel = false
          }}
        >
          <span class="corner-light-sm" aria-hidden="true"></span>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="edit-icon">
            <path
              d="M0.5,782.5l3.81,3.81l-3.81,3.81l-3.81-3.81L0.5,782.5z M8.12,790.12v6.67c-2.86,0.95-4.76,0-7.62,2.86 c-2.86-2.86-4.76-1.91-7.62-2.86v-6.67c2.86,0.95,4.77,0.02,7.62,2.86C3.36,790.12,5.26,791.07,8.12,790.12L8.12,790.12z M10.02,792.02v7.62l-7.62,1.9v0.95H-1.4v-0.95l-7.62-1.9v-7.62l0.95,0.24v6.43l7.62,1.9v0.71l0.95,0.24l0.95-0.24v-0.71l7.62-1.9 v-6.43L10.02,792.02z"
            />
          </svg>
          <span>EDITAR ATRIBUTOS</span>
        </button>
      </div>

      {#if showEditPanel}
        <div class="inline-drawer edit-drawer">
          <div class="edit-grid">
            <div class="edit-item">
              <span class="edit-lbl">PV</span>
              <div class="stepper">
                <button type="button" class="step-btn" onclick={() => step('hp', hp, -1, 0, maxHp)}>-</button>
                <span class="mono">{hp}/{maxHp}</span>
                <button type="button" class="step-btn" onclick={() => step('hp', hp, 1, 0, maxHp)}>+</button>
              </div>
            </div>
            {#if maxHeat > 0}
              <div class="edit-item">
                <span class="edit-lbl">CALOR</span>
                <div class="stepper">
                  <button type="button" class="step-btn" onclick={() => step('heat', heat, -1, 0, maxHeat + 20)}>-</button>
                  <span class="mono">{heat}/{maxHeat}</span>
                  <button type="button" class="step-btn" onclick={() => step('heat', heat, 1, 0, maxHeat + 20)}>+</button>
                </div>
              </div>
            {/if}
            <div class="edit-item">
              <span class="edit-lbl">BLI</span>
              <div class="stepper">
                <button type="button" class="step-btn" onclick={() => step('overshield', overshield, -1, 0, 99)}>-</button>
                <span class="mono">{overshield}</span>
                <button type="button" class="step-btn" onclick={() => step('overshield', overshield, 1, 0, 99)}>+</button>
              </div>
            </div>
            <div class="edit-item">
              <span class="edit-lbl">QMD</span>
              <div class="stepper">
                <button type="button" class="step-btn" onclick={() => step('burn', burn, -1, 0, 99)}>-</button>
                <span class="mono">{burn}</span>
                <button type="button" class="step-btn" onclick={() => step('burn', burn, 1, 0, 99)}>+</button>
              </div>
            </div>
            {#if repairs !== undefined && maxRepairs !== undefined && maxRepairs > 0}
              <div class="edit-item">
                <span class="edit-lbl">REPAROS</span>
                <div class="stepper">
                  <button type="button" class="step-btn" onclick={() => step('repairs', repairs, -1, 0, maxRepairs)}>-</button>
                  <span class="mono">{repairs}/{maxRepairs}</span>
                  <button type="button" class="step-btn" onclick={() => step('repairs', repairs, 1, 0, maxRepairs)}>+</button>
                </div>
              </div>
            {/if}
          </div>
        </div>
      {/if}
    {/if}
  </section>
</div>

<style>
  .hud-wrapper {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  /* Cover bar */
  .cover-box {
    border: 1px solid var(--panel-border);
    background: var(--bg);
    padding: 4px 6px 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .section-overline {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--subtle);
  }

  .cover-toggle {
    display: flex;
    width: 100%;
    height: 30px;
    border: 1px solid var(--panel-border);
  }

  .cover-btn {
    flex: 1 1 0;
    height: 100%;
    border: none;
    border-right: 1px solid var(--panel-border);
    background: var(--surface);
    color: var(--stark);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    transition: background-color 0.12s ease;
  }

  .cover-btn:last-child {
    border-right: none;
  }

  .cover-btn:hover:not(:disabled):not(.active) {
    background: var(--surface-hover);
  }

  .cover-btn.active {
    background: var(--primary);
    color: var(--stark);
  }

  /* Foundry-style HUD */
  .lancer-foundry-hud {
    display: flex;
    flex-direction: column;
  }

  .lancer-hud-ribbon {
    background: var(--primary);
    color: var(--stark);
    padding: 7px 14px;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    clip-path: polygon(0 0, 100% 0, 100% 100%, 10px 100%, 0 calc(100% - 10px));
    margin-bottom: 4px;
  }

  .ribbon-text {
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ribbon-sub {
    font-size: 10px;
    font-weight: 600;
    color: var(--highlight);
    opacity: 0.9;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .lancer-hud-body {
    position: relative;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow: hidden;
  }

  .tactical-grid-bg {
    position: absolute;
    inset: 0;
    pointer-events: none;
    opacity: 0.25;
    background-size: 24px 24px;
  }

  .avatar-hase-section,
  .damage-bars-row,
  .mech-bars-container,
  .hud-controls-row,
  .inline-drawer {
    position: relative;
    z-index: 1;
  }

  /* 3-column tactical top area */
  .avatar-hase-section {
    display: grid;
    grid-template-columns: 104px minmax(120px, 1fr) 106px;
    align-items: center;
    gap: 6px;
    min-height: 184px;
  }

  /* Left Combat Stats */
  .combat-stats-col {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .stat-col {
    display: flex;
    align-items: center;
    gap: 7px;
  }

  .stat-icon {
    width: 19px;
    height: 19px;
    fill: var(--stark);
    flex-shrink: 0;
  }

  .stat-meta {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    line-height: 1.05;
  }

  .stat-number {
    font-size: 16px;
    font-weight: 800;
    color: var(--stark);
  }

  .stat-red-line {
    width: 100%;
    height: 2px;
    background: var(--primary);
    margin: 2px 0;
  }

  .stat-label {
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--text);
    text-transform: uppercase;
  }

  /* Center Hex Avatar + Size/Speed Badges */
  .avatar-wrapper {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 170px;
  }

  .badges-top-left {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 3;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }

  .badge-size-hex {
    position: relative;
    width: 44px;
    height: 49px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .badge-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .badge-poly {
    fill: var(--bg);
    stroke: var(--stark);
    stroke-width: 2.5;
  }

  .badge-size-content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    line-height: 1.05;
  }

  .badge-size-label {
    font-size: 8px;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: var(--stark);
  }

  .badge-size-val {
    font-size: 13px;
    font-weight: 800;
    color: var(--stark);
  }

  .badge-speed-row {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .badge-speed-icon {
    width: 18px;
    height: 18px;
    fill: var(--stark);
  }

  .badge-speed-val {
    font-size: 18px;
    font-weight: 800;
    color: var(--stark);
    line-height: 1;
  }

  .token-hex-container {
    width: 158px;
    height: 138px;
    margin-left: 16px;
    margin-top: 10px;
  }

  .token-hex-outer {
    width: 100%;
    height: 100%;
    background: var(--anti);
    padding: 4px;
    clip-path: polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%);
  }

  .token-hex-inner {
    width: 100%;
    height: 100%;
    background: var(--surface);
    clip-path: polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .token-img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: var(--bg);
  }

  .token-fallback {
    font-size: 28px;
    font-weight: 800;
    color: var(--text);
  }

  /* Right HASE Honeycomb Cluster */
  .hase-cluster {
    position: relative;
    width: 106px;
    height: 186px;
    justify-self: end;
  }

  .hase-hex-btn {
    position: absolute;
    padding: 0;
    border: none;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .hase-grit {
    width: 52px;
    height: 59px;
    top: 0;
    left: 29px;
  }

  .hase-hull {
    width: 48px;
    height: 55px;
    top: 44px;
    left: 4px;
  }

  .hase-agi {
    width: 48px;
    height: 55px;
    top: 44px;
    left: 56px;
  }

  .hase-sys {
    width: 48px;
    height: 55px;
    top: 87px;
    left: 30px;
  }

  .hase-eng {
    width: 48px;
    height: 55px;
    top: 130px;
    left: 56px;
  }

  .hase-cluster.no-grit {
    height: 146px;
  }

  .hase-cluster.no-grit .hase-hull {
    top: 2px;
  }

  .hase-cluster.no-grit .hase-agi {
    top: 2px;
  }

  .hase-cluster.no-grit .hase-sys {
    top: 45px;
  }

  .hase-cluster.no-grit .hase-eng {
    top: 88px;
  }

  .hase-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .hase-poly {
    fill: var(--panel);
    stroke: var(--info);
    stroke-width: 2.5;
    transition: fill 0.12s ease, stroke 0.12s ease;
  }

  .hase-hex-btn:hover .hase-poly {
    fill: var(--info);
    stroke: var(--stark);
  }

  .hase-content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    line-height: 1.05;
    color: var(--stark);
  }

  .hase-label {
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.05em;
  }

  .hase-val {
    font-size: 14px;
    font-weight: 800;
  }

  /* Slanted PV & CAL Bars + BLI/QMD Mini-Boxes */
  .damage-bars-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .pv-bar-group {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .pv-header-label {
    width: 26px;
    font-size: 11px;
    font-weight: 800;
    color: var(--stark);
    letter-spacing: 0.05em;
    flex-shrink: 0;
  }

  .pv-header-label.dz-label {
    color: var(--warning);
  }

  .slanted-bar-track {
    position: relative;
    flex: 1 1 auto;
    height: 24px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    transform: skewX(-18deg);
    overflow: hidden;
  }

  .slanted-bar-track.heat-track.danger-zone {
    border-color: var(--warning);
  }

  .slanted-bar-fill {
    height: 100%;
    background: linear-gradient(90deg, #4d7c0f, #65a30d);
    transition: width 0.15s ease;
  }

  .slanted-bar-fill.heat-fill {
    background: linear-gradient(90deg, #b91c1c, #ef4444);
  }

  .bar-text-overlay {
    position: absolute;
    inset: 0;
    transform: skewX(18deg);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: 12px;
    font-weight: 800;
    color: var(--stark);
    text-shadow: 0 1px 0 var(--anti);
  }

  .bar-value-input {
    width: 34px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--stark);
    font-size: 12px;
    font-weight: 800;
    text-align: right;
    outline: none;
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .bar-value-input::-webkit-inner-spin-button,
  .bar-value-input::-webkit-outer-spin-button,
  .mini-box-input::-webkit-inner-spin-button,
  .mini-box-input::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .bar-divider,
  .bar-max-val {
    font-size: 12px;
    font-weight: 800;
  }

  .stat-mini-box {
    width: 44px;
    height: 36px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .bli-box {
    border-color: var(--info);
  }

  .bli-box .mini-box-label {
    color: var(--info);
  }

  .qmd-box {
    border-color: var(--error);
  }

  .qmd-box .mini-box-label {
    color: var(--error);
  }

  .mini-box-input {
    width: 100%;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--stark);
    font-size: 13px;
    font-weight: 800;
    text-align: center;
    line-height: 1.1;
    outline: none;
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .mini-box-label {
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.06em;
    line-height: 1;
  }

  /* Structure & Reactor Stress Slanted Pips */
  .mech-bars-container {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .vital-pips-container {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .vital-pips-label {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: var(--text);
    text-transform: uppercase;
  }

  .pips-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .pip {
    width: 24px;
    height: 12px;
    padding: 0;
    border: 1px solid var(--panel-border);
    background: var(--surface);
    transform: skewX(-18deg);
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }

  .pip-structure.active {
    background: var(--highlight);
    border-color: var(--highlight);
  }

  .pip-stress.active {
    background: var(--error);
    border-color: var(--error);
  }

  /* SOFRER DANO Tactical Button */
  .hud-controls-row {
    margin-top: 2px;
  }

  .cc-action-bar {
    position: relative;
    width: 100%;
    height: 36px;
    padding: 0 14px;
    border: none;
    background: var(--primary);
    color: var(--stark);
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    clip-path: polygon(10px 0, 100% 0, 100% 100%, 0 100%, 0 10px);
    transition: background-color 0.12s ease;
  }

  .cc-action-bar:hover {
    background: var(--active);
  }

  .corner-light {
    position: absolute;
    top: 0;
    left: 0;
    width: 8px;
    height: 8px;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 0 100%);
  }

  .bar-icon {
    width: 16px;
    height: 16px;
    fill: var(--stark);
    flex-shrink: 0;
  }

  .bar-label {
    flex: 1;
    text-align: left;
  }

  .stat-capped {
    color: var(--warning);
  }

  .brace-resist-note {
    padding: 3px 6px;
    border: 1px solid var(--secondary);
    color: var(--secondary);
    font-size: 11px;
    font-weight: 700;
  }

  /* EDITAR ATRIBUTOS bottom-right button */
  .edit-row {
    display: flex;
    justify-content: flex-end;
    margin-top: 4px;
  }

  .edit-attrs-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px 4px 12px;
    border: none;
    background: var(--primary);
    color: var(--stark);
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    clip-path: polygon(8px 0, 100% 0, 100% 100%, 0 100%, 0 8px);
    transition: background-color 0.12s ease;
  }

  .edit-attrs-btn:hover {
    background: var(--active);
  }

  .corner-light-sm {
    position: absolute;
    top: 0;
    left: 0;
    width: 6px;
    height: 6px;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 0 100%);
  }

  .edit-icon {
    width: 14px;
    height: 14px;
    fill: var(--stark);
  }

  /* Inline Damage & Attribute Edit Drawers */
  .inline-drawer {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .edit-drawer {
    margin-top: 4px;
  }

  .drawer-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .dmg-input {
    width: 72px;
    flex-shrink: 0;
  }

  .dmg-select {
    flex: 1 1 auto;
  }

  .drawer-flags {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--text);
  }

  .flag-check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
  }

  .dmg-preview {
    font-size: 11px;
    color: var(--warning);
    border-top: 1px solid var(--panel-border);
    padding-top: 5px;
  }

  .edit-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 6px;
  }

  .edit-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    padding: 4px 7px;
  }

  .edit-lbl {
    font-size: 10px;
    font-weight: 700;
    color: var(--subtle);
  }

  .stepper {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 700;
  }

  .step-btn {
    width: 20px;
    height: 20px;
    padding: 0;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    color: var(--stark);
    font-weight: 700;
    font-size: 12px;
    line-height: 1;
  }

  .step-btn:hover {
    border-color: var(--accent);
    background: var(--surface-hover);
  }

  @media (max-width: 390px) {
    .avatar-hase-section {
      grid-template-columns: 94px 1fr 98px;
      gap: 4px;
    }
    .token-hex-container {
      width: 124px;
      height: 108px;
      margin-left: 8px;
    }
  }
</style>
