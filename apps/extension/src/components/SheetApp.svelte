<script lang="ts">
  import { onMount } from 'svelte'
  import OBR from '@owlbear-rodeo/sdk'
  import { hydrateEncounterData } from '@lancer-lite/engine'
  import {
    applyResponsiveActionSize,
    ensureVisibleIframeSelfRecovery,
    LOCAL_IPC_CHANNEL,
    readStoredSheetRoute,
    saveStoredSheetRoute,
    type SheetNavigationTarget,
    type SyncedTrackerSnapshot,
  } from '@lancer-lite/obr'
  import { buildCatalogFromLocalCache } from '../lib/lcp/lcpClient.ts'
  import {
    listEncounters,
    listNpcs,
    listPilots,
    type StoredEncounterRecord,
    type StoredNpcRecord,
    type StoredPilotRecord,
  } from '../lib/storage/localDb.ts'
  import {
    getTableChatClient,
    getTableSyncClient,
    resolvePlayerIdentity,
    type ObrPlayerIdentity,
  } from '../lib/obr/runtime.ts'
  import SheetHub from './hub/SheetHub.svelte'
  import PilotActiveView from './pilot/PilotActiveView.svelte'
  import NpcActiveView from './npc/NpcActiveView.svelte'
  import CombatTrackerView from './tracker/CombatTrackerView.svelte'
  import TableChat from './chat/TableChat.svelte'
  import ModalApp from './modal/ModalApp.svelte'
  import Dice3DOverlay from './hud/Dice3DOverlay.svelte'
  import {
    isDice3DEnabled,
    setDice3DEnabled,
    subscribeDice3DPreference,
  } from '../lib/dice3d/dice3dStore.ts'

  function parseInitialRoute(): SheetNavigationTarget {
    const qs = new URLSearchParams(window.location.search)
    const view = qs.get('view')
    const id = qs.get('id') || ''
    const tokenId = qs.get('tokenId') || ''
    const readOnly = qs.get('ro') === '1'
    if (view === 'pilot' && id) return { view: 'pilot', sheetId: id, readOnly }
    if (view === 'npc' && id) return { view: 'npc', sheetId: id, readOnly }
    if (view === 'tracker') return { view: 'tracker' }
    if (view === 'chat') return { view: 'chat' }
    if (view === 'import') return { view: 'import' }
    if (view === 'lcps') return { view: 'lcps' }
    if (view === 'settings') return { view: 'settings' }
    if (view === 'status' && tokenId) return { view: 'status', tokenId }
    if (view === 'bind' && tokenId) return { view: 'bind', tokenId }
    return readStoredSheetRoute() ?? { view: 'hub' }
  }

  let route = $state<SheetNavigationTarget>(parseInitialRoute())
  let identity = $state<ObrPlayerIdentity>({
    ready: false,
    id: 'local',
    name: 'Piloto',
    role: 'GM',
  })
  let pilots = $state<StoredPilotRecord[]>([])
  let npcs = $state<StoredNpcRecord[]>([])
  let encounters = $state<StoredEncounterRecord[]>([])
  let tracker = $state<SyncedTrackerSnapshot | null>(null)
  let dice3dOn = $state(isDice3DEnabled())

  const syncClient = getTableSyncClient()
  const chatClient = getTableChatClient()

  function navigate(next: SheetNavigationTarget) {
    route = next
    saveStoredSheetRoute(next)
    if (next.view === 'chat') {
      void chatClient.resetUnreadBadge()
    }
  }

  async function refreshLocalDb() {
    const [p, n, e] = await Promise.all([listPilots(), listNpcs(), listEncounters()])
    pilots = p
    npcs = n
    encounters = e
  }

  async function handleLoadEncounter(encRec: StoredEncounterRecord) {
    const catalog = await buildCatalogFromLocalCache()
    const enc = hydrateEncounterData(encRec.raw, catalog)
    const toItem = (u: (typeof enc.npcs)[number], reinforcement: boolean) => ({
      id: `c_${u.id}_${Math.random().toString(36).slice(2, 6)}`,
      sheetId: u.id,
      sheetType: 'npc' as const,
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

    const combatants = [
      ...enc.npcs.map((u) => toItem(u, false)),
      ...enc.reinforcements.map((u) => toItem(u, true)),
    ]

    await syncClient.publishTrackerSnapshot({
      encounterName: enc.name,
      round: 1,
      activeTurnId: null,
      combatants,
      updatedAt: Date.now(),
    })
    navigate({ view: 'tracker' })
  }

    onMount(() => {
    const unsubPref = subscribeDice3DPreference((next) => {
      dice3dOn = next
    })
    const stopRecovery = ensureVisibleIframeSelfRecovery()
    let unsubSync: (() => void) | undefined
    let bc: BroadcastChannel | undefined

    void (async () => {
      identity = await resolvePlayerIdentity()
      await applyResponsiveActionSize()
      await refreshLocalDb()
      await syncClient.start()
      unsubSync = syncClient.subscribe((state) => {
        tracker = state.tracker
      })
      if (route.view === 'chat') {
        await chatClient.resetUnreadBadge()
      }
    })()

    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(LOCAL_IPC_CHANNEL)
      bc.onmessage = (ev) => {
        const data = ev.data as { scope?: string; target?: SheetNavigationTarget } | undefined
        if (!data) return
        if (data.scope === 'sheet_nav' && data.target) {
          route = data.target
          if (data.target.view === 'chat') {
            void chatClient.resetUnreadBadge()
          }
        } else if (data.scope === 'db_updated') {
          void refreshLocalDb()
        }
      }
    }

    return () => {
      stopRecovery()
      unsubPref()
      unsubSync?.()
      bc?.close()
    }
  })

  let isSheetsTab = $derived(route.view === 'hub' || route.view === 'pilot' || route.view === 'npc')
</script>

<div class="sheet-shell">
  <header class="topbar">
    <div class="nav-left">
      <button
        type="button"
        class="nav-btn"
        class:active={isSheetsTab}
        onclick={() => navigate({ view: 'hub' })}
      >
        Fichas
      </button>
      <button
        type="button"
        class="nav-btn"
        class:active={route.view === 'tracker'}
        onclick={() => navigate({ view: 'tracker' })}
      >
        Tracker
      </button>
      <button
        type="button"
        class="nav-btn"
        class:active={route.view === 'chat'}
        onclick={() => navigate({ view: 'chat' })}
      >
        Chat
      </button>
    </div>

    <div class="nav-right">
      <button
        type="button"
        class="btn btn-xs"
        class:btn-accent={dice3dOn}
        onclick={() => {
          dice3dOn = !dice3dOn
          setDice3DEnabled(dice3dOn)
        }}
        title={dice3dOn ? 'Dados 3D ativados (clique para desativar)' : 'Dados 3D desativados (clique para ativar)'}
      >
        3D
      </button>
      <button
        type="button"
        class="btn btn-xs"
        class:btn-accent={route.view === 'import'}
        onclick={() => navigate({ view: 'import' })}
        title="Importar Piloto, NPC ou Encontro"
      >
        Importar
      </button>
      <button
        type="button"
        class="btn btn-xs"
        class:btn-accent={route.view === 'lcps'}
        onclick={() => navigate({ view: 'lcps' })}
        title="Gerenciar LCPs sob demanda"
      >
        LCPs
      </button>
      <button
        type="button"
        class="btn btn-xs"
        class:btn-accent={route.view === 'settings'}
        onclick={() => navigate({ view: 'settings' })}
        title="Opções da extensão"
      >
        Opções
      </button>
    </div>
  </header>

  <div class="sheet-content">
    {#if route.view === 'hub'}
      <SheetHub
        role={identity.role}
        {pilots}
        {npcs}
        {encounters}
        onOpenPilot={(id) => navigate({ view: 'pilot', sheetId: id })}
        onOpenNpc={(id) => navigate({ view: 'npc', sheetId: id })}
        onLoadEncounter={(enc) => void handleLoadEncounter(enc)}
        onOpenImport={() => navigate({ view: 'import' })}
        onRefresh={() => void refreshLocalDb()}
      />
    {:else if route.view === 'pilot'}
      {#key route.sheetId}
        <PilotActiveView
          sheetId={route.sheetId}
          readOnly={route.readOnly}
          {syncClient}
          onBack={() => navigate({ view: 'hub' })}
          onOpenChat={() => navigate({ view: 'chat' })}
        />
      {/key}
    {:else if route.view === 'npc'}
      {#key route.sheetId}
        <NpcActiveView
          sheetId={route.sheetId}
          readOnly={route.readOnly}
          {syncClient}
          onBack={() => navigate({ view: 'hub' })}
          onOpenChat={() => navigate({ view: 'chat' })}
        />
      {/key}
    {:else if route.view === 'tracker'}
      <CombatTrackerView
        role={identity.role}
        {tracker}
        {pilots}
        {npcs}
        {encounters}
        {syncClient}
        onOpenSheet={(type, id) => navigate({ view: type, sheetId: id })}
      />
    {:else if route.view === 'chat'}
      <TableChat
        embedded={true}
        onOpenSheet={(type, id) => navigate({ view: type, sheetId: id })}
      />
    {:else}
      <ModalApp
        embedded={true}
        initialView={route.view}
        role={identity.role}
        tokenId={route.view === 'status' || route.view === 'bind' ? route.tokenId : ''}
        tokenIds={route.view === 'status' ? (route.tokenIds ?? (route.tokenId ? [route.tokenId] : [])) : []}
        {pilots}
        {npcs}
        onNavigate={(target) => {
          void refreshLocalDb()
          navigate(target)
        }}
        onClose={() => navigate({ view: 'hub' })}
      />
    {/if}
  </div>

  {#if !OBR.isAvailable}
    <Dice3DOverlay />
  {/if}
</div>

<style>
  .sheet-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100%;
    background: var(--bg);
    color: var(--stark);
    overflow: hidden;
  }

  .topbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .nav-left,
  .nav-right {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .nav-btn {
    padding: 4px 9px;
    background: transparent;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
  }

  .nav-btn:hover {
    background: var(--surface-hover);
    color: var(--stark);
  }

  .nav-btn.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--stark);
  }

  .sheet-content {
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
</style>
