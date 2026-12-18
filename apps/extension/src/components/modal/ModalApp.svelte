<script lang="ts">
  import { onMount } from 'svelte'
  import OBR from '@owlbear-rodeo/sdk'
  import { hydrateNpcSheet, hydratePilotSheet } from '@lancer-lite/engine'
  import {
    bindTokenToSheet,
    buildMarkerStatusList,
    burnStatusMarkerId,
    closeAppModal,
    customStatusMarkerId,
    DEFAULT_TOKEN_TRACKER_CONFIG,
    getActiveCoverFromList,
    getStatusIconsConfig,
    LANCER_TOKEN_TRACKER_SLOTS,
    loadRoomIconsConfig,
    openOrShowSheetWindow,
    parseBurnMarkerId,
    parseCustomStatusMarkerId,
    readTokenBinding,
    readTokenStatuses,
    reconcileAllSceneTokenStatuses,
    saveRoomIconsConfig,
    setCoverInList,
    STATUS_DEFINITIONS,
    syncTokenTrackerStats,
    toggleStatusInList,
    tokenTrackerService,
    unbindToken,
    updateTokenStatuses,
    type BadgePlacement,
    type ModalViewType,
    type RoomStatusIconsConfig,
    type SheetNavigationTarget,
    type TokenSheetBinding,
    type TokenTrackerConfig,
    type TokenTrackerSlotId,
  } from '@lancer-lite/obr'
  import {
    fetchCompconShareCode,
    importCompconJson,
    type ImportSummary,
  } from '../../lib/api/shareClient.ts'
  import {
    buildCatalogFromLocalCache,
    getApiBaseUrl,
    getLcpCacheStats,
    listServerLcpPacks,
    resetLocalLcpCache,
    setApiBaseUrl,
    uploadPublicLcp,
    type LcpPackSummary,
  } from '../../lib/lcp/lcpClient.ts'
  import {
    listNpcs,
    listPilots,
    type StoredNpcRecord,
    type StoredPilotRecord,
  } from '../../lib/storage/localDb.ts'

  interface Props {
    embedded?: boolean
    initialView?: ModalViewType
    role?: 'GM' | 'PLAYER'
    tokenId?: string
    tokenIds?: string[]
    pilots?: StoredPilotRecord[]
    npcs?: StoredNpcRecord[]
    onNavigate?: (target: SheetNavigationTarget) => void
    onClose?: () => void
  }

  const qs = new URLSearchParams(window.location.search)
  let {
    embedded = false,
    initialView: propInitialView,
    role = 'GM',
    tokenId: propTokenId,
    tokenIds: propTokenIds,
    pilots: propPilots,
    npcs: propNpcs,
    onNavigate,
    onClose,
  }: Props = $props()

  let activeView = $state<ModalViewType>((qs.get('view') as ModalViewType) || 'import')
  let tokenIdParam = $derived(propTokenId ?? (qs.get('tokenId') || ''))
  let targetTokenIds = $derived(
    propTokenIds && propTokenIds.length > 0
      ? propTokenIds
      : tokenIdParam
        ? [tokenIdParam]
        : []
  )

  let localPilots = $state<StoredPilotRecord[]>([])
  let localNpcs = $state<StoredNpcRecord[]>([])
  let availablePilots = $derived(propPilots ?? localPilots)
  let availableNpcs = $derived(propNpcs ?? localNpcs)

  $effect(() => {
    if (propInitialView) {
      activeView = propInitialView
      if (propInitialView === 'lcps') void refreshLcpInfo()
      if (propInitialView === 'status') void loadTokenStatus()
      if (propInitialView === 'bind') void loadTokenBinding()
      if (propInitialView === 'settings') void loadTrackerAndIconSettings()
    }
  })

  // --- Import tab state ---
  let importMode = $state<'sharecode' | 'json'>('sharecode')
  let shareInput = $state('')
  let jsonInput = $state('')
  let importing = $state(false)
  let importError = $state('')
  let importSuccess = $state<ImportSummary | null>(null)
  let lastRawPayload = $state<unknown>(null)

  // --- LCP tab state ---
  let packs = $state<LcpPackSummary[]>([])
  let loadingPacks = $state(false)
  let cacheStats = $state({ items: 0, translations: 0 })
  let uploadingLcp = $state(false)
  let lcpFeedback = $state('')
  let lcpError = $state('')

  // --- Token Status tab state ---
  let tokenName = $state('Token')
  let selectedStatuses = $state<string[]>([])
  let burnAmount = $state(0)
  let customStatusInput = $state('')
  let savingStatuses = $state(false)
  let statusFeedback = $state('')

  let activeCover = $derived(getActiveCoverFromList(selectedStatuses))
  let customStatuses = $derived(
    selectedStatuses
      .map((s) => parseCustomStatusMarkerId(s))
      .filter((s): s is string => s !== null)
  )
  let standardStatusDefs = $derived(
    STATUS_DEFINITIONS.filter((d) => d.category !== 'cover' && d.id !== 'burn')
  )

  // --- Token Bind tab state ---
  let bindTokenName = $state('Token')
  let currentBinding = $state<TokenSheetBinding | null>(null)
  let bindFeedback = $state('')
  let bindingBusy = $state(false)

  // --- Settings tab state (API + Token Trackers + Status Icons) ---
  let apiBaseInput = $state('')
  let settingsSaved = $state('')
  let trackerCfg = $state<TokenTrackerConfig>({
    ...DEFAULT_TOKEN_TRACKER_CONFIG,
    slots: {},
    playerVisibility: { ...DEFAULT_TOKEN_TRACKER_CONFIG.playerVisibility, hiddenCombatantIds: [] },
  })
  let iconsCfg = $state<RoomStatusIconsConfig>(getStatusIconsConfig())

  async function refreshLcpInfo() {
    cacheStats = await getLcpCacheStats()
    loadingPacks = true
    try {
      packs = await listServerLcpPacks()
    } catch {
      packs = []
    } finally {
      loadingPacks = false
    }
  }

  async function loadTokenStatus() {
    const ids = targetTokenIds
    if (ids.length === 0 || !OBR.isAvailable) return
    OBR.onReady(async () => {
      try {
        const items = await OBR.scene.items.getItems(ids)
        if (items.length === 0) return
        tokenName =
          items.length === 1
            ? items[0].name || 'Token'
            : `${items.length} tokens selecionados`
        const firstStatuses = readTokenStatuses(items[0])
        selectedStatuses = firstStatuses
        const burnEntry = firstStatuses.map(parseBurnMarkerId).find((b) => b !== null)
        burnAmount = burnEntry?.amount ?? 0
      } catch {
        // ignore
      }
    })
  }

  async function loadTokenBinding() {
    if (!propPilots || !propNpcs) {
      const [p, n] = await Promise.all([listPilots(), listNpcs()])
      localPilots = p
      localNpcs = n
    }
    if (!tokenIdParam || !OBR.isAvailable) return
    OBR.onReady(async () => {
      try {
        const items = await OBR.scene.items.getItems([tokenIdParam])
        const token = items[0]
        if (token) {
          bindTokenName = token.name || 'Token'
          currentBinding = readTokenBinding(token)
        }
      } catch {
        // ignore
      }
    })
  }

  async function loadTrackerAndIconSettings() {
    const [tCfg, iCfg] = await Promise.all([
      tokenTrackerService.loadRoomConfig(),
      loadRoomIconsConfig(),
    ])
    trackerCfg = JSON.parse(JSON.stringify(tCfg)) as TokenTrackerConfig
    iconsCfg = JSON.parse(JSON.stringify(iCfg)) as RoomStatusIconsConfig
  }

  onMount(() => {
    void (async () => {
      apiBaseInput = await getApiBaseUrl()
      cacheStats = await getLcpCacheStats()
      if (activeView === 'lcps') void refreshLcpInfo()
      if (activeView === 'status') void loadTokenStatus()
      if (activeView === 'bind') void loadTokenBinding()
      if (activeView === 'settings') void loadTrackerAndIconSettings()
    })()
  })

  async function handleImportShareCode() {
    if (!shareInput.trim()) return
    importing = true
    importError = ''
    importSuccess = null
    try {
      const raw = await fetchCompconShareCode(shareInput)
      lastRawPayload = raw
      importSuccess = await importCompconJson(raw)
      cacheStats = await getLcpCacheStats()
    } catch (err) {
      importError = err instanceof Error ? err.message : 'Erro ao importar ShareCode.'
    } finally {
      importing = false
    }
  }

  async function handleImportJsonText() {
    if (!jsonInput.trim()) return
    importing = true
    importError = ''
    importSuccess = null
    try {
      const parsed = JSON.parse(jsonInput.replace(/^\uFEFF/, '').trim())
      lastRawPayload = parsed
      importSuccess = await importCompconJson(parsed)
      cacheStats = await getLcpCacheStats()
    } catch (err) {
      importError = err instanceof Error ? err.message : 'JSON inválido.'
    } finally {
      importing = false
    }
  }

  async function handleJsonFileChange(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    try {
      jsonInput = await file.text()
      await handleImportJsonText()
    } catch {
      importError = 'Falha ao ler arquivo JSON.'
    } finally {
      input.value = ''
    }
  }

  async function handleLcpFileUpload(ev: Event, retryImport = false) {
    const input = ev.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    uploadingLcp = true
    lcpError = ''
    lcpFeedback = ''
    try {
      const res = await uploadPublicLcp(file)
      lcpFeedback =
        res.status === 'duplicate'
          ? `LCP "${res.name}" v${res.version} já estava no banco (${res.itemCount} itens).`
          : `LCP "${res.name}" v${res.version} indexado com sucesso (${res.itemCount} itens).`
      await refreshLcpInfo()
      if (retryImport && lastRawPayload) {
        importSuccess = await importCompconJson(lastRawPayload)
      }
    } catch (err) {
      lcpError = err instanceof Error ? err.message : 'Erro ao enviar arquivo .lcp.'
    } finally {
      uploadingLcp = false
      input.value = ''
    }
  }

  async function closeSelf() {
    if (onClose) {
      onClose()
      return
    }
    await closeAppModal()
  }

  async function openImportedTarget() {
    if (!importSuccess) return
    const target: SheetNavigationTarget =
      importSuccess.kind === 'encounter'
        ? { view: 'tracker' }
        : { view: importSuccess.kind, sheetId: importSuccess.id }
    if (onNavigate) {
      onNavigate(target)
      return
    }
    await openOrShowSheetWindow(target)
    await closeAppModal()
  }

  // --- Token Status actions ---
  async function applyStatusesNow(nextList: string[]) {
    selectedStatuses = nextList
    if (targetTokenIds.length === 0) return
    savingStatuses = true
    try {
      await updateTokenStatuses(targetTokenIds, nextList)
      statusFeedback = 'Marcadores atualizados no mapa.'
    } finally {
      savingStatuses = false
    }
  }

  async function handleToggleStatus(id: string) {
    await applyStatusesNow(toggleStatusInList(selectedStatuses, id))
  }

  async function handleSetCover(cover: 'none' | 'softcover' | 'hardcover') {
    await applyStatusesNow(setCoverInList(selectedStatuses, cover))
  }

  async function handleSetBurn(nextAmount: number) {
    const clamped = Math.max(0, Math.min(30, Math.trunc(nextAmount)))
    burnAmount = clamped
    const withoutBurn = selectedStatuses.filter(
      (s) => parseBurnMarkerId(s) === null && s !== 'burn'
    )
    const nextList = clamped > 0 ? [...withoutBurn, burnStatusMarkerId(clamped)] : withoutBurn
    await applyStatusesNow(nextList)
  }

  async function handleAddCustomStatus() {
    const name = customStatusInput.trim()
    if (!name) return
    customStatusInput = ''
    await applyStatusesNow([...selectedStatuses, customStatusMarkerId(name)])
  }

  async function handleClearAllStatuses() {
    burnAmount = 0
    await applyStatusesNow([])
  }

  // --- Token Bind actions ---
  async function handleBindPilot(p: StoredPilotRecord) {
    if (!tokenIdParam) return
    bindingBusy = true
    bindFeedback = ''
    try {
      const catalog = await buildCatalogFromLocalCache()
      const hydrated = hydratePilotSheet(p.raw, catalog)
      const c = p.combatState
      const binding: TokenSheetBinding = {
        sheetType: 'pilot',
        sheetId: p.id,
        name: hydrated.mechName || p.callsign || p.name,
        mechId: hydrated.mechId,
        side: 'ally',
        size: hydrated.combatStats.size,
        statuses: buildMarkerStatusList({
          conditions: c?.conditions ?? hydrated.statuses,
          cover: c?.cover ?? 'none',
          burn: c?.burn ?? hydrated.vitals.burn,
        }),
      }
      await bindTokenToSheet(tokenIdParam, binding)
      await syncTokenTrackerStats({
        sheetId: p.id,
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
        conditions: c?.conditions ?? hydrated.statuses,
        cover: c?.cover ?? 'none',
        burn: c?.burn ?? hydrated.vitals.burn,
        source: 'sheet',
      })
      currentBinding = binding
      bindFeedback = `Token vinculado a ${p.callsign} (${hydrated.mechName}).`
    } finally {
      bindingBusy = false
    }
  }

  async function handleBindNpc(n: StoredNpcRecord) {
    if (!tokenIdParam) return
    bindingBusy = true
    bindFeedback = ''
    try {
      const catalog = await buildCatalogFromLocalCache()
      const hydrated = hydrateNpcSheet(n.raw, catalog)
      const c = n.combatState
      const binding: TokenSheetBinding = {
        sheetType: 'npc',
        sheetId: n.id,
        name: n.name,
        side: hydrated.side,
        size: hydrated.combatStats.size,
        statuses: buildMarkerStatusList({
          conditions: c?.conditions ?? hydrated.statuses,
          cover: c?.cover ?? 'none',
          burn: c?.burn ?? hydrated.vitals.burn,
        }),
      }
      await bindTokenToSheet(tokenIdParam, binding)
      await syncTokenTrackerStats({
        sheetId: n.id,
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
        conditions: c?.conditions ?? hydrated.statuses,
        cover: c?.cover ?? 'none',
        burn: c?.burn ?? hydrated.vitals.burn,
        source: 'sheet',
      })
      currentBinding = binding
      bindFeedback = `Token vinculado a ${n.name}.`
    } finally {
      bindingBusy = false
    }
  }

  async function handleUnbind() {
    if (!tokenIdParam) return
    bindingBusy = true
    try {
      await unbindToken(tokenIdParam)
      currentBinding = null
      bindFeedback = 'Vínculo removido e trackers/marcadores limpos.'
    } finally {
      bindingBusy = false
    }
  }

  // --- Settings actions ---
  async function saveApiSettings() {
    await setApiBaseUrl(apiBaseInput)
    settingsSaved = 'URL da API salva.'
  }

  async function handleClearCache() {
    await resetLocalLcpCache()
    cacheStats = await getLcpCacheStats()
    settingsSaved = 'Cache local de LCPs limpo.'
  }

  function toggleTrackerSlot(slotId: TokenTrackerSlotId) {
    const current = trackerCfg.slots[slotId] !== false
    trackerCfg.slots = { ...trackerCfg.slots, [slotId]: !current }
    void saveTokenSettings()
  }

  async function saveTokenSettings() {
    await tokenTrackerService.saveRoomConfig(trackerCfg)
    settingsSaved = 'Configurações dos Trackers aplicadas na sala.'
  }

  async function saveIconSettings() {
    await saveRoomIconsConfig(iconsCfg)
    await reconcileAllSceneTokenStatuses()
    settingsSaved = 'Configurações dos ícones de status aplicadas.'
  }
</script>

<div class="modal-shell" class:embedded>
  <header class="modal-header">
    <nav class="modal-tabs">
      <button
        type="button"
        class="tab"
        class:active={activeView === 'import'}
        onclick={() => (activeView = 'import')}
      >
        Importar
      </button>
      <button
        type="button"
        class="tab"
        class:active={activeView === 'lcps'}
        onclick={() => {
          activeView = 'lcps'
          void refreshLcpInfo()
        }}
      >
        LCPs
      </button>
      {#if tokenIdParam}
        <button
          type="button"
          class="tab"
          class:active={activeView === 'bind'}
          onclick={() => {
            activeView = 'bind'
            void loadTokenBinding()
          }}
        >
          Vincular
        </button>
        <button
          type="button"
          class="tab"
          class:active={activeView === 'status'}
          onclick={() => {
            activeView = 'status'
            void loadTokenStatus()
          }}
        >
          Status
        </button>
      {/if}
      <button
        type="button"
        class="tab"
        class:active={activeView === 'settings'}
        onclick={() => {
          activeView = 'settings'
          void loadTrackerAndIconSettings()
        }}
      >
        Opções
      </button>
    </nav>
    <button type="button" class="btn btn-xs" onclick={() => void closeSelf()}>
      {embedded ? 'Voltar' : 'Fechar'}
    </button>
  </header>

  <main class="modal-body">
    {#if activeView === 'import'}
      <section class="panel-section">
        <div class="section-title">Importar Piloto, NPC ou Encontro (COMP/CON)</div>
        <p class="muted">
          Os dados de LCP usados pela ficha são baixados automaticamente sob demanda.
        </p>

        <div class="mode-switch">
          <button
            type="button"
            class="btn btn-xs"
            class:btn-accent={importMode === 'sharecode'}
            onclick={() => (importMode = 'sharecode')}
          >
            ShareCode
          </button>
          <button
            type="button"
            class="btn btn-xs"
            class:btn-accent={importMode === 'json'}
            onclick={() => (importMode = 'json')}
          >
            JSON / Arquivo
          </button>
        </div>

        {#if importMode === 'sharecode'}
          <label class="field-label" for="sharecode-input">ShareCode ou link do COMP/CON</label>
          <input
            id="sharecode-input"
            type="text"
            class="input"
            placeholder="ex: A1ZUAOE8SMKE ou link completo do COMP/CON"
            bind:value={shareInput}
          />
          <button
            type="button"
            class="btn btn-primary"
            disabled={importing || !shareInput.trim()}
            onclick={() => void handleImportShareCode()}
          >
            {importing ? 'Baixando e resolvendo LCPs...' : 'Baixar e Importar'}
          </button>
        {:else}
          <label class="field-label" for="json-file">Arquivo .json exportado do COMP/CON</label>
          <input id="json-file" type="file" accept=".json,application/json" onchange={handleJsonFileChange} />

          <label class="field-label" for="json-text">Ou cole o JSON diretamente</label>
          <textarea
            id="json-text"
            class="input json-area mono"
            rows="6"
            placeholder={'{"id": "...", ...}'}
            bind:value={jsonInput}
          ></textarea>
          <button
            type="button"
            class="btn btn-primary"
            disabled={importing || !jsonInput.trim()}
            onclick={() => void handleImportJsonText()}
          >
            {importing ? 'Importando...' : 'Importar JSON'}
          </button>
        {/if}

        {#if importError}
          <div class="alert alert-error">{importError}</div>
        {/if}

        {#if importSuccess}
          <div class="alert alert-success">
            <div class="alert-head">
              <strong>Importado: {importSuccess.name}</strong>
              <span class="tag">{importSuccess.kind.toUpperCase()}</span>
            </div>
            <div class="muted">
              {importSuccess.resolvedFromNetwork} item(ns) LCP resolvidos da rede.
              {#if importSuccess.embeddedNpcCount}
                · {importSuccess.embeddedNpcCount} NPC(s) do encontro salvos.
              {/if}
            </div>

            {#if importSuccess.unresolvedLcpIds.length > 0}
              <div class="missing-lcp-box">
                <div class="warning-text">
                  {importSuccess.unresolvedLcpIds.length} item(ns) de LCP customizado não encontrados no banco:
                </div>
                <div class="mono muted">{importSuccess.unresolvedLcpIds.slice(0, 8).join(', ')}</div>
                <label class="upload-inline">
                  <span>Enviar arquivo .lcp correspondente (público):</span>
                  <input
                    type="file"
                    accept=".lcp,.zip"
                    disabled={uploadingLcp}
                    onchange={(e) => void handleLcpFileUpload(e, true)}
                  />
                </label>
              </div>
            {/if}

            <div class="alert-actions">
              <button type="button" class="btn btn-accent" onclick={() => void openImportedTarget()}>
                {importSuccess.kind === 'encounter' ? 'Abrir no Combat Tracker' : 'Abrir Modo Ativo'}
              </button>
            </div>
          </div>
        {/if}
      </section>
    {:else if activeView === 'lcps'}
      <section class="panel-section">
        <div class="section-title">Banco de Dados de LCPs (Sob Demanda)</div>
        <div class="stats-row">
          <div class="stat-box">
            <span class="stat-num mono">{cacheStats.items}</span>
            <span class="stat-lbl">Itens no Cache Local</span>
          </div>
          <div class="stat-box">
            <span class="stat-num mono">{cacheStats.translations}</span>
            <span class="stat-lbl">Traduções PT-BR</span>
          </div>
          <div class="stat-box">
            <span class="stat-num mono">{packs.length}</span>
            <span class="stat-lbl">Packs no Servidor</span>
          </div>
        </div>

        <div class="upload-card">
          <div class="field-label">Enviar LCP customizado (.lcp) para o banco</div>
          <p class="muted">
            Qualquer usuário pode subir um .lcp (máx. 5 MB). O arquivo passa por validação anti-zip-bomb e sanitização.
          </p>
          <input
            type="file"
            accept=".lcp,.zip"
            disabled={uploadingLcp}
            onchange={(e) => void handleLcpFileUpload(e, false)}
          />
          {#if uploadingLcp}
            <div class="muted">Validando e indexando .lcp...</div>
          {/if}
          {#if lcpFeedback}
            <div class="alert alert-success">{lcpFeedback}</div>
          {/if}
          {#if lcpError}
            <div class="alert alert-error">{lcpError}</div>
          {/if}
        </div>

        <div class="field-label">Packs disponíveis no banco</div>
        {#if loadingPacks}
          <div class="muted">Carregando lista...</div>
        {:else if packs.length === 0}
          <div class="muted">API de LCP indisponível ou sem packs registrados.</div>
        {:else}
          <div class="pack-list">
            {#each packs as pack (pack.id)}
              <div class="pack-row">
                <div>
                  <div class="pack-name">{pack.name}</div>
                  <div class="muted">{pack.author} · v{pack.version}</div>
                </div>
                <div class="pack-meta">
                  <span class="tag">{pack.isOfficial ? 'OFICIAL' : 'COMUNIDADE'}</span>
                  <span class="mono muted">{pack.itemCount} itens</span>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </section>
    {:else if activeView === 'bind'}
      <section class="panel-section">
        <div class="section-title">Vincular Token: {bindTokenName}</div>

        {#if currentBinding}
          <div class="alert alert-success">
            <div class="alert-head">
              <span>Vinculado a <strong>{currentBinding.name || currentBinding.sheetId}</strong></span>
              <span class="tag">{currentBinding.sheetType.toUpperCase()}</span>
            </div>
            <div class="row-actions">
              <button
                type="button"
                class="btn btn-xs btn-accent"
                onclick={() =>
                  onNavigate?.({
                    view: currentBinding!.sheetType,
                    sheetId: currentBinding!.sheetId,
                  })}
              >
                Abrir Ficha
              </button>
              <button
                type="button"
                class="btn btn-xs"
                disabled={bindingBusy}
                onclick={() => void handleUnbind()}
              >
                Desvincular
              </button>
            </div>
          </div>
        {:else}
          <p class="muted">Escolha uma ficha abaixo para vincular ao token e ativar trackers/status.</p>
        {/if}

        {#if bindFeedback}
          <div class="alert alert-success">{bindFeedback}</div>
        {/if}

        <div class="field-label">Pilotos ({availablePilots.length})</div>
        {#if availablePilots.length === 0}
          <div class="muted">Nenhum piloto importado localmente.</div>
        {:else}
          <div class="pack-list">
            {#each availablePilots as p (p.id)}
              <div class="pack-row">
                <div>
                  <div class="pack-name">{p.callsign}</div>
                  <div class="muted">{p.name} · {p.mechName} (LL{p.level})</div>
                </div>
                <button
                  type="button"
                  class="btn btn-xs"
                  class:btn-primary={currentBinding?.sheetId !== p.id}
                  disabled={bindingBusy}
                  onclick={() => void handleBindPilot(p)}
                >
                  {currentBinding?.sheetId === p.id ? 'Vinculado' : 'Vincular'}
                </button>
              </div>
            {/each}
          </div>
        {/if}

        {#if role === 'GM'}
          <div class="field-label">NPCs ({availableNpcs.length})</div>
          {#if availableNpcs.length === 0}
            <div class="muted">Nenhum NPC importado localmente.</div>
          {:else}
            <div class="pack-list">
              {#each availableNpcs as n (n.id)}
                <div class="pack-row">
                  <div>
                    <div class="pack-name">{n.name}</div>
                    <div class="muted">T{n.tier} · {n.npcType.toUpperCase()}</div>
                  </div>
                  <button
                    type="button"
                    class="btn btn-xs"
                    class:btn-primary={currentBinding?.sheetId !== n.id}
                    disabled={bindingBusy}
                    onclick={() => void handleBindNpc(n)}
                  >
                    {currentBinding?.sheetId === n.id ? 'Vinculado' : 'Vincular'}
                  </button>
                </div>
              {/each}
            </div>
          {/if}
        {/if}
      </section>
    {:else if activeView === 'status'}
      <section class="panel-section">
        <div class="status-head">
          <div class="section-title">Estados e Condições: {tokenName}</div>
          <button
            type="button"
            class="btn btn-xs"
            disabled={savingStatuses || selectedStatuses.length === 0}
            onclick={() => void handleClearAllStatuses()}
          >
            Limpar Tudo
          </button>
        </div>

        <div class="field-label">Cobertura</div>
        <div class="cover-row">
          <button
            type="button"
            class="btn btn-xs"
            class:btn-accent={activeCover === 'none'}
            disabled={savingStatuses}
            onclick={() => void handleSetCover('none')}
          >
            Nenhuma
          </button>
          <button
            type="button"
            class="btn btn-xs"
            class:btn-accent={activeCover === 'softcover'}
            disabled={savingStatuses}
            onclick={() => void handleSetCover('softcover')}
          >
            Cobertura Leve (+1 Dif)
          </button>
          <button
            type="button"
            class="btn btn-xs"
            class:btn-accent={activeCover === 'hardcover'}
            disabled={savingStatuses}
            onclick={() => void handleSetCover('hardcover')}
          >
            Cobertura Pesada (+2 Dif)
          </button>
        </div>

        <div class="burn-row">
          <span class="field-label">Queimadura (Burn)</span>
          <div class="burn-controls">
            <button
              type="button"
              class="btn btn-xs mono"
              disabled={savingStatuses || burnAmount <= 0}
              onclick={() => void handleSetBurn(burnAmount - 1)}
            >
              -
            </button>
            <span class="mono burn-val">{burnAmount}</span>
            <button
              type="button"
              class="btn btn-xs mono"
              disabled={savingStatuses}
              onclick={() => void handleSetBurn(burnAmount + 1)}
            >
              +
            </button>
          </div>
        </div>

        <div class="field-label">Condições & Estados</div>
        <div class="conditions-grid">
          {#each standardStatusDefs as def (def.id)}
            <button
              type="button"
              class="cond-btn"
              class:active={selectedStatuses.includes(def.id)}
              disabled={savingStatuses}
              onclick={() => void handleToggleStatus(def.id)}
            >
              <span class="cond-left">
                <img src={`/status-icons/${def.id}.svg`} alt="" class="status-ico" />
                <span>{def.label}</span>
              </span>
              <span class="cond-en">{def.originalName}</span>
            </button>
          {/each}
        </div>

        <div class="field-label">Status Personalizado</div>
        <div class="custom-status-row">
          <input
            type="text"
            class="input"
            placeholder="Ex: Marcado, Sobrecarregado..."
            bind:value={customStatusInput}
            onkeydown={(e) => {
              if (e.key === 'Enter') void handleAddCustomStatus()
            }}
          />
          <button
            type="button"
            class="btn btn-xs btn-primary"
            disabled={savingStatuses || !customStatusInput.trim()}
            onclick={() => void handleAddCustomStatus()}
          >
            Adicionar
          </button>
        </div>

        {#if customStatuses.length > 0}
          <div class="custom-chips">
            {#each customStatuses as name (name)}
              <button
                type="button"
                class="btn btn-xs btn-accent"
                onclick={() => void handleToggleStatus(customStatusMarkerId(name))}
                title="Remover status personalizado"
              >
                {name} ×
              </button>
            {/each}
          </div>
        {/if}

        {#if statusFeedback}
          <div class="alert alert-success">{statusFeedback}</div>
        {/if}
      </section>
    {:else}
      <section class="panel-section">
        <div class="section-title">Trackers do Token (Sala)</div>

        <label class="chk-row">
          <input
            type="checkbox"
            bind:checked={trackerCfg.enabled}
            onchange={() => void saveTokenSettings()}
          />
          <span>Desenhar trackers nos tokens (PV, Calor, Estrutura, Estresse, Movimento)</span>
        </label>

        <div class="field-label">Slots ativos no mapa</div>
        <div class="slot-chips">
          {#each LANCER_TOKEN_TRACKER_SLOTS as slot (slot.id)}
            <button
              type="button"
              class="btn btn-xs"
              class:btn-accent={trackerCfg.slots[slot.id] !== false}
              onclick={() => toggleTrackerSlot(slot.id)}
            >
              {slot.label}
            </button>
          {/each}
        </div>

        <label class="chk-row">
          <input
            type="checkbox"
            bind:checked={trackerCfg.invertSquares}
            onchange={() => void saveTokenSettings()}
          />
          <span>Marcar dano nos quadrados (preenche Estrutura/Estresse perdidos)</span>
        </label>

        <label class="chk-row">
          <input
            type="checkbox"
            bind:checked={trackerCfg.showBlindagemWhenZero}
            onchange={() => void saveTokenSettings()}
          />
          <span>Exibir bolha de Blindagem mesmo quando estiver em 0</span>
        </label>

        <div class="range-row">
          <span class="field-label">Distância do painel ({trackerCfg.panelGap}px)</span>
          <input
            type="range"
            min="-24"
            max="24"
            step="2"
            bind:value={trackerCfg.panelGap}
            onchange={() => void saveTokenSettings()}
          />
        </div>

        {#if role === 'GM'}
          <div class="field-label">Visibilidade para Jogadores (GM vê sempre)</div>
          <div class="row-actions">
            <label class="chk-inline">
              <input
                type="checkbox"
                bind:checked={trackerCfg.playerVisibility.allies}
                onchange={() => void saveTokenSettings()}
              />
              <span>Aliados</span>
            </label>
            <label class="chk-inline">
              <input
                type="checkbox"
                bind:checked={trackerCfg.playerVisibility.enemies}
                onchange={() => void saveTokenSettings()}
              />
              <span>Inimigos</span>
            </label>
            <label class="chk-inline">
              <input
                type="checkbox"
                bind:checked={trackerCfg.playerVisibility.neutral}
                onchange={() => void saveTokenSettings()}
              />
              <span>Neutros</span>
            </label>
          </div>
        {/if}

        <div class="section-title">Ícones de Status no Token</div>
        <div class="row-actions">
          <label class="field-inline">
            <span class="field-label">Posição</span>
            <select
              class="input"
              bind:value={iconsCfg.placement}
              onchange={() => void saveIconSettings()}
            >
              <option value="right">Direita</option>
              <option value="left">Esquerda</option>
              <option value="top">Acima</option>
              <option value="bottom">Abaixo</option>
              <option value="center">Centro (Overlay)</option>
            </select>
          </label>
          <label class="field-inline">
            <span class="field-label">Escala ({Math.round(iconsCfg.badgeScale * 100)}%)</span>
            <input
              type="range"
              min="0.18"
              max="0.45"
              step="0.02"
              bind:value={iconsCfg.badgeScale}
              onchange={() => void saveIconSettings()}
            />
          </label>
        </div>

        <div class="section-title">API e Cache de LCPs</div>
        <label class="field-label" for="api-base">URL da API de LCP / ShareCode (vazio = padrão)</label>
        <input
          id="api-base"
          type="url"
          class="input"
          placeholder="https://sua-api.workers.dev"
          bind:value={apiBaseInput}
        />
        <div class="row-actions">
          <button type="button" class="btn btn-primary btn-xs" onclick={() => void saveApiSettings()}>
            Salvar API
          </button>
          <button type="button" class="btn btn-xs" onclick={() => void handleClearCache()}>
            Limpar Cache LCP Local ({cacheStats.items})
          </button>
        </div>

        {#if settingsSaved}
          <div class="alert alert-success">{settingsSaved}</div>
        {/if}
      </section>
    {/if}
  </main>
</div>

<style>
  .modal-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    background: var(--bg);
    color: var(--stark);
  }

  .modal-shell.embedded {
    height: 100%;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    flex-shrink: 0;
  }

  .modal-tabs {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tab {
    padding: 5px 10px;
    background: transparent;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
  }

  .tab.active {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--stark);
  }

  .modal-body {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 14px;
  }

  .panel-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .section-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--text);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    border-bottom: 1px solid var(--panel-border);
    padding-bottom: 6px;
  }

  .status-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  .status-head .section-title {
    flex: 1 1 auto;
    border-bottom: none;
    padding-bottom: 0;
  }

  .muted {
    margin: 0;
    font-size: 12px;
    color: var(--subtle);
  }

  .mode-switch,
  .row-actions,
  .cover-row,
  .slot-chips,
  .custom-chips {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
  }

  .field-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--text);
  }

  .json-area {
    resize: vertical;
    font-size: 12px;
  }

  .alert {
    padding: 10px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12px;
  }

  .alert-error {
    border-color: var(--error);
    color: var(--error);
  }

  .alert-success {
    border-color: var(--success);
  }

  .alert-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  .alert-actions {
    margin-top: 4px;
  }

  .tag {
    font-size: 10px;
    font-weight: 700;
    padding: 2px 6px;
    border: 1px solid var(--panel-border);
    color: var(--accent);
  }

  .missing-lcp-box {
    border-top: 1px solid var(--panel-border);
    padding-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .warning-text {
    color: var(--warning);
    font-weight: 600;
  }

  .upload-inline {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--stark);
  }

  .stats-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  .stat-box {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    padding: 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }

  .stat-num {
    font-size: 18px;
    font-weight: 800;
    color: var(--stark);
  }

  .stat-lbl {
    font-size: 10px;
    color: var(--subtle);
    text-transform: uppercase;
    text-align: center;
  }

  .upload-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .pack-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .pack-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
  }

  .pack-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--stark);
  }

  .pack-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex-shrink: 0;
  }

  .burn-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 10px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
  }

  .burn-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .burn-val {
    font-size: 14px;
    font-weight: 800;
    min-width: 24px;
    text-align: center;
    color: var(--warning);
  }

  .conditions-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }

  .cond-btn {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    color: var(--stark);
    font-size: 12px;
    font-weight: 600;
    text-align: left;
  }

  .cond-btn.active {
    background: var(--panel);
    border-color: var(--accent);
    color: var(--accent);
  }

  .cond-left {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .status-ico {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
  }

  .cond-en {
    font-size: 10px;
    color: var(--subtle);
  }

  .custom-status-row {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .custom-status-row .input {
    flex: 1 1 auto;
  }

  .chk-row,
  .chk-inline {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--stark);
    cursor: pointer;
  }

  .range-row,
  .field-inline {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1 1 140px;
  }
</style>
