<script lang="ts">
  import type { ActiveSystemView, ActiveWeaponView } from '@lancer-lite/engine'

  interface QuickTechOption {
    id: string
    title: string
    subtitle: string
    detail: string
    isInvade: boolean
    needsTechAttack?: boolean
  }

  interface FullTechOption {
    id: string
    title: string
    subtitle: string
    detail: string
    needsTechAttack?: boolean
  }

  interface InvadeOpt {
    id: string
    name: string
    detail: string
  }

  interface Props {
    systems: ActiveSystemView[]
    destroyedSystems: string[]
    sensorRange: number
    techAttack: number
    rolledSlotKeys?: string[]
    onOpenTechAttack: (syntheticWeapon: ActiveWeaponView, slotKey: string) => void
    onConfirm: (payload: {
      mode: 'quick' | 'full'
      summaryTitle: string
      detail: string
      actionsSummary: string[]
    }) => void
    onCancel: () => void
  }

  let {
    systems,
    destroyedSystems,
    sensorRange,
    techAttack,
    rolledSlotKeys = [],
    onOpenTechAttack,
    onConfirm,
    onCancel,
  }: Props = $props()

  const FRAGMENT_SIGNAL: InvadeOpt = {
    id: 'act_inv_fragment_signal',
    name: 'Fragmentar Sinal',
    detail: 'O alvo sofre +2 Calor e fica Impedido e Lento até o fim do próximo turno dele.',
  }

  const quickTechOptions = $derived.by<QuickTechOption[]>(() => {
    const list: QuickTechOption[] = [
      {
        id: 'act_invade',
        title: 'Invadir',
        subtitle: 'Ataque eletrônico (+2 Calor no alvo, opções de invasão)',
        detail:
          'Faça um ataque tecnológico contra um personagem dentro dos seus Sensores. Em caso de sucesso, o alvo sofre 2 de Calor e você escolhe uma opção de invasão.',
        isInvade: true,
        needsTechAttack: true,
      },
      {
        id: 'act_lockon',
        title: 'Travar Mira',
        subtitle: 'Aplica Trava de Mira (+1 Precisão no próximo ataque)',
        detail:
          'Escolha um personagem dentro dos seus Sensores e linha de visão. Ele recebe Trava de Mira até ser consumida ou removida.',
        isInvade: false,
      },
      {
        id: 'act_bolster',
        title: 'Reforçar',
        subtitle: '+2 Precisão no próximo teste/salvamento de aliado',
        detail:
          'Escolha um personagem dentro dos seus Sensores. Ele ganha +2 Precisão no próximo teste ou salvamento feito até o final do próximo turno dele.',
        isInvade: false,
      },
      {
        id: 'act_scan',
        title: 'Escanear',
        subtitle: 'Revela atributos, PV, sistemas e armas ocultas',
        detail:
          'Escolha um personagem dentro dos seus Sensores e linha de visão. Você descobre PV, Calor, Atributos, Equipamentos ou informações ocultas do alvo.',
        isInvade: false,
      },
    ]

    const seen = new Set(list.map((x) => x.id))
    for (const sys of systems) {
      if (sys.destroyed || destroyedSystems.includes(sys.id)) continue
      for (const act of sys.actions ?? []) {
        if (!/quick\s*tech|tec\.\s*r[aá]pid/i.test(act.activation)) continue
        if (seen.has(act.id)) continue
        seen.add(act.id)
        const text = act.detail || act.terse || sys.effect
        list.push({
          id: act.id,
          title: act.name,
          subtitle: act.terse || `${sys.name} · Tec. Rápido`,
          detail: text,
          isInvade: /invad/i.test(act.id) || /invadir|invade/i.test(act.name),
          needsTechAttack: /ataque\s+tecnol|tech\s+attack/i.test(text),
        })
      }
    }

    return list
  })

  const fullTechOptions = $derived.by<FullTechOption[]>(() => {
    const list: FullTechOption[] = []
    const seen = new Set<string>()
    for (const sys of systems) {
      if (sys.destroyed || destroyedSystems.includes(sys.id)) continue
      for (const act of sys.actions ?? []) {
        if (!/full\s*tech|tec\.\s*complet/i.test(act.activation)) continue
        if (seen.has(act.id)) continue
        seen.add(act.id)
        const text = act.detail || act.terse || sys.effect
        list.push({
          id: act.id,
          title: act.name,
          subtitle: act.terse || `${sys.name} · Tec. Completo`,
          detail: text,
          needsTechAttack: /ataque\s+tecnol|tech\s+attack/i.test(text),
        })
      }
    }
    return list
  })

  const invadeOptions = $derived.by<InvadeOpt[]>(() => {
    const list: InvadeOpt[] = [FRAGMENT_SIGNAL]
    const seen = new Set([FRAGMENT_SIGNAL.id])
    for (const sys of systems) {
      if (sys.destroyed || destroyedSystems.includes(sys.id)) continue
      for (const act of sys.actions ?? []) {
        if (!/invade|invas[aã]o/i.test(act.activation)) continue
        if (seen.has(act.id)) continue
        seen.add(act.id)
        list.push({
          id: act.id,
          name: act.name,
          detail: act.detail || act.terse || sys.effect,
        })
      }
    }
    return list
  })

  let mode = $state<'quick' | 'full'>('quick')
  let selectedQuick1Id = $state('act_invade')
  let selectedQuick2Id = $state('act_lockon')
  let selectedInvade1Id = $state(FRAGMENT_SIGNAL.id)
  let selectedInvade2Id = $state(FRAGMENT_SIGNAL.id)
  let selectedFullId = $state('')

  $effect(() => {
    if (fullTechOptions.length > 0 && !fullTechOptions.some((o) => o.id === selectedFullId)) {
      selectedFullId = fullTechOptions[0].id
    }
  })

  const currentQuick1 = $derived(
    quickTechOptions.find((o) => o.id === selectedQuick1Id) ?? quickTechOptions[0]
  )
  const currentQuick2 = $derived(
    quickTechOptions.find((o) => o.id === selectedQuick2Id) ?? quickTechOptions[1] ?? quickTechOptions[0]
  )
  const currentInvade1 = $derived(
    invadeOptions.find((o) => o.id === selectedInvade1Id) ?? FRAGMENT_SIGNAL
  )
  const currentInvade2 = $derived(
    invadeOptions.find((o) => o.id === selectedInvade2Id) ?? FRAGMENT_SIGNAL
  )
  const currentFull = $derived(
    fullTechOptions.find((o) => o.id === selectedFullId) ?? fullTechOptions[0] ?? null
  )

  const signedTechBonus = $derived(techAttack >= 0 ? `+${techAttack}` : `${techAttack}`)
  const isConfirmDisabled = $derived(mode === 'full' && !currentFull)

  function openAttackForSlot(slotNum: 1 | 2 | 'full', optTitle: string, optDetail: string) {
    const slotKey = `fulltech_${slotNum}`
    const syntheticWeapon: ActiveWeaponView = {
      id: slotKey,
      instanceKey: slotKey,
      name: optTitle,
      mount: 'Programar Completo',
      size: 'Tech',
      weaponType: 'Tech',
      range: [{ type: 'Sensores', val: sensorRange }],
      damage: [{ type: 'Calor', val: '2' }],
      tags: [
        { id: 'tg_tech', name: 'Ataque Tecnológico' },
        { id: 'tg_full_tech', name: 'Programar Completo' },
      ],
      effect: optDetail,
      loaded: true,
      destroyed: false,
    }
    onOpenTechAttack(syntheticWeapon, slotKey)
  }

  function handleConfirm() {
    if (isConfirmDisabled) return
    if (mode === 'quick') {
      const q1Label = currentQuick1.isInvade
        ? `${currentQuick1.title} (${currentInvade1.name})`
        : currentQuick1.title
      const q2Label = currentQuick2.isInvade
        ? `${currentQuick2.title} (${currentInvade2.name})`
        : currentQuick2.title
      onConfirm({
        mode: 'quick',
        summaryTitle: 'Programar Completo (2× Tec. Rápido)',
        detail: `1ª Ação: ${q1Label} | 2ª Ação: ${q2Label}`,
        actionsSummary: [q1Label, q2Label],
      })
    } else if (currentFull) {
      onConfirm({
        mode: 'full',
        summaryTitle: `Programar Completo: ${currentFull.title}`,
        detail: currentFull.detail || currentFull.subtitle,
        actionsSummary: [currentFull.title],
      })
    }
  }
</script>

<div class="dlg-backdrop" role="dialog" aria-modal="true" aria-label="Programar Completo">
  <div class="dlg-card">
    <header class="toolbar-hdr">
      <div class="toolbar-title">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="tb-icon">
          <path d="M-7.15,799.77l-2.35-2.35v-9.85l2.35-2.35h15.3l2.35,2.35v9.85l-2.35,2.35H-7.15z M-4.84,796.78l4.28-4.28l-4.28-4.28 l-1.29,1.28l2.99,2.99l-2.99,2.99L-4.84,796.78z M2.37,796.46l1.71-0.64l-2.73-7.27l-1.71,0.64L2.37,796.46z M6.01,796.46l1.71-0.64 l-2.73-7.27l-1.7,0.64L6.01,796.46z" />
        </svg>
        <span>Programar Completo</span>
      </div>
      <button type="button" class="tb-close" aria-label="Fechar" onclick={onCancel}>×</button>
    </header>

    <div class="hud-container">
      <!-- Header -->
      <div class="intro-card">
        <div class="intro-left">
          <div class="intro-title">Programar Completo</div>
          <div class="intro-desc">
            Escolha duas opções de Programar Rápido (pode repetir a mesma opção) ou uma opção que exija Programar Completo para ativar.
          </div>
        </div>
        <span class="act-chip">Ação Completa</span>
      </div>

      <!-- Mode Toggle -->
      <div class="mode-bar">
        <span class="mode-lbl">Configuração da Ação</span>
        <div class="mode-toggle">
          <button
            type="button"
            class="mode-btn"
            class:is-active={mode === 'quick'}
            onclick={() => (mode = 'quick')}
          >
            2× Programar Rápido
          </button>
          <button
            type="button"
            class="mode-btn"
            class:is-active={mode === 'full'}
            disabled={fullTechOptions.length === 0}
            title={fullTechOptions.length === 0 ? 'Nenhum sistema com Programar Completo equipado' : undefined}
            onclick={() => (mode = 'full')}
          >
            1× Programar Completo
            {#if fullTechOptions.length > 0}
              <span class="mode-count mono">{fullTechOptions.length}</span>
            {/if}
          </button>
        </div>
      </div>

      {#if mode === 'quick'}
        <!-- 2x Programar Rápido -->
        <div class="two-cols">
          <div class="selector-card">
            <div class="sc-head">
              <span class="sc-lbl">1ª Opção (Programar Rápido)</span>
            </div>
            <select class="sc-select" bind:value={selectedQuick1Id}>
              {#each quickTechOptions as opt (opt.id)}
                <option value={opt.id}>{opt.title} — {opt.subtitle}</option>
              {/each}
            </select>
          </div>

          <div class="selector-card">
            <div class="sc-head">
              <span class="sc-lbl">2ª Opção (Programar Rápido)</span>
              <span class="sc-hint">Pode repetir</span>
            </div>
            <select class="sc-select" bind:value={selectedQuick2Id}>
              {#each quickTechOptions as opt (opt.id)}
                <option value={opt.id}>{opt.title} — {opt.subtitle}</option>
              {/each}
            </select>
          </div>
        </div>

        <div class="two-cols">
          <!-- Card 1ª Ação -->
          <div class="action-detail-card">
            <div class="adc-head">
              <span class="adc-badge">1ª AÇÃO</span>
              <strong class="adc-title">{currentQuick1.title}</strong>
            </div>
            <p class="adc-desc">{currentQuick1.detail}</p>

            {#if currentQuick1.isInvade}
              <div class="invade-subbox">
                <label class="sub-lbl" for="ft-inv-1">Opção de Invasão:</label>
                <select id="ft-inv-1" class="sc-select" bind:value={selectedInvade1Id}>
                  {#each invadeOptions as inv (inv.id)}
                    <option value={inv.id}>{inv.name}</option>
                  {/each}
                </select>
              </div>
            {/if}

            {#if currentQuick1.isInvade || currentQuick1.needsTechAttack}
              <div class="attack-subbox">
                <div class="as-top">
                  <span class="as-lbl">Ataque Tecnológico</span>
                  <span class="as-meta mono">Sensores {sensorRange} // {signedTechBonus}</span>
                </div>
                {#if rolledSlotKeys.includes('fulltech_1')}
                  <span class="rolled-badge mono">ATAQUE ROLADO</span>
                {/if}
                <button
                  type="button"
                  class="btn-tech-attack"
                  onclick={() =>
                    openAttackForSlot(
                      1,
                      currentQuick1.isInvade
                        ? `Invadir: ${currentInvade1.name}`
                        : currentQuick1.title,
                      currentQuick1.isInvade ? currentInvade1.detail : currentQuick1.detail
                    )}
                >
                  Ataque Tecnológico
                </button>
              </div>
            {:else}
              <div class="info-subbox">{currentQuick1.subtitle}</div>
            {/if}
          </div>

          <!-- Card 2ª Ação -->
          <div class="action-detail-card">
            <div class="adc-head">
              <span class="adc-badge is-sec">2ª AÇÃO</span>
              <strong class="adc-title">{currentQuick2.title}</strong>
            </div>
            <p class="adc-desc">{currentQuick2.detail}</p>

            {#if currentQuick2.isInvade}
              <div class="invade-subbox">
                <label class="sub-lbl" for="ft-inv-2">Opção de Invasão:</label>
                <select id="ft-inv-2" class="sc-select" bind:value={selectedInvade2Id}>
                  {#each invadeOptions as inv (inv.id)}
                    <option value={inv.id}>{inv.name}</option>
                  {/each}
                </select>
              </div>
            {/if}

            {#if currentQuick2.isInvade || currentQuick2.needsTechAttack}
              <div class="attack-subbox">
                <div class="as-top">
                  <span class="as-lbl">Ataque Tecnológico</span>
                  <span class="as-meta mono">Sensores {sensorRange} // {signedTechBonus}</span>
                </div>
                {#if rolledSlotKeys.includes('fulltech_2')}
                  <span class="rolled-badge mono">ATAQUE ROLADO</span>
                {/if}
                <button
                  type="button"
                  class="btn-tech-attack"
                  onclick={() =>
                    openAttackForSlot(
                      2,
                      currentQuick2.isInvade
                        ? `Invadir: ${currentInvade2.name}`
                        : currentQuick2.title,
                      currentQuick2.isInvade ? currentInvade2.detail : currentQuick2.detail
                    )}
                >
                  Ataque Tecnológico
                </button>
              </div>
            {:else}
              <div class="info-subbox">{currentQuick2.subtitle}</div>
            {/if}
          </div>
        </div>
      {:else}
        <!-- 1x Programar Completo -->
        {#if fullTechOptions.length > 0 && currentFull}
          <div class="selector-card">
            <div class="sc-head">
              <span class="sc-lbl">Selecione o Sistema / Ação de Programar Completo</span>
            </div>
            <select class="sc-select" bind:value={selectedFullId}>
              {#each fullTechOptions as opt (opt.id)}
                <option value={opt.id}>{opt.title}</option>
              {/each}
            </select>
          </div>

          <div class="action-detail-card">
            <div class="adc-head">
              <span class="adc-badge">PROGRAMAR COMPLETO</span>
              <strong class="adc-title">{currentFull.title}</strong>
            </div>
            <p class="adc-desc">{currentFull.detail}</p>
            {#if currentFull.needsTechAttack}
              <div class="attack-subbox">
                <div class="as-top">
                  <span class="as-lbl">Ataque Tecnológico</span>
                  <span class="as-meta mono">Sensores {sensorRange} // {signedTechBonus}</span>
                </div>
                {#if rolledSlotKeys.includes('fulltech_full')}
                  <span class="rolled-badge mono">ATAQUE ROLADO</span>
                {/if}
                <button
                  type="button"
                  class="btn-tech-attack"
                  onclick={() =>
                    openAttackForSlot('full', currentFull.title, currentFull.detail)}
                >
                  Ataque Tecnológico
                </button>
              </div>
            {/if}
          </div>
        {:else}
          <div class="empty-full">
            <strong>Nenhum sistema com ativação de Programar Completo equipado neste Mech.</strong>
            <span>Utilize a opção "2× Programar Rápido" para combinar duas ações.</span>
          </div>
        {/if}
      {/if}

      <hr class="hud-divider" />

      <div class="hud-footer">
        <button type="button" class="btn-cancel" onclick={onCancel}>Cancelar</button>
        <button
          type="button"
          class="btn-confirm"
          disabled={isConfirmDisabled}
          onclick={handleConfirm}
        >
          Concluir Programar Completo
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
    max-width: 600px;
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
    background: var(--primary);
    color: var(--stark);
    flex-shrink: 0;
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

  .tb-icon {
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
    background: var(--primary);
    color: var(--stark);
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .mode-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 7px 10px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
  }

  .mode-lbl {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--accent);
  }

  .mode-toggle {
    display: inline-flex;
    border: 1px solid var(--panel-border);
  }

  .mode-btn {
    padding: 5px 10px;
    border: none;
    border-right: 1px solid var(--panel-border);
    background: var(--surface);
    color: var(--text);
    font-size: 11px;
    font-weight: 800;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .mode-btn:last-child {
    border-right: none;
  }

  .mode-btn:hover:not(:disabled) {
    background: var(--surface-hover);
  }

  .mode-btn.is-active {
    background: var(--primary);
    color: var(--stark);
  }

  .mode-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .mode-count {
    padding: 0 4px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    font-size: 10px;
    color: var(--highlight);
  }

  .two-cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  @media (max-width: 520px) {
    .two-cols {
      grid-template-columns: 1fr;
    }
  }

  .selector-card,
  .action-detail-card {
    padding: 8px 10px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .sc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }

  .sc-lbl {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--accent);
  }

  .sc-hint {
    padding: 1px 5px;
    background: var(--surface);
    border: 1px solid var(--secondary);
    color: var(--secondary);
    font-size: 9px;
    font-weight: 700;
  }

  .sc-select {
    width: 100%;
    height: 28px;
    padding: 3px 6px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--stark);
    font-size: 11px;
    font-weight: 600;
  }

  .adc-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 7px;
    background: var(--bg);
    border-left: 3px solid var(--primary);
  }

  .adc-badge {
    padding: 1px 5px;
    background: var(--primary);
    color: var(--stark);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.05em;
  }

  .adc-badge.is-sec {
    background: var(--secondary);
  }

  .adc-title {
    font-size: 12px;
    font-weight: 800;
    color: var(--stark);
  }

  .adc-desc {
    margin: 0;
    font-size: 11px;
    color: var(--text);
    line-height: 1.4;
  }

  .invade-subbox {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sub-lbl {
    font-size: 10px;
    font-weight: 700;
    color: var(--subtle);
  }

  .attack-subbox {
    padding: 7px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .as-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }

  .as-lbl {
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    color: var(--accent);
  }

  .as-meta {
    padding: 1px 5px;
    border: 1px solid var(--secondary);
    color: var(--secondary);
    font-size: 9px;
    font-weight: 700;
  }

  .rolled-badge {
    align-self: flex-start;
    padding: 1px 5px;
    background: var(--bg);
    border: 1px solid var(--success);
    color: var(--success);
    font-size: 9px;
    font-weight: 800;
  }

  .btn-tech-attack {
    width: 100%;
    height: 28px;
    border: 1px solid var(--secondary);
    background: var(--secondary);
    color: var(--stark);
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }

  .btn-tech-attack:hover {
    background: var(--info);
    border-color: var(--info);
  }

  .info-subbox {
    padding: 6px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    font-size: 11px;
    color: var(--subtle);
  }

  .empty-full {
    padding: 16px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    text-align: center;
    font-size: 12px;
    color: var(--subtle);
  }

  .empty-full strong {
    color: var(--stark);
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
    background: var(--primary);
    border-color: var(--accent);
    color: var(--stark);
  }

  .btn-confirm:hover:not(:disabled) {
    background: var(--active);
  }

  .btn-confirm:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>
