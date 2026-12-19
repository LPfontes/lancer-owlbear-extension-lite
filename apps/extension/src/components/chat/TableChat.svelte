<script lang="ts">
  import { onMount } from 'svelte'
  import OBR from '@owlbear-rodeo/sdk'
  import {
    addConditionLabel,
    applyDamageWithRules,
    createFreshTurnEconomy,
    evaluateStatusEffects,
    hydrateNpcSheet,
    hydratePilotSheet,
    type CombatVitalState,
    type DamageType,
    type PendingCheck,
  } from '@lancer-lite/engine'
  import {
    applyResponsiveActionSize,
    createChatMessage,
    isChatMessageVisible,
    openAppModal,
    openOrShowSheetWindow,
    parseChatCommand,
    syncTokenTrackerStats,
    type ChatDamagePayload,
    type TableChatCategory,
    type TableChatMessage,
  } from '@lancer-lite/obr'
  import { notifyDbUpdated } from '../../lib/api/shareClient.ts'
  import { buildCatalogFromLocalCache } from '../../lib/lcp/lcpClient.ts'
  import { localizeDamageType } from '../../lib/lancerTerms.ts'
  import {
    getTableChatClient,
    getTableSyncClient,
    resolvePlayerIdentity,
    type ObrPlayerIdentity,
  } from '../../lib/obr/runtime.ts'
  import {
    listNpcs,
    listPilots,
    saveNpc,
    savePilot,
    type StoredNpcCombatState,
    type StoredNpcRecord,
    type StoredPilotCombatState,
    type StoredPilotRecord,
  } from '../../lib/storage/localDb.ts'
  import {
    delayDice3DChat,
    emitDice3DRoll,
    extractVisualDiceFromDetail,
    isDice3DEnabled,
  } from '../../lib/dice3d/dice3dStore.ts'
  import Dice3DOverlay from '../hud/Dice3DOverlay.svelte'
  import DiceSidebar, {
    type ManualRollPayload,
    type ManualRollType,
  } from '../hud/DiceSidebar.svelte'

  interface Props {
    embedded?: boolean
    onNavigate?: (view: 'hub' | 'tracker' | 'import') => void
    onOpenSheet?: (type: 'pilot' | 'npc', id: string) => void
  }

  let { embedded = false, onNavigate, onOpenSheet }: Props = $props()

  let identity = $state<ObrPlayerIdentity>({
    ready: false,
    id: 'local',
    name: 'Piloto',
    role: 'PLAYER',
  })
  let messages = $state<TableChatMessage[]>([])
  let filterCategory = $state<'all' | 'rolls' | 'damage' | 'chat' | 'whisper'>('all')
  let searchQuery = $state('')
  let draft = $state('')
  let inputError = $state('')
  let feedEl = $state<HTMLElement | null>(null)
  let diceSidebarRef = $state<{
    clearSelection: () => void
    rollSelected: (rollType?: ManualRollType) => void
  } | null>(null)
  let poolRollType = $state<ManualRollType>('roll')
  let poolSummary = $state<{ hasDice: boolean; label: string; hidden: boolean }>({
    hasDice: false,
    label: '',
    hidden: false,
  })

  const chat = getTableChatClient()
  const syncClient = getTableSyncClient()

  interface LocalDamageTarget {
    key: string
    kind: 'pilot' | 'npc'
    id: string
    label: string
    actorName: string
    vitals: CombatVitalState
    speed: number
    conditions: string[]
    cover: 'none' | 'soft' | 'hard'
    pilotRecord?: StoredPilotRecord
    npcRecord?: StoredNpcRecord
  }

  let damageDialog = $state<{
    msg: TableChatMessage
    payload: ChatDamagePayload
  } | null>(null)
  let localTargets = $state<LocalDamageTarget[]>([])
  let selectedTargetKey = $state('')
  let loadingTargets = $state(false)
  let applyingDamage = $state(false)
  let dmgResistant = $state(false)
  let dmgAp = $state(false)
  let dmgParacausal = $state(false)
  let dmgExposed = $state(false)
  let dmgShredded = $state(false)
  let applyFeedback = $state<{ text: string; sheet?: { kind: 'pilot' | 'npc'; id: string } } | null>(null)

  function inferDamageTypeFromText(text: string): DamageType {
    if (/\b(energia|energy)\b/i.test(text)) return 'Energy'
    if (/\b(explosivo|explosive)\b/i.test(text)) return 'Explosive'
    if (/\b(queimadura|burn)\b/i.test(text)) return 'Burn'
    if (/\b(calor|heat)\b/i.test(text)) return 'Heat'
    if (/\b(variável|variavel|variable)\b/i.test(text)) return 'Variable'
    return 'Kinetic'
  }

  function extractDamagePayload(msg: TableChatMessage): ChatDamagePayload | null {
    if (msg.damageData && Array.isArray(msg.damageData.lines)) {
      const validLines = msg.damageData.lines.filter((l) => Number.isFinite(l.amount) && l.amount > 0)
      if (validLines.length > 0) {
        return {
          lines: validLines,
          ap: Boolean(msg.damageData.ap),
          paracausal: Boolean(msg.damageData.paracausal),
        }
      }
    }
    if (msg.category === 'damage' && typeof msg.rollTotal === 'number' && msg.rollTotal > 0) {
      return {
        lines: [{ amount: Math.trunc(msg.rollTotal), type: inferDamageTypeFromText(msg.detail) }],
        ap: /\bAP\b/i.test(msg.detail),
        paracausal: /paracausal/i.test(msg.detail),
      }
    }
    return null
  }

  let selectedTarget = $derived(
    localTargets.find((t) => t.key === selectedTargetKey) ?? localTargets[0] ?? null
  )

  function syncTargetConditionFlags(target: LocalDamageTarget | null) {
    if (!target) {
      dmgExposed = false
      dmgShredded = false
      return
    }
    const statusEval = evaluateStatusEffects(target.conditions)
    dmgExposed = statusEval.isExposed
    dmgShredded = statusEval.isShredded
  }

  interface AggregatedDamageSimulation {
    next: CombatVitalState
    armorAbsorbed: number
    overshieldAbsorbed: number
    hpDamage: number
    heatAdded: number
    burnAdded: number
    structureLost: number
    stressLost: number
    pendingChecks: PendingCheck[]
    destroyed: boolean
    applyExposed: boolean
    meltdownTurns: number | null
  }

  let damageSimulation = $derived.by<AggregatedDamageSimulation | null>(() => {
    if (!damageDialog || !selectedTarget) return null
    let state: CombatVitalState = { ...selectedTarget.vitals }
    let armorAbsorbed = 0
    let overshieldAbsorbed = 0
    let hpDamage = 0
    let heatAdded = 0
    let burnAdded = 0
    let structureLost = 0
    let stressLost = 0
    const pendingChecks: PendingCheck[] = []
    let destroyed = false
    let applyExposed = false
    let meltdownTurns: number | null = null

    for (const line of damageDialog.payload.lines) {
      const res = applyDamageWithRules(
        state,
        {
          amount: line.amount,
          type: line.type,
          ap: dmgAp,
          paracausal: dmgParacausal,
          resistant: dmgResistant,
          exposed: dmgExposed,
          shredded: dmgShredded,
        },
        { isNpc: selectedTarget.kind === 'npc' }
      )
      state = { ...res.next }
      armorAbsorbed += res.preview.armorAbsorbed
      overshieldAbsorbed += res.preview.overshieldAbsorbed
      hpDamage += res.preview.hpDamage
      heatAdded += res.preview.heatAdded
      burnAdded += res.preview.burnAdded
      structureLost += res.preview.structureLost
      stressLost += res.preview.stressLost
      if (res.pendingChecks.length > 0) pendingChecks.push(...res.pendingChecks)
      if (res.destroyed) destroyed = true
      if (res.applyExposed) applyExposed = true
      if (res.meltdownTurns && !meltdownTurns) meltdownTurns = res.meltdownTurns
    }

    return {
      next: state,
      armorAbsorbed,
      overshieldAbsorbed,
      hpDamage,
      heatAdded,
      burnAdded,
      structureLost,
      stressLost,
      pendingChecks,
      destroyed,
      applyExposed,
      meltdownTurns,
    }
  })

  async function openTakeDamageDialog(msg: TableChatMessage) {
    const payload = extractDamagePayload(msg)
    if (!payload) return
    damageDialog = { msg, payload }
    dmgResistant = false
    dmgAp = Boolean(payload.ap)
    dmgParacausal = Boolean(payload.paracausal)
    loadingTargets = true
    applyFeedback = null

    try {
      const [catalog, pilots, npcs] = await Promise.all([
        buildCatalogFromLocalCache(),
        listPilots(),
        identity.role === 'GM' ? listNpcs() : Promise.resolve<StoredNpcRecord[]>([]),
      ])

      const built: LocalDamageTarget[] = []

      for (const p of pilots) {
        const hydrated = hydratePilotSheet(p.raw, catalog)
        const c = p.combatState
        const vitals: CombatVitalState = {
          hp: c?.hp ?? hydrated.vitals.hp,
          maxHp: hydrated.vitals.maxHp,
          armor: hydrated.combatStats.armor,
          overshield: c?.overshield ?? hydrated.vitals.overshield,
          burn: c?.burn ?? hydrated.vitals.burn,
          heat: c?.heat ?? hydrated.vitals.heat,
          heatcap: hydrated.vitals.heatcap,
          structure: c?.structure ?? hydrated.vitals.structure,
          maxStructure: hydrated.vitals.maxStructure,
          stress: c?.stress ?? hydrated.vitals.stress,
          maxStress: hydrated.vitals.maxStress,
          repairs: c?.repairs ?? hydrated.vitals.repairs,
          maxRepairs: hydrated.vitals.maxRepairs,
        }
        built.push({
          key: `pilot:${p.id}`,
          kind: 'pilot',
          id: p.id,
          label: `${p.callsign} · ${hydrated.mechName || p.mechName} (PV ${vitals.hp}/${vitals.maxHp} · ARM ${vitals.armor})`,
          actorName: p.callsign,
          vitals,
          speed: hydrated.combatStats.speed,
          conditions: [...(c?.conditions ?? hydrated.statuses)],
          cover: c?.cover ?? 'none',
          pilotRecord: p,
        })
      }

      for (const n of npcs) {
        const hydrated = hydrateNpcSheet(
          n.combatState?.tier ? { ...n.raw, tier: n.combatState.tier } : n.raw,
          catalog
        )
        const c = n.combatState
        const vitals: CombatVitalState = {
          hp: c?.hp ?? hydrated.vitals.hp,
          maxHp: hydrated.vitals.maxHp,
          armor: hydrated.combatStats.armor,
          overshield: c?.overshield ?? hydrated.vitals.overshield,
          burn: c?.burn ?? hydrated.vitals.burn,
          heat: c?.heat ?? hydrated.vitals.heat,
          heatcap: hydrated.vitals.heatcap,
          structure: c?.structure ?? hydrated.vitals.structure,
          maxStructure: hydrated.vitals.maxStructure,
          stress: c?.stress ?? hydrated.vitals.stress,
          maxStress: hydrated.vitals.maxStress,
          repairs: 0,
          maxRepairs: 0,
        }
        built.push({
          key: `npc:${n.id}`,
          kind: 'npc',
          id: n.id,
          label: `[NPC T${c?.tier ?? hydrated.tier}] ${n.name} (PV ${vitals.hp}/${vitals.maxHp} · ARM ${vitals.armor})`,
          actorName: n.name,
          vitals,
          speed: hydrated.combatStats.speed,
          conditions: [...(c?.conditions ?? hydrated.statuses)],
          cover: c?.cover ?? 'none',
          npcRecord: n,
        })
      }

      localTargets = built
      const nextKey = built.some((t) => t.key === selectedTargetKey)
        ? selectedTargetKey
        : built[0]?.key ?? ''
      selectedTargetKey = nextKey
      syncTargetConditionFlags(built.find((t) => t.key === nextKey) ?? null)
    } finally {
      loadingTargets = false
    }
  }

  async function confirmTakeDamage() {
    if (!damageDialog || !selectedTarget || !damageSimulation || applyingDamage) return
    applyingDamage = true
    try {
      const sim = damageSimulation
      const target = selectedTarget
      let nextConditions = [...target.conditions]
      if (sim.applyExposed) {
        nextConditions = addConditionLabel(nextConditions, 'Exposto')
      }

      if (target.kind === 'pilot' && target.pilotRecord) {
        const prev = target.pilotRecord.combatState
        const nextCombatState: StoredPilotCombatState = {
          hp: sim.next.hp,
          overshield: sim.next.overshield,
          burn: sim.next.burn,
          heat: sim.next.heat,
          structure: sim.next.structure,
          stress: sim.next.stress,
          repairs: prev?.repairs ?? target.vitals.repairs,
          corePowerReady: prev?.corePowerReady ?? true,
          cover: prev?.cover ?? target.cover,
          weaponStates: prev?.weaponStates ?? {},
          limitedUses: prev?.limitedUses ?? {},
          destroyedSystems: prev?.destroyedSystems ?? [],
          conditions: nextConditions,
          economy: prev?.economy ?? createFreshTurnEconomy(),
          brace: prev?.brace,
          pendingChecks: [...(prev?.pendingChecks ?? []), ...sim.pendingChecks],
          meltdown:
            prev?.meltdown ??
            (sim.meltdownTurns ? { turnsRemaining: sim.meltdownTurns, source: 'stress' } : null),
        }
        await savePilot({
          ...target.pilotRecord,
          updatedAt: Date.now(),
          combatState: nextCombatState,
        })
        notifyDbUpdated('pilot', target.id)
      } else if (target.kind === 'npc' && target.npcRecord) {
        const prev = target.npcRecord.combatState
        const nextCombatState: StoredNpcCombatState = {
          tier: prev?.tier ?? target.npcRecord.tier,
          hp: sim.next.hp,
          overshield: sim.next.overshield,
          burn: sim.next.burn,
          heat: sim.next.heat,
          structure: sim.next.structure,
          stress: sim.next.stress,
          cover: prev?.cover ?? target.cover,
          conditions: nextConditions,
          recharged: prev?.recharged ?? {},
          limitedUses: prev?.limitedUses ?? {},
          pendingChecks: [...(prev?.pendingChecks ?? []), ...sim.pendingChecks],
          meltdown:
            prev?.meltdown ??
            (sim.meltdownTurns ? { turnsRemaining: sim.meltdownTurns, source: 'stress' } : null),
        }
        await saveNpc({
          ...target.npcRecord,
          updatedAt: Date.now(),
          combatState: nextCombatState,
        })
        notifyDbUpdated('npc', target.id)
      }

      await syncClient.start()
      await syncClient.publishCombatDelta({
        sheetId: target.id,
        sheetType: target.kind,
        hp: sim.next.hp,
        maxHp: target.vitals.maxHp,
        heat: sim.next.heat,
        maxHeat: target.vitals.heatcap,
        structure: sim.next.structure,
        maxStructure: target.vitals.maxStructure,
        stress: sim.next.stress,
        maxStress: target.vitals.maxStress,
        overshield: sim.next.overshield,
        burn: sim.next.burn,
        conditions: nextConditions,
        updatedAt: Date.now(),
      })

      await syncTokenTrackerStats({
        sheetId: target.id,
        hp: sim.next.hp,
        maxHp: target.vitals.maxHp,
        overshield: sim.next.overshield,
        heat: sim.next.heat,
        maxHeat: target.vitals.heatcap,
        speed: target.speed,
        maxSpeed: target.speed,
        structure: sim.next.structure,
        maxStructure: target.vitals.maxStructure,
        stress: sim.next.stress,
        maxStress: target.vitals.maxStress,
        conditions: nextConditions,
        cover: target.cover,
        burn: sim.next.burn,
        source: 'sheet',
      })

      const linesLabel = damageDialog.payload.lines
        .map((l) => `${l.amount} ${localizeDamageType(l.type)}`)
        .join(' + ')
      const mods: string[] = []
      if (dmgAp) mods.push('AP')
      if (dmgParacausal) mods.push('Paracausal')
      if (dmgResistant && !dmgParacausal) mods.push('Resist.')
      if (sim.armorAbsorbed > 0) mods.push(`-${sim.armorAbsorbed} Armadura`)
      if (sim.overshieldAbsorbed > 0) mods.push(`-${sim.overshieldAbsorbed} BLI`)
      if (sim.structureLost > 0) mods.push(`-${sim.structureLost} Estrutura!`)
      if (sim.stressLost > 0) mods.push(`-${sim.stressLost} Estresse!`)
      if (sim.destroyed) mods.push('DESTRUÍDO!')
      const modStr = mods.length > 0 ? ` · ${mods.join(' · ')}` : ''

      await chat.sendMessage(
        createChatMessage({
          senderId: identity.id,
          senderName: target.actorName,
          senderRole: identity.role,
          category: 'damage',
          title: `Dano recebido (${target.actorName})`,
          detail: `${linesLabel}${modStr} · PV ${sim.next.hp}/${target.vitals.maxHp}${target.vitals.heatcap > 0 ? ` · CAL ${sim.next.heat}/${target.vitals.heatcap}` : ''}`,
          actorName: target.actorName,
        })
      )

      const pendingNote =
        sim.pendingChecks.length > 0
          ? ` (${sim.pendingChecks.length} teste(s) de Estrutura/Estresse pendente(s) na ficha)`
          : ''
      applyFeedback = {
        text: `Dano aplicado em ${target.actorName}: PV ${sim.next.hp}/${target.vitals.maxHp}${pendingNote}`,
        sheet: { kind: target.kind, id: target.id },
      }
      damageDialog = null
    } finally {
      applyingDamage = false
    }
  }

  let visibleMessages = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase()
    return messages.filter((m) => {
      if (!isChatMessageVisible(m, identity.id, identity.role)) return false
      if (filterCategory === 'rolls' && !['roll', 'attack', 'check', 'structure', 'heat'].includes(m.category)) {
        return false
      }
      if (filterCategory === 'damage' && m.category !== 'damage') return false
      if (filterCategory === 'chat' && m.category !== 'chat' && m.category !== 'system') return false
      if (filterCategory === 'whisper' && !m.whisperTo) return false
      if (q) {
        const hay = `${m.senderName} ${m.title} ${m.detail}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  })

  function scrollToBottom() {
    requestAnimationFrame(() => {
      if (feedEl) {
        feedEl.scrollTop = feedEl.scrollHeight
      }
    })
  }

  onMount(() => {
    let unsub: (() => void) | undefined

    const init = async () => {
      identity = await resolvePlayerIdentity()
      if (!embedded) {
        await applyResponsiveActionSize()
      }
      await chat.start()
      await chat.resetUnreadBadge()
      unsub = chat.subscribe({
        onHistory: (list) => {
          messages = list
          scrollToBottom()
        },
        onClear: () => {
          messages = []
        },
      })
    }

    void init()
    const onResize = () => {
      if (!embedded) void applyResponsiveActionSize()
    }
    window.addEventListener('resize', onResize)

    return () => {
      window.removeEventListener('resize', onResize)
      unsub?.()
    }
  })

  async function submitInput(raw?: string) {
    const text = (raw ?? draft).trim()
    if (!text) return
    inputError = ''

    const parsed = parseChatCommand(text)
    if (parsed.kind === 'error') {
      inputError = parsed.error
      return
    }

    if (parsed.kind === 'clear') {
      await chat.clearHistory()
      draft = ''
      return
    }

    if (parsed.kind === 'whisper_gm') {
      await chat.sendMessage(
        createChatMessage({
          senderId: identity.id,
          senderName: identity.name,
          senderRole: identity.role,
          category: 'whisper',
          title: 'Sussurro para GM',
          detail: parsed.text,
          whisperTo: 'GM',
        })
      )
      draft = ''
      return
    }

    if (parsed.kind === 'roll') {
      const vDice = extractVisualDiceFromDetail(parsed.message.detail)
      const rollMsg = createChatMessage({
        senderId: identity.id,
        senderName: identity.name,
        senderRole: identity.role,
        ...parsed.message,
      })
      draft = ''
      if (vDice.length > 0 && isDice3DEnabled()) {
        void emitDice3DRoll({
          actorName: identity.name,
          title: parsed.message.title,
          total: parsed.message.rollTotal,
          isCrit: parsed.message.isCrit,
          dice: vDice,
        })
        await delayDice3DChat()
      }
      await chat.sendMessage(rollMsg)
      return
    }

    await chat.sendMessage(
      createChatMessage({
        senderId: identity.id,
        senderName: identity.name,
        senderRole: identity.role,
        category: 'chat',
        title: '',
        detail: parsed.text,
      })
    )
    draft = ''
  }

  function categoryLabel(cat: TableChatCategory): string {
    switch (cat) {
      case 'roll': return ''
      case 'attack': return 'Ataque'
      case 'damage': return 'Dano'
      case 'check': return 'Teste'
      case 'structure': return 'Estrutura'
      case 'heat': return 'Calor'
      case 'whisper': return 'Sussurro'
      case 'system': return 'Sistema'
      default: return 'Chat'
    }
  }

  function formatTime(ts: number): string {
    try {
      return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    } catch {
      return ''
    }
  }

  async function handleSidebarRoll(payload: ManualRollPayload) {
    const damageData: ChatDamagePayload | undefined =
      payload.category === 'damage' && payload.damageType && payload.total > 0
        ? {
            lines: [{ amount: Math.max(0, Math.trunc(payload.total)), type: payload.damageType }],
            ap: false,
            paracausal: false,
          }
        : undefined

    const rollMsg = createChatMessage({
      senderId: identity.id,
      senderName: identity.name,
      senderRole: identity.role,
      category: payload.hidden ? 'whisper' : payload.category,
      title: payload.title,
      detail: payload.detail,
      rollTotal: payload.total,
      rollBreakdown: payload.detail,
      isCrit: payload.isCrit,
      whisperTo: payload.hidden ? 'GM' : undefined,
      damageData,
    })

    if (!payload.hidden && payload.visualDice.length > 0 && isDice3DEnabled()) {
      void emitDice3DRoll({
        actorName: identity.name,
        title: payload.title,
        total: payload.total,
        isCrit: payload.isCrit,
        dice: payload.visualDice,
      })
      await delayDice3DChat()
    }

    await chat.sendMessage(rollMsg)
  }
</script>

<div class="chat-shell" class:embedded>
  {#if !embedded}
    <header class="chat-header">
      <div class="brand">
        <span class="brand-title">LANCER</span>
        <span class="brand-role">{identity.role}</span>
      </div>
      <div class="header-actions">
        <button
          type="button"
          class="btn btn-primary btn-xs"
          onclick={() => (onNavigate ? onNavigate('hub') : void openOrShowSheetWindow({ view: 'hub' }))}
          title="Abrir Fichas e Modo Ativo"
        >
          Ficha
        </button>
        <button
          type="button"
          class="btn btn-xs"
          onclick={() => (onNavigate ? onNavigate('tracker') : void openOrShowSheetWindow({ view: 'tracker' }))}
          title="Abrir Combat Tracker"
        >
          Tracker
        </button>
        <button
          type="button"
          class="btn btn-xs"
          onclick={() => (onNavigate ? onNavigate('import') : void openAppModal({ view: 'import' }))}
          title="Importar Piloto, NPC ou Encontro"
        >
          Importar
        </button>
      </div>
    </header>
  {/if}

  <div class="chat-workspace">
    <DiceSidebar
      bind:this={diceSidebarRef}
      onPoolChange={(s) => (poolSummary = s)}
      onRoll={handleSidebarRoll}
    />

    <div class="chat-main">
      <div class="chat-filters">
        <div class="filter-tabs" role="tablist">
          <button
            type="button"
            class="tab-btn"
            class:active={filterCategory === 'all'}
            onclick={() => (filterCategory = 'all')}
          >
            Todas
          </button>
          <button
            type="button"
            class="tab-btn"
            class:active={filterCategory === 'rolls'}
            onclick={() => (filterCategory = 'rolls')}
          >
            Rolagens
          </button>
          <button
            type="button"
            class="tab-btn"
            class:active={filterCategory === 'damage'}
            onclick={() => (filterCategory = 'damage')}
          >
            Dano
          </button>
          <button
            type="button"
            class="tab-btn"
            class:active={filterCategory === 'chat'}
            onclick={() => (filterCategory = 'chat')}
          >
            Chat
          </button>
          <button
            type="button"
            class="tab-btn"
            class:active={filterCategory === 'whisper'}
            onclick={() => (filterCategory = 'whisper')}
          >
            GM
          </button>
        </div>
        <div class="search-row">
          <input
            type="search"
            class="input search-input"
            placeholder="Filtrar mensagens..."
            bind:value={searchQuery}
          />
          <button
            type="button"
            class="btn btn-xs clear-chat-btn"
            disabled={messages.length === 0}
            title="Limpar mensagens do chat"
            aria-label="Limpar mensagens do chat"
            onclick={() => void chat.clearHistory()}
          >
            Limpar
          </button>
        </div>
      </div>

        {#if applyFeedback}
          <div class="apply-feedback-bar">
            <span>{applyFeedback.text}</span>
            <div class="apply-feedback-actions">
              {#if applyFeedback.sheet && onOpenSheet}
                <button
                  type="button"
                  class="btn btn-xs btn-primary"
                  onclick={() => {
                    if (applyFeedback?.sheet) {
                      onOpenSheet(applyFeedback.sheet.kind, applyFeedback.sheet.id)
                    }
                  }}
                >
                  Abrir Ficha
                </button>
              {/if}
              <button type="button" class="btn btn-xs" onclick={() => (applyFeedback = null)}>×</button>
            </div>
          </div>
        {/if}

        <main class="chat-feed" bind:this={feedEl}>
        {#if visibleMessages.length === 0}
          <div class="empty-state">
            Nenhuma mensagem ainda. Selecione dados na barra à esquerda ou use <code>/r 1d20 +1acc</code>.
          </div>
        {:else}
          {#each visibleMessages as msg (msg.id)}
            {@const catLabel = categoryLabel(msg.category)}
            {@const dmgPayload = extractDamagePayload(msg)}
            <article class="msg-card cat-{msg.category}">
              <div class="msg-head">
                <span class="msg-sender">{msg.senderName}</span>
                <span class="msg-meta">
                  {#if catLabel}
                    <span>{catLabel}</span>
                  {/if}
                  <span>{formatTime(msg.timestamp)}</span>
                </span>
              </div>

              {#if msg.title}
                <div class="msg-title">
                  <span>{msg.title}</span>
                  {#if msg.isCrit}
                    <span class="crit-tag">CRÍTICO</span>
                  {/if}
                </div>
              {/if}

              <div class="msg-body">
                {#if msg.rollTotal !== undefined}
                  <div class="roll-row">
                    <span class="roll-total mono">{msg.rollTotal}</span>
                    <span class="roll-detail mono">{msg.detail}</span>
                  </div>
                {:else}
                  <p class="msg-text">{msg.detail}</p>
                {/if}
              </div>

              {#if dmgPayload}
                <div class="msg-actions">
                  <button
                    type="button"
                    class="btn btn-xs btn-primary take-dmg-btn"
                    onclick={() => void openTakeDamageDialog(msg)}
                  >
                    Sofrer Dano
                  </button>
                </div>
              {/if}
            </article>
          {/each}
        {/if}
      </main>

      <footer class="chat-footer">
        {#if poolSummary.hasDice}
          <div class="pool-action-bar">
            <div class="pool-info">
              {#if poolSummary.hidden}
                <span class="pool-hidden-tag mono">OCULTO</span>
              {/if}
              <span class="pool-formula mono">{poolSummary.label}</span>
            </div>
            <div class="pool-btns">
              <select
                class="pool-type-select"
                aria-label="Tipo de rolagem"
                title="Tipo de rolagem"
                bind:value={poolRollType}
              >
                <option value="roll">Rolagem</option>
                <option value="attack">Ataque</option>
                <option value="check">Teste</option>
                <optgroup label="Dano">
                  <option value="damage:Kinetic">Dano · Cinético</option>
                  <option value="damage:Energy">Dano · Energia</option>
                  <option value="damage:Explosive">Dano · Explosivo</option>
                  <option value="damage:Burn">Dano · Queimadura</option>
                  <option value="damage:Heat">Dano · Calor</option>
                </optgroup>
                <option value="structure">Estrutura</option>
                <option value="heat">Calor</option>
              </select>
              <button
                type="button"
                class="btn btn-xs"
                title="Limpar seleção"
                onclick={() => diceSidebarRef?.clearSelection()}
              >
                ×
              </button>
              <button
                type="button"
                class="btn btn-xs btn-primary"
                onclick={() => diceSidebarRef?.rollSelected(poolRollType)}
              >
                Rolar
              </button>
            </div>
          </div>
        {:else}
          <div class="quick-rolls">
            <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d20')}>1d20</button>
            <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d20 +1acc')}>+1P</button>
            <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d20 -1diff')}>-1D</button>
            <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 1d6')}>1d6</button>
            <button type="button" class="btn btn-xs mono" onclick={() => submitInput('/r 2d6')}>2d6</button>
          </div>
        {/if}

        {#if inputError}
          <div class="error-banner">{inputError}</div>
        {/if}

        <form
          class="composer"
          onsubmit={(e) => {
            e.preventDefault()
            void submitInput()
          }}
        >
          <input
            type="text"
            class="input composer-input"
            placeholder="Mensagem, /r 1d20+2 +1acc, /w gm..."
            bind:value={draft}
          />
          <button type="submit" class="btn btn-accent">Enviar</button>
        </form>
      </footer>
    </div>
  </div>

  {#if damageDialog}
    <div class="dmg-modal-backdrop" role="dialog" aria-modal="true" aria-label="Sofrer Dano">
      <div class="dmg-modal-card">
        <header class="dmg-modal-head">
          <div>
            <div class="dmg-modal-kicker mono">APLICAR NA MINHA FICHA</div>
            <div class="dmg-modal-title">{damageDialog.msg.title || 'Rolagem de Dano'}</div>
          </div>
          <button type="button" class="btn btn-xs" onclick={() => (damageDialog = null)}>×</button>
        </header>

        <div class="dmg-modal-body">
          <div class="dmg-chips">
            {#each damageDialog.payload.lines as line, idx (idx)}
              <span class="dmg-chip mono">{line.amount} {localizeDamageType(line.type)}</span>
            {/each}
          </div>

          {#if loadingTargets}
            <div class="dmg-empty">Carregando suas fichas locais...</div>
          {:else if localTargets.length === 0}
            <div class="dmg-empty">
              Nenhuma ficha local encontrada. Importe sua ficha na aba <strong>Importar</strong> para aplicar dano diretamente.
            </div>
          {:else}
            <label class="dmg-field">
              <span class="dmg-field-lbl">Ficha que sofre o dano</span>
              <select
                class="input"
                bind:value={selectedTargetKey}
                onchange={() => syncTargetConditionFlags(selectedTarget)}
              >
                {#each localTargets as t (t.key)}
                  <option value={t.key}>{t.label}</option>
                {/each}
              </select>
            </label>

            <div class="dmg-flags">
              <label class="dmg-chk">
                <input type="checkbox" bind:checked={dmgResistant} disabled={dmgParacausal} />
                <span>Resistente (½)</span>
              </label>
              <label class="dmg-chk">
                <input type="checkbox" bind:checked={dmgAp} />
                <span>AP (Ignora Armadura)</span>
              </label>
              <label class="dmg-chk">
                <input type="checkbox" bind:checked={dmgParacausal} />
                <span>Paracausal</span>
              </label>
              <label class="dmg-chk">
                <input type="checkbox" bind:checked={dmgExposed} />
                <span>Exposto (2×)</span>
              </label>
              <label class="dmg-chk">
                <input type="checkbox" bind:checked={dmgShredded} />
                <span>Retalhado</span>
              </label>
            </div>

            {#if selectedTarget && damageSimulation}
              <div class="dmg-sim-box mono">
                <div>
                  PV: <strong>{selectedTarget.vitals.hp} → {damageSimulation.next.hp}</strong> / {selectedTarget.vitals.maxHp}
                  {#if damageSimulation.armorAbsorbed > 0} · Armadura -{damageSimulation.armorAbsorbed}{/if}
                  {#if damageSimulation.overshieldAbsorbed > 0} · BLI -{damageSimulation.overshieldAbsorbed}{/if}
                </div>
                {#if damageSimulation.heatAdded > 0 || damageSimulation.burnAdded > 0}
                  <div>
                    {#if damageSimulation.heatAdded > 0}
                      CAL: <strong>{selectedTarget.vitals.heat} → {damageSimulation.next.heat}</strong>/{selectedTarget.vitals.heatcap}
                    {/if}
                    {#if damageSimulation.burnAdded > 0}
                      {damageSimulation.heatAdded > 0 ? ' · ' : ''}QMD: <strong>+{damageSimulation.burnAdded}</strong> ({damageSimulation.next.burn})
                    {/if}
                  </div>
                {/if}
                {#if damageSimulation.structureLost > 0 || damageSimulation.stressLost > 0 || damageSimulation.destroyed || damageSimulation.applyExposed}
                  <div class="dmg-sim-warn">
                    {#if damageSimulation.structureLost > 0}ESTRUTURA -{damageSimulation.structureLost} (Teste Pendente){/if}
                    {#if damageSimulation.stressLost > 0}{damageSimulation.structureLost > 0 ? ' · ' : ''}ESTRESSE -{damageSimulation.stressLost} (Teste Pendente){/if}
                    {#if damageSimulation.applyExposed} · EXPOSTO{/if}
                    {#if damageSimulation.destroyed} · DESTRUÍDO!{/if}
                  </div>
                {/if}
              </div>
            {/if}
          {/if}
        </div>

        <footer class="dmg-modal-footer">
          <button type="button" class="btn btn-xs" onclick={() => (damageDialog = null)}>Cancelar</button>
          <button
            type="button"
            class="btn btn-xs btn-primary"
            disabled={!selectedTarget || !damageSimulation || applyingDamage}
            onclick={() => void confirmTakeDamage()}
          >
            {applyingDamage ? 'Aplicando...' : 'Confirmar Dano'}
          </button>
        </footer>
      </div>
    </div>
  {/if}

  {#if !embedded && !OBR.isAvailable}
    <Dice3DOverlay />
  {/if}
</div>

<style>
  .chat-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100%;
    background: var(--bg);
    color: var(--stark);
    overflow: hidden;
  }

  .chat-shell.embedded {
    height: 100%;
  }

  .chat-workspace {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
  }

  .chat-main {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
  }

  .pool-action-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px;
    background: var(--panel);
    border: 1px solid var(--secondary);
  }

  .pool-info {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .pool-hidden-tag {
    padding: 1px 4px;
    background: var(--bg);
    border: 1px solid var(--warning);
    color: var(--warning);
    font-size: 9px;
    font-weight: 800;
  }

  .pool-formula {
    font-size: 12px;
    font-weight: 800;
    color: var(--stark);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pool-btns {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .pool-type-select {
    height: 24px;
    max-width: 132px;
    padding: 0 5px;
    background: var(--bg);
    color: var(--stark);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    font-family: inherit;
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    cursor: pointer;
  }

  .pool-type-select:focus {
    outline: 1px solid var(--secondary);
    border-color: var(--secondary);
  }

  .pool-type-select option,
  .pool-type-select optgroup {
    background: var(--surface);
    color: var(--stark);
    text-transform: none;
  }

  .chat-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    flex-shrink: 0;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .brand-title {
    font-weight: 800;
    letter-spacing: 0.1em;
    font-size: 13px;
    color: var(--stark);
  }

  .brand-role {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border: 1px solid var(--panel-border);
    color: var(--accent);
    text-transform: uppercase;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .chat-filters {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px 10px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    flex-shrink: 0;
  }

  .filter-tabs {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tab-btn {
    padding: 3px 7px;
    font-size: 11px;
    font-weight: 600;
    background: transparent;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .tab-btn.active {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--stark);
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .search-input {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 12px;
    padding: 4px 8px;
  }

  .clear-chat-btn {
    flex-shrink: 0;
    height: 26px;
    color: var(--subtle);
  }

  .clear-chat-btn:hover:not(:disabled) {
    color: var(--error);
    border-color: var(--error);
  }

  .chat-feed {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .empty-state {
    margin: auto 0;
    text-align: center;
    color: var(--subtle);
    font-size: 12px;
    padding: 16px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
  }

  .empty-state code {
    color: var(--text);
    font-family: var(--font-mono);
  }

  .msg-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--panel-border);
    padding: 7px 9px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .msg-card.cat-roll { border-left-color: var(--secondary); }
  .msg-card.cat-attack { border-left-color: var(--accent); }
  .msg-card.cat-damage { border-left-color: var(--error); }
  .msg-card.cat-check { border-left-color: var(--secondary); }
  .msg-card.cat-structure { border-left-color: var(--warning); }
  .msg-card.cat-heat { border-left-color: var(--warning); }
  .msg-card.cat-whisper { border-left-color: var(--info); }

  .msg-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 11px;
  }

  .msg-sender {
    font-weight: 700;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .msg-meta {
    display: flex;
    gap: 6px;
    color: var(--subtle);
    font-size: 10px;
    text-transform: uppercase;
    flex-shrink: 0;
  }

  .msg-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 12px;
    font-weight: 700;
    color: var(--stark);
  }

  .crit-tag {
    font-size: 10px;
    font-weight: 800;
    color: var(--warning);
    border: 1px solid var(--warning);
    padding: 0 4px;
  }

  .roll-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .roll-total {
    font-size: 18px;
    font-weight: 800;
    color: var(--stark);
    min-width: 28px;
  }

  .roll-detail {
    font-size: 11px;
    color: var(--subtle);
    word-break: break-word;
  }

  .msg-text {
    margin: 0;
    font-size: 12px;
    color: var(--stark);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .chat-footer {
    border-top: 1px solid var(--panel-border);
    background: var(--surface);
    padding: 6px 10px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .quick-rolls {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .error-banner {
    font-size: 11px;
    color: var(--error);
    border: 1px solid var(--error);
    padding: 3px 6px;
    background: var(--bg);
  }

  .composer {
    display: flex;
    gap: 6px;
  }

  .composer-input {
    flex: 1 1 auto;
    font-size: 12px;
  }

  .apply-feedback-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: var(--panel);
    border-bottom: 1px solid var(--accent);
    font-size: 11px;
    color: var(--stark);
    flex-shrink: 0;
  }

  .apply-feedback-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .msg-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 3px;
    padding-top: 4px;
    border-top: 1px solid var(--panel-border);
  }

  .take-dmg-btn {
    letter-spacing: 0.06em;
  }

  .dmg-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 110;
    background: rgba(17, 21, 28, 0.8);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
  }

  .dmg-modal-card {
    width: 100%;
    max-width: 400px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-top: 3px solid var(--primary);
    display: flex;
    flex-direction: column;
  }

  .dmg-modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
  }

  .dmg-modal-kicker {
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: var(--accent);
  }

  .dmg-modal-title {
    font-size: 13px;
    font-weight: 800;
    color: var(--stark);
  }

  .dmg-modal-body {
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .dmg-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .dmg-chip {
    padding: 2px 7px;
    background: var(--bg);
    border: 1px solid var(--error);
    color: var(--stark);
    font-size: 11px;
    font-weight: 800;
  }

  .dmg-empty {
    font-size: 12px;
    color: var(--subtle);
    padding: 10px;
    border: 1px solid var(--panel-border);
    background: var(--bg);
  }

  .dmg-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .dmg-field-lbl {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text);
  }

  .dmg-flags {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
  }

  .dmg-chk {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: var(--text);
    cursor: pointer;
  }

  .dmg-chk input {
    accent-color: var(--primary);
    margin: 0;
  }

  .dmg-sim-box {
    padding: 7px 9px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    border-left: 3px solid var(--error);
    font-size: 11px;
    color: var(--stark);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .dmg-sim-warn {
    color: var(--warning);
    font-weight: 800;
  }

  .dmg-modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    padding: 8px 10px;
    background: var(--panel);
    border-top: 1px solid var(--panel-border);
  }
</style>
