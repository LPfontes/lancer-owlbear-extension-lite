<script lang="ts">
  import {
    hydrateEncounterData,
    hydrateNpcSheet,
    hydratePilotSheet,
    previewCombatDamage,
    type DamageType,
  } from '@lancer-lite/engine'
  import {
    syncTokenTrackerStats,
    type CombatantTrackerItem,
    type SyncedTrackerSnapshot,
    type TableSyncClient,
  } from '@lancer-lite/obr'
  import { buildCatalogFromLocalCache } from '../../lib/lcp/lcpClient.ts'
  import type {
    StoredEncounterRecord,
    StoredNpcRecord,
    StoredPilotRecord,
  } from '../../lib/storage/localDb.ts'
  import { publishCombatChatRoll } from '../../lib/obr/runtime.ts'

  interface Props {
    role: 'GM' | 'PLAYER'
    tracker: SyncedTrackerSnapshot | null
    pilots: StoredPilotRecord[]
    npcs: StoredNpcRecord[]
    encounters: StoredEncounterRecord[]
    syncClient: TableSyncClient
    onOpenSheet: (type: 'pilot' | 'npc', id: string) => void
  }

  let { role, tracker, pilots, npcs, encounters, syncClient, onOpenSheet }: Props = $props()

  let selectedAddId = $state('')
  let showAddDrawer = $state(false)
  let damageTargetId = $state<string | null>(null)
  let dmgAmount = $state(4)
  let dmgType = $state<DamageType>('Kinetic')
  let dmgAp = $state(false)
  let dmgResistant = $state(false)

  let activeCombatants = $derived(
    (tracker?.combatants ?? []).filter((c) => !c.reinforcement)
  )
  let reinforcements = $derived(
    (tracker?.combatants ?? []).filter((c) => c.reinforcement)
  )

  let damageTarget = $derived(
    damageTargetId ? (tracker?.combatants.find((c) => c.id === damageTargetId) ?? null) : null
  )

  let damagePreview = $derived.by(() => {
    if (!damageTarget) return null
    return previewCombatDamage(
      {
        hp: damageTarget.hp,
        maxHp: damageTarget.maxHp,
        overshield: damageTarget.overshield,
        burn: damageTarget.burn,
        heat: damageTarget.heat,
        heatcap: damageTarget.maxHeat,
        structure: damageTarget.structure,
        maxStructure: damageTarget.maxStructure,
        stress: damageTarget.stress,
        maxStress: damageTarget.maxStress,
        armor: damageTarget.armor,
        repairs: 0,
        maxRepairs: 0,
      },
      {
        amount: Math.max(0, Number(dmgAmount) || 0),
        type: dmgType,
        ap: dmgAp,
        resistant: dmgResistant,
        exposed: damageTarget.conditions.includes('Exposto') || damageTarget.conditions.includes('Exposed'),
        shredded: damageTarget.conditions.includes('Retalhado') || damageTarget.conditions.includes('Shredded'),
      }
    )
  })

  function ensureSnapshot(): SyncedTrackerSnapshot {
    if (tracker) {
      return {
        ...tracker,
        combatants: tracker.combatants.map((c) => ({ ...c, conditions: [...c.conditions] })),
      }
    }
    return {
      encounterName: 'Combate Livre',
      round: 1,
      activeTurnId: null,
      combatants: [],
      updatedAt: Date.now(),
    }
  }

  async function saveTracker(next: SyncedTrackerSnapshot) {
    next.updatedAt = Date.now()
    await syncClient.publishTrackerSnapshot(next)
  }

  async function nextRound() {
    if (role !== 'GM') return
    const next = ensureSnapshot()
    next.round += 1
    next.activeTurnId = null
    for (const c of next.combatants) {
      c.acted = false
      c.activationsLeft = c.activations
    }
    await saveTracker(next)
    await publishCombatChatRoll({
      category: 'system',
      title: `Rodada ${next.round}`,
      detail: 'Todas as ativações foram reiniciadas.',
      actorName: 'GM',
    })
  }

  async function toggleActed(id: string) {
    if (role !== 'GM') return
    const next = ensureSnapshot()
    const target = next.combatants.find((c) => c.id === id)
    if (!target) return
    if (target.activationsLeft > 0) {
      target.activationsLeft -= 1
      target.acted = target.activationsLeft === 0
      next.activeTurnId = target.id
    } else {
      target.activationsLeft = target.activations
      target.acted = false
    }
    await saveTracker(next)
  }

  async function deployReinforcement(id: string) {
    if (role !== 'GM') return
    const next = ensureSnapshot()
    const target = next.combatants.find((c) => c.id === id)
    if (!target) return
    target.reinforcement = false
    await saveTracker(next)
  }

  async function removeCombatant(id: string) {
    if (role !== 'GM') return
    const next = ensureSnapshot()
    next.combatants = next.combatants.filter((c) => c.id !== id)
    if (damageTargetId === id) damageTargetId = null
    await saveTracker(next)
  }

  async function clearTracker() {
    if (role !== 'GM') return
    await saveTracker({
      encounterName: 'Combate Livre',
      round: 1,
      activeTurnId: null,
      combatants: [],
      updatedAt: Date.now(),
    })
  }

  async function addSelectedUnit() {
    if (role !== 'GM' || !selectedAddId) return
    const [kind, id] = selectedAddId.split(':')
    const catalog = await buildCatalogFromLocalCache()
    const next = ensureSnapshot()

    if (kind === 'pilot') {
      const rec = pilots.find((p) => p.id === id)
      if (!rec) return
      const p = hydratePilotSheet(rec.raw, catalog)
      const cState = rec.combatState
      const item: CombatantTrackerItem = {
        id: `c_${p.id}_${Date.now().toString(36)}`,
        sheetId: p.id,
        sheetType: 'pilot',
        name: `${p.callsign} · ${p.mechName || p.name}`,
        side: 'ally',
        activations: 1,
        activationsLeft: 1,
        acted: false,
        hp: cState?.hp ?? p.vitals.hp,
        maxHp: p.vitals.maxHp,
        heat: cState?.heat ?? p.vitals.heat,
        maxHeat: p.vitals.heatcap,
        structure: cState?.structure ?? p.vitals.structure,
        maxStructure: p.vitals.maxStructure,
        stress: cState?.stress ?? p.vitals.stress,
        maxStress: p.vitals.maxStress,
        overshield: cState?.overshield ?? p.vitals.overshield,
        burn: cState?.burn ?? p.vitals.burn,
        armor: p.combatStats.armor,
        evasion: p.combatStats.evasion,
        edef: p.combatStats.edef,
        conditions: cState?.conditions ?? p.statuses,
      }
      next.combatants.push(item)
    } else if (kind === 'npc') {
      const rec = npcs.find((n) => n.id === id)
      if (!rec) return
      const n = hydrateNpcSheet(rec.raw, catalog)
      const cState = rec.combatState
      const item: CombatantTrackerItem = {
        id: `c_${n.id}_${Date.now().toString(36)}`,
        sheetId: n.id,
        sheetType: 'npc',
        name: n.name,
        side: n.side,
        activations: n.activations,
        activationsLeft: n.activations,
        acted: false,
        hp: cState?.hp ?? n.vitals.hp,
        maxHp: n.vitals.maxHp,
        heat: cState?.heat ?? n.vitals.heat,
        maxHeat: n.vitals.heatcap,
        structure: cState?.structure ?? n.vitals.structure,
        maxStructure: n.vitals.maxStructure,
        stress: cState?.stress ?? n.vitals.stress,
        maxStress: n.vitals.maxStress,
        overshield: cState?.overshield ?? n.vitals.overshield,
        burn: cState?.burn ?? n.vitals.burn,
        armor: n.combatStats.armor,
        evasion: n.combatStats.evasion,
        edef: n.combatStats.edef,
        conditions: cState?.conditions ?? n.statuses,
      }
      next.combatants.push(item)
    } else if (kind === 'encounter') {
      const encRec = encounters.find((e) => e.id === id)
      if (!encRec) return
      const enc = hydrateEncounterData(encRec.raw, catalog)
      next.encounterName = enc.name
      const pushEncNpc = (u: (typeof enc.npcs)[number], reinforcement: boolean) => {
        next.combatants.push({
          id: `c_${u.id}_${Math.random().toString(36).slice(2, 6)}`,
          sheetId: u.id,
          sheetType: 'npc',
          name: u.name,
          side: u.side,
          activations: u.activations,
          activationsLeft: u.activations,
          acted: false,
          hp: u.vitals.hp,
          maxHp: u.vitals.maxHp,
          heat: u.vitals.heat,
          maxHeat: u.vitals.heatcap,
          structure: u.vitals.structure,
          maxStructure: u.vitals.maxStructure,
          stress: u.vitals.stress,
          maxStress: u.vitals.maxStress,
          overshield: u.vitals.overshield,
          burn: u.vitals.burn,
          armor: u.combatStats.armor,
          evasion: u.combatStats.evasion,
          edef: u.combatStats.edef,
          conditions: [...u.statuses],
          reinforcement,
        })
      }
      for (const u of enc.npcs) pushEncNpc(u, false)
      for (const u of enc.reinforcements) pushEncNpc(u, true)
    }

    selectedAddId = ''
    showAddDrawer = false
    await saveTracker(next)
  }

  async function applyDamageToTarget() {
    if (role !== 'GM' || !damageTarget || !damagePreview) return
    const next = ensureSnapshot()
    const target = next.combatants.find((c) => c.id === damageTarget.id)
    if (!target) return

    target.hp = damagePreview.next.hp
    target.overshield = damagePreview.next.overshield
    target.burn = damagePreview.next.burn
    target.heat = damagePreview.next.heat
    target.structure = damagePreview.next.structure
    target.stress = damagePreview.next.stress
    if (target.structure <= 0) target.destroyed = true

    await saveTracker(next)
    await syncTokenTrackerStats({
      sheetId: target.sheetId,
      hp: target.hp,
      maxHp: target.maxHp,
      overshield: target.overshield,
      heat: target.heat,
      maxHeat: target.maxHeat,
      speed: 4,
      maxSpeed: 4,
      structure: target.structure,
      maxStructure: target.maxStructure,
      stress: target.stress,
      maxStress: target.maxStress,
      conditions: target.conditions,
      burn: target.burn,
      source: 'encounter',
    })

    await publishCombatChatRoll({
      category: 'damage',
      title: `Dano Aplicado: ${target.name}`,
      detail: `${dmgAmount} ${dmgType}${dmgAp ? ' (PA)' : ''} → ${damagePreview.effectiveAmount} efetivo (PV ${target.hp}/${target.maxHp}, Est ${target.structure}/${target.maxStructure})`,
      actorName: 'GM',
    })

    damageTargetId = null
  }
</script>

<div class="tracker-wrap">
  <header class="tracker-head">
    <div class="tracker-title-row">
      <span class="round-chip">RODADA {tracker?.round ?? 1}</span>
      <span class="enc-name">{tracker?.encounterName ?? 'Combat Tracker'}</span>
    </div>

    {#if role === 'GM'}
      <div class="head-actions">
        <button type="button" class="btn btn-xs" onclick={() => (showAddDrawer = !showAddDrawer)}>
          + Adicionar
        </button>
        <button type="button" class="btn btn-accent btn-xs" onclick={() => void nextRound()}>
          Próxima Rodada
        </button>
        {#if (tracker?.combatants.length ?? 0) > 0}
          <button type="button" class="btn btn-xs" onclick={() => void clearTracker()}>Limpar</button>
        {/if}
      </div>
    {/if}
  </header>

  {#if role === 'GM' && showAddDrawer}
    <div class="add-drawer">
      <select class="input" bind:value={selectedAddId}>
        <option value="">Selecionar Piloto, NPC ou Encontro...</option>
        {#if pilots.length > 0}
          <optgroup label="Pilotos">
            {#each pilots as p (p.id)}
              <option value="pilot:{p.id}">{p.callsign} ({p.mechName})</option>
            {/each}
          </optgroup>
        {/if}
        {#if npcs.length > 0}
          <optgroup label="NPCs">
            {#each npcs as n (n.id)}
              <option value="npc:{n.id}">{n.name} (T{n.tier})</option>
            {/each}
          </optgroup>
        {/if}
        {#if encounters.length > 0}
          <optgroup label="Encontros">
            {#each encounters as enc (enc.id)}
              <option value="encounter:{enc.id}">{enc.name} ({enc.unitCount} un.)</option>
            {/each}
          </optgroup>
        {/if}
      </select>
      <button
        type="button"
        class="btn btn-primary btn-xs"
        disabled={!selectedAddId}
        onclick={() => void addSelectedUnit()}
      >
        Inserir
      </button>
    </div>
  {/if}

  {#if damageTarget && damagePreview}
    <section class="damage-drawer">
      <div class="dmg-head">
        <strong>Aplicar Dano em {damageTarget.name}</strong>
        <button type="button" class="btn btn-xs" onclick={() => (damageTargetId = null)}>Fechar</button>
      </div>
      <div class="dmg-controls">
        <input type="number" min="0" class="input dmg-num mono" bind:value={dmgAmount} />
        <select class="input dmg-sel" bind:value={dmgType}>
          <option value="Kinetic">Cinético</option>
          <option value="Explosive">Explosivo</option>
          <option value="Energy">Energia</option>
          <option value="Burn">Queimadura</option>
          <option value="Heat">Calor</option>
        </select>
        <label class="chk"><input type="checkbox" bind:checked={dmgAp} /> PA</label>
        <label class="chk"><input type="checkbox" bind:checked={dmgResistant} /> Resist.</label>
      </div>
      <div class="dmg-preview mono">
        Efetivo: {damagePreview.effectiveAmount} · PV {damageTarget.hp} → {damagePreview.next.hp}
        {#if damagePreview.structureLost > 0}
          · <span class="warn">+{damagePreview.structureLost} Teste(s) Estrutura</span>
        {/if}
        {#if damagePreview.stressLost > 0}
          · <span class="warn">+{damagePreview.stressLost} Teste(s) Estresse</span>
        {/if}
      </div>
      <button type="button" class="btn btn-primary btn-xs" onclick={() => void applyDamageToTarget()}>
        Confirmar Dano
      </button>
    </section>
  {/if}

  <main class="combatant-list">
    {#if activeCombatants.length === 0}
      <div class="empty-box">
        Nenhum combatente no tracker. O GM pode adicionar unidades aqui ou clicar com o botão direito em qualquer token no mapa → <strong>Vincular ao Combat Tracker</strong>.
      </div>
    {:else}
      {#each activeCombatants as c (c.id)}
        <article
          class="unit-card side-{c.side}"
          class:acted={c.acted}
          class:active-turn={tracker?.activeTurnId === c.id}
        >
          <div class="unit-main">
            <div class="unit-head">
              <button
                type="button"
                class="unit-name-btn"
                onclick={() => onOpenSheet(c.sheetType, c.sheetId)}
                title="Abrir ficha em Modo Ativo"
              >
                {c.name}
              </button>
              <span class="side-tag">{c.side === 'ally' ? 'ALIADO' : c.side === 'enemy' ? 'INIMIGO' : 'NEUTRO'}</span>
            </div>

            <div class="unit-stats mono">
              <span>PV <strong>{c.hp}/{c.maxHp}</strong></span>
              {#if c.overshield > 0}
                <span>BLI <strong>+{c.overshield}</strong></span>
              {/if}
              {#if c.maxHeat > 0}
                <span>CAL <strong>{c.heat}/{c.maxHeat}</strong></span>
              {/if}
              <span>EST <strong>{c.structure}/{c.maxStructure}</strong></span>
              <span>ARM <strong>{c.armor}</strong></span>
              <span>EVA <strong>{c.evasion}</strong></span>
            </div>

            {#if c.conditions.length > 0}
              <div class="cond-tags">
                {#each c.conditions as cond (cond)}
                  <span class="cond-tag">{cond}</span>
                {/each}
              </div>
            {/if}
          </div>

          <div class="unit-actions">
            {#if role === 'GM'}
              <button
                type="button"
                class="btn btn-xs"
                class:btn-accent={!c.acted}
                onclick={() => void toggleActed(c.id)}
              >
                {c.acted ? 'Agiu' : `Ativar (${c.activationsLeft})`}
              </button>
              <button type="button" class="btn btn-xs" onclick={() => (damageTargetId = c.id)}>
                Dano
              </button>
              <button type="button" class="btn btn-xs" onclick={() => void removeCombatant(c.id)}>
                ×
              </button>
            {:else}
              <button
                type="button"
                class="btn btn-xs"
                onclick={() => onOpenSheet(c.sheetType, c.sheetId)}
              >
                Ficha
              </button>
            {/if}
          </div>
        </article>
      {/each}
    {/if}

    {#if reinforcements.length > 0}
      <div class="reinf-section">
        <div class="reinf-title">Reforços ({reinforcements.length})</div>
        {#each reinforcements as r (r.id)}
          <div class="reinf-row">
            <span>{r.name}</span>
            {#if role === 'GM'}
              <button type="button" class="btn btn-xs btn-accent" onclick={() => void deployReinforcement(r.id)}>
                Entrar em Combate
              </button>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </main>
</div>

<style>
  .tracker-wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .tracker-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 8px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    flex-shrink: 0;
  }

  .tracker-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* User-specified styling: transparent background + accent text */
  .round-chip {
    background: transparent;
    color: var(--accent);
    border: 1px solid var(--accent);
    font-size: 11px;
    font-weight: 800;
    padding: 2px 7px;
    letter-spacing: 0.05em;
  }

  .enc-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--stark);
  }

  .head-actions {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .add-drawer,
  .damage-drawer {
    padding: 8px 10px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .add-drawer {
    flex-direction: row;
    align-items: center;
  }

  .dmg-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
  }

  .dmg-controls {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }

  .dmg-num {
    width: 70px;
  }

  .dmg-sel {
    width: 130px;
  }

  .chk {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text);
  }

  .dmg-preview {
    font-size: 12px;
    color: var(--stark);
  }

  .warn {
    color: var(--warning);
    font-weight: 700;
  }

  .combatant-list {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .empty-box {
    padding: 20px;
    text-align: center;
    color: var(--subtle);
    font-size: 12px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
  }

  .unit-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--panel-border);
    padding: 8px 10px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .unit-card.side-ally { border-left-color: var(--secondary); }
  .unit-card.side-enemy { border-left-color: var(--accent); }
  .unit-card.side-neutral { border-left-color: var(--warning); }
  .unit-card.active-turn { border-color: var(--accent); }
  .unit-card.acted { opacity: 0.65; }

  .unit-main {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 180px;
  }

  .unit-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .unit-name-btn {
    background: transparent;
    border: none;
    padding: 0;
    color: var(--stark);
    font-size: 13px;
    font-weight: 800;
    text-align: left;
  }

  .unit-name-btn:hover {
    color: var(--accent);
  }

  .side-tag {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 4px;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
  }

  .unit-stats {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--subtle);
  }

  .unit-stats strong {
    color: var(--stark);
  }

  .cond-tags {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .cond-tag {
    font-size: 10px;
    padding: 1px 5px;
    border: 1px solid var(--warning);
    color: var(--warning);
  }

  .unit-actions {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .reinf-section {
    margin-top: 8px;
    border-top: 1px solid var(--panel-border);
    padding-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .reinf-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--text);
  }

  .reinf-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    font-size: 12px;
  }
</style>
