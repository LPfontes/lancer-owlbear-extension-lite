<script lang="ts">
  import { onMount } from 'svelte'
  import {
    activateBrace,
    activateOverchargeInEconomy,
    addConditionLabel,
    advanceBraceOnEndTurn,
    applyBootUpConditions,
    applyBraceInEconomy,
    applyDisengageConditions,
    applyEjectConditions,
    applyHeatWithRules,
    applyPrepareInEconomy,
    applyShutDownConditions,
    applyStabilizeEffects,
    canFireWeaponWithTags,
    canTakeEconomyAction,
    clearBraceInEconomy,
    consumeBraceResistance,
    createFreshTurnEconomy,
    createIdleBraceState,
    createTurnEconomyForNextTurn,
    dropHiddenCondition,
    evaluateStatusEffects,
    hydratePilotSheet,
    inspectWeaponTags,
    isProtocolWindowOpen,
    normalizeTurnEconomy,
    OVERCHARGE_COSTS,
    releasePrepareInEconomy,
    resolveBurnEndTurn,
    rollDamageExpression,
    rollDamageWithOverkill,
    rollLancerD20,
    rollStressCheck,
    rollStructureCheck,
    spendEconomyAction,
    type ActivePilotSheet,
    type ActiveWeaponView,
    type BraceState,
    type CombatActionKey,
    type CombatVitalState,
    type DamageResolutionResult,
    type DestroyableTargetOption,
    type ExtendedTurnEconomy,
    type PendingCheck,
    type PendingCheckKind,
    type PendingResolutionEffect,
    type ReactorMeltdownState,
    type StabilizePrimaryChoice,
    type StabilizeSecondaryChoice,
  } from '@lancer-lite/engine'
  import {
    syncTokenTrackerStats,
    type TableSyncClient,
  } from '@lancer-lite/obr'
  import { resolveLcpForSheet } from '../../lib/lcp/lcpClient.ts'
  import {
    getPilot,
    savePilot,
    type CoverLevel,
    type StoredPilotCombatState,
    type StoredPilotRecord,
  } from '../../lib/storage/localDb.ts'
  import { publishCombatChatRoll } from '../../lib/obr/runtime.ts'
  import {
    buildD20VisualDice,
    buildDamageVisualDice,
    type VisualDieSpec,
  } from '../../lib/dice3d/dice3dStore.ts'
  import MechStatsHud from '../hud/MechStatsHud.svelte'
  import StatusConditionsGrid from '../hud/StatusConditionsGrid.svelte'
  import PendingCheckBanner from '../hud/PendingCheckBanner.svelte'
  import StabilizePicker from '../hud/StabilizePicker.svelte'
  import WeaponActionConfirmDialog from './WeaponActionConfirmDialog.svelte'
  import WeaponAttackDialog from './WeaponAttackDialog.svelte'
  import WeaponDamageDialog from './WeaponDamageDialog.svelte'
  import InvadeConfirmDialog from './InvadeConfirmDialog.svelte'
  import FullTechConfirmDialog from './FullTechConfirmDialog.svelte'

  interface Props {
    sheetId: string
    readOnly?: boolean
    syncClient: TableSyncClient
    onBack: () => void
    onOpenChat: () => void
  }

  let { sheetId, readOnly = false, syncClient, onBack, onOpenChat }: Props = $props()

  let loading = $state(true)
  let loadError = $state('')
  let storedRecord = $state.raw<StoredPilotRecord | null>(null)
  let pilot = $state<ActivePilotSheet | null>(null)
  let activeTab = $state<'actions' | 'weapons' | 'systems' | 'talents' | 'conditions' | 'checks'>('actions')
  let accDiff = $state(0)
  let statusNotice = $state('')
  let stabilizePickerOpen = $state(false)
  let burnPromptOpen = $state(false)
  let actionConfirmModal = $state<{
    mode: 'skirmish' | 'barrage'
    presetFlatIndex: number | null
  } | null>(null)
  let rolledWeaponsInModal = $state<string[]>([])
  let invadeConfirmOpen = $state(false)
  let fullTechConfirmOpen = $state(false)
  let rolledTechKeys = $state<string[]>([])
  let attackDialogState = $state<{
    weapon: ActiveWeaponView
    flatIndex: number
    trackTechKey?: string
  } | null>(null)
  let damageDialogState = $state<{
    weapon: ActiveWeaponView
    flatIndex: number
    initialCrit: boolean
  } | null>(null)
  let quickSlotUsed = $state<[boolean, boolean]>([false, false])

  function syncQuickSlotsFromEconomy() {
    const normalized = normalizeTurnEconomy(combat.economy)
    quickSlotUsed = [normalized.quickSlots[0], normalized.quickSlots[1]]
  }

  function syncEconomy(next: Required<ExtendedTurnEconomy>) {
    combat.economy = next
    quickSlotUsed = [next.quickSlots[0], next.quickSlots[1]]
  }

  let combat = $state<StoredPilotCombatState>({
    hp: 10,
    overshield: 0,
    burn: 0,
    heat: 0,
    structure: 4,
    stress: 4,
    repairs: 4,
    corePowerReady: true,
    cover: 'none',
    weaponStates: {},
    destroyedSystems: [],
    conditions: [],
    economy: normalizeTurnEconomy(createFreshTurnEconomy()),
    brace: createIdleBraceState(),
    pendingChecks: [],
    meltdown: null,
  })

  function weaponKey(w: ActiveWeaponView, fallbackIdx = 0): string {
    return w.instanceKey || `${w.mountIndex ?? 0}_${w.id}_${fallbackIdx}`
  }

  function isWeaponLoaded(w: ActiveWeaponView, idx = 0): boolean {
    const st = combat.weaponStates?.[weaponKey(w, idx)]
    return st?.loaded !== undefined ? st.loaded : w.loaded
  }

  function isWeaponDestroyed(w: ActiveWeaponView, idx = 0): boolean {
    const st = combat.weaponStates?.[weaponKey(w, idx)]
    return st?.destroyed !== undefined ? st.destroyed : w.destroyed
  }

  function formatMountTitle(mount: string): string {
    const key = mount.trim().toLowerCase()
    const map: Record<string, string> = {
      main: 'Suporte Principal',
      flex: 'Suporte Flexível',
      heavy: 'Suporte Pesado',
      'main/aux': 'Suporte Principal / Aux',
      'aux/aux': 'Suporte Aux / Aux',
      aux: 'Suporte Auxiliar',
      auxiliary: 'Suporte Auxiliar',
      integrated: 'Suporte Integrado',
      superheavy: 'Suporte Superpesado',
      mount: 'Suporte de Arma',
    }
    return map[key] ?? `Suporte ${mount}`
  }

  interface WeaponMountGroup {
    mountIndex: number
    mountRaw: string
    mountTitle: string
    weapons: Array<{ weapon: ActiveWeaponView; flatIndex: number }>
  }

  let weaponMounts = $derived.by<WeaponMountGroup[]>(() => {
    if (!pilot) return []
    const groups = new Map<number, WeaponMountGroup>()
    pilot.weapons.forEach((w, flatIndex) => {
      const mIdx = w.mountIndex ?? flatIndex
      let grp = groups.get(mIdx)
      if (!grp) {
        grp = {
          mountIndex: mIdx,
          mountRaw: w.mount,
          mountTitle: formatMountTitle(w.mount),
          weapons: [],
        }
        groups.set(mIdx, grp)
      }
      grp.weapons.push({ weapon: w, flatIndex })
    })
    return [...groups.values()]
  })

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let lastSavedHash = ''

  function formatRange(range: Array<{ type: string; val: number }>): string {
    return range.map((r) => `${r.type} ${r.val}`).join(', ')
  }

  function formatDamage(damage: Array<{ type: string; val: string }>): string {
    return damage.map((d) => `${d.val} ${d.type}`).join(' + ')
  }

  async function flushSave() {
    if (readOnly || !storedRecord || !pilot) return
    const hash = JSON.stringify(combat)
    if (hash === lastSavedHash) return
    lastSavedHash = hash

    const updated: StoredPilotRecord = {
      ...storedRecord,
      updatedAt: Date.now(),
      combatState: JSON.parse(hash) as StoredPilotCombatState,
    }
    storedRecord = updated
    await savePilot(updated)

    await syncClient.publishCombatDelta({
      sheetId: pilot.id,
      sheetType: 'pilot',
      hp: combat.hp,
      maxHp: pilot.vitals.maxHp,
      heat: combat.heat,
      maxHeat: pilot.vitals.heatcap,
      structure: combat.structure,
      maxStructure: pilot.vitals.maxStructure,
      stress: combat.stress,
      maxStress: pilot.vitals.maxStress,
      overshield: combat.overshield,
      burn: combat.burn,
      conditions: [...combat.conditions],
      updatedAt: Date.now(),
    })

    await syncTokenTrackerStats({
      sheetId: pilot.id,
      hp: combat.hp,
      maxHp: pilot.vitals.maxHp,
      overshield: combat.overshield,
      heat: combat.heat,
      maxHeat: pilot.vitals.heatcap,
      speed: pilot.combatStats.speed,
      maxSpeed: pilot.combatStats.speed,
      structure: combat.structure,
      maxStructure: pilot.vitals.maxStructure,
      stress: combat.stress,
      maxStress: pilot.vitals.maxStress,
      conditions: [...combat.conditions],
      cover: combat.cover ?? 'none',
      burn: combat.burn,
      source: 'sheet',
    })
  }

  function scheduleSave() {
    if (readOnly) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void flushSave(), 600)
  }

  onMount(() => {
    void (async () => {
      loading = true
      loadError = ''
      try {
        const local = await getPilot(sheetId)
        const remote = syncClient.getState().sheets[sheetId]
        const raw = local?.raw ?? remote?.data
        if (!raw) {
          loadError = 'Ficha do piloto não encontrada localmente nem sincronizada na sala.'
          return
        }

        const { catalog } = await resolveLcpForSheet(raw, 'pilot')
        const hydrated = hydratePilotSheet(raw, catalog)
        pilot = hydrated
        storedRecord = local ?? null

        if (local?.combatState) {
          const parsed = JSON.parse(JSON.stringify(local.combatState)) as StoredPilotCombatState
          combat = {
            ...parsed,
            cover: parsed.cover ?? 'none',
            weaponStates: parsed.weaponStates ?? {},
            destroyedSystems: parsed.destroyedSystems ?? [],
            economy: normalizeTurnEconomy(parsed.economy),
            brace: parsed.brace ?? createIdleBraceState(),
            pendingChecks: parsed.pendingChecks ?? [],
            meltdown: parsed.meltdown ?? null,
          }
        } else {
          combat = {
            hp: hydrated.vitals.hp,
            overshield: hydrated.vitals.overshield,
            burn: hydrated.vitals.burn,
            heat: hydrated.vitals.heat,
            structure: hydrated.vitals.structure,
            stress: hydrated.vitals.stress,
            repairs: hydrated.vitals.repairs,
            corePowerReady: hydrated.corePowerReady,
            cover: 'none',
            weaponStates: {},
            destroyedSystems: [],
            conditions: [...hydrated.statuses],
            economy: normalizeTurnEconomy(createFreshTurnEconomy(hydrated.economy.overchargeStep)),
            brace: createIdleBraceState(),
            pendingChecks: [],
            meltdown: null,
          }
        }
        lastSavedHash = JSON.stringify(combat)
        syncQuickSlotsFromEconomy()
      } catch (err) {
        loadError = err instanceof Error ? err.message : 'Erro ao carregar piloto.'
      } finally {
        loading = false
      }
    })()

    return () => {
      if (saveTimer) clearTimeout(saveTimer)
      void flushSave()
    }
  })

  function currentPilotVitals(): CombatVitalState {
    return {
      hp: combat.hp,
      maxHp: pilot?.vitals.maxHp ?? combat.hp,
      armor: pilot?.combatStats.armor ?? 0,
      overshield: combat.overshield,
      burn: combat.burn,
      heat: combat.heat,
      heatcap: pilot?.vitals.heatcap ?? 0,
      structure: combat.structure,
      maxStructure: pilot?.vitals.maxStructure ?? 4,
      stress: combat.stress,
      maxStress: pilot?.vitals.maxStress ?? 4,
      repairs: combat.repairs,
      maxRepairs: pilot?.vitals.maxRepairs ?? 4,
    }
  }

  function applyVitalResult(res: DamageResolutionResult) {
    combat.hp = res.next.hp
    combat.overshield = res.next.overshield
    combat.burn = res.next.burn
    combat.heat = res.next.heat
    combat.structure = res.next.structure
    combat.stress = res.next.stress
    if (res.pendingChecks.length > 0) {
      combat.pendingChecks = [...(combat.pendingChecks ?? []), ...res.pendingChecks]
    }
    if (res.applyExposed) {
      combat.conditions = addConditionLabel(combat.conditions, 'Exposto')
    }
    if (res.meltdownTurns && !combat.meltdown) {
      combat.meltdown = { turnsRemaining: res.meltdownTurns, source: 'stress' }
    }
  }

  function handleHudStatChange(field: string, value: number) {
    if (readOnly) return
    if (field === 'hp') combat.hp = value
    else if (field === 'overshield') combat.overshield = value
    else if (field === 'burn') combat.burn = value
    else if (field === 'heat') combat.heat = value
    else if (field === 'structure') {
      const lost = Math.max(0, combat.structure - value)
      combat.structure = value
      if (lost > 0 && (pilot?.vitals.maxStructure ?? 4) > 1) {
        const added: PendingCheck[] = Array.from({ length: lost }, () => ({
          id: crypto.randomUUID(),
          kind: 'structure' as const,
        }))
        combat.pendingChecks = [...(combat.pendingChecks ?? []), ...added]
      }
    } else if (field === 'stress') {
      const lost = Math.max(0, combat.stress - value)
      combat.stress = value
      if (lost > 0 && (pilot?.vitals.maxStress ?? 4) > 1) {
        const added: PendingCheck[] = Array.from({ length: lost }, () => ({
          id: crypto.randomUUID(),
          kind: 'stress' as const,
        }))
        combat.pendingChecks = [...(combat.pendingChecks ?? []), ...added]
      }
      if (value === 0 && !combat.meltdown) {
        combat.meltdown = { turnsRemaining: 1, source: 'stress' }
      }
    } else if (field === 'repairs') combat.repairs = value
    scheduleSave()
  }

  function handleCoverChange(nextCover: CoverLevel) {
    if (readOnly) return
    combat.cover = nextCover
    scheduleSave()
  }

  async function handleApplyDamage(next: CombatVitalState, summary: string, result?: DamageResolutionResult) {
    if (readOnly || !pilot) return
    if (result) {
      applyVitalResult(result)
    } else {
      combat.hp = next.hp
      combat.overshield = next.overshield
      combat.burn = next.burn
      combat.heat = next.heat
      combat.structure = next.structure
      combat.stress = next.stress
    }
    if (combat.brace?.resistanceActive) {
      combat.brace = consumeBraceResistance(combat.brace)
    }
    scheduleSave()
    statusNotice = `Dano aplicado: ${summary}`
    await publishCombatChatRoll({
      category: 'damage',
      title: `Dano recebido (${pilot.mechName})`,
      detail: `${summary} · PV ${combat.hp}/${pilot.vitals.maxHp} · CAL ${combat.heat}/${pilot.vitals.heatcap}`,
      actorName: pilot.callsign,
    })
  }

  function toggleFullAction() {
    if (readOnly) return
    const current = normalizeTurnEconomy(combat.economy)
    const canUseFull = !current.fullUsed && current.quickRemaining >= 2
    syncEconomy({
      ...current,
      fullUsed: canUseFull,
      quickRemaining: canUseFull ? 0 : 2,
      quickSlots: canUseFull ? [true, true] : [false, false],
      protocolUsed: canUseFull ? true : current.protocolUsed,
    })
    scheduleSave()
  }

  function toggleQuickSlot(slot: 1 | 2) {
    if (readOnly) return
    const current = normalizeTurnEconomy(combat.economy)
    const idx = slot - 1
    const nextSlots: [boolean, boolean] = [quickSlotUsed[0], quickSlotUsed[1]]
    nextSlots[idx] = !nextSlots[idx]
    const remaining = (nextSlots[0] ? 0 : 1) + (nextSlots[1] ? 0 : 1)
    syncEconomy({
      ...current,
      quickSlots: nextSlots,
      quickRemaining: remaining,
      fullUsed: remaining === 0,
      protocolUsed: nextSlots[0] || nextSlots[1] ? true : current.protocolUsed,
    })
    scheduleSave()
  }

  function formatD20Detail(res: ReturnType<typeof rollLancerD20>): string {
    return res.accDiffDice.length > 0
      ? `d20(${res.rawD20}) ${res.netAccDiff > 0 ? '+' : '-'} d6[${res.accDiffDice.join(',')}] (${res.formula})`
      : `d20(${res.rawD20}) (${res.formula})`
  }

  let statusEval = $derived(evaluateStatusEffects(combat.conditions, combat.brace))
  let evasionInfo = $derived(
    pilot ? statusEval.effectiveEvasion(pilot.combatStats.evasion) : { value: 0, capped: false }
  )
  let protocolOpen = $derived(isProtocolWindowOpen(combat.economy))
  let hasUnloadedWeapons = $derived(
    pilot ? pilot.weapons.some((w, idx) => !isWeaponLoaded(w, idx)) : false
  )
  let boostUsedThisTurn = $derived(
    (combat.economy.usedActionsThisTurn ?? []).includes('act_boost')
  )
  let destroyableTargets = $derived.by<DestroyableTargetOption[]>(() => {
    if (!pilot) return []
    const options: DestroyableTargetOption[] = []
    for (const grp of weaponMounts) {
      const liveWeapons = grp.weapons.filter(
        ({ weapon, flatIndex }) => !isWeaponDestroyed(weapon, flatIndex)
      )
      if (liveWeapons.length > 0) {
        options.push({
          id: `mount_${grp.mountIndex}`,
          kind: 'mount',
          label: `${grp.mountTitle}: ${liveWeapons.map((x) => x.weapon.name).join(', ')}`,
          weaponKeys: liveWeapons.map((x) => weaponKey(x.weapon, x.flatIndex)),
        })
      }
    }
    pilot.systems.forEach((sys, idx) => {
      const sysKey = `${sys.id}_${idx}`
      if (!(combat.destroyedSystems ?? []).includes(sysKey)) {
        options.push({
          id: `sys_${sysKey}`,
          kind: 'system',
          label: sys.name,
          systemId: sysKey,
        })
      }
    })
    return options
  })

  function checkActionGate(
    actionId: string,
    actionKey: CombatActionKey,
    activation: 'quick' | 'full' | 'protocol' | 'reaction' | 'overcharge' | 'free'
  ): { allowed: boolean; reason?: string } {
    if (readOnly) return { allowed: false, reason: 'Modo somente leitura' }
    const statusGate = statusEval.canPerform(actionKey)
    if (!statusGate.allowed) return statusGate
    const ecoGate = canTakeEconomyAction(combat.economy, actionId, activation)
    if (!ecoGate.allowed) return ecoGate
    return { allowed: true }
  }

  function applyStatKeyFromLabel(label: string): 'hull' | 'agi' | 'sys' | 'eng' | null {
    const norm = label.trim().toLowerCase()
    if (norm.includes('casco') || norm === 'hull') return 'hull'
    if (norm.includes('agil') || norm === 'agi') return 'agi'
    if (norm.includes('sist') || norm === 'sys') return 'sys'
    if (norm.includes('eng')) return 'eng'
    return null
  }

  async function rollStatCheck(label: string, mod: number) {
    const statKey = applyStatKeyFromLabel(label)
    if (statKey && statusEval.autoFailsStat(statKey)) {
      const msg = `${label}: FALHA AUTOMÁTICA (Atordoado)`
      statusNotice = msg
      await publishCombatChatRoll({
        category: 'check',
        title: `Teste de ${label}`,
        detail: 'Falha automática devido ao estado Atordoado/Desligado.',
        actorName: pilot?.callsign ?? 'Piloto',
      })
      return
    }
    const auto = statusEval.autoDifficulty('check')
    const net = accDiff - auto.difficulty
    const res = rollLancerD20({
      modifier: mod,
      accuracy: net > 0 ? net : 0,
      difficulty: net < 0 ? Math.abs(net) : 0,
    })
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const detail = `${formatD20Detail(res)}${autoNote}`
    await publishCombatChatRoll({
      category: 'check',
      title: `Teste de ${label}`,
      detail,
      rollTotal: res.total,
      rollBreakdown: detail,
      isCrit: res.isCrit,
      actorName: pilot?.callsign ?? 'Piloto',
      visualDice: buildD20VisualDice(res, 'check'),
    })
    statusNotice = `${label}: ${res.total}${autoNote}`
  }

  function weaponAttackKind(w: ActiveWeaponView): 'melee' | 'ranged' {
    if (/melee|corpo/i.test(w.weaponType)) return 'melee'
    if (w.range.length > 0 && w.range.every((r) => /threat|amea/i.test(r.type))) return 'melee'
    return 'ranged'
  }

  function getWeaponActionState(w: ActiveWeaponView, flatIndex: number, mode: 'skirmish' | 'barrage') {
    if (readOnly) return { allowed: false, reason: 'Modo somente leitura' }
    const tagInfo = inspectWeaponTags(w.tags, w.size)
    const loaded = isWeaponLoaded(w, flatIndex)
    const destroyed = isWeaponDestroyed(w, flatIndex)
    const tagCheck = canFireWeaponWithTags(tagInfo, {
      loaded,
      destroyed,
      mode,
      economy: combat.economy,
    })
    if (!tagCheck.allowed) return tagCheck
    return checkActionGate(
      mode === 'barrage' ? 'act_barrage' : 'act_skirmish',
      mode === 'barrage' ? 'barrage' : 'skirmish',
      mode === 'barrage' ? 'full' : 'quick'
    )
  }

  function openWeaponActionModal(
    w: ActiveWeaponView,
    flatIndex: number,
    mode: 'skirmish' | 'barrage'
  ) {
    if (!pilot) return
    const gate = getWeaponActionState(w, flatIndex, mode)
    if (!gate.allowed) {
      statusNotice = gate.reason ?? 'Ação indisponível.'
      return
    }
    rolledWeaponsInModal = []
    actionConfirmModal = { mode, presetFlatIndex: flatIndex }
  }

  function openWeaponDamageModal(
    w: ActiveWeaponView,
    flatIndex: number,
    initialCrit = false
  ) {
    if (!pilot || isWeaponDestroyed(w, flatIndex)) return
    damageDialogState = { weapon: w, flatIndex, initialCrit }
  }

  async function handleConfirmWeaponAction(payload: {
    mode: 'skirmish' | 'barrage'
    selectedWeapons: Array<{ weapon: ActiveWeaponView; flatIndex: number }>
  }) {
    if (!pilot || readOnly) return
    const actionId = payload.mode === 'barrage' ? 'act_barrage' : 'act_skirmish'
    const actionKey = payload.mode === 'barrage' ? 'barrage' : 'skirmish'
    const activation = payload.mode === 'barrage' ? 'full' : 'quick'
    const gate = checkActionGate(actionId, actionKey, activation)
    if (!gate.allowed) {
      statusNotice = gate.reason ?? 'Ação indisponível.'
      actionConfirmModal = null
      return
    }

    syncEconomy(spendEconomyAction(combat.economy, actionId, activation))

    let totalHeatSelf = 0
    const nextWeaponStates = { ...(combat.weaponStates ?? {}) }
    let unloadedAny = false

    for (const { weapon: w, flatIndex } of payload.selectedWeapons) {
      const tagInfo = inspectWeaponTags(w.tags, w.size)
      if (tagInfo.loading) {
        const k = weaponKey(w, flatIndex)
        nextWeaponStates[k] = { ...(nextWeaponStates[k] ?? {}), loaded: false }
        unloadedAny = true
      }
      if (tagInfo.heatSelf > 0) {
        totalHeatSelf += tagInfo.heatSelf
      }
    }

    if (unloadedAny) {
      combat.weaponStates = nextWeaponStates
    }
    if (totalHeatSelf > 0) {
      const heatRes = applyHeatWithRules(currentPilotVitals(), totalHeatSelf)
      applyVitalResult(heatRes)
    }

    combat.conditions = dropHiddenCondition(combat.conditions).next
    actionConfirmModal = null
    rolledWeaponsInModal = []
    scheduleSave()

    const actionLabel = payload.mode === 'barrage' ? 'Barragem' : 'Alvejar'
    const weaponNames = payload.selectedWeapons.map((x) => x.weapon.name).join(' + ')
    await sendActionToChat(
      actionLabel,
      `${actionLabel} concluído com: ${weaponNames}${totalHeatSelf > 0 ? ` (+${totalHeatSelf} Calor Próprio)` : ''}.`,
      'attack'
    )
    statusNotice = `${actionLabel} concluído (${weaponNames})${totalHeatSelf > 0 ? ` · +${totalHeatSelf} Calor` : ''}.`
  }

  async function handleAttackRollPublished(payload: {
    category: 'attack'
    title: string
    detail: string
    rollTotal: number
    rollBreakdown: string
    isCrit: boolean
    actorName: string
    visualDice?: VisualDieSpec[]
  }) {
    if (attackDialogState) {
      if (attackDialogState.trackTechKey) {
        if (!rolledTechKeys.includes(attackDialogState.trackTechKey)) {
          rolledTechKeys = [...rolledTechKeys, attackDialogState.trackTechKey]
        }
      } else {
        const k = weaponKey(attackDialogState.weapon, attackDialogState.flatIndex)
        if (!rolledWeaponsInModal.includes(k)) {
          rolledWeaponsInModal = [...rolledWeaponsInModal, k]
        }
      }
    }
    await publishCombatChatRoll(payload)
    statusNotice = `${payload.title}: ${payload.rollTotal}${payload.isCrit ? ' (CRÍTICO!)' : ''}`
  }

  async function handleDamageRollPublished(payload: {
    category: 'damage'
    title: string
    detail: string
    rollTotal: number
    rollBreakdown: string
    isCrit: boolean
    overkillHeat: number
    visualDice?: VisualDieSpec[]
  }) {
    if (!pilot) return
    if (payload.overkillHeat > 0 && !readOnly) {
      const heatRes = applyHeatWithRules(currentPilotVitals(), payload.overkillHeat)
      applyVitalResult(heatRes)
      scheduleSave()
    }
    await publishCombatChatRoll({
      category: 'damage',
      title: payload.title,
      detail: payload.detail,
      rollTotal: payload.rollTotal,
      rollBreakdown: payload.rollBreakdown,
      isCrit: payload.isCrit,
      actorName: pilot.callsign,
      visualDice: payload.visualDice,
    })
    statusNotice = `${payload.title}: ${payload.rollTotal}${payload.overkillHeat > 0 ? ` (+${payload.overkillHeat} Calor)` : ''}`
  }

  async function sendWeaponToChat(w: ActiveWeaponView, prefix?: string) {
    if (!pilot) return
    const rangeStr = formatRange(w.range)
    const dmgStr = formatDamage(w.damage)
    const tagsStr = w.tags.map((t) => t.name).join(', ')
    const parts = [
      `${w.size} ${w.weaponType}`,
      rangeStr,
      dmgStr,
      tagsStr,
      w.effect,
    ].filter(Boolean)
    await publishCombatChatRoll({
      category: 'system',
      title: prefix ? `${prefix}: ${w.name}` : `Arma: ${w.name}`,
      detail: parts.join(' · ') || w.name,
      actorName: pilot.callsign,
    })
    statusNotice = `${prefix ? `${prefix} (` : ''}${w.name}${prefix ? ')' : ''} enviado ao chat.`
  }

  function toggleWeaponLoaded(w: ActiveWeaponView, idx: number) {
    if (readOnly) return
    const k = weaponKey(w, idx)
    const nextLoaded = !isWeaponLoaded(w, idx)
    combat.weaponStates = {
      ...(combat.weaponStates ?? {}),
      [k]: { ...(combat.weaponStates?.[k] ?? {}), loaded: nextLoaded },
    }
    scheduleSave()
    statusNotice = `${w.name}: ${nextLoaded ? 'Carregada' : 'Descarregada'}.`
  }

  function toggleWeaponDestroyed(w: ActiveWeaponView, idx: number) {
    if (readOnly) return
    const k = weaponKey(w, idx)
    const nextDestroyed = !isWeaponDestroyed(w, idx)
    combat.weaponStates = {
      ...(combat.weaponStates ?? {}),
      [k]: { ...(combat.weaponStates?.[k] ?? {}), destroyed: nextDestroyed },
    }
    scheduleSave()
    statusNotice = `${w.name}: ${nextDestroyed ? 'DESTRUÍDA' : 'Reparada'}.`
  }

  async function handleOvercharge() {
    if (readOnly || !pilot) return
    const gate = checkActionGate('act_overcharge', 'overcharge', 'overcharge')
    if (!gate.allowed) {
      statusNotice = gate.reason ?? 'Sobrecarga indisponível.'
      return
    }
    const step = Math.min(combat.economy.overchargeStep, OVERCHARGE_COSTS.length - 1)
    const costExpr = OVERCHARGE_COSTS[step]
    const dmg = rollDamageExpression(costExpr)
    const heatRes = applyHeatWithRules(currentPilotVitals(), dmg.total)
    applyVitalResult(heatRes)
    syncEconomy(activateOverchargeInEconomy(combat.economy))
    scheduleSave()
    const stressNote =
      heatRes.preview.stressLost > 0
        ? ` · ESTRESSE -${heatRes.preview.stressLost} (teste pendente!)`
        : ''
    await publishCombatChatRoll({
      category: 'heat',
      title: `Sobrecarga (${costExpr})`,
      detail: `+${dmg.total} Calor · +1 Ação Rápida imediata (pode repetir) · Calor atual: ${combat.heat}/${pilot.vitals.heatcap}${stressNote}`,
      rollTotal: dmg.total,
      actorName: pilot.callsign,
      visualDice: buildDamageVisualDice([{ formula: costExpr, rolls: dmg.rolls, keptRolls: dmg.keptRolls }], 'heat'),
    })
    statusNotice = `Sobrecarga: +${dmg.total} Calor (+1 Rápida imediata)${stressNote}`
  }

  async function handleStabilizeConfirm(
    primary: StabilizePrimaryChoice,
    secondary: StabilizeSecondaryChoice,
    conditionToClear?: string
  ) {
    if (readOnly || !pilot) return
    const nextWeaponStates: Record<string, { loaded?: boolean; destroyed?: boolean }> = {}
    pilot.weapons.forEach((w, idx) => {
      const k = weaponKey(w, idx)
      nextWeaponStates[k] = {
        loaded: isWeaponLoaded(w, idx),
        destroyed: isWeaponDestroyed(w, idx),
      }
    })
    const res = applyStabilizeEffects(
      {
        hp: combat.hp,
        maxHp: pilot.vitals.maxHp,
        heat: combat.heat,
        burn: combat.burn,
        repairs: combat.repairs,
        conditions: [...combat.conditions],
        weaponStates: nextWeaponStates,
      },
      primary,
      secondary,
      conditionToClear
    )
    combat.hp = res.hp
    combat.heat = res.heat
    combat.burn = res.burn
    combat.repairs = res.repairs
    combat.conditions = res.conditions
    combat.weaponStates = res.weaponStates
    syncEconomy(spendEconomyAction(combat.economy, 'act_stabilize', 'full'))
    stabilizePickerOpen = false
    scheduleSave()
    await publishCombatChatRoll({
      category: 'system',
      title: 'Estabilizar (Ação Completa)',
      detail: res.summary,
      actorName: pilot.callsign,
    })
    statusNotice = `Estabilizar: ${res.summary}`
  }

  let canCoreSystem = $derived(
    combat.corePowerReady && checkActionGate('act_core_system', 'protocol', 'protocol').allowed
  )
  let canBoost = $derived(checkActionGate('act_boost', 'boost', 'quick').allowed)
  let canInvade = $derived(checkActionGate('act_invade', 'invade', 'quick').allowed)
  let canHide = $derived(checkActionGate('act_hide', 'hide', 'quick').allowed)
  let canScan = $derived(checkActionGate('act_scan', 'scan', 'quick').allowed)
  let canPrepare = $derived(checkActionGate('act_prepare', 'prepare', 'quick').allowed)
  let canEject = $derived(
    !combat.economy.ejected && checkActionGate('act_eject', 'eject', 'quick').allowed
  )
  let canShutDown = $derived(
    !statusEval.has('shutdown') && checkActionGate('act_shut_down', 'shut_down', 'quick').allowed
  )
  let canDisengage = $derived(checkActionGate('act_disengage', 'disengage', 'full').allowed)
  let canStabilize = $derived(checkActionGate('act_stabilize', 'stabilize', 'full').allowed)
  let canImprovised = $derived(
    checkActionGate('act_improvised_attack', 'improvised_attack', 'full').allowed
  )
  let canSkillCheck = $derived(checkActionGate('act_skill_check', 'skill_check', 'full').allowed)
  let canDismount = $derived(checkActionGate('act_dismount', 'dismount', 'full').allowed)
  let canBootUp = $derived(
    statusEval.has('shutdown') && checkActionGate('act_boot_up', 'boot_up', 'full').allowed
  )
  let canFullTech = $derived(checkActionGate('act_full_tech', 'full_tech', 'full').allowed)
  let canOvercharge = $derived(checkActionGate('act_overcharge', 'overcharge', 'overcharge').allowed)
  let canBrace = $derived(checkActionGate('act_brace', 'brace', 'reaction').allowed)
  let canOverwatch = $derived(checkActionGate('act_overwatch', 'overwatch', 'reaction').allowed)
  let canSelfDestruct = $derived(
    !combat.meltdown && checkActionGate('act_self_destruct', 'self_destruct', 'quick').allowed
  )

  async function sendActionToChat(title: string, detail: string, category: 'system' | 'attack' | 'heat' = 'system') {
    if (!pilot) return
    await publishCombatChatRoll({
      category,
      title,
      detail,
      actorName: pilot.callsign,
    })
    statusNotice = `${title} enviado ao chat.`
  }

  async function executeCoreSystem() {
    if (!canCoreSystem || !pilot) return
    combat.corePowerReady = false
    syncEconomy(spendEconomyAction(combat.economy, 'act_core_system', 'protocol'))
    scheduleSave()
    await sendActionToChat(
      `Ativar Frame CORE System (${pilot.frameName})`,
      `Sistema CORE de ${pilot.mechName} ativado (1 Poder de Núcleo gasto).`
    )
    statusNotice = `CORE System (${pilot.frameName}) ativado.`
  }

  async function executeBoost() {
    if (!canBoost || !pilot) return
    syncEconomy(spendEconomyAction(combat.economy, 'act_boost', 'quick'))
    combat.conditions = dropHiddenCondition(combat.conditions).next
    scheduleSave()
    await sendActionToChat(
      'Impulsionar (Ação Rápida)',
      `${pilot.mechName} move até +${pilot.combatStats.speed} espaços adicionais.`
    )
    statusNotice = `Impulsionar (+${pilot.combatStats.speed} espaços).`
  }

  function undoBoost() {
    if (readOnly || !boostUsedThisTurn) return
    const current = normalizeTurnEconomy(combat.economy)
    const nextUsed = current.usedActionsThisTurn.filter((id) => id !== 'act_boost')
    const nextSlots: [boolean, boolean] = [current.quickSlots[0], current.quickSlots[1]]
    if (nextSlots[1]) nextSlots[1] = false
    else if (nextSlots[0]) nextSlots[0] = false
    const remaining = (nextSlots[0] ? 0 : 1) + (nextSlots[1] ? 0 : 1)
    syncEconomy({
      ...current,
      usedActionsThisTurn: nextUsed,
      quickSlots: nextSlots,
      quickRemaining: remaining,
      fullUsed: remaining === 0,
    })
    scheduleSave()
    statusNotice = 'Impulsionar desfeito.'
  }

  function executeTechAttack(kind: 'invade' | 'full_tech') {
    if (!pilot) return
    if (kind === 'invade') {
      if (!canInvade) return
      rolledTechKeys = []
      invadeConfirmOpen = true
      return
    }
    if (!canFullTech) return
    rolledTechKeys = []
    fullTechConfirmOpen = true
  }

  async function handleConfirmInvade(payload: {
    optionId: string
    optionName: string
    detail: string
    appliedStatuses: string[]
  }) {
    if (!pilot || !canInvade) return
    syncEconomy(spendEconomyAction(combat.economy, 'act_invade', 'quick'))
    combat.conditions = dropHiddenCondition(combat.conditions).next
    invadeConfirmOpen = false
    rolledTechKeys = []
    scheduleSave()
    const statusStr =
      payload.appliedStatuses.length > 0 ? ` · Condições: ${payload.appliedStatuses.join(', ')}` : ''
    await sendActionToChat(
      `Invadir: ${payload.optionName}`,
      `+2 Calor no alvo${statusStr}. ${payload.detail}`,
      'attack'
    )
    statusNotice = `Invadir concluído: ${payload.optionName}.`
  }

  async function handleConfirmFullTech(payload: {
    mode: 'quick' | 'full'
    summaryTitle: string
    detail: string
    actionsSummary: string[]
  }) {
    if (!pilot || !canFullTech) return
    syncEconomy(spendEconomyAction(combat.economy, 'act_full_tech', 'full'))
    combat.conditions = dropHiddenCondition(combat.conditions).next
    fullTechConfirmOpen = false
    rolledTechKeys = []
    scheduleSave()
    await sendActionToChat(payload.summaryTitle, payload.detail, 'attack')
    statusNotice = `Programar Completo: ${payload.actionsSummary.join(' + ')}.`
  }

  async function executeSimpleQuickAction(
    actionId: string,
    actionKey: CombatActionKey,
    name: string,
    detail: string,
    onApply?: () => void
  ) {
    if (!pilot || !checkActionGate(actionId, actionKey, 'quick').allowed) return
    syncEconomy(spendEconomyAction(combat.economy, actionId, 'quick'))
    onApply?.()
    scheduleSave()
    await sendActionToChat(`${name} (Ação Rápida)`, detail)
    statusNotice = `${name} executado.`
  }

  async function executeSimpleFullAction(
    actionId: string,
    actionKey: CombatActionKey,
    name: string,
    detail: string,
    onApply?: () => void
  ) {
    if (!pilot || !checkActionGate(actionId, actionKey, 'full').allowed) return
    syncEconomy(spendEconomyAction(combat.economy, actionId, 'full'))
    onApply?.()
    scheduleSave()
    await sendActionToChat(`${name} (Ação Completa)`, detail)
    statusNotice = `${name} executado.`
  }

  async function executeImprovisedAttack() {
    if (!canImprovised || !pilot) return
    const auto = statusEval.autoDifficulty('melee')
    const net = accDiff - auto.difficulty
    const atk = rollLancerD20({
      modifier: pilot.grit,
      accuracy: net > 0 ? net : 0,
      difficulty: net < 0 ? Math.abs(net) : 0,
    })
    const dmg = rollDamageExpression('1d6', { crit: atk.isCrit })
    syncEconomy(spendEconomyAction(combat.economy, 'act_improvised_attack', 'full'))
    combat.conditions = dropHiddenCondition(combat.conditions).next
    scheduleSave()
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const detail = `${formatD20Detail(atk)} · Dano: ${dmg.total} Cinético (1d6)${autoNote}`
    await publishCombatChatRoll({
      category: 'attack',
      title: 'Improvisar Ataque (Ação Completa)',
      detail,
      rollTotal: atk.total,
      rollBreakdown: detail,
      isCrit: atk.isCrit,
      actorName: pilot.callsign,
      visualDice: [
        ...buildD20VisualDice(atk, 'd20'),
        ...buildDamageVisualDice([{ formula: '1d6', rolls: dmg.rolls, keptRolls: dmg.keptRolls }], 'dmg'),
      ],
    })
    statusNotice = `Improvisar Ataque: ${atk.total} (Dano ${dmg.total} Cinético)`
  }

  async function executeSkillCheckAction() {
    if (!canSkillCheck || !pilot) return
    const auto = statusEval.autoDifficulty('check')
    const net = accDiff - auto.difficulty
    const res = rollLancerD20({
      modifier: pilot.grit,
      accuracy: net > 0 ? net : 0,
      difficulty: net < 0 ? Math.abs(net) : 0,
    })
    syncEconomy(spendEconomyAction(combat.economy, 'act_skill_check', 'full'))
    scheduleSave()
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const detail = `${formatD20Detail(res)}${autoNote}`
    await publishCombatChatRoll({
      category: 'check',
      title: 'Teste de Perícia (Ação Completa)',
      detail,
      rollTotal: res.total,
      rollBreakdown: detail,
      isCrit: res.isCrit,
      actorName: pilot.callsign,
      visualDice: buildD20VisualDice(res, 'check'),
    })
    statusNotice = `Teste de Perícia: ${res.total}`
  }

  async function executeBraceReaction() {
    if (!canBrace || !pilot) return
    combat.brace = activateBrace()
    combat.conditions = dropHiddenCondition(addConditionLabel(combat.conditions, 'Suportando')).next
    syncEconomy(applyBraceInEconomy(combat.economy))
    scheduleSave()
    await sendActionToChat(
      'Suportar (Reação)',
      'Ganha Resistência a todo dano do ataque disparador; +1 Dificuldade em ataques até o fim do turno; restrito a 1 Ação Rápida (sem movimento, reações ou sobrecarga).'
    )
    statusNotice = 'Suportar ativo (½ dano no próximo ataque; limitado a 1 Ação Rápida).'
  }

  async function executeOverwatchReaction() {
    if (!canOverwatch || !pilot) return
    combat.conditions = dropHiddenCondition(combat.conditions).next
    syncEconomy(spendEconomyAction(combat.economy, 'act_overwatch', 'reaction'))
    scheduleSave()
    await sendActionToChat(
      'Retaliar (Reação)',
      'Usa Reação para Alvejar um inimigo que iniciou movimento dentro da Ameaça de uma arma.'
    )
    statusNotice = 'Retaliar ativado.'
  }

  async function executeSelfDestruct() {
    if (!canSelfDestruct || !pilot) return
    syncEconomy(spendEconomyAction(combat.economy, 'act_self_destruct', 'quick'))
    combat.meltdown = { turnsRemaining: 2, source: 'self_destruct' }
    scheduleSave()
    await sendActionToChat(
      `AUTODESTRUIR — ${pilot.mechName}`,
      'Sequência de autodestruição armada (Ação Rápida)! Explosão em Explosão 2 (4d6 Explosivo) ao fim do próximo turno (ou em até 2 rodadas).',
      'heat'
    )
    statusNotice = 'Autodestruição armada (2 turnos).'
  }

  async function triggerStructureCheck() {
    if (!pilot) return
    const res = rollStructureCheck(combat.structure, pilot.vitals.maxStructure)
    await publishCombatChatRoll({
      category: 'structure',
      title: `Teste de Estrutura: ${res.title}`,
      detail: `Dados [${res.rolls.join(', ')}] (menor ${res.lowest}) — ${res.detail}`,
      rollTotal: res.lowest,
      actorName: pilot.callsign,
      visualDice: res.rolls.map((v) => ({ sides: 6 as const, value: v, role: 'heat' as const })),
    })
    statusNotice = `Estrutura: ${res.title}`
  }

  async function triggerStressCheck() {
    if (!pilot) return
    const res = rollStressCheck(combat.stress, pilot.vitals.maxStress)
    await publishCombatChatRoll({
      category: 'heat',
      title: `Teste de Estresse: ${res.title}`,
      detail: `Dados [${res.rolls.join(', ')}] (menor ${res.lowest}) — ${res.detail}`,
      rollTotal: res.lowest,
      actorName: pilot.callsign,
      visualDice: res.rolls.map((v) => ({ sides: 6 as const, value: v, role: 'heat' as const })),
    })
    statusNotice = `Estresse: ${res.title}`
  }

  function handleConditionsChange(next: string[]) {
    if (readOnly) return
    combat.conditions = next
    const hasBraceCondition = next.some((c) => /^(suportando|braced)$/i.test(c.trim()))
    if (combat.brace?.active && !hasBraceCondition) {
      combat.brace = createIdleBraceState()
      if (combat.economy.braced) {
        syncEconomy(clearBraceInEconomy(combat.economy))
      }
    }
    scheduleSave()
  }

  async function handleResolvePendingCheck(
    checkId: string,
    kind: PendingCheckKind,
    title: string,
    detail: string,
    rolls: number[],
    effects: PendingResolutionEffect[]
  ) {
    if (readOnly || !pilot) return
    combat.pendingChecks = (combat.pendingChecks ?? []).filter((c) => c.id !== checkId)
    for (const ef of effects) {
      if (ef.type === 'status') {
        combat.conditions = addConditionLabel(combat.conditions, ef.label)
      } else if (ef.type === 'destroy_mount') {
        const nextWs = { ...(combat.weaponStates ?? {}) }
        for (const wk of ef.weaponKeys) {
          nextWs[wk] = { ...(nextWs[wk] ?? {}), destroyed: true }
        }
        combat.weaponStates = nextWs
      } else if (ef.type === 'destroy_system') {
        const cur = combat.destroyedSystems ?? []
        if (!cur.includes(ef.systemId)) {
          combat.destroyedSystems = [...cur, ef.systemId]
        }
      } else if (ef.type === 'reactor_meltdown') {
        combat.meltdown = { turnsRemaining: ef.turns, source: 'stress' }
      } else if (ef.type === 'destroy_mech') {
        combat.structure = 0
      }
    }
    scheduleSave()
    statusNotice = `${kind === 'structure' ? 'Estrutura' : 'Estresse'}: ${title}`
    await publishCombatChatRoll({
      category: kind === 'structure' ? 'structure' : 'heat',
      title,
      detail,
      actorName: pilot.callsign,
      visualDice: rolls.map((v) => ({ sides: 6 as const, value: v, role: 'heat' as const })),
    })
  }

  function handleDismissPendingCheck(checkId: string) {
    if (readOnly) return
    combat.pendingChecks = (combat.pendingChecks ?? []).filter((c) => c.id !== checkId)
    scheduleSave()
  }

  function toggleSystemDestroyed(sysKey: string, sysName: string) {
    if (readOnly) return
    const cur = combat.destroyedSystems ?? []
    const isDest = cur.includes(sysKey)
    combat.destroyedSystems = isDest ? cur.filter((k) => k !== sysKey) : [...cur, sysKey]
    scheduleSave()
    statusNotice = `${sysName}: ${isDest ? 'Reparado' : 'DESTRUÍDO'}.`
  }

  async function finalizeEndTurn() {
    if (readOnly || !pilot) return
    const nextBrace = advanceBraceOnEndTurn(combat.brace)
    combat.brace = nextBrace
    if (!nextBrace.active) {
      combat.conditions = combat.conditions.filter(
        (c) => !/^(suportando|braced)$/i.test(c.trim())
      )
    }
    syncEconomy(
      createTurnEconomyForNextTurn(combat.economy, {
        isBracedTurn: nextBrace.penaltyActive,
      })
    )
    let meltdownMsg = ''
    if (combat.meltdown) {
      const nextTurns = combat.meltdown.turnsRemaining - 1
      if (nextTurns <= 0) {
        combat.meltdown = null
        meltdownMsg = ' · COLAPSO DO REATOR ATINGIDO! Explosão em Explosão 2 (4d6 Explosivo)!'
      } else {
        combat.meltdown = { ...combat.meltdown, turnsRemaining: nextTurns }
        meltdownMsg = ` · Fusão do Reator: ${nextTurns} turno(s) restante(s).`
      }
    }
    stabilizePickerOpen = false
    scheduleSave()
    const braceNote = nextBrace.penaltyActive
      ? ' Próximo turno sob penalidade de Suportar (apenas 1 Ação Rápida).'
      : ''
    await publishCombatChatRoll({
      category: meltdownMsg.includes('ATINGIDO') ? 'heat' : 'system',
      title: 'Turno Finalizado',
      detail: `${pilot.callsign} encerrou o turno.${braceNote}${meltdownMsg}`,
      actorName: pilot.callsign,
    })
    statusNotice = nextBrace.penaltyActive
      ? 'Turno finalizado · Próximo turno: apenas 1 Ação Rápida (Suportar).'
      : meltdownMsg
        ? `Turno finalizado${meltdownMsg}`
        : 'Economia de ações reiniciada.'
  }

  async function endTurn() {
    if (readOnly || !pilot) return
    if ((combat.pendingChecks?.length ?? 0) > 0) {
      statusNotice = 'Resolva os testes pendentes de Estrutura/Estresse antes de finalizar o turno.'
      return
    }
    if (combat.burn > 0) {
      burnPromptOpen = true
      return
    }
    await finalizeEndTurn()
  }

  async function handleResolveBurn(outcome: {
    passed: boolean
    skipped?: boolean
    rollTotal?: number
    detail?: string
  }) {
    burnPromptOpen = false
    if (readOnly || !pilot) return
    if (outcome.skipped) {
      await finalizeEndTurn()
      return
    }
    const burnRes = resolveBurnEndTurn(currentPilotVitals(), outcome.passed)
    combat.hp = burnRes.next.hp
    combat.overshield = burnRes.next.overshield
    combat.burn = burnRes.next.burn
    combat.structure = burnRes.next.structure
    if (burnRes.pendingChecks.length > 0) {
      combat.pendingChecks = [...(combat.pendingChecks ?? []), ...burnRes.pendingChecks]
    }
    scheduleSave()
    await publishCombatChatRoll({
      category: outcome.passed ? 'check' : 'damage',
      title: outcome.passed ? 'Queimadura Controlada (Engenharia)' : 'Dano de Queimadura (Fim de Turno)',
      detail: outcome.passed
        ? `Sucesso${outcome.detail ? ` (${outcome.detail})` : ''}: Queimadura zerada.`
        : `Falha${outcome.detail ? ` (${outcome.detail})` : ''}: -${burnRes.damageApplied} dano de Queimadura · PV ${combat.hp}/${pilot.vitals.maxHp}${burnRes.pendingChecks.length > 0 ? ` · ESTRUTURA -${burnRes.pendingChecks.length}!` : ''}`,
      rollTotal: outcome.rollTotal,
      actorName: pilot.callsign,
    })
    if (burnRes.pendingChecks.length > 0) {
      statusNotice = 'Dano de Queimadura causou perda de Estrutura — role o teste pendente!'
      return
    }
    await finalizeEndTurn()
  }
</script>

<div class="pilot-shell">
  {#if loading}
    <div class="state-box">Carregando ficha e resolvendo LCPs...</div>
  {:else if loadError || !pilot}
    <div class="state-box error">
      <p>{loadError || 'Piloto indisponível.'}</p>
      <button type="button" class="btn btn-xs" onclick={onBack}>Voltar</button>
    </div>
  {:else}
    <div class="pilot-scroll">
      {#if readOnly}
        <div class="readonly-banner">Modo somente leitura (ficha de outro jogador)</div>
      {/if}

      <MechStatsHud
        name={pilot.mechName}
        ribbonTitle={`LL${pilot.level} — ${pilot.mechName}`}
        subtitle={`${pilot.callsign} · ${pilot.frameName}`}
        portraitUrl={pilot.mechPortrait || pilot.portrait}
        size={pilot.combatStats.size}
        speed={pilot.combatStats.speed}
        armor={pilot.combatStats.armor}
        evasion={evasionInfo.value}
        evasionCapped={evasionInfo.capped}
        edef={pilot.combatStats.edef}
        saveTarget={pilot.combatStats.saveTarget}
        sensors={pilot.combatStats.sensorRange}
        grit={pilot.grit}
        hull={pilot.hase.hull}
        agility={pilot.hase.agi}
        systems={pilot.hase.sys}
        engineering={pilot.hase.eng}
        hp={combat.hp}
        maxHp={pilot.vitals.maxHp}
        overshield={combat.overshield}
        burn={combat.burn}
        heat={combat.heat}
        maxHeat={pilot.vitals.heatcap}
        structure={combat.structure}
        maxStructure={pilot.vitals.maxStructure}
        stress={combat.stress}
        maxStress={pilot.vitals.maxStress}
        repairs={combat.repairs}
        maxRepairs={pilot.vitals.maxRepairs}
        cover={combat.cover ?? 'none'}
        exposed={statusEval.isExposed}
        shredded={statusEval.isShredded}
        braceResistant={statusEval.hasBraceResistance}
        {readOnly}
        onRollStat={rollStatCheck}
        onChangeStat={handleHudStatChange}
        onChangeCover={handleCoverChange}
        onApplyDamage={(next, summary, res) => void handleApplyDamage(next, summary, res)}
      />

      {#if statusEval.activeSummaryBadges.length > 0 || combat.economy.inOvercharge || combat.economy.prepared}
        <div class="active-rules-strip">
          {#each statusEval.activeSummaryBadges as b (b.id)}
            <span class="rule-badge tone-{b.tone}">{b.label}</span>
          {/each}
          {#if combat.economy.inOvercharge}
            <span class="rule-badge tone-warning">Sobrecarga Ativa: 1 Rápida Grátis</span>
          {/if}
          {#if combat.economy.prepared}
            <span class="rule-badge tone-info">Ação Preparada</span>
            {#if !readOnly}
              <button
                type="button"
                class="btn btn-xs"
                onclick={() => {
                  syncEconomy(releasePrepareInEconomy(combat.economy))
                  scheduleSave()
                  statusNotice = 'Ação Preparada liberada (Reação restaurada).'
                }}
              >
                Liberar Preparada
              </button>
            {/if}
          {/if}
        </div>
      {/if}

      <section class="actions-strip">
        <div class="actions-header">
          <span class="actions-overline">AÇÕES</span>
          <div class="acc-control">
            <span class="acc-lbl">P/Dif</span>
            <button type="button" class="btn btn-xs mono" onclick={() => (accDiff = Math.max(-6, accDiff - 1))}>-</button>
            <span class="mono acc-val">{accDiff > 0 ? `+${accDiff}` : accDiff}</span>
            <button type="button" class="btn btn-xs mono" onclick={() => (accDiff = Math.min(6, accDiff + 1))}>+</button>
          </div>
        </div>

        <div class="action-tiles-row">
          <!-- Protocolo -->
          <button
            type="button"
            class="action-tile tile-protocol"
            class:spent={combat.economy.protocolUsed}
            disabled={readOnly}
            aria-label="Protocolo"
            title="Protocolo"
            onclick={() => {
              combat.economy.protocolUsed = !combat.economy.protocolUsed
              scheduleSave()
            }}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="tile-svg">
              <path
                d="M0.5,782.5c2.88,0,5.54,1.37,7.4,3.47l1.48-2.06v6.37l-5.55-2.22l2.21-0.74c-1.46-1.55-3.47-2.59-5.54-2.59 c-3.98,0-7.77,3.8-7.77,7.78h-2.22C-9.49,787.18-4.83,782.5,0.5,782.5L0.5,782.5z M0.5,790.28L0.5,790.28L0.5,790.28 c1.23,0,2.22,1,2.22,2.22l0,0l0,0l0,0c0,1.23-0.99,2.22-2.22,2.22l0,0l0,0l0,0c-1.23,0-2.22-1-2.22-2.22l0,0l0,0l0,0 C-1.72,791.27-0.73,790.28,0.5,790.28L0.5,790.28L0.5,790.28z M10.49,792.5L10.49,792.5c0,5.33-4.67,10-9.99,10 c-2.88,0-5.55-1.37-7.41-3.46l-1.48,2.05v-6.37l5.55,2.22l-2.21,0.74c1.46,1.55,3.47,2.59,5.55,2.59c3.98,0,7.77-3.79,7.77-7.77v0 H10.49z"
              />
            </svg>
          </button>

          <!-- Completa -->
          <button
            type="button"
            class="action-tile tile-full"
            class:spent={combat.economy.fullUsed || combat.economy.quickRemaining < 2}
            disabled={readOnly}
            aria-label="Ação Completa"
            title="Ação Completa"
            onclick={toggleFullAction}
          >
            <svg viewBox="0 0 24 24" class="tile-svg">
              <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" />
            </svg>
          </button>

          <span class="tile-swap" aria-hidden="true">⇄</span>

          <!-- Rápida 1 -->
          <button
            type="button"
            class="action-tile tile-quick"
            class:spent={quickSlotUsed[0]}
            disabled={readOnly}
            aria-label="Ação Rápida 1"
            title="Ação Rápida 1"
            onclick={() => toggleQuickSlot(1)}
          >
            <svg viewBox="0 0 24 24" class="tile-svg">
              <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" />
            </svg>
          </button>

          <!-- Rápida 2 -->
          <button
            type="button"
            class="action-tile tile-quick"
            class:spent={quickSlotUsed[1]}
            disabled={readOnly}
            aria-label="Ação Rápida 2"
            title="Ação Rápida 2"
            onclick={() => toggleQuickSlot(2)}
          >
            <svg viewBox="0 0 24 24" class="tile-svg">
              <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" />
            </svg>
          </button>

          <!-- Mover -->
          <button
            type="button"
            class="action-tile tile-move"
            class:spent={combat.economy.moveUsed}
            disabled={readOnly}
            aria-label="Mover"
            title={`Movimento (Velocidade ${pilot.combatStats.speed})`}
            onclick={() => {
              const cur = normalizeTurnEconomy(combat.economy)
              const nextMove = !cur.moveUsed
              syncEconomy({
                ...cur,
                moveUsed: nextMove,
                protocolUsed: nextMove ? true : cur.protocolUsed,
              })
              scheduleSave()
            }}
          >
            <svg viewBox="0 0 24 24" class="tile-svg">
              <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M11 8L16 12L11 16V13.5H8V10.5H11V8Z" />
            </svg>
          </button>

          <!-- Sobrecarregar -->
          <button
            type="button"
            class="action-tile tile-overcharge"
            class:spent={combat.economy.overchargeUsed}
            disabled={readOnly}
            aria-label="Sobrecarregar"
            title={`Sobrecarregar (${OVERCHARGE_COSTS[Math.min(combat.economy.overchargeStep, 3)]} Calor)`}
            onclick={() => void handleOvercharge()}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="tile-svg">
              <path
                d="M0.5,782.75l-2.7,4.64l-5.32-0.78l1.95,5.01l-3.93,3.67l5.13,1.6l0.42,5.36l4.45-3.01l4.45,3.01l0.42-5.36l5.13-1.6 l-3.93-3.67l1.95-5.01L3.2,787.4L0.5,782.75z M0.5,786.46l1.72,2.96l3.39-0.5l-1.24,3.2l2.5,2.34l-3.27,1.02l-0.26,3.42l-2.84-1.93 l-2.84,1.93l-0.26-3.42l-3.28-1.02l2.51-2.34l-1.25-3.2l3.39,0.5L0.5,786.46z M2.37,793.01L2.37,793.01c0-1.03-0.84-1.87-1.87-1.87 l0,0c-1.03,0-1.87,0.84-1.87,1.87l0,0c0,1.03,0.84,1.87,1.87,1.87l0,0C1.53,794.87,2.37,794.04,2.37,793.01L2.37,793.01z"
              />
            </svg>
          </button>

          <!-- Reação -->
          <button
            type="button"
            class="action-tile tile-reaction"
            class:spent={combat.economy.reactionUsed}
            disabled={readOnly}
            aria-label="Reação"
            title="Reação"
            onclick={() => {
              combat.economy.reactionUsed = !combat.economy.reactionUsed
              scheduleSave()
            }}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="tile-svg">
              <path
                d="M1.38,785.95l-0.01,3.98c1.09,0.12,2.16,0.45,3.22,0.97l1.3-1.95l1.45,0.97l-1.25,1.87c0.79,0.53,1.57,1.15,2.35,1.87 l1.28-0.64l0.78,1.56l-2.31,1.15l-0.45-0.44c-1.15-1.15-2.27-2-3.38-2.61c0.31,0.6,0.5,1.27,0.5,1.99c0,2.4-1.96,4.37-4.37,4.37 s-4.37-1.97-4.37-4.37c0-0.72,0.19-1.39,0.5-1.99c-1.1,0.6-2.23,1.46-3.38,2.61l-0.45,0.44l-2.31-1.15l0.78-1.56l1.28,0.64 c0.77-0.72,1.56-1.34,2.35-1.87l-1.25-1.87l1.45-0.97l1.3,1.95c1.06-0.53,2.14-0.86,3.22-0.97l0.01-3.98H1.38z M-1.25,794.68 c0,0.98,0.77,1.75,1.75,1.75s1.75-0.77,1.75-1.75c0-0.97-0.77-1.75-1.75-1.75S-1.25,793.71-1.25,794.68z"
              />
            </svg>
          </button>
        </div>
      </section>

      <div class="subtabs">
        <button type="button" class="subtab" class:active={activeTab === 'actions'} onclick={() => (activeTab = 'actions')}>
          Ações
        </button>
        <button type="button" class="subtab" class:active={activeTab === 'weapons'} onclick={() => (activeTab = 'weapons')}>
          Armas ({pilot.weapons.length})
        </button>
        <button type="button" class="subtab" class:active={activeTab === 'systems'} onclick={() => (activeTab = 'systems')}>
          Sistemas ({pilot.systems.length})
        </button>
        <button type="button" class="subtab" class:active={activeTab === 'talents'} onclick={() => (activeTab = 'talents')}>
          Talentos ({pilot.talents.length})
        </button>
        <button type="button" class="subtab" class:active={activeTab === 'conditions'} onclick={() => (activeTab = 'conditions')}>
          Condições ({combat.conditions.length})
        </button>
        <button type="button" class="subtab" class:active={activeTab === 'checks'} onclick={() => (activeTab = 'checks')}>
          Testes
        </button>
      </div>

      <section class="tab-content">
        {#if activeTab === 'actions'}
          <div class="cc-actions-panel">
            <!-- Protocolo / Frame CORE System -->
            <div class="act-row-single">
              <div class="act-pair">
                <button
                  type="button"
                  class="act-btn act-protocol"
                  class:act-unavailable={!canCoreSystem}
                  disabled={!canCoreSystem}
                  title={protocolOpen ? 'Ativar Frame CORE System (gasta 1 Poder de Núcleo)' : 'Protocolo fechado (só disponível no início do turno antes de mover ou agir)'}
                  onclick={() => void executeCoreSystem()}
                >
                  <span class="act-ico-wrap">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="act-svg">
                      <path d="M0.5,782.5c2.88,0,5.54,1.37,7.4,3.47l1.48-2.06v6.37l-5.55-2.22l2.21-0.74c-1.46-1.55-3.47-2.59-5.54-2.59 c-3.98,0-7.77,3.8-7.77,7.78h-2.22C-9.49,787.18-4.83,782.5,0.5,782.5L0.5,782.5z M0.5,790.28L0.5,790.28L0.5,790.28 c1.23,0,2.22,1,2.22,2.22l0,0l0,0l0,0c0,1.23-0.99,2.22-2.22,2.22l0,0l0,0l0,0c-1.23,0-2.22-1-2.22-2.22l0,0l0,0l0,0 C-1.72,791.27-0.73,790.28,0.5,790.28L0.5,790.28L0.5,790.28z M10.49,792.5L10.49,792.5c0,5.33-4.67,10-9.99,10 c-2.88,0-5.55-1.37-7.41-3.46l-1.48,2.05v-6.37l5.55,2.22l-2.21,0.74c1.46,1.55,3.47,2.59,5.55,2.59c3.98,0,7.77-3.79,7.77-7.77v0 H10.49z" />
                    </svg>
                    {#if !canCoreSystem}<span class="act-excl" aria-hidden="true">!</span>{/if}
                  </span>
                  <span class="act-lbl">Ativar Frame CORE System</span>
                </button>
                <button
                  type="button"
                  class="act-chat-btn act-chat-protocol"
                  class:act-chat-disabled={!canCoreSystem}
                  title="Enviar para o chat"
                  onclick={() => void sendActionToChat(`Frame CORE System (${pilot?.frameName ?? ''})`, `Poder de Núcleo de ${pilot?.mechName ?? ''}.`)}
                >
                  <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                </button>
              </div>
            </div>

            <hr class="act-divider" />

            <!-- Duas colunas: Ações Rápidas (esquerda) | Ações Completas (direita) -->
            <div class="act-two-col">
              <!-- Coluna Esquerda: Ações Rápidas -->
              <div class="act-col">
                <!-- Impulsionar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canBoost}
                    disabled={!canBoost}
                    title={checkActionGate('act_boost', 'boost', 'quick').reason ?? `Impulsionar (Ação Rápida · +${pilot.combatStats.speed} espaços)`}
                    onclick={() => void executeBoost()}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canBoost}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Impulsionar</span>
                  </button>
                  {#if boostUsedThisTurn && !readOnly}
                    <button
                      type="button"
                      class="act-chat-btn act-chat-restore"
                      title="Desfazer Impulsionar"
                      onclick={undoBoost}
                    >
                      <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M13 3A9 9 0 0 0 4 12H1L4.89 15.89L4.96 16.03L9 12H6A7 7 0 0 1 13 5A7 7 0 0 1 20 12A7 7 0 0 1 13 19C11.07 19 9.32 18.21 8.06 16.94L6.64 18.36C8.27 20 10.5 21 13 21A9 9 0 0 0 22 12A9 9 0 0 0 13 3Z" /></svg>
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canBoost}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Impulsionar', `Move até +${pilot?.combatStats.speed ?? 0} espaços adicionais.`)}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Invadir (Quick Tech) -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick-tech"
                    class:act-unavailable={!canInvade}
                    disabled={!canInvade}
                    title={checkActionGate('act_invade', 'invade', 'quick').reason ?? `Invadir (Ação Rápida Tec. · rola 1d20 + ${pilot.combatStats.techAttack})`}
                    onclick={() => void executeTechAttack('invade')}
                  >
                    <span class="act-ico-wrap">
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="act-svg">
                        <path d="M-7.15,799.77l-0.26-0.27l-2.09-2.08v-9.85l2.35-2.35h15.3l2.35,2.35v9.85l-2.35,2.35H-7.15z M-6.4,797.95H7.4l1.29-1.28 v-8.34l-1.29-1.28H-6.39l-1.29,1.28v8.34L-6.4,797.95z M-4.84,796.78l-1.29-1.29l2.99-2.99l-2.99-2.99l1.29-1.28l4.28,4.28 L-4.84,796.78z M2.38,796.46l-2.73-7.27l1.7-0.64l2.73,7.27L2.38,796.46z M6.02,796.46l-2.73-7.27l1.7-0.64l2.73,7.27L6.02,796.46z" />
                      </svg>
                      {#if !canInvade}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Invadir</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canInvade}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Invadir (Ação Rápida · Tec.)', `Ataque Tecnológico contra Defesa Eletrônica dentro dos Sensores (${pilot?.combatStats.sensorRange ?? 0}): +2 Calor + efeito de invasão.`, 'attack')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Esconder-se -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canHide}
                    disabled={!canHide}
                    title={checkActionGate('act_hide', 'hide', 'quick').reason ?? 'Esconder-se (Ação Rápida · aplica condição Escondido)'}
                    onclick={() => void executeSimpleQuickAction('act_hide', 'hide', 'Esconder-se', 'Fica Escondido fora da linha de visão ou em cobertura pesada.', () => { combat.conditions = addConditionLabel(combat.conditions, 'Escondido') })}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canHide}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Esconder-se</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canHide}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Esconder-se', 'Ação Rápida: adquire o estado Escondido.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Escanear (Quick Tech) -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick-tech"
                    class:act-unavailable={!canScan}
                    disabled={!canScan}
                    title={checkActionGate('act_scan', 'scan', 'quick').reason ?? 'Escanear (Ação Rápida Tec. · inspeciona alvo nos Sensores)'}
                    onclick={() => void executeSimpleQuickAction('act_scan', 'scan', 'Escanear', `Ação Rápida Tec. dentro de Sensores ${pilot?.combatStats.sensorRange ?? 0}: revela ficha, sistemas ou informações ocultas do alvo.`)}
                  >
                    <span class="act-ico-wrap">
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="act-svg">
                        <path d="M-7.15,799.77l-0.26-0.27l-2.09-2.08v-9.85l2.35-2.35h15.3l2.35,2.35v9.85l-2.35,2.35H-7.15z M-6.4,797.95H7.4l1.29-1.28 v-8.34l-1.29-1.28H-6.39l-1.29,1.28v8.34L-6.4,797.95z M-4.84,796.78l-1.29-1.29l2.99-2.99l-2.99-2.99l1.29-1.28l4.28,4.28 L-4.84,796.78z M2.38,796.46l-2.73-7.27l1.7-0.64l2.73,7.27L2.38,796.46z M6.02,796.46l-2.73-7.27l1.7-0.64l2.73,7.27L6.02,796.46z" />
                      </svg>
                      {#if !canScan}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Escanear</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canScan}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Escanear', `Ação Rápida Tec. (Sensores ${pilot?.combatStats.sensorRange ?? 0}): revela dados táticos do alvo.`)}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Preparar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canPrepare}
                    disabled={!canPrepare}
                    title={checkActionGate('act_prepare', 'prepare', 'quick').reason ?? 'Preparar (Ação Rápida · consome turno restante para agir como Reação)'}
                    onclick={() => void executeSimpleQuickAction('act_prepare', 'prepare', 'Preparar', 'Prepara uma Ação Rápida como Reação; turno atual encerrado.', () => { syncEconomy(applyPrepareInEconomy(combat.economy)) })}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canPrepare}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Preparar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canPrepare}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Preparar', 'Ação Rápida: prepara uma ação condicional como Reação.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Ejetar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canEject}
                    disabled={!canEject}
                    title={checkActionGate('act_eject', 'eject', 'quick').reason ?? 'Ejetar (Ação Rápida · ejeta o piloto até 6 espaços; mecha fica Impedido)'}
                    onclick={() => void executeSimpleQuickAction('act_eject', 'eject', 'Ejetar', 'Piloto ejeta até 6 espaços em segurança; o mecha fica Impedido até Reparo Completo.', () => { combat.conditions = applyEjectConditions(combat.conditions); syncEconomy({ ...normalizeTurnEconomy(combat.economy), ejected: true }) })}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canEject}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Ejetar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canEject}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Ejetar', 'Ação Rápida: ejeta piloto até 6 espaços do mecha.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Desligar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canShutDown}
                    disabled={!canShutDown}
                    title={checkActionGate('act_shut_down', 'shut_down', 'quick').reason ?? 'Desligar (Ação Rápida · zera calor, remove Exposto/Trava de Mira e aplica Desligado)'}
                    onclick={() => void executeSimpleQuickAction('act_shut_down', 'shut_down', 'Desligar', 'Reator desligado: Calor zerado, efeitos tecnológicos removidos, estado Desligado aplicado.', () => { combat.heat = 0; combat.conditions = applyShutDownConditions(combat.conditions) })}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canShutDown}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Desligar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canShutDown}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Desligar', 'Ação Rápida: desliga o mecha, resfria todo o Calor e encerra cascata de PNH.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>
              </div>

              <!-- Coluna Direita: Ações Completas -->
              <div class="act-col">
                <!-- Desengajar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-full"
                    class:act-unavailable={!canDisengage}
                    disabled={!canDisengage}
                    title={checkActionGate('act_disengage', 'disengage', 'full').reason ?? 'Desengajar (Ação Completa · limpa Engajado e ignora reações de movimento)'}
                    onclick={() => void executeSimpleFullAction('act_disengage', 'disengage', 'Desengajar', 'Movimento neste turno ignora engajamento e não provoca reações; condição Engajado removida.', () => { combat.conditions = applyDisengageConditions(combat.conditions); syncEconomy({ ...normalizeTurnEconomy(combat.economy), disengaged: true }) })}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canDisengage}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Desengajar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-full"
                    class:act-chat-disabled={!canDisengage}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Desengajar', 'Ação Completa: ignora engajamento e reações ao se mover neste turno.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Estabilizar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-full"
                    class:act-unavailable={!canStabilize}
                    disabled={!canStabilize}
                    title={checkActionGate('act_stabilize', 'stabilize', 'full').reason ?? 'Estabilizar (Ação Completa · Grupo 1 + Grupo 2)'}
                    onclick={() => (stabilizePickerOpen = !stabilizePickerOpen)}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canStabilize}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Estabilizar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-full"
                    class:act-chat-disabled={!canStabilize}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Estabilizar', 'Ação Completa: resfria Calor ou gasta 1 Reparo, além de recarregar armas, limpar Queimadura ou condição.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                {#if stabilizePickerOpen && canStabilize}
                  <StabilizePicker
                    repairs={combat.repairs}
                    heat={combat.heat}
                    burn={combat.burn}
                    conditions={combat.conditions}
                    {hasUnloadedWeapons}
                    {readOnly}
                    onConfirm={(p, s, c) => void handleStabilizeConfirm(p, s, c)}
                    onCancel={() => (stabilizePickerOpen = false)}
                  />
                {/if}

                <!-- Improvisar Ataque -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-full"
                    class:act-unavailable={!canImprovised}
                    disabled={!canImprovised}
                    title={checkActionGate('act_improvised_attack', 'improvised_attack', 'full').reason ?? 'Improvisar Ataque (Ação Completa · rola 1d20 + Brio, dano 1d6 Cinético)'}
                    onclick={() => void executeImprovisedAttack()}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canImprovised}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Improvisar Ataque</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-full"
                    class:act-chat-disabled={!canImprovised}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Improvisar Ataque', 'Ação Completa: ataque corpo a corpo (Ameaça 1, 1d6 Cinético).', 'attack')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Teste de Perícia -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-full"
                    class:act-unavailable={!canSkillCheck}
                    disabled={!canSkillCheck}
                    title={checkActionGate('act_skill_check', 'skill_check', 'full').reason ?? 'Teste de Perícia (Ação Completa · rola 1d20 + Brio)'}
                    onclick={() => void executeSkillCheckAction()}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canSkillCheck}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Teste de Perícia</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-full"
                    class:act-chat-disabled={!canSkillCheck}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Teste de Perícia', 'Ação Completa: realiza um teste de perícia tático em combate.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Desmontar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-full"
                    class:act-unavailable={!canDismount}
                    disabled={!canDismount}
                    title={checkActionGate('act_dismount', 'dismount', 'full').reason ?? 'Desmontar (Ação Completa · sai ou entra no mecha adjacente)'}
                    onclick={() => void executeSimpleFullAction('act_dismount', 'dismount', 'Desmontar', 'Piloto sai (ou embarca) no mecha em um espaço adjacente.')}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canDismount}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Desmontar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-full"
                    class:act-chat-disabled={!canDismount}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Desmontar', 'Ação Completa: piloto desembarca/embarca no mecha.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Ligar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-full"
                    class:act-unavailable={!canBootUp}
                    disabled={!canBootUp}
                    title={statusEval.has('shutdown') ? 'Ligar (Ação Completa · reinicia o reator e remove Desligado)' : 'Disponível apenas quando Desligado'}
                    onclick={() => void executeSimpleFullAction('act_boot_up', 'boot_up', 'Ligar', 'Reator reiniciado: estados Desligado e Atordoado removidos.', () => { combat.conditions = applyBootUpConditions(combat.conditions) })}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canBootUp}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Ligar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-full"
                    class:act-chat-disabled={!canBootUp}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Ligar', 'Ação Completa: reinicia o mecha e encerra o estado Desligado.')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Programar Completo (Full Tech) -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-full-tech"
                    class:act-unavailable={!canFullTech}
                    disabled={!canFullTech}
                    title={checkActionGate('act_full_tech', 'full_tech', 'full').reason ?? `Programar Completo (Ação Completa Tec. · rola 1d20 + ${pilot.combatStats.techAttack})`}
                    onclick={() => void executeTechAttack('full_tech')}
                  >
                    <span class="act-ico-wrap">
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="act-svg">
                        <path d="M-7.15,799.77l-2.35-2.35v-9.85l2.35-2.35h15.3l2.35,2.35v9.85l-2.35,2.35H-7.15z M-4.84,796.78l4.28-4.28l-4.28-4.28 l-1.29,1.28l2.99,2.99l-2.99,2.99L-4.84,796.78z M2.37,796.46l1.71-0.64l-2.73-7.27l-1.71,0.64L2.37,796.46z M6.01,796.46l1.71-0.64 l-2.73-7.27l-1.7,0.64L6.01,796.46z" />
                      </svg>
                      {#if !canFullTech}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Programar Completo</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-full"
                    class:act-chat-disabled={!canFullTech}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Programar Completo', `Ação Completa Tec. (Sensores ${pilot?.combatStats.sensorRange ?? 0}): executa duas ações tecnológicas ou uma Ação Completa Tec.`, 'attack')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>
              </div>
            </div>

            <hr class="act-divider" />

            <!-- Linha inferior: Sobrecarregar, Suportar, Retaliar, Autodestruir -->
            <div class="act-bottom-grid">
              <!-- Sobrecarregar -->
              <div class="act-pair">
                <button
                  type="button"
                  class="act-btn act-overcharge"
                  class:act-unavailable={!canOvercharge}
                  disabled={!canOvercharge}
                  title={checkActionGate('act_overcharge', 'overcharge', 'overcharge').reason ?? `Sobrecarregar (${OVERCHARGE_COSTS[Math.min(combat.economy.overchargeStep, 3)]} Calor · +1 Ação Rápida)`}
                  onclick={() => void handleOvercharge()}
                >
                  <span class="act-ico-wrap">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="act-svg">
                      <path d="M0.5,782.75l-2.7,4.64l-5.32-0.78l1.95,5.01l-3.93,3.67l5.13,1.6l0.42,5.36l4.45-3.01l4.45,3.01l0.42-5.36l5.13-1.6 l-3.93-3.67l1.95-5.01L3.2,787.4L0.5,782.75z M0.5,786.46l1.72,2.96l3.39-0.5l-1.24,3.2l2.5,2.34l-3.27,1.02l-0.26,3.42l-2.84-1.93 l-2.84,1.93l-0.26-3.42l-3.28-1.02l2.51-2.34l-1.25-3.2l3.39,0.5L0.5,786.46z M2.37,793.01L2.37,793.01c0-1.03-0.84-1.87-1.87-1.87 l0,0c-1.03,0-1.87,0.84-1.87,1.87l0,0c0,1.03,0.84,1.87,1.87,1.87l0,0C1.53,794.87,2.37,794.04,2.37,793.01L2.37,793.01z" />
                    </svg>
                    {#if !canOvercharge}<span class="act-excl" aria-hidden="true">!</span>{/if}
                  </span>
                  <span class="act-lbl">Sobrecarregar</span>
                </button>
                <button
                  type="button"
                  class="act-chat-btn act-chat-overcharge"
                  class:act-chat-disabled={!canOvercharge}
                  title="Enviar para o chat"
                  onclick={() => void sendActionToChat('Sobrecarregar', `Gera ${OVERCHARGE_COSTS[Math.min(combat.economy.overchargeStep, 3)]} de Calor para ganhar +1 Ação Rápida gratuita.`, 'heat')}
                >
                  <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                </button>
              </div>

              <!-- Suportar -->
              <div class="act-pair">
                <button
                  type="button"
                  class="act-btn act-reaction"
                  class:act-unavailable={!canBrace}
                  disabled={!canBrace}
                  title={checkActionGate('act_brace', 'brace', 'reaction').reason ?? 'Suportar (Reação · Resistência ao ataque; aplica Suportando)'}
                  onclick={() => void executeBraceReaction()}
                >
                  <span class="act-ico-wrap">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="act-svg">
                      <path d="M1.38,785.95l-0.01,3.98c1.09,0.12,2.16,0.45,3.22,0.97l1.3-1.95l1.45,0.97l-1.25,1.87c0.79,0.53,1.57,1.15,2.35,1.87 l1.28-0.64l0.78,1.56l-2.31,1.15l-0.45-0.44c-1.15-1.15-2.27-2-3.38-2.61c0.31,0.6,0.5,1.27,0.5,1.99c0,2.4-1.96,4.37-4.37,4.37 s-4.37-1.97-4.37-4.37c0-0.72,0.19-1.39,0.5-1.99c-1.1,0.6-2.23,1.46-3.38,2.61l-0.45,0.44l-2.31-1.15l0.78-1.56l1.28,0.64 c0.77-0.72,1.56-1.34,2.35-1.87l-1.25-1.87l1.45-0.97l1.3,1.95c1.06-0.53,2.14-0.86,3.22-0.97l0.01-3.98H1.38z M-1.25,794.68 c0,0.98,0.77,1.75,1.75,1.75s1.75-0.77,1.75-1.75c0-0.97-0.77-1.75-1.75-1.75S-1.25,793.71-1.25,794.68z" />
                    </svg>
                    {#if !canBrace}<span class="act-excl" aria-hidden="true">!</span>{/if}
                  </span>
                  <span class="act-lbl">Suportar</span>
                </button>
                <button
                  type="button"
                  class="act-chat-btn act-chat-reaction"
                  class:act-chat-disabled={!canBrace}
                  title="Enviar para o chat"
                  onclick={() => void sendActionToChat('Suportar', 'Reação: concede Resistência ao dano recebido de um ataque.')}
                >
                  <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                </button>
              </div>

              <!-- Retaliar -->
              <div class="act-pair">
                <button
                  type="button"
                  class="act-btn act-reaction"
                  class:act-unavailable={!canOverwatch}
                  disabled={!canOverwatch}
                  title={checkActionGate('act_overwatch', 'overwatch', 'reaction').reason ?? 'Retaliar (Reação · Alvejar inimigo que inicia movimento dentro da Ameaça)'}
                  onclick={() => void executeOverwatchReaction()}
                >
                  <span class="act-ico-wrap">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="act-svg">
                      <path d="M1.38,785.95l-0.01,3.98c1.09,0.12,2.16,0.45,3.22,0.97l1.3-1.95l1.45,0.97l-1.25,1.87c0.79,0.53,1.57,1.15,2.35,1.87 l1.28-0.64l0.78,1.56l-2.31,1.15l-0.45-0.44c-1.15-1.15-2.27-2-3.38-2.61c0.31,0.6,0.5,1.27,0.5,1.99c0,2.4-1.96,4.37-4.37,4.37 s-4.37-1.97-4.37-4.37c0-0.72,0.19-1.39,0.5-1.99c-1.1,0.6-2.23,1.46-3.38,2.61l-0.45,0.44l-2.31-1.15l0.78-1.56l1.28,0.64 c0.77-0.72,1.56-1.34,2.35-1.87l-1.25-1.87l1.45-0.97l1.3,1.95c1.06-0.53,2.14-0.86,3.22-0.97l0.01-3.98H1.38z M-1.25,794.68 c0,0.98,0.77,1.75,1.75,1.75s1.75-0.77,1.75-1.75c0-0.97-0.77-1.75-1.75-1.75S-1.25,793.71-1.25,794.68z" />
                    </svg>
                    {#if !canOverwatch}<span class="act-excl" aria-hidden="true">!</span>{/if}
                  </span>
                  <span class="act-lbl">Retaliar</span>
                </button>
                <button
                  type="button"
                  class="act-chat-btn act-chat-reaction"
                  class:act-chat-disabled={!canOverwatch}
                  title="Enviar para o chat"
                  onclick={() => void sendActionToChat('Retaliar', 'Reação: realiza um Alvejar imediato contra alvo movendo-se dentro da Ameaça.')}
                >
                  <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                </button>
              </div>

              <!-- Autodestruir -->
              <div class="act-pair">
                <button
                  type="button"
                  class="act-btn act-danger"
                  class:act-unavailable={!canSelfDestruct}
                  disabled={!canSelfDestruct}
                  title={checkActionGate('act_self_destruct', 'self_destruct', 'quick').reason ?? 'Autodestruir (Ação Rápida · arma explosão do reator em Explosão 2 · 4d6 Explosivo)'}
                  onclick={() => void executeSelfDestruct()}
                >
                  <span class="act-ico-wrap">
                    <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L22 12L12 22L2 12L12 2M11 7V13H13V7H11M11 15V17H13V15H11Z" /></svg>
                    {#if !canSelfDestruct}<span class="act-excl" aria-hidden="true">!</span>{/if}
                  </span>
                  <span class="act-lbl">Autodestruir</span>
                </button>
                <button
                  type="button"
                  class="act-chat-btn act-chat-danger"
                  title="Enviar para o chat"
                  onclick={() => void sendActionToChat('Autodestruir', 'Arma o reator para detonar em Explosão 2 (4d6 Explosivo).', 'heat')}
                >
                  <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                </button>
              </div>
            </div>
          </div>
        {:else if activeTab === 'weapons'}
          {#if weaponMounts.length === 0}
            <div class="empty-tab">Nenhuma arma equipada neste loadout.</div>
          {:else}
            {#each weaponMounts as mountGroup (mountGroup.mountIndex)}
              <section class="mount-group">
                <header class="mount-header">
                  <span class="mount-title">{mountGroup.mountTitle}</span>
                  <span class="mount-badge mono">{mountGroup.mountRaw.toUpperCase()}</span>
                </header>

                <div class="mount-weapons">
                  {#each mountGroup.weapons as { weapon: w, flatIndex } (`${weaponKey(w, flatIndex)}`)}
                    {@const loaded = isWeaponLoaded(w, flatIndex)}
                    {@const destroyed = isWeaponDestroyed(w, flatIndex)}
                    {@const skirmishGate = getWeaponActionState(w, flatIndex, 'skirmish')}
                    {@const barrageGate = getWeaponActionState(w, flatIndex, 'barrage')}
                    <article class="weapon-box" class:is-destroyed={destroyed}>
                      <!-- COMP/CON Weapon Action Bar -->
                      <div class="weapon-action-bar">
                        <div class="action-pair">
                          <button
                            type="button"
                            class="wact-btn wact-quick"
                            disabled={!skirmishGate.allowed}
                            title={skirmishGate.reason ?? 'Alvejar (Ação Rápida · selecionar encaixe e confirmar)'}
                            onclick={() => openWeaponActionModal(w, flatIndex, 'skirmish')}
                          >
                            <svg viewBox="0 0 24 24" class="wact-icon">
                              <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" />
                            </svg>
                            <span>Alvejar</span>
                          </button>
                          <button
                            type="button"
                            class="wact-chat-btn wact-chat-quick"
                            title="Enviar Alvejar para o chat"
                            onclick={() => void sendWeaponToChat(w, 'Alvejar')}
                          >
                            <svg viewBox="0 0 24 24" class="wact-chat-icon">
                              <path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" />
                            </svg>
                          </button>
                        </div>

                        <div class="action-pair">
                          <button
                            type="button"
                            class="wact-btn wact-full"
                            disabled={!barrageGate.allowed}
                            title={barrageGate.reason ?? 'Barragem (Ação Completa · selecionar encaixes e confirmar)'}
                            onclick={() => openWeaponActionModal(w, flatIndex, 'barrage')}
                          >
                            <svg viewBox="0 0 24 24" class="wact-icon">
                              <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L17 9.4V14.6L12 17.5L7 14.6V9.4L12 6.5Z" />
                            </svg>
                            <span>Barragem</span>
                          </button>
                          <button
                            type="button"
                            class="wact-chat-btn wact-chat-full"
                            title="Enviar Barragem para o chat"
                            onclick={() => void sendWeaponToChat(w, 'Barragem')}
                          >
                            <svg viewBox="0 0 24 24" class="wact-chat-icon">
                              <path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" />
                            </svg>
                          </button>
                        </div>

                        <div class="wact-right">
                          <button
                            type="button"
                            class="wact-tool-btn"
                            class:is-unloaded={!loaded}
                            disabled={readOnly}
                            title={loaded ? 'Arma Carregada (clique para descarregar)' : 'Arma Descarregada (clique para recarregar)'}
                            onclick={() => toggleWeaponLoaded(w, flatIndex)}
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="wact-tool-svg">
                              <path
                                d="M-9.28,788.12c1.28,0.34,3.49,2.31,4.9,4.74l1.75,1.15l1.4,2.43l-4.87,2.81l-1.41-2.43l-0.13-2.09 C-9.03,792.3-9.62,789.4-9.28,788.12L-9.28,788.12z M-4.42,785.31c1.28,0.34,3.5,2.31,4.9,4.74l1.75,1.15l1.41,2.43l-3.25,1.87 l-1.41-2.43l-1.75-1.15C-4.16,789.49-4.76,786.59-4.42,785.31L-4.42,785.31z M0.45,782.5c1.28,0.34,3.5,2.31,4.9,4.74l1.75,1.15 l1.4,2.43l-3.24,1.87l-1.4-2.43l-1.75-1.15C0.7,786.68,0.11,783.78,0.45,782.5L0.45,782.5z M-0.29,798.07l0.94,1.62l-4.87,2.81 l-0.94-1.62L-0.29,798.07z M4.57,795.26l0.94,1.62l-3.25,1.87l-0.94-1.62L4.57,795.26z M9.44,792.45l0.94,1.62l-3.24,1.87 l-0.94-1.62L9.44,792.45z"
                              />
                            </svg>
                          </button>

                          <button
                            type="button"
                            class="wact-tool-btn"
                            class:is-destroyed-btn={destroyed}
                            disabled={readOnly}
                            title={destroyed ? 'Arma Destruída (clique para reparar)' : 'Marcar Arma como Destruída'}
                            onclick={() => toggleWeaponDestroyed(w, flatIndex)}
                          >
                            <svg viewBox="0 0 24 24" class="wact-tool-svg">
                              <path d="M2.39 1.73L1.11 3L4 5.89V17L12 21.5L16.39 19.03L20.84 23.48L22.11 22.21L2.39 1.73M6 15.83V7.89L11 10.7V18.64L6 15.83M20 7V15.46L14.54 10L18.69 7.66L12 3.89L9.82 5.12L8.36 3.66L12 1.6L20 7Z" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            class="wact-chat-btn wact-chat-white"
                            title="Enviar arma para o chat"
                            onclick={() => void sendWeaponToChat(w)}
                          >
                            <svg viewBox="0 0 24 24" class="wact-chat-icon">
                              <path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" />
                            </svg>
                          </button>
                        </div>
                      </div>

                      <!-- Weapon Details + Damage Rollers -->
                      <div class="weapon-body">
                        <div class="item-head">
                          <div class="weapon-info">
                            <div class="item-name">
                              <span class:struck={destroyed}>{w.name}</span>
                              {#if destroyed}
                                <span class="state-badge badge-destroyed">DESTRUÍDA</span>
                              {:else if !loaded}
                                <span class="state-badge badge-unloaded">DESCARREGADA</span>
                              {/if}
                            </div>
                            <div class="item-meta mono">
                              {w.size} {w.weaponType}
                              {#if w.range.length > 0} · {formatRange(w.range)}{/if}
                              {#if w.damage.length > 0} · {formatDamage(w.damage)}{/if}
                            </div>
                          </div>

                          {#if w.damage.length > 0}
                            <div class="item-actions">
                              <button
                                type="button"
                                class="btn btn-xs"
                                disabled={destroyed}
                                onclick={() => openWeaponDamageModal(w, flatIndex, false)}
                              >
                                Dano
                              </button>
                              <button
                                type="button"
                                class="btn btn-xs"
                                disabled={destroyed}
                                onclick={() => openWeaponDamageModal(w, flatIndex, true)}
                              >
                                Crít.
                              </button>
                            </div>
                          {/if}
                        </div>

                        {#if w.tags.length > 0}
                          <div class="tags-row">
                            {#each w.tags as tag, tIdx (tIdx)}
                              <span class="tag-chip">{tag.name}</span>
                            {/each}
                          </div>
                        {/if}
                        {#if w.effect}
                          <div class="item-desc">{w.effect}</div>
                        {/if}
                      </div>
                    </article>
                  {/each}
                </div>
              </section>
            {/each}
          {/if}
        {:else if activeTab === 'systems'}
          <div class="item-card core-card">
            <div class="item-head">
              <div>
                <div class="item-name">PODER DE NÚCLEO ({pilot.frameName})</div>
                {#if pilot.coreBonusNames.length > 0}
                  <div class="item-meta">Bônus de Núcleo: {pilot.coreBonusNames.join(', ')}</div>
                {/if}
              </div>
              <button
                type="button"
                class="btn btn-xs"
                class:btn-accent={combat.corePowerReady}
                disabled={readOnly}
                onclick={() => {
                  combat.corePowerReady = !combat.corePowerReady
                  scheduleSave()
                }}
              >
                {combat.corePowerReady ? 'Disponível' : 'Gasto'}
              </button>
            </div>
          </div>

          {#if pilot.systems.length === 0}
            <div class="empty-tab">Nenhum sistema equipado.</div>
          {:else}
            {#each pilot.systems as sys, i (`${sys.id}_${i}`)}
              {@const sysKey = `${sys.id}_${i}`}
              {@const sysDestroyed = (combat.destroyedSystems ?? []).includes(sysKey)}
              <div class="item-card" class:sys-destroyed={sysDestroyed}>
                <div class="item-head">
                  <div class="item-name">
                    <span class:struck={sysDestroyed}>{sys.name}</span>
                    {#if sysDestroyed}
                      <span class="state-badge badge-destroyed">DESTRUÍDO</span>
                    {/if}
                  </div>
                  <div class="item-actions">
                    <span class="tag-chip">{sys.type}</span>
                    {#if !readOnly}
                      <button
                        type="button"
                        class="btn btn-xs"
                        onclick={() => toggleSystemDestroyed(sysKey, sys.name)}
                      >
                        {sysDestroyed ? 'Reparar' : 'Destruir'}
                      </button>
                    {/if}
                    <button
                      type="button"
                      class="btn btn-xs"
                      disabled={sysDestroyed}
                      onclick={() =>
                        void publishCombatChatRoll({
                          category: 'system',
                          title: `Sistema: ${sys.name}`,
                          detail: sys.effect || 'Ativado.',
                          actorName: pilot?.callsign,
                        })}
                    >
                      Chat
                    </button>
                  </div>
                </div>
                {#if sys.effect}
                  <div class="item-desc">{sys.effect}</div>
                {/if}
              </div>
            {/each}
          {/if}
        {:else if activeTab === 'talents'}
          {#if pilot.talents.length === 0}
            <div class="empty-tab">Nenhum talento listado.</div>
          {:else}
            {#each pilot.talents as t (t.id)}
              <div class="item-card">
                <div class="item-head">
                  <div class="item-name">{t.name} (Grau {t.rank})</div>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onclick={() =>
                      void publishCombatChatRoll({
                        category: 'system',
                        title: `Talento: ${t.name}`,
                        detail: t.ranks.map((r) => `Grau ${r.rank} - ${r.name}: ${r.description}`).join(' | '),
                        actorName: pilot?.callsign,
                      })}
                  >
                    Chat
                  </button>
                </div>
                {#each t.ranks as r (r.rank)}
                  <div class="talent-rank">
                    <strong>Grau {r.rank} · {r.name}:</strong>
                    <span>{r.description}</span>
                  </div>
                {/each}
              </div>
            {/each}
          {/if}
        {:else if activeTab === 'conditions'}
          <StatusConditionsGrid
            conditions={combat.conditions}
            {readOnly}
            onChange={handleConditionsChange}
          />
        {:else}
          <div class="checks-panel">
            <div class="item-card">
              <div class="item-head">
                <div>
                  <div class="item-name">Teste de Dano Estrutural</div>
                  <div class="item-meta">Tabela oficial LANCER · Estrutura atual: {combat.structure}/{pilot.vitals.maxStructure}</div>
                </div>
                <button type="button" class="btn btn-primary btn-xs" onclick={() => void triggerStructureCheck()}>
                  Rolar Estrutura
                </button>
              </div>
            </div>

            <div class="item-card">
              <div class="item-head">
                <div>
                  <div class="item-name">Teste de Superaquecimento</div>
                  <div class="item-meta">Tabela oficial LANCER · Estresse atual: {combat.stress}/{pilot.vitals.maxStress}</div>
                </div>
                <button type="button" class="btn btn-accent btn-xs" onclick={() => void triggerStressCheck()}>
                  Rolar Estresse
                </button>
              </div>
            </div>
          </div>
        {/if}
      </section>
    </div>

    <PendingCheckBanner
      pendingChecks={combat.pendingChecks ?? []}
      currentStructure={combat.structure}
      maxStructure={pilot.vitals.maxStructure}
      currentStress={combat.stress}
      maxStress={pilot.vitals.maxStress}
      hullMod={pilot.hase.hull}
      engMod={pilot.hase.eng}
      impaired={statusEval.has('impaired')}
      {destroyableTargets}
      meltdown={combat.meltdown ?? null}
      {burnPromptOpen}
      burnAmount={combat.burn}
      {readOnly}
      onResolveCheck={(id, kind, title, detail, rolls, effects) =>
        void handleResolvePendingCheck(id, kind, title, detail, rolls, effects)}
      onDismissCheck={handleDismissPendingCheck}
      onResolveBurn={(outcome) => void handleResolveBurn(outcome)}
      onCancelBurnPrompt={() => (burnPromptOpen = false)}
    />

    {#if statusNotice}
      <div class="notice-strip" role="status" aria-live="polite">
        <span class="notice-text">{statusNotice}</span>
        <button
          type="button"
          class="notice-close"
          title="Fechar aviso"
          onclick={() => (statusNotice = '')}
        >
          ×
        </button>
      </div>
    {/if}

    <footer class="pilot-footer">
      <button type="button" class="btn btn-accent footer-btn" disabled={readOnly} onclick={() => void endTurn()}>
        Finalizar Turno
      </button>
      <button type="button" class="btn footer-btn" onclick={onOpenChat}>
        Chat da Mesa
      </button>
    </footer>

    {#if actionConfirmModal}
      <WeaponActionConfirmDialog
        mode={actionConfirmModal.mode}
        mounts={weaponMounts}
        presetFlatIndex={actionConfirmModal.presetFlatIndex}
        weaponStates={combat.weaponStates ?? {}}
        economy={normalizeTurnEconomy(combat.economy)}
        rolledWeaponKeys={rolledWeaponsInModal}
        onOpenWeaponAttack={(weapon, flatIndex) => (attackDialogState = { weapon, flatIndex })}
        onOpenWeaponDamage={(weapon, flatIndex) => openWeaponDamageModal(weapon, flatIndex, false)}
        onConfirm={(p) => void handleConfirmWeaponAction(p)}
        onCancel={() => {
          actionConfirmModal = null
          rolledWeaponsInModal = []
        }}
      />
    {/if}

    {#if attackDialogState}
      <WeaponAttackDialog
        weapon={attackDialogState.weapon}
        grit={pilot.grit}
        techAttack={pilot.combatStats.techAttack}
        sensorRange={pilot.combatStats.sensorRange}
        impaired={statusEval.has('impaired')}
        engaged={statusEval.has('engaged')}
        talents={pilot.talents}
        pilotCallsign={pilot.callsign}
        onRollPublished={(p) => handleAttackRollPublished(p)}
        onClose={() => (attackDialogState = null)}
      />
    {/if}

    {#if invadeConfirmOpen}
      <InvadeConfirmDialog
        systems={pilot.systems}
        destroyedSystems={combat.destroyedSystems ?? []}
        sensorRange={pilot.combatStats.sensorRange}
        techAttack={pilot.combatStats.techAttack}
        rolledOptIds={rolledTechKeys}
        onOpenTechAttack={(weapon, optionId) =>
          (attackDialogState = { weapon, flatIndex: -1, trackTechKey: optionId })}
        onConfirm={(p) => void handleConfirmInvade(p)}
        onCancel={() => {
          invadeConfirmOpen = false
          rolledTechKeys = []
        }}
      />
    {/if}

    {#if fullTechConfirmOpen}
      <FullTechConfirmDialog
        systems={pilot.systems}
        destroyedSystems={combat.destroyedSystems ?? []}
        sensorRange={pilot.combatStats.sensorRange}
        techAttack={pilot.combatStats.techAttack}
        rolledSlotKeys={rolledTechKeys}
        onOpenTechAttack={(weapon, slotKey) =>
          (attackDialogState = { weapon, flatIndex: -1, trackTechKey: slotKey })}
        onConfirm={(p) => void handleConfirmFullTech(p)}
        onCancel={() => {
          fullTechConfirmOpen = false
          rolledTechKeys = []
        }}
      />
    {/if}

    {#if damageDialogState}
      <WeaponDamageDialog
        weapon={damageDialogState.weapon}
        initialCrit={damageDialogState.initialCrit}
        {readOnly}
        onPublishRoll={(p) => handleDamageRollPublished(p)}
        onClose={() => (damageDialogState = null)}
      />
    {/if}
  {/if}
</div>

<style>
  .pilot-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .pilot-scroll {
    flex: 1 1 auto;
    overflow-y: auto;
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .state-box {
    padding: 20px;
    text-align: center;
    color: var(--subtle);
    font-size: 13px;
  }

  .state-box.error {
    color: var(--error);
  }

  .readonly-banner {
    padding: 5px 8px;
    background: var(--surface);
    border: 1px solid var(--info);
    color: var(--text);
    font-size: 11px;
    font-weight: 600;
  }

  .active-rules-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .rule-badge {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 2px 6px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
    color: var(--text);
  }

  .rule-badge.tone-warning {
    border-color: var(--warning);
    color: var(--warning);
  }

  .rule-badge.tone-error {
    border-color: var(--error);
    color: var(--error);
  }

  .rule-badge.tone-info {
    border-color: var(--secondary);
    color: var(--secondary);
  }

  .sys-destroyed {
    border-color: var(--error);
    opacity: 0.72;
  }

  .actions-strip {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .actions-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  .actions-overline {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--subtle);
  }

  .action-tiles-row {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
  }

  .action-tile {
    flex: 1 1 0;
    min-width: 0;
    height: 32px;
    padding: 0 4px;
    border: 1px solid transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: opacity 0.12s ease, background-color 0.12s ease;
  }

  .tile-svg {
    width: 21px;
    height: 21px;
    fill: var(--stark);
  }

  .tile-protocol {
    background: var(--secondary);
  }

  .tile-full,
  .tile-quick {
    background: var(--info);
  }

  .tile-move {
    background: var(--primary);
  }

  .tile-overcharge {
    background: var(--warning);
  }

  .tile-overcharge .tile-svg {
    fill: var(--anti);
  }

  .tile-reaction {
    background: var(--action-reaction);
  }

  .action-tile.spent {
    background: var(--surface);
    border-color: var(--panel-border);
    opacity: 0.35;
  }

  .action-tile.spent .tile-svg {
    fill: var(--subtle);
  }

  .tile-swap {
    color: var(--subtle);
    font-size: 13px;
    font-weight: 700;
    flex-shrink: 0;
    padding: 0 1px;
  }

  .acc-control {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .acc-lbl {
    font-size: 11px;
    color: var(--subtle);
    font-weight: 600;
  }

  .acc-val {
    min-width: 24px;
    text-align: center;
    font-weight: 800;
    color: var(--text);
  }

  .notice-strip {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: var(--panel);
    border-top: 1px solid var(--panel-border);
    border-left: 3px solid var(--secondary);
    font-size: 12px;
    color: var(--stark);
  }

  .notice-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .notice-close {
    flex-shrink: 0;
    border: none;
    background: transparent;
    color: var(--subtle);
    font-size: 14px;
    line-height: 1;
    padding: 0 3px;
  }

  .notice-close:hover {
    color: var(--stark);
  }

  .subtabs {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--panel-border);
    padding-bottom: 6px;
  }

  .subtab {
    padding: 4px 9px;
    background: transparent;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
  }

  .subtab.active {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--stark);
  }

  .tab-content {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  /* COMP/CON Actions Panel */
  .cc-actions-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
  }

  .act-divider {
    border: none;
    border-top: 1px solid var(--panel-border);
    margin: 2px 0;
  }

  .act-row-single {
    display: flex;
    width: 100%;
  }

  .act-two-col {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    align-items: start;
  }

  .act-col {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }

  .act-bottom-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 8px;
  }

  .act-pair {
    display: flex;
    align-items: center;
    width: 100%;
    min-width: 0;
  }

  .act-btn {
    flex: 1 1 auto;
    min-width: 0;
    height: 28px;
    padding: 0 7px;
    border: none;
    border-radius: 0;
    color: var(--stark);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    transition: opacity 0.12s ease, background-color 0.12s ease;
  }

  .act-lbl {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .act-ico-wrap {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .act-svg {
    width: 16px;
    height: 16px;
    fill: currentColor;
  }

  .act-excl {
    margin-left: -3px;
    font-size: 12px;
    font-weight: 900;
    color: var(--error);
    line-height: 1;
  }

  .act-protocol {
    background: var(--secondary);
  }

  .act-quick,
  .act-quick-tech {
    background: var(--info);
  }

  .act-full,
  .act-full-tech {
    background: var(--weapon);
    border: 1px solid var(--info);
  }

  .act-overcharge {
    background: var(--warning);
    color: var(--anti);
  }

  .act-reaction {
    background: var(--action-reaction);
  }

  .act-danger {
    background: var(--error);
  }

  .act-btn:hover:not(:disabled) {
    opacity: 0.9;
  }

  .act-btn.act-unavailable,
  .act-btn:disabled {
    background: var(--panel);
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    opacity: 0.65;
    cursor: not-allowed;
  }

  .act-btn.act-unavailable .act-svg {
    fill: var(--error);
  }

  .act-chat-btn {
    width: 28px;
    height: 28px;
    margin-left: 4px;
    padding: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    opacity: 0.7;
    transition: opacity 0.12s ease, background-color 0.12s ease;
  }

  .act-chat-btn:hover {
    opacity: 1;
    background: var(--surface-hover);
  }

  .act-chat-svg {
    width: 15px;
    height: 15px;
    fill: currentColor;
  }

  .act-chat-protocol {
    color: var(--secondary);
  }

  .act-chat-quick {
    color: var(--info);
  }

  .act-chat-full {
    color: var(--secondary);
  }

  .act-chat-overcharge {
    color: var(--warning);
  }

  .act-chat-reaction {
    color: var(--action-reaction);
  }

  .act-chat-danger {
    color: var(--error);
  }

  .act-chat-restore {
    color: var(--text);
  }

  .act-chat-disabled {
    color: var(--subtle);
    opacity: 0.55;
  }

  .empty-tab {
    padding: 16px;
    text-align: center;
    color: var(--subtle);
    font-size: 12px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
  }

  .item-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .core-card {
    border-left: 3px solid var(--secondary);
  }

  .item-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .item-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--stark);
  }

  .item-meta {
    font-size: 11px;
    color: var(--subtle);
  }

  .item-actions {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tags-row {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tag-chip {
    font-size: 10px;
    padding: 1px 5px;
    border: 1px solid var(--panel-border);
    color: var(--text);
  }

  .item-desc {
    font-size: 12px;
    color: var(--subtle);
    line-height: 1.4;
  }

  .talent-rank {
    font-size: 12px;
    color: var(--subtle);
    line-height: 1.35;
    border-top: 1px solid var(--panel-border);
    padding-top: 4px;
  }

  .talent-rank strong {
    color: var(--text);
  }

  .checks-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .mount-group {
    border: 1px solid var(--panel-border);
    background: var(--bg);
    display: flex;
    flex-direction: column;
  }

  .mount-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    background: var(--surface);
    border-bottom: 1px solid var(--panel-border);
    border-left: 3px solid var(--primary);
  }

  .mount-title {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text);
  }

  .mount-badge {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border: 1px solid var(--panel-border);
    color: var(--subtle);
  }

  .mount-weapons {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px;
  }

  .weapon-box {
    border: 1px solid var(--panel-border);
    background: var(--surface);
    display: flex;
    flex-direction: column;
  }

  .weapon-box.is-destroyed {
    border-color: var(--error);
    opacity: 0.72;
  }

  .weapon-action-bar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    background: var(--panel);
    border-bottom: 1px solid var(--panel-border);
    flex-wrap: wrap;
  }

  .action-pair {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .wact-btn {
    height: 28px;
    padding: 0 8px;
    border: none;
    color: var(--stark);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    transition: background-color 0.12s ease, opacity 0.12s ease;
  }

  .wact-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .wact-quick {
    background: var(--info);
  }

  .wact-quick:hover:not(:disabled) {
    background: var(--secondary);
  }

  .wact-full {
    background: var(--weapon);
    border: 1px solid var(--info);
  }

  .wact-full:hover:not(:disabled) {
    background: var(--info);
  }

  .wact-icon {
    width: 15px;
    height: 15px;
    fill: currentColor;
    flex-shrink: 0;
  }

  .wact-chat-btn {
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    opacity: 0.75;
    transition: opacity 0.12s ease, background-color 0.12s ease;
  }

  .wact-chat-btn:hover {
    opacity: 1;
    background: var(--surface-hover);
  }

  .wact-chat-quick {
    color: var(--info);
  }

  .wact-chat-full {
    color: var(--secondary);
  }

  .wact-chat-white {
    color: var(--stark);
  }

  .wact-chat-icon {
    width: 15px;
    height: 15px;
    fill: currentColor;
  }

  .wact-right {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .wact-tool-btn {
    width: 28px;
    height: 26px;
    padding: 0;
    border: 1px solid var(--primary);
    background: var(--primary);
    color: var(--stark);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }

  .wact-tool-btn:hover:not(:disabled) {
    background: var(--active);
    border-color: var(--active);
  }

  .wact-tool-btn.is-unloaded {
    background: var(--bg);
    border-color: var(--warning);
    color: var(--warning);
  }

  .wact-tool-btn.is-destroyed-btn {
    background: var(--bg);
    border-color: var(--error);
    color: var(--error);
  }

  .wact-tool-svg {
    width: 17px;
    height: 17px;
    fill: currentColor;
  }

  .weapon-body {
    padding: 7px 9px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .weapon-info {
    min-width: 0;
    flex: 1 1 auto;
  }

  .struck {
    text-decoration: line-through;
    color: var(--subtle);
  }

  .state-badge {
    margin-left: 6px;
    font-size: 9px;
    font-weight: 800;
    padding: 1px 5px;
    letter-spacing: 0.06em;
    border: 1px solid currentColor;
    vertical-align: middle;
  }

  .badge-destroyed {
    color: var(--error);
  }

  .badge-unloaded {
    color: var(--warning);
  }

  .pilot-footer {
    display: flex;
    gap: 6px;
    padding: 6px 10px;
    background: var(--surface);
    border-top: 1px solid var(--panel-border);
    flex-shrink: 0;
  }

  .footer-btn {
    flex: 1 1 0;
  }
</style>
