<script lang="ts">
  import {
    canFireWeaponWithTags,
    inspectWeaponTags,
    type ActiveWeaponView,
    type ExtendedTurnEconomy,
  } from '@lancer-lite/engine'

  export interface MountWeaponItem {
    weapon: ActiveWeaponView
    flatIndex: number
  }

  export interface MountGroupInput {
    mountIndex: number
    mountRaw: string
    mountTitle: string
    weapons: MountWeaponItem[]
  }

  interface Props {
    mode: 'skirmish' | 'barrage'
    mounts: MountGroupInput[]
    presetFlatIndex?: number | null
    weaponStates: Record<string, { loaded?: boolean; destroyed?: boolean }>
    economy: Required<ExtendedTurnEconomy>
    rolledWeaponKeys?: string[]
    onOpenWeaponAttack: (weapon: ActiveWeaponView, flatIndex: number) => void
    onOpenWeaponDamage: (weapon: ActiveWeaponView, flatIndex: number) => void
    onConfirm: (payload: {
      mode: 'skirmish' | 'barrage'
      selectedWeapons: MountWeaponItem[]
    }) => void
    onCancel: () => void
  }

  let {
    mode,
    mounts,
    presetFlatIndex = null,
    weaponStates,
    economy,
    rolledWeaponKeys = [],
    onOpenWeaponAttack,
    onOpenWeaponDamage,
    onConfirm,
    onCancel,
  }: Props = $props()

  function wKey(w: ActiveWeaponView, flatIndex: number): string {
    return w.instanceKey || `${w.id}_${flatIndex}`
  }

  function isLoaded(w: ActiveWeaponView, flatIndex: number): boolean {
    const k = wKey(w, flatIndex)
    return weaponStates[k]?.loaded ?? w.loaded
  }

  function isDestroyed(w: ActiveWeaponView, flatIndex: number): boolean {
    const k = wKey(w, flatIndex)
    return weaponStates[k]?.destroyed ?? w.destroyed
  }

  function weaponCheck(w: ActiveWeaponView, flatIndex: number) {
    const tagSummary = inspectWeaponTags(w.tags, w.size)
    return canFireWeaponWithTags(tagSummary, {
      loaded: isLoaded(w, flatIndex),
      destroyed: isDestroyed(w, flatIndex),
      mode,
      economy,
    })
  }

  interface EvaluatedMount {
    mountIndex: number
    title: string
    weapons: MountWeaponItem[]
    weaponsText: string
    isSuperheavy: boolean
    disabled: boolean
    disabledReason?: string
  }

  const evaluatedMounts = $derived.by<EvaluatedMount[]>(() => {
    return mounts.map((m) => {
      const isSuperheavy = m.weapons.some(
        ({ weapon }) => inspectWeaponTags(weapon.tags, weapon.size).superheavy
      )
      const fireable = m.weapons.filter(
        ({ weapon, flatIndex }) => weaponCheck(weapon, flatIndex).allowed
      )
      const allDestroyed =
        m.weapons.length > 0 &&
        m.weapons.every(({ weapon, flatIndex }) => isDestroyed(weapon, flatIndex))

      let disabled = false
      let disabledReason: string | undefined

      if (m.weapons.length === 0) {
        disabled = true
        disabledReason = 'Sem armas'
      } else if (allDestroyed) {
        disabled = true
        disabledReason = 'Destruída'
      } else if (mode === 'skirmish' && isSuperheavy) {
        disabled = true
        disabledReason = 'Superpesada (Apenas Barragem)'
      } else if (fireable.length === 0) {
        disabled = true
        disabledReason =
          weaponCheck(m.weapons[0].weapon, m.weapons[0].flatIndex).reason ?? 'Indisponível'
      }

      return {
        mountIndex: m.mountIndex,
        title: m.mountTitle,
        weapons: m.weapons,
        weaponsText: m.weapons.map((x) => x.weapon.name).join(' + ') || 'Sem armas',
        isSuperheavy,
        disabled,
        disabledReason,
      }
    })
  })

  let selectedMount1Idx = $state<number>(-1)
  let selectedMount2Idx = $state<number>(-1)
  let lastInitSig = ''

  $effect(() => {
    const sig = `${mode}_${presetFlatIndex ?? 'none'}_${evaluatedMounts.map((m) => m.mountIndex).join(',')}`
    if (sig !== lastInitSig) {
      lastInitSig = sig
      const presetMount =
        presetFlatIndex !== null
          ? evaluatedMounts.find(
              (m) => !m.disabled && m.weapons.some((x) => x.flatIndex === presetFlatIndex)
            )
          : undefined
      const firstValid = presetMount ?? evaluatedMounts.find((m) => !m.disabled)
      selectedMount1Idx = firstValid ? firstValid.mountIndex : (evaluatedMounts[0]?.mountIndex ?? -1)

      if (mode === 'barrage' && firstValid && !firstValid.isSuperheavy) {
        const second = evaluatedMounts.find(
          (m) => !m.disabled && !m.isSuperheavy && m.mountIndex !== firstValid.mountIndex
        )
        selectedMount2Idx = second ? second.mountIndex : -1
      } else {
        selectedMount2Idx = -1
      }
    }
  })

  const currentMount1 = $derived(
    evaluatedMounts.find((m) => m.mountIndex === selectedMount1Idx) ?? null
  )

  const isMount1Superheavy = $derived(
    mode === 'barrage' && Boolean(currentMount1?.isSuperheavy)
  )

  const availableMounts2 = $derived.by<EvaluatedMount[]>(() => {
    if (mode !== 'barrage') return []
    return evaluatedMounts.filter(
      (m) => m.mountIndex !== selectedMount1Idx && !m.isSuperheavy && !m.disabled
    )
  })

  $effect(() => {
    if (mode !== 'barrage') return
    if (isMount1Superheavy) {
      if (selectedMount2Idx !== -1) selectedMount2Idx = -1
      return
    }
    const stillValid = availableMounts2.some((m) => m.mountIndex === selectedMount2Idx)
    if (!stillValid) {
      selectedMount2Idx = availableMounts2[0]?.mountIndex ?? -1
    }
  })

  const currentMount2 = $derived.by<EvaluatedMount | null>(() => {
    if (mode !== 'barrage' || isMount1Superheavy) return null
    return availableMounts2.find((m) => m.mountIndex === selectedMount2Idx) ?? null
  })

  const selectedWeapons = $derived.by<MountWeaponItem[]>(() => {
    const out: MountWeaponItem[] = []
    if (currentMount1 && !currentMount1.disabled) {
      out.push(
        ...currentMount1.weapons.filter(
          ({ weapon, flatIndex }) => weaponCheck(weapon, flatIndex).allowed
        )
      )
    }
    if (mode === 'barrage' && !isMount1Superheavy && currentMount2 && !currentMount2.disabled) {
      out.push(
        ...currentMount2.weapons.filter(
          ({ weapon, flatIndex }) => weaponCheck(weapon, flatIndex).allowed
        )
      )
    }
    return out
  })

  const isFinishDisabled = $derived.by(() => {
    if (!currentMount1 || currentMount1.disabled) return true
    if (mode === 'barrage' && !isMount1Superheavy && availableMounts2.length > 0) {
      if (!currentMount2 || currentMount2.disabled) return true
    }
    return selectedWeapons.length === 0
  })

  function formatRange(range: ActiveWeaponView['range']): string {
    return range.length > 0 ? range.map((r) => `${r.type} ${r.val}`).join(', ') : 'Alcance 10'
  }

  function formatDamage(damage: ActiveWeaponView['damage']): string {
    return damage.length > 0 ? damage.map((d) => `${d.val} ${d.type}`).join(' + ') : 'Dano'
  }

  function handleConfirm() {
    if (isFinishDisabled) return
    onConfirm({ mode, selectedWeapons })
  }
</script>

<div
  class="dlg-backdrop"
  role="dialog"
  aria-modal="true"
  aria-label={mode === 'barrage' ? 'Barragem' : 'Alvejar'}
>
  <div class="dlg-card" class:is-barrage={mode === 'barrage'}>
    <header class="toolbar-hdr" class:is-barrage={mode === 'barrage'}>
      <div class="toolbar-title">
        <svg viewBox="0 0 24 24" class="tb-hex">
          {#if mode === 'barrage'}
            <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" />
          {:else}
            <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" />
          {/if}
        </svg>
        <span>{mode === 'barrage' ? 'Barragem' : 'Alvejar'}</span>
      </div>
      <button type="button" class="tb-close" aria-label="Fechar" onclick={onCancel}>×</button>
    </header>

    <div class="hud-container">
      <!-- Intro Header Card -->
      <div class="intro-card">
        <div class="intro-left">
          <div class="intro-title">
            {mode === 'barrage' ? 'Barragem - Encaixe de Armas' : 'Alvejar - Encaixe de Armas'}
          </div>
          <div class="intro-desc">
            {#if mode === 'barrage'}
              Ataque com dois encaixes de armas (ou uma única arma Superpesada). Além dos seus ataques primários, você também pode atacar com armas Auxiliares adicionais nos mesmos encaixes.
            {:else}
              Ataque com uma única arma. Além do seu ataque primário, você também pode atacar com uma arma Auxiliar diferente que esteja no mesmo encaixe.
            {/if}
          </div>
        </div>
        <span class="act-chip" class:is-full={mode === 'barrage'}>
          {mode === 'barrage' ? 'Completa' : 'Rápida'}
        </span>
      </div>

      <!-- Mount Selectors -->
      <div class="selectors-grid" class:two-cols={mode === 'barrage' && !isMount1Superheavy}>
        <div class="mount-selector-card">
          <div class="ms-head">
            <span class="ms-label">
              {mode === 'barrage' ? 'Selecione o 1º Encaixe' : 'Selecione o Encaixe de Armas'}
            </span>
            <span class="ms-count">
              {evaluatedMounts.filter((m) => !m.disabled).length}
              {evaluatedMounts.filter((m) => !m.disabled).length === 1
                ? 'encaixe disponível'
                : 'encaixes disponíveis'}
            </span>
          </div>
          <select class="ms-select" bind:value={selectedMount1Idx}>
            {#each evaluatedMounts as m (m.mountIndex)}
              <option value={m.mountIndex} disabled={m.disabled}>
                {m.title} // {m.weaponsText}{m.disabledReason ? ` (${m.disabledReason})` : ''}
              </option>
            {/each}
          </select>
        </div>

        {#if mode === 'barrage'}
          {#if isMount1Superheavy}
            <div class="superheavy-alert">
              <div class="sh-title">Arma Superpesada selecionada</div>
              <div class="sh-desc">
                Armas Superpesadas consomem toda a ação de Barragem para atacar e não requerem um 2º encaixe de armas.
              </div>
            </div>
          {:else}
            <div class="mount-selector-card">
              <div class="ms-head">
                <span class="ms-label">Selecione o 2º Encaixe</span>
                <span class="ms-count">
                  {availableMounts2.length}
                  {availableMounts2.length === 1 ? 'encaixe disponível' : 'encaixes disponíveis'}
                </span>
              </div>
              {#if availableMounts2.length > 0}
                <select class="ms-select" bind:value={selectedMount2Idx}>
                  {#each availableMounts2 as m (m.mountIndex)}
                    <option value={m.mountIndex}>
                      {m.title} // {m.weaponsText}
                    </option>
                  {/each}
                </select>
              {:else}
                <div class="ms-empty">Apenas 1 encaixe de armas ativo disponível neste Mech.</div>
              {/if}
            </div>
          {/if}
        {/if}
      </div>

      <!-- Weapons in Selected Mount(s) -->
      {#if !currentMount1 || currentMount1.weapons.length === 0}
        <div class="no-mounts-warn">
          Nenhum Encaixe de Armas com armas operacionais encontrado neste Mech.
        </div>
      {:else}
        <div class="mount-weapons-container">
          {#if mode === 'barrage'}
            <div class="mount-section-header">
              <span class="msh-badge">1º ENCAIXE</span>
              <span class="msh-title">{currentMount1.title}</span>
              <span class="msh-sub">// {currentMount1.weaponsText}</span>
            </div>
          {/if}

          {#each currentMount1.weapons as { weapon: w, flatIndex }, idx (`m1_${wKey(w, flatIndex)}`)}
            {@const check = weaponCheck(w, flatIndex)}
            {@const destroyed = isDestroyed(w, flatIndex)}
            {@const loaded = isLoaded(w, flatIndex)}
            {@const rolled = rolledWeaponKeys.includes(wKey(w, flatIndex))}
            <div class="weapon-card" class:is-disabled={!check.allowed}>
              <div class="wc-top">
                <div class="wc-info">
                  {#if currentMount1.weapons.length > 1}
                    <span class="wc-role" class:is-aux={idx > 0}>
                      {idx === 0 ? 'Arma Primária' : 'Arma Auxiliar'}
                    </span>
                  {/if}
                  <span class="wc-name" class:struck={destroyed}>{w.name}</span>
                  <span class="wc-type">{w.size} {w.weaponType}</span>
                  <span class="wc-sep">//</span>
                  <span class="wc-range">{formatRange(w.range)}</span>
                  <span class="wc-sep">//</span>
                  <span class="wc-dmg">{formatDamage(w.damage)}</span>
                </div>
                <div class="wc-tags">
                  {#if rolled}
                    <span class="wc-tag is-rolled">ATAQUE ROLADO</span>
                  {/if}
                  {#if destroyed}
                    <span class="wc-tag is-err">DESTRUÍDA</span>
                  {:else if !loaded}
                    <span class="wc-tag is-warn">DESCARREGADA</span>
                  {/if}
                  {#each w.tags as tg, ti (ti)}
                    <span class="wc-tag">{tg.name}</span>
                  {/each}
                </div>
              </div>

              {#if !check.allowed && check.reason}
                <div class="wc-block-reason">{check.reason}</div>
              {/if}

              <div class="weapon-actions-row">
                <button
                  type="button"
                  class="wa-btn wa-attack"
                  disabled={!check.allowed}
                  title={check.reason ?? `Configurar e rolar ataque de ${w.name}`}
                  onclick={() => onOpenWeaponAttack(w, flatIndex)}
                >
                  Ataque
                </button>
                <button
                  type="button"
                  class="wa-btn wa-damage"
                  disabled={destroyed}
                  title={destroyed ? 'Arma destruída' : `Configurar e rolar dano de ${w.name}`}
                  onclick={() => onOpenWeaponDamage(w, flatIndex)}
                >
                  Dano
                </button>
              </div>
            </div>
          {/each}

          {#if mode === 'barrage' && !isMount1Superheavy && currentMount2 && currentMount2.weapons.length > 0}
            <div class="mount-section-header msh-second">
              <span class="msh-badge">2º ENCAIXE</span>
              <span class="msh-title">{currentMount2.title}</span>
              <span class="msh-sub">// {currentMount2.weaponsText}</span>
            </div>

            {#each currentMount2.weapons as { weapon: w, flatIndex }, idx (`m2_${wKey(w, flatIndex)}`)}
              {@const check = weaponCheck(w, flatIndex)}
              {@const destroyed = isDestroyed(w, flatIndex)}
              {@const loaded = isLoaded(w, flatIndex)}
              {@const rolled = rolledWeaponKeys.includes(wKey(w, flatIndex))}
              <div class="weapon-card" class:is-disabled={!check.allowed}>
                <div class="wc-top">
                  <div class="wc-info">
                    {#if currentMount2.weapons.length > 1}
                      <span class="wc-role" class:is-aux={idx > 0}>
                        {idx === 0 ? 'Arma Primária' : 'Arma Auxiliar'}
                      </span>
                    {/if}
                    <span class="wc-name" class:struck={destroyed}>{w.name}</span>
                    <span class="wc-type">{w.size} {w.weaponType}</span>
                    <span class="wc-sep">//</span>
                    <span class="wc-range">{formatRange(w.range)}</span>
                    <span class="wc-sep">//</span>
                    <span class="wc-dmg">{formatDamage(w.damage)}</span>
                  </div>
                  <div class="wc-tags">
                    {#if rolled}
                      <span class="wc-tag is-rolled">ATAQUE ROLADO</span>
                    {/if}
                    {#if destroyed}
                      <span class="wc-tag is-err">DESTRUÍDA</span>
                    {:else if !loaded}
                      <span class="wc-tag is-warn">DESCARREGADA</span>
                    {/if}
                    {#each w.tags as tg, ti (ti)}
                      <span class="wc-tag">{tg.name}</span>
                    {/each}
                  </div>
                </div>

                {#if !check.allowed && check.reason}
                  <div class="wc-block-reason">{check.reason}</div>
                {/if}

                <div class="weapon-actions-row">
                  <button
                    type="button"
                    class="wa-btn wa-attack"
                    disabled={!check.allowed}
                    title={check.reason ?? `Configurar e rolar ataque de ${w.name}`}
                    onclick={() => onOpenWeaponAttack(w, flatIndex)}
                  >
                    Ataque
                  </button>
                  <button
                    type="button"
                    class="wa-btn wa-damage"
                    disabled={destroyed}
                    title={destroyed ? 'Arma destruída' : `Configurar e rolar dano de ${w.name}`}
                    onclick={() => onOpenWeaponDamage(w, flatIndex)}
                  >
                    Dano
                  </button>
                </div>
              </div>
            {/each}
          {/if}
        </div>
      {/if}

      <hr class="hud-divider" />

      <div class="hud-footer">
        <button type="button" class="btn-cancel" onclick={onCancel}>Cancelar</button>
        <button
          type="button"
          class="btn-confirm"
          class:is-barrage={mode === 'barrage'}
          disabled={isFinishDisabled}
          onclick={handleConfirm}
        >
          {mode === 'barrage' ? 'Concluir Barragem' : 'Concluir Alvejar'}
        </button>
      </div>
    </div>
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
    z-index: 100;
  }

  .dlg-card {
    width: 100%;
    max-width: 560px;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--stark);
  }

  .toolbar-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 36px;
    padding: 0 10px;
    background: var(--secondary);
    color: var(--stark);
    flex-shrink: 0;
  }

  .toolbar-hdr.is-barrage {
    background: var(--primary);
  }

  .toolbar-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .tb-hex {
    width: 16px;
    height: 16px;
    fill: currentColor;
  }

  .tb-close {
    width: 24px;
    height: 24px;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background: transparent;
    color: var(--stark);
    font-size: 15px;
    font-weight: 700;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .tb-close:hover {
    background: rgba(0, 0, 0, 0.25);
  }

  .hud-container {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
  }

  .intro-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
  }

  .intro-left {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .intro-title {
    font-size: 13px;
    font-weight: 800;
    color: var(--stark);
  }

  .intro-desc {
    font-size: 11px;
    color: var(--subtle);
    line-height: 1.35;
  }

  .act-chip {
    flex-shrink: 0;
    padding: 3px 8px;
    background: var(--secondary);
    color: var(--stark);
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .act-chip.is-full {
    background: var(--primary);
  }

  .selectors-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }

  .selectors-grid.two-cols {
    grid-template-columns: 1fr 1fr;
  }

  @media (max-width: 500px) {
    .selectors-grid.two-cols {
      grid-template-columns: 1fr;
    }
  }

  .mount-selector-card {
    padding: 8px 10px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .ms-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }

  .ms-label {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--accent);
  }

  .ms-count {
    font-size: 10px;
    color: var(--subtle);
  }

  .ms-select {
    width: 100%;
    height: 30px;
    padding: 4px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--stark);
    font-size: 12px;
    font-weight: 600;
  }

  .ms-empty {
    font-size: 11px;
    color: var(--subtle);
    text-align: center;
    padding: 6px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
  }

  .superheavy-alert {
    padding: 8px 10px;
    background: var(--panel);
    border: 1px solid var(--warning);
    border-left: 3px solid var(--warning);
  }

  .sh-title {
    font-size: 12px;
    font-weight: 800;
    color: var(--warning);
    margin-bottom: 2px;
  }

  .sh-desc {
    font-size: 11px;
    color: var(--text);
  }

  .no-mounts-warn {
    padding: 16px;
    text-align: center;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    font-size: 12px;
  }

  .mount-weapons-container {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .mount-section-header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 8px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--primary);
  }

  .mount-section-header.msh-second {
    margin-top: 4px;
  }

  .msh-badge {
    padding: 1px 5px;
    background: var(--accent);
    color: var(--bg);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.06em;
  }

  .msh-title {
    font-size: 12px;
    font-weight: 700;
    color: var(--stark);
  }

  .msh-sub {
    font-size: 11px;
    color: var(--subtle);
  }

  .weapon-card {
    padding: 9px 10px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .weapon-card.is-disabled {
    opacity: 0.72;
  }

  .wc-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }

  .wc-info {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    font-size: 12px;
  }

  .wc-role {
    padding: 1px 5px;
    background: var(--primary);
    color: var(--stark);
    font-size: 9px;
    font-weight: 800;
    text-transform: uppercase;
  }

  .wc-role.is-aux {
    background: var(--secondary);
  }

  .wc-name {
    font-weight: 800;
    color: var(--stark);
  }

  .wc-name.struck {
    text-decoration: line-through;
    color: var(--subtle);
  }

  .wc-type {
    padding: 1px 5px;
    border: 1px solid var(--secondary);
    color: var(--secondary);
    font-size: 10px;
    font-weight: 700;
  }

  .wc-sep {
    color: var(--subtle);
  }

  .wc-range {
    font-size: 11px;
    color: var(--subtle);
  }

  .wc-dmg {
    font-size: 11px;
    font-weight: 700;
    color: var(--accent);
  }

  .wc-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .wc-tag {
    padding: 1px 5px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
  }

  .wc-tag.is-err {
    border-color: var(--error);
    color: var(--error);
  }

  .wc-tag.is-warn {
    border-color: var(--warning);
    color: var(--warning);
  }

  .wc-tag.is-rolled {
    border-color: var(--success);
    color: var(--success);
  }

  .wc-block-reason {
    font-size: 11px;
    color: var(--error);
    font-weight: 700;
  }

  .weapon-actions-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .wa-btn {
    height: 28px;
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--stark);
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .wa-attack {
    background: var(--secondary);
    border-color: var(--secondary);
  }

  .wa-attack:hover:not(:disabled) {
    background: var(--info);
    border-color: var(--info);
  }

  .wa-damage {
    background: var(--primary);
    border-color: var(--accent);
  }

  .wa-damage:hover:not(:disabled) {
    background: var(--active);
  }

  .wa-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .hud-divider {
    border: none;
    border-top: 1px solid var(--panel-border);
    margin: 2px 0;
  }

  .hud-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .btn-cancel,
  .btn-confirm {
    height: 32px;
    padding: 0 14px;
    border: 1px solid var(--panel-border);
    border-radius: 0;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .btn-cancel {
    background: var(--bg);
    color: var(--subtle);
  }

  .btn-cancel:hover {
    background: var(--surface-hover);
    color: var(--stark);
  }

  .btn-confirm {
    background: var(--secondary);
    border-color: var(--secondary);
    color: var(--stark);
  }

  .btn-confirm.is-barrage {
    background: var(--primary);
    border-color: var(--accent);
  }

  .btn-confirm:hover:not(:disabled) {
    opacity: 0.92;
  }

  .btn-confirm:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>
