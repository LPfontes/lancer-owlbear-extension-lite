<script lang="ts">
  import type { ActiveSystemView, ActiveWeaponView } from '@lancer-lite/engine'

  export interface InvadeOptionItem {
    id: string
    name: string
    detail: string
    sourceName?: string
    statuses: string[]
  }

  interface Props {
    systems: ActiveSystemView[]
    destroyedSystems: string[]
    sensorRange: number
    techAttack: number
    rolledOptIds?: string[]
    onOpenTechAttack: (syntheticWeapon: ActiveWeaponView, optionId: string) => void
    onConfirm: (payload: {
      optionId: string
      optionName: string
      detail: string
      appliedStatuses: string[]
    }) => void
    onCancel: () => void
  }

  let {
    systems,
    destroyedSystems,
    sensorRange,
    techAttack,
    rolledOptIds = [],
    onOpenTechAttack,
    onConfirm,
    onCancel,
  }: Props = $props()

  const FRAGMENT_SIGNAL: InvadeOptionItem = {
    id: 'act_inv_fragment_signal',
    name: 'Fragmentar Sinal',
    detail:
      'Você transmite informações falsas, mensagens obscenas ou sinais fantasmas para o núcleo computacional do alvo. Ele fica IMPEDIDO e LENTO até o final do próximo turno dele.',
    sourceName: 'Padrão (GMS)',
    statuses: ['Impedido', 'Lento'],
  }

  const invadeOptions = $derived.by<InvadeOptionItem[]>(() => {
    const list: InvadeOptionItem[] = [FRAGMENT_SIGNAL]
    const seen = new Set<string>([FRAGMENT_SIGNAL.id])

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
          sourceName: sys.name,
          statuses: [],
        })
      }
    }
    return list
  })

  let selectedOptionId = $state(FRAGMENT_SIGNAL.id)

  $effect(() => {
    if (!invadeOptions.some((o) => o.id === selectedOptionId)) {
      selectedOptionId = invadeOptions[0]?.id ?? FRAGMENT_SIGNAL.id
    }
  })

  const currentOption = $derived(
    invadeOptions.find((o) => o.id === selectedOptionId) ?? FRAGMENT_SIGNAL
  )

  const signedTechBonus = $derived(techAttack >= 0 ? `+${techAttack}` : `${techAttack}`)

  function openAttackRoll() {
    const opt = currentOption
    const syntheticWeapon: ActiveWeaponView = {
      id: opt.id,
      instanceKey: `invade_${opt.id}`,
      name: opt.name,
      mount: 'Ataque Tecnológico',
      size: 'Tech',
      weaponType: 'Tech',
      range: [{ type: 'Sensores', val: sensorRange }],
      damage: [{ type: 'Calor', val: '2' }],
      tags: [
        { id: 'tg_tech', name: 'Ataque Tecnológico' },
        { id: 'tg_invade', name: 'Invasão' },
      ],
      effect: opt.detail,
      loaded: true,
      destroyed: false,
    }
    onOpenTechAttack(syntheticWeapon, opt.id)
  }

  function handleConfirm() {
    const opt = currentOption
    onConfirm({
      optionId: opt.id,
      optionName: opt.name,
      detail: opt.detail,
      appliedStatuses: opt.statuses,
    })
  }
</script>

<div class="dlg-backdrop" role="dialog" aria-modal="true" aria-label="Invadir">
  <div class="dlg-card">
    <header class="toolbar-hdr">
      <div class="toolbar-title">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="tb-icon">
          <path d="M-7.15,799.77l-0.26-0.27l-2.09-2.08v-9.85l2.35-2.35h15.3l2.35,2.35v9.85l-2.35,2.35H-7.15z M-6.4,797.95H7.4l1.29-1.28 v-8.34l-1.29-1.28H-6.39l-1.29,1.28v8.34L-6.4,797.95z M-4.84,796.78l-1.29-1.29l2.99-2.99l-2.99-2.99l1.29-1.28l4.28,4.28 L-4.84,796.78z M2.38,796.46l-2.73-7.27l1.7-0.64l2.73,7.27L2.38,796.46z M6.02,796.46l-2.73-7.27l1.7-0.64l2.73,7.27L6.02,796.46z" />
        </svg>
        <span>Invadir</span>
      </div>
      <button type="button" class="tb-close" aria-label="Fechar" onclick={onCancel}>×</button>
    </header>

    <div class="hud-container">
      <!-- Intro Header -->
      <div class="intro-card">
        <div class="intro-left">
          <div class="intro-title">Invadir — Ataque Tecnológico</div>
          <div class="intro-desc">
            Faça um ataque tecnológico contra um personagem dentro dos seus Sensores. Em caso de acerto, o alvo sofre +2 Calor e o efeito da opção escolhida.
          </div>
        </div>
        <span class="act-chip">Rápida</span>
      </div>

      <div class="invade-grid">
        <!-- Lista de Opções de Invasão -->
        <aside class="options-col">
          <div class="col-overline">Ações de Invasão</div>
          <div class="options-list">
            {#each invadeOptions as opt (opt.id)}
              <button
                type="button"
                class="opt-btn"
                class:is-active={opt.id === currentOption.id}
                onclick={() => (selectedOptionId = opt.id)}
              >
                <span class="opt-name">{opt.name}</span>
                {#if opt.sourceName}
                  <span class="opt-src">{opt.sourceName}</span>
                {/if}
              </button>
            {/each}
          </div>
        </aside>

        <!-- Perfil da Opção + Ataque -->
        <div class="detail-col">
          <div class="option-card">
            <div class="oc-head">
              <strong class="oc-title">{currentOption.name}</strong>
              <span class="heat-chip mono">+2 Calor no Alvo</span>
            </div>
            <p class="oc-desc">{currentOption.detail}</p>
            {#if currentOption.statuses.length > 0}
              <div class="oc-statuses">
                <span class="st-lbl">Condições:</span>
                {#each currentOption.statuses as st (st)}
                  <span class="st-chip">{st}</span>
                {/each}
                <span class="st-note">// Até o fim do próximo turno do alvo</span>
              </div>
            {/if}
          </div>

          <div class="attack-box">
            <div class="ab-head">
              <span class="ab-title">Rolagem de Ataque Tecnológico</span>
              <span class="ab-meta mono">Sensores {sensorRange} // Ataque Tec {signedTechBonus}</span>
            </div>
            <div class="ab-sub-row">
              <span class="ab-formula">1d20 + Ataque Tecnológico vs Def-E do Alvo</span>
              {#if rolledOptIds.includes(currentOption.id)}
                <span class="rolled-badge mono">ATAQUE ROLADO</span>
              {/if}
            </div>
            <button type="button" class="btn-tech-attack" onclick={openAttackRoll}>
              Ataque Tecnológico
            </button>
          </div>
        </div>
      </div>

      <hr class="hud-divider" />

      <div class="hud-footer">
        <button type="button" class="btn-cancel" onclick={onCancel}>Cancelar</button>
        <button type="button" class="btn-confirm" onclick={handleConfirm}>
          Concluir Invasão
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
    background: var(--secondary);
    color: var(--stark);
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .invade-grid {
    display: grid;
    grid-template-columns: 185px 1fr;
    gap: 8px;
  }

  @media (max-width: 500px) {
    .invade-grid {
      grid-template-columns: 1fr;
    }
  }

  .options-col {
    padding: 8px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .col-overline {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--subtle);
  }

  .options-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .opt-btn {
    width: 100%;
    padding: 6px 8px;
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--panel-border);
    background: var(--surface);
    color: var(--text);
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .opt-btn:hover {
    background: var(--surface-hover);
    color: var(--stark);
  }

  .opt-btn.is-active {
    background: var(--bg);
    border-color: var(--secondary);
    border-left-color: var(--secondary);
    color: var(--stark);
  }

  .opt-name {
    font-size: 12px;
    font-weight: 700;
  }

  .opt-src {
    font-size: 10px;
    color: var(--subtle);
  }

  .detail-col {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .option-card,
  .attack-box {
    padding: 9px 10px;
    background: var(--panel);
    border: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .oc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }

  .oc-title {
    font-size: 13px;
    font-weight: 800;
    color: var(--stark);
  }

  .heat-chip {
    padding: 2px 6px;
    background: var(--bg);
    border: 1px solid var(--warning);
    color: var(--warning);
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
  }

  .oc-desc {
    margin: 0;
    font-size: 12px;
    color: var(--text);
    line-height: 1.4;
  }

  .oc-statuses {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    padding-top: 6px;
    border-top: 1px solid var(--panel-border);
    font-size: 11px;
  }

  .st-lbl,
  .st-note {
    color: var(--subtle);
    font-size: 10px;
  }

  .st-chip {
    padding: 1px 6px;
    background: var(--surface);
    border: 1px solid var(--accent);
    color: var(--stark);
    font-size: 10px;
    font-weight: 700;
  }

  .ab-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }

  .ab-title {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--accent);
  }

  .ab-meta {
    padding: 1px 6px;
    border: 1px solid var(--secondary);
    color: var(--secondary);
    font-size: 10px;
    font-weight: 700;
  }

  .ab-sub-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }

  .ab-formula {
    font-size: 11px;
    color: var(--subtle);
  }

  .rolled-badge {
    padding: 1px 5px;
    background: var(--surface);
    border: 1px solid var(--success);
    color: var(--success);
    font-size: 9px;
    font-weight: 800;
  }

  .btn-tech-attack {
    width: 100%;
    height: 30px;
    border: 1px solid var(--secondary);
    background: var(--secondary);
    color: var(--stark);
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .btn-tech-attack:hover {
    background: var(--info);
    border-color: var(--info);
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

  .btn-confirm:hover {
    background: var(--info);
    border-color: var(--info);
  }
</style>
