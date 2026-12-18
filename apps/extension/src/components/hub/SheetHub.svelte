<script lang="ts">
  import { hydrateNpcSheet, hydratePilotSheet } from '@lancer-lite/engine'
  import { spawnTokenForSheet } from '@lancer-lite/obr'
  import { buildCatalogFromLocalCache, getApiBaseUrl } from '../../lib/lcp/lcpClient.ts'
  import {
    deleteEncounter,
    deleteNpc,
    deletePilot,
    type StoredEncounterRecord,
    type StoredNpcRecord,
    type StoredPilotRecord,
  } from '../../lib/storage/localDb.ts'

  interface Props {
    role: 'GM' | 'PLAYER'
    pilots: StoredPilotRecord[]
    npcs: StoredNpcRecord[]
    encounters: StoredEncounterRecord[]
    onOpenPilot: (id: string) => void
    onOpenNpc: (id: string) => void
    onLoadEncounter: (enc: StoredEncounterRecord) => void
    onOpenImport: () => void
    onRefresh: () => void
  }

  let {
    role,
    pilots,
    npcs,
    encounters,
    onOpenPilot,
    onOpenNpc,
    onLoadEncounter,
    onOpenImport,
    onRefresh,
  }: Props = $props()

  let hubTab = $state<'pilots' | 'npcs' | 'encounters'>('pilots')
  let feedback = $state('')

  async function spawnPilotToken(p: StoredPilotRecord) {
    const [catalog, apiBaseUrl] = await Promise.all([
      buildCatalogFromLocalCache(),
      getApiBaseUrl(),
    ])
    const hydrated = hydratePilotSheet(p.raw, catalog)
    const c = p.combatState
    const id = await spawnTokenForSheet({
      sheetId: p.id,
      sheetType: 'pilot',
      name: hydrated.mechName || p.callsign || p.name,
      size: hydrated.combatStats.size,
      side: 'ally',
      imageUrl: hydrated.mechPortrait || hydrated.portrait,
      apiBaseUrl,
      mechId: hydrated.mechId,
      initialStats: {
        hp: c?.hp ?? hydrated.vitals.hp,
        maxHp: hydrated.vitals.maxHp,
        overshield: c?.overshield ?? hydrated.vitals.overshield,
        heat: c?.heat ?? hydrated.vitals.heat,
        maxHeat: hydrated.vitals.heatcap,
        speed: hydrated.combatStats.speed,
        maxSpeed: hydrated.combatStats.speed,
        structure: c?.structure ?? hydrated.vitals.structure,
        maxStructure: hydrated.vitals.maxStructure,
        stress: c?.stress ?? hydrated.vitals.stress,
        maxStress: hydrated.vitals.maxStress,
      },
      conditions: c?.conditions ?? hydrated.statuses,
      cover: c?.cover ?? 'none',
      burn: c?.burn ?? hydrated.vitals.burn,
    })
    feedback = id ? `Token pronto no mapa para ${p.callsign}.` : 'Abra uma cena no Owlbear para criar o token.'
  }

  async function spawnNpcToken(n: StoredNpcRecord) {
    const [catalog, apiBaseUrl] = await Promise.all([
      buildCatalogFromLocalCache(),
      getApiBaseUrl(),
    ])
    const hydrated = hydrateNpcSheet(n.raw, catalog)
    const c = n.combatState
    const id = await spawnTokenForSheet({
      sheetId: n.id,
      sheetType: 'npc',
      name: n.name,
      size: hydrated.combatStats.size,
      side: hydrated.side,
      imageUrl: hydrated.portrait,
      apiBaseUrl,
      initialStats: {
        hp: c?.hp ?? hydrated.vitals.hp,
        maxHp: hydrated.vitals.maxHp,
        overshield: c?.overshield ?? hydrated.vitals.overshield,
        heat: c?.heat ?? hydrated.vitals.heat,
        maxHeat: hydrated.vitals.heatcap,
        speed: hydrated.combatStats.speed,
        maxSpeed: hydrated.combatStats.speed,
        structure: c?.structure ?? hydrated.vitals.structure,
        maxStructure: hydrated.vitals.maxStructure,
        stress: c?.stress ?? hydrated.vitals.stress,
        maxStress: hydrated.vitals.maxStress,
      },
      conditions: c?.conditions ?? hydrated.statuses,
      cover: c?.cover ?? 'none',
      burn: c?.burn ?? hydrated.vitals.burn,
    })
    feedback = id ? `Token pronto no mapa para ${n.name}.` : 'Abra uma cena no Owlbear para criar o token.'
  }

  async function handleDeletePilot(id: string) {
    await deletePilot(id)
    onRefresh()
  }

  async function handleDeleteNpc(id: string) {
    await deleteNpc(id)
    onRefresh()
  }

  async function handleDeleteEncounter(id: string) {
    await deleteEncounter(id)
    onRefresh()
  }
</script>

<div class="hub-wrap">
  <div class="hub-bar">
    <div class="tab-group">
      <button
        type="button"
        class="tab-btn"
        class:active={hubTab === 'pilots'}
        onclick={() => (hubTab = 'pilots')}
      >
        Pilotos ({pilots.length})
      </button>
      {#if role === 'GM'}
        <button
          type="button"
          class="tab-btn"
          class:active={hubTab === 'npcs'}
          onclick={() => (hubTab = 'npcs')}
        >
          NPCs ({npcs.length})
        </button>
        <button
          type="button"
          class="tab-btn"
          class:active={hubTab === 'encounters'}
          onclick={() => (hubTab = 'encounters')}
        >
          Encontros ({encounters.length})
        </button>
      {/if}
    </div>

    <button
      type="button"
      class="btn btn-primary btn-xs"
      onclick={onOpenImport}
    >
      + Importar COMP/CON
    </button>
  </div>

  {#if feedback}
    <div class="feedback-bar">{feedback}</div>
  {/if}

  {#if hubTab === 'pilots'}
    {#if pilots.length === 0}
      <div class="empty-box">
        <p>Nenhum piloto importado ainda.</p>
        <button
          type="button"
          class="btn btn-accent"
          onclick={onOpenImport}
        >
          Importar via ShareCode ou JSON
        </button>
      </div>
    {:else}
      <div class="card-list">
        {#each pilots as p (p.id)}
          <article class="sheet-card">
            <div class="card-info">
              <div class="card-title">
                <span>{p.callsign}</span>
                <span class="badge mono">LL {p.level}</span>
              </div>
              <div class="card-sub">{p.name} · {p.mechName}</div>
            </div>
            <div class="card-actions">
              <button type="button" class="btn btn-primary btn-xs" onclick={() => onOpenPilot(p.id)}>
                Modo Ativo
              </button>
              <button type="button" class="btn btn-xs" onclick={() => void spawnPilotToken(p)}>
                Token
              </button>
              <button
                type="button"
                class="btn btn-xs btn-danger"
                onclick={() => void handleDeletePilot(p.id)}
              >
                Excluir
              </button>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  {:else if hubTab === 'npcs'}
    {#if npcs.length === 0}
      <div class="empty-box">
        <p>Nenhum NPC importado.</p>
        <button
          type="button"
          class="btn btn-accent"
          onclick={onOpenImport}
        >
          Importar NPC (.json / ShareCode)
        </button>
      </div>
    {:else}
      <div class="card-list">
        {#each npcs as n (n.id)}
          <article class="sheet-card">
            <div class="card-info">
              <div class="card-title">
                <span>{n.name}</span>
                <span class="badge mono">T{n.tier} · {n.npcType.toUpperCase()}</span>
              </div>
              <div class="card-sub">{n.classId || 'Classe customizada'}</div>
            </div>
            <div class="card-actions">
              <button type="button" class="btn btn-primary btn-xs" onclick={() => onOpenNpc(n.id)}>
                Modo Ativo
              </button>
              <button type="button" class="btn btn-xs" onclick={() => void spawnNpcToken(n)}>
                Token
              </button>
              <button
                type="button"
                class="btn btn-xs btn-danger"
                onclick={() => void handleDeleteNpc(n.id)}
              >
                Excluir
              </button>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  {:else}
    {#if encounters.length === 0}
      <div class="empty-box">
        <p>Nenhum encontro importado. Você também pode usar o Combat Tracker livremente sem encontro.</p>
        <button
          type="button"
          class="btn btn-accent"
          onclick={onOpenImport}
        >
          Importar Encontro (.json / ShareCode)
        </button>
      </div>
    {:else}
      <div class="card-list">
        {#each encounters as enc (enc.id)}
          <article class="sheet-card">
            <div class="card-info">
              <div class="card-title">
                <span>{enc.name}</span>
                <span class="badge mono">{enc.unitCount} unidades</span>
              </div>
              <div class="card-sub">Encontro COMP/CON</div>
            </div>
            <div class="card-actions">
              <button
                type="button"
                class="btn btn-primary btn-xs"
                onclick={() => onLoadEncounter(enc)}
              >
                Carregar no Tracker
              </button>
              <button
                type="button"
                class="btn btn-xs btn-danger"
                onclick={() => void handleDeleteEncounter(enc.id)}
              >
                Excluir
              </button>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .hub-wrap {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
  }

  .hub-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--panel-border);
    padding-bottom: 8px;
  }

  .tab-group {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tab-btn {
    padding: 5px 10px;
    background: transparent;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
  }

  .tab-btn.active {
    background: var(--panel);
    border-color: var(--accent);
    color: var(--stark);
  }

  .feedback-bar {
    padding: 6px 10px;
    background: var(--surface);
    border: 1px solid var(--secondary);
    font-size: 12px;
    color: var(--text);
  }

  .empty-box {
    padding: 24px 16px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--subtle);
    font-size: 13px;
  }

  .empty-box p {
    margin: 0;
  }

  .card-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .sheet-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--accent);
    padding: 10px 12px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .card-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 160px;
  }

  .card-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 800;
    color: var(--stark);
  }

  .card-sub {
    font-size: 12px;
    color: var(--subtle);
  }

  .badge {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border: 1px solid var(--panel-border);
    color: var(--text);
  }

  .card-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .btn-danger {
    color: var(--error);
    border-color: var(--panel-border);
  }

  .btn-danger:hover {
    border-color: var(--error);
  }
</style>
