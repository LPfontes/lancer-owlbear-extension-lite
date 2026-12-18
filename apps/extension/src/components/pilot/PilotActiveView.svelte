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
    calcLimitedMaxUses,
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
    inspectEquipmentTags,
    inspectWeaponTags,
    isDestroyableEquipment,
    isInDangerZone,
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
    formatDamageListPt,
    formatRangeListPt,
    localizeSystemType,
    localizeWeaponProfile,
  } from '../../lib/lancerTerms.ts'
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
  import D20RollDialog, { type GenericD20RollConfig } from './D20RollDialog.svelte'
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
  type PilotSectionKey = 'actions' | 'weapons' | 'systems' | 'traits' | 'talents' | 'conditions' | 'checks'
  let openSections = $state<Record<PilotSectionKey, boolean>>({
    actions: true,
    weapons: false,
    systems: false,
    traits: false,
    talents: false,
    conditions: false,
    checks: false,
  })

  function stripHtmlText(v: unknown): string {
    return typeof v === 'string'
      ? v.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim()
      : ''
  }

  function getEmbeddedFrameData(p: ActivePilotSheet): Record<string, unknown> | undefined {
    const rawMechs = Array.isArray(p.rawSource?.mechs)
      ? (p.rawSource.mechs as Record<string, unknown>[])
      : []
    const matched = rawMechs.find((m) => String(m?.id ?? '') === p.mechId) ?? rawMechs[0]
    return matched?.frameData as Record<string, unknown> | undefined
  }

  let coreSystemInfo = $derived.by(() => {
    const p = pilot
    if (!p) return null
    if (p.coreSystem) return p.coreSystem
    const fData = getEmbeddedFrameData(p)
    const cs = fData?.core_system as Record<string, unknown> | undefined
    if (!cs || typeof cs !== 'object') return null
    const name = stripHtmlText(cs.name)
    const activeName = stripHtmlText(cs.active_name) || name
    const activeEffect = stripHtmlText(cs.active_effect)
    const description = stripHtmlText(cs.description)
    const passiveName = stripHtmlText(cs.passive_name)
    const passiveEffect = stripHtmlText(cs.passive_effect)
    const activation = stripHtmlText(cs.activation) || 'Protocol'
    if (!name && !activeEffect && !passiveEffect && !description) return null
    return {
      name: name || activeName || 'Sistema CORE',
      description,
      activeName,
      activeEffect,
      activation,
      ...(passiveName ? { passiveName } : {}),
      ...(passiveEffect ? { passiveEffect } : {}),
    }
  })

  let frameTraitsList = $derived.by(() => {
    const p = pilot
    if (!p) return []
    if (p.frameTraits && p.frameTraits.length > 0) return p.frameTraits
    const fData = getEmbeddedFrameData(p)
    const rawTraits = Array.isArray(fData?.traits) ? (fData.traits as Record<string, unknown>[]) : []
    return rawTraits
      .map((tr) => {
        const name = stripHtmlText(tr?.name)
        if (!name) return null
        const description = stripHtmlText(tr?.description)
        const useVal = stripHtmlText(tr?.use)
        return {
          name,
          description,
          ...(useVal ? { use: useVal } : {}),
        }
      })
      .filter((tr): tr is NonNullable<typeof tr> => tr !== null)
  })

  function toggleSection(key: PilotSectionKey) {
    openSections = { ...openSections, [key]: !openSections[key] }
  }
  let accDiff = $state(0)
  let statusNotice = $state('')
  let stabilizePickerOpen = $state(false)
  let burnPromptOpen = $state(false)
  let actionConfirmModal = $state<{
    mode: 'skirmish' | 'barrage'
    presetFlatIndex: number | null
  } | null>(null)
  let rolledWeaponsInModal = $state<string[]>([])
  let critWeaponsInModal = $state<string[]>([])
  let expandedDescriptions = $state<Record<string, boolean>>({})

  function toggleDesc(key: string) {
    expandedDescriptions = {
      ...expandedDescriptions,
      [key]: !expandedDescriptions[key],
    }
  }
  let invadeConfirmOpen = $state(false)
  let fullTechConfirmOpen = $state(false)
  let rolledTechKeys = $state<string[]>([])
  let attackDialogState = $state<{
    weapon: ActiveWeaponView
    flatIndex: number
    trackTechKey?: string
  } | null>(null)
  let genericRollState = $state<{
    config: GenericD20RollConfig
    actionSpent: boolean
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
    limitedUses: {},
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

  const RANGE_ICONS: Record<string, { label: string; path: string }> = {
    range: {
      label: 'Alcance',
      path: 'M5.87,783.73l3.42,3.42l1.21-1.21l-3.42-3.42L5.87,783.73z M7.58,784.23L-7.79,799.6l1.21,1.21l15.38-15.38L7.58,784.23z M2.43,793.25l-2.66-2.67l-1.21,1.21l2.66,2.67L2.43,793.25z M-9.5,799.06l3.42,3.42l1.21-1.21l-3.42-3.42L-9.5,799.06z',
    },
    threat: {
      label: 'Ameaça',
      path: 'M0.51,798.62l2.32-2.32l3.42,3.42l-1.33,1.33l1.46,1.46l4.12-4.12l-1.46-1.46l-1.33,1.33l-3.42-3.42l2.34-2.34l-2.34-2.34 l3.41-3.42l1.33,1.33l1.46-1.46l-4.12-4.12l-1.46,1.46l1.33,1.34l-3.41,3.41l-2.33-2.33l-2.33,2.33l-3.42-3.42l1.33-1.33l-1.46-1.46 l-4.12,4.12l1.46,1.46l1.33-1.33l3.42,3.42l-2.33,2.33l2.33,2.33l-3.42,3.42l-1.33-1.33l-1.46,1.46l4.12,4.12l1.46-1.46l-1.33-1.34 l3.42-3.42L0.51,798.62z M0.51,788.32l4.18,4.18l-4.18,4.18l-4.18-4.18L0.51,788.32z',
    },
    line: {
      label: 'Linha',
      path: 'M8.21,783.44l-16.37,16.37l-1.34-1.34l15.04-15.03H8.21z M9.55,787.47L-5.48,802.5l-1.33-1.34l16.37-16.37V787.47z M10.5,782.5v7.57H8.61v-5.67H2.93v-1.89H10.5z',
    },
    cone: {
      label: 'Cone',
      path: 'M-4.14,782.5l-5.36,20l20-5.36l-0.24-0.87c-1.8-6.49-7.03-11.72-13.52-13.52L-4.14,782.5z M-2.86,784.75 c5.64,1.76,9.34,5.46,11.11,11.1l-15.17,4.07L-2.86,784.75z',
    },
    blast: {
      label: 'Explosão',
      path: 'M10.5,792.5c0-2.7-1.17-5.31-2.93-7.07S3.2,782.5,0.5,782.5c-2.7,0-5.31,1.17-7.07,2.93s-2.93,4.37-2.93,7.07 c0,2.7,1.17,5.31,2.93,7.07c1.76,1.76,4.37,2.93,7.07,2.93c2.7,0,5.31-1.17,7.07-2.93C9.33,797.81,10.5,795.2,10.5,792.5L10.5,792.5 z M6.28,798.29c-1.53,1.53-3.46,2.39-5.78,2.39c-2.33,0-4.25-0.87-5.79-2.39c-1.53-1.53-2.39-3.46-2.39-5.79 c0-2.33,0.87-4.25,2.39-5.79c1.53-1.53,3.46-2.39,5.79-2.39c2.33,0,4.25,0.87,5.78,2.39c1.53,1.53,2.39,3.46,2.39,5.79 C8.68,794.83,7.81,796.75,6.28,798.29L6.28,798.29z M-0.43,794.02v3.64h1.82v-3.64H-0.43z M-0.43,787.35v3.64h1.82v-3.64H-0.43z M-4.66,793.4h3.64v-1.82h-3.64V793.4z M2.01,793.4h3.64v-1.82H2.01V793.4z',
    },
    burst: {
      label: 'Rajada',
      path: 'M10.5,792.5c0-2.7-1.17-5.31-2.93-7.07S3.2,782.5,0.5,782.5c-2.7,0-5.31,1.17-7.07,2.93s-2.93,4.37-2.93,7.07 c0,2.7,1.17,5.31,2.93,7.07c1.76,1.76,4.37,2.93,7.07,2.93c2.7,0,5.31-1.17,7.07-2.93C9.33,797.81,10.5,795.2,10.5,792.5L10.5,792.5 z M6.28,798.29c-1.53,1.53-3.46,2.39-5.78,2.39c-2.33,0-4.25-0.87-5.79-2.39c-1.53-1.53-2.39-3.46-2.39-5.79 c0-2.33,0.87-4.25,2.39-5.79c1.53-1.53,3.46-2.39,5.79-2.39c2.33,0,4.25,0.87,5.78,2.39c1.53,1.53,2.39,3.46,2.39,5.79 C8.68,794.83,7.81,796.75,6.28,798.29L6.28,798.29z M-4.04,792.5l4.54,4.54l4.54-4.54l-4.54-4.54L-4.04,792.5z',
    },
  }

  const DAMAGE_ICONS: Record<string, { label: string; cls: string; path: string; flipX?: boolean }> = {
    kinetic: {
      label: 'Cinético',
      cls: 'dmg-kinetic',
      path: 'M0.5,785.5c-1.86,0-3.74,0.84-4.95,2.05c-1.21,1.21-2.05,3.09-2.05,4.95s0.84,3.74,2.05,4.95c1.21,1.21,3.09,2.05,4.95,2.05 s3.74-0.84,4.95-2.05c1.21-1.21,2.05-3.09,2.05-4.95s-0.84-3.74-2.05-4.95C4.24,786.34,2.36,785.5,0.5,785.5z M4.03,788.97 c0.96,0.96,1.46,2.08,1.46,3.53s-0.5,2.57-1.46,3.53c-0.96,0.96-2.08,1.46-3.53,1.46s-2.57-0.5-3.53-1.46s-1.46-2.08-1.46-3.53 s0.5-2.57,1.46-3.53s2.08-1.46,3.53-1.46S3.07,788.01,4.03,788.97z M-9.5,802.5c5-8,12-15,20-20C5.5,790.5-1.5,797.5-9.5,802.5 L-9.5,802.5z',
    },
    energy: {
      label: 'Energético',
      cls: 'dmg-energy',
      flipX: true,
      path: 'M-1.17,782.5l8.33,11.67H0.5l1.67,8.33l-8.33-11.67H0.5L-1.17,782.5z',
    },
    explosive: {
      label: 'Explosivo',
      cls: 'dmg-explosive',
      path: 'M0.5,802.5l-1.46-6.56l-4,2.01l2.01-4l-6.55-1.45l6.55-1.46l-2.01-4l4,2.01l1.46-6.56l1.45,6.56l4-2.01l-2.01,4l6.56,1.46 l-6.56,1.45l2.01,4l-4-2.01L0.5,802.5z',
    },
    burn: {
      label: 'Queimadura',
      cls: 'dmg-burn',
      path: 'M1.4,782.5c0,0-0.9,1.8-0.9,4.49c0,1.79,0.9,1.79,1.8,3.59c0.54,1.07,0.9,2.65,1.8,2.7c1.85,0.09,0.9-3.59,0.9-3.59 s2.69,2.7,2.69,8.09c0,1.95-1.59,3.35-3.32,4.24c0.34-0.49,0.58-1.01,0.63-1.55c0.23-2.33-5.39-5.39-5.39-5.39s-3.59,3.47-3.59,5.39 c0,0.77,0.43,1.47,1.06,2.04c-1.9-0.71-3.75-2.1-3.75-4.73c0-3.6,2.08-3.68,2.7-6.29c0.34-1.46,0-1.8,0.9-3.59 C-2.23,786.17,1.4,782.5,1.4,782.5L1.4,782.5z',
    },
    heat: {
      label: 'Calor',
      cls: 'dmg-heat',
      path: 'M1.83,782.5c1.39,0,2.5,1.12,2.5,2.5v10.01c1.05,0.79,1.67,2.02,1.67,3.33c0,2.3-1.87,4.17-4.17,4.17 c-2.3,0-4.17-1.87-4.17-4.17c0-1.31,0.62-2.54,1.67-3.33V785C-0.67,783.62,0.45,782.5,1.83,782.5z M2.67,790H1v5.98 c-1,0.35-1.67,1.29-1.67,2.35c0,1.38,1.12,2.5,2.5,2.5c1.38,0,2.5-1.12,2.5-2.5c0-1.06-0.67-2-1.67-2.35V790z M-2.33,790.83h-3.33 v1.67h3.33V790.83z M-2.33,786.67h-3.33v1.67h3.33V786.67z',
    },
    variable: {
      label: 'Variável',
      cls: 'dmg-variable',
      path: 'M7.51,788.4c1.65,0,2.99-1.32,2.99-2.95l0,0c0-1.63-1.34-2.95-2.99-2.95l0,0c-1.65,0-2.99,1.32-2.99,2.95l0,0 C4.52,787.08,5.86,788.4,7.51,788.4L7.51,788.4z M-6.51,802.5c1.65,0,2.99-1.32,2.99-2.95l0,0c0-1.63-1.34-2.95-2.99-2.95l0,0 c-1.65,0-2.99,1.32-2.99,2.95l0,0C-9.5,801.18-8.16,802.5-6.51,802.5L-6.51,802.5z M0.57,795.42c1.65,0,2.99-1.32,2.99-2.95l0,0 c0-1.63-1.34-2.95-2.99-2.95l0,0c-1.65,0-2.99,1.32-2.99,2.95l0,0C-2.42,794.1-1.08,795.42,0.57,795.42L0.57,795.42L0.57,795.42z',
    },
  }

  function getRangeIcon(type: string) {
    const k = type.toLowerCase()
    if (k.includes('threat') || k.includes('amea')) return RANGE_ICONS.threat
    if (k.includes('line') || k.includes('linh')) return RANGE_ICONS.line
    if (k.includes('cone')) return RANGE_ICONS.cone
    if (k.includes('blast') || k.includes('explos')) return RANGE_ICONS.blast
    if (k.includes('burst') || k.includes('rajad')) return RANGE_ICONS.burst
    return RANGE_ICONS.range
  }

  function getDamageIcon(type: string) {
    const k = type.toLowerCase()
    if (k.includes('energ')) return DAMAGE_ICONS.energy
    if (k.includes('explos')) return DAMAGE_ICONS.explosive
    if (k.includes('burn') || k.includes('queim')) return DAMAGE_ICONS.burn
    if (k.includes('heat') || k.includes('calor')) return DAMAGE_ICONS.heat
    if (k.includes('variab') || k.includes('variáv')) return DAMAGE_ICONS.variable
    return DAMAGE_ICONS.kinetic
  }

  function formatRange(range: Array<{ type: string; val: number }>): string {
    return formatRangeListPt(range, '')
  }

  function formatDamage(damage: Array<{ type: string; val: string }>): string {
    return formatDamageListPt(damage, '')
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
            limitedUses: parsed.limitedUses ?? {},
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
            limitedUses: {},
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
  let inDangerZone = $derived(
    pilot ? isInDangerZone(combat.heat, pilot.vitals.heatcap) : false
  )

  function getLimitedState(
    key: string,
    tags: Array<{ id: string; name: string; val?: number | string }>,
    fallbackMax?: number,
    fallbackUses?: number
  ): { max: number; remaining: number } | null {
    const summary = inspectEquipmentTags(tags)
    const eng = pilot?.hase.eng ?? 0
    const max =
      summary.limited > 0
        ? calcLimitedMaxUses(summary.limited, eng)
        : fallbackMax && fallbackMax > 0
          ? fallbackMax
          : 0
    if (max <= 0) return null
    const stored = combat.limitedUses?.[key]
    const remaining =
      typeof stored === 'number'
        ? Math.max(0, Math.min(max, stored))
        : typeof fallbackUses === 'number'
          ? Math.max(0, Math.min(max, fallbackUses))
          : max
    return { max, remaining }
  }

  function adjustLimitedUses(key: string, label: string, max: number, delta: number) {
    if (readOnly || max <= 0) return
    const cur = combat.limitedUses?.[key] ?? max
    const next = Math.max(0, Math.min(max, cur + delta))
    combat.limitedUses = { ...(combat.limitedUses ?? {}), [key]: next }
    scheduleSave()
    statusNotice = `${label}: cargas ${next}/${max}.`
  }

  function setLimitedUses(key: string, label: string, max: number, n: number) {
    if (readOnly || max <= 0) return
    const cur = combat.limitedUses?.[key] ?? max
    const next = cur === 1 && n === 1 ? 0 : Math.max(0, Math.min(max, n))
    combat.limitedUses = { ...(combat.limitedUses ?? {}), [key]: next }
    scheduleSave()
    statusNotice = `${label}: cargas ${next}/${max}.`
  }

  function resetLimitedUses(key: string, label: string, max: number) {
    if (readOnly || max <= 0) return
    combat.limitedUses = { ...(combat.limitedUses ?? {}), [key]: max }
    scheduleSave()
    statusNotice = `${label}: cargas restauradas (${max}/${max}).`
  }

  let boostUsedThisTurn = $derived(
    (combat.economy.usedActionsThisTurn ?? []).includes('act_boost')
  )
  let destroyableTargets = $derived.by<DestroyableTargetOption[]>(() => {
    if (!pilot) return []
    const options: DestroyableTargetOption[] = []
    for (const grp of weaponMounts) {
      const liveWeapons = grp.weapons.filter(({ weapon, flatIndex }) => {
        const wKey = weaponKey(weapon, flatIndex)
        const lim = getLimitedState(wKey, weapon.tags, weapon.maxUses, weapon.uses)
        return isDestroyableEquipment({
          destroyed: isWeaponDestroyed(weapon, flatIndex),
          tags: weapon.tags,
          usesRemaining: lim?.remaining,
        })
      })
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
      const destroyed = (combat.destroyedSystems ?? []).includes(sysKey)
      const lim = getLimitedState(`sys_${sysKey}`, sys.tags, sys.maxUses, sys.uses)
      if (
        isDestroyableEquipment({
          destroyed,
          tags: sys.tags,
          usesRemaining: lim?.remaining,
        })
      ) {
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
    const lim = getLimitedState(weaponKey(w, flatIndex), w.tags, w.maxUses, w.uses)
    const tagCheck = canFireWeaponWithTags(tagInfo, {
      loaded,
      destroyed,
      mode,
      economy: combat.economy,
      usesRemaining: lim?.remaining,
      inDangerZone,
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
    critWeaponsInModal = []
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
    const nextLimitedUses = { ...(combat.limitedUses ?? {}) }
    let unloadedAny = false
    let spentLimitedAny = false

    for (const { weapon: w, flatIndex } of payload.selectedWeapons) {
      const tagInfo = inspectWeaponTags(w.tags, w.size)
      const k = weaponKey(w, flatIndex)
      if (tagInfo.loading) {
        nextWeaponStates[k] = { ...(nextWeaponStates[k] ?? {}), loaded: false }
        unloadedAny = true
      }
      if (tagInfo.limited > 0) {
        const lim = getLimitedState(k, w.tags, w.maxUses, w.uses)
        if (lim) {
          nextLimitedUses[k] = Math.max(0, lim.remaining - 1)
          spentLimitedAny = true
        }
      }
      if (tagInfo.heatSelf > 0) {
        totalHeatSelf += tagInfo.heatSelf
      }
    }

    if (unloadedAny) {
      combat.weaponStates = nextWeaponStates
    }
    if (spentLimitedAny) {
      combat.limitedUses = nextLimitedUses
    }
    if (totalHeatSelf > 0) {
      const heatRes = applyHeatWithRules(currentPilotVitals(), totalHeatSelf)
      applyVitalResult(heatRes)
    }

    combat.conditions = dropHiddenCondition(combat.conditions).next
    actionConfirmModal = null
    rolledWeaponsInModal = []
    critWeaponsInModal = []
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
        if (payload.isCrit) {
          if (!critWeaponsInModal.includes(k)) {
            critWeaponsInModal = [...critWeaponsInModal, k]
          }
        } else {
          critWeaponsInModal = critWeaponsInModal.filter((item) => item !== k)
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
      localizeWeaponProfile(w.size, w.weaponType),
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
    statusNotice = `Sobrecarga: +${dmg.total} Calor${stressNote}`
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
  let canGrapple = $derived(checkActionGate('act_grapple', 'grapple', 'quick').allowed)
  let canRam = $derived(checkActionGate('act_ram', 'ram', 'quick').allowed)
  let canInvade = $derived(checkActionGate('act_invade', 'invade', 'quick').allowed)
  let canHide = $derived(checkActionGate('act_hide', 'hide', 'quick').allowed)
  let canSearch = $derived(checkActionGate('act_search', 'search', 'quick').allowed)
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
    const csTitle = coreSystemInfo?.activeName
      ? `${coreSystemInfo.activeName} (${pilot.frameName})`
      : `Ativar Frame CORE System (${pilot.frameName})`
    const csDetail = coreSystemInfo?.activeEffect
      ? `${coreSystemInfo.name ? `${coreSystemInfo.name}: ` : ''}${coreSystemInfo.activeEffect}`
      : `Sistema CORE de ${pilot.mechName} ativado (1 Poder de Núcleo gasto).`
    await sendActionToChat(csTitle, csDetail)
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

  function openQuickD20Dialog(opts: {
    actionId: string
    actionKey: CombatActionKey
    kicker: string
    title: string
    subtitle: string
    effectText: string
    modifierLabel: string
    baseModifier: number
    category: 'attack' | 'check'
    dieRole: 'd20' | 'check'
    dropsHidden: boolean
    includeAttackOpts: boolean
  }) {
    if (!pilot || !checkActionGate(opts.actionId, opts.actionKey, 'quick').allowed) return
    genericRollState = {
      actionSpent: false,
      config: {
        id: `${opts.actionId}_${Date.now()}`,
        kicker: opts.kicker,
        title: opts.title,
        subtitle: opts.subtitle,
        effectText: opts.effectText,
        modifierLabel: opts.modifierLabel,
        baseModifier: opts.baseModifier,
        category: opts.category,
        dieRole: opts.dieRole,
        initialAccDiff: accDiff,
        accentTone: 'quick',
        dropsHidden: opts.dropsHidden,
        spendAction: {
          actionId: opts.actionId,
          actionKey: opts.actionKey,
          slot: 'quick',
        },
        accOptions: opts.includeAttackOpts
          ? [{ id: 'lockon', label: 'Trava de Mira (+1 P)', delta: 1, note: 'Trava de Mira' }]
          : [],
        diffOptions: [
          {
            id: 'impaired',
            label: 'Impedido (+1 Dif)',
            delta: -1,
            defaultChecked: statusEval.has('impaired'),
            note: 'Impedido',
          },
          ...(opts.includeAttackOpts
            ? [{ id: 'braced', label: 'Alvo Suportando (+1 Dif)', delta: -1, note: 'Alvo Suportando' }]
            : []),
        ],
      },
    }
  }

  async function handleGenericRollPublished(payload: {
    category: 'attack' | 'check'
    title: string
    detail: string
    rollTotal: number
    rollBreakdown: string
    isCrit: boolean
    actorName: string
    visualDice?: VisualDieSpec[]
  }) {
    if (genericRollState && !genericRollState.actionSpent && genericRollState.config.spendAction) {
      const sa = genericRollState.config.spendAction
      genericRollState.actionSpent = true
      syncEconomy(spendEconomyAction(combat.economy, sa.actionId, sa.slot))
      if (genericRollState.config.dropsHidden) {
        combat.conditions = dropHiddenCondition(combat.conditions).next
      }
      scheduleSave()
    }
    await publishCombatChatRoll(payload)
    statusNotice = `${payload.title}: ${payload.rollTotal}${payload.isCrit ? ' (CRÍTICO!)' : ''}`
  }

  function executeGrappleAction() {
    if (!pilot) return
    openQuickD20Dialog({
      actionId: 'act_grapple',
      actionKey: 'grapple',
      kicker: 'AÇÃO RÁPIDA · CORPO A CORPO',
      title: 'Agarrar',
      subtitle: 'Alvo Adjacente // vs Evasão',
      effectText:
        'No acerto: ambos ficam Engajados; o combatente de menor porte fica Imobilizado.',
      modifierLabel: 'Brio',
      baseModifier: pilot.grit,
      category: 'attack',
      dieRole: 'd20',
      dropsHidden: true,
      includeAttackOpts: true,
    })
  }

  function executeRamAction() {
    if (!pilot) return
    openQuickD20Dialog({
      actionId: 'act_ram',
      actionKey: 'ram',
      kicker: 'AÇÃO RÁPIDA · CORPO A CORPO',
      title: 'Empurrar',
      subtitle: 'Alvo Adjacente // vs Evasão',
      effectText:
        'No acerto: empurra o alvo 1 espaço em linha reta para longe de você e você pode derrubá-lo Prostrado.',
      modifierLabel: 'Brio',
      baseModifier: pilot.grit,
      category: 'attack',
      dieRole: 'd20',
      dropsHidden: true,
      includeAttackOpts: true,
    })
  }

  function executeSearchAction() {
    if (!pilot) return
    openQuickD20Dialog({
      actionId: 'act_search',
      actionKey: 'search',
      kicker: 'AÇÃO RÁPIDA · TESTE CONTESTADO',
      title: 'Procurar',
      subtitle: `Sensores ${pilot.combatStats.sensorRange} // Sistemas vs Agilidade`,
      effectText:
        'Teste contestado de Sistemas contra Agilidade de um alvo Escondido dentro dos seus Sensores; se vencer, o alvo perde Escondido.',
      modifierLabel: 'Sistemas',
      baseModifier: pilot.hase.sys,
      category: 'check',
      dieRole: 'check',
      dropsHidden: false,
      includeAttackOpts: false,
    })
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
    const dmgText =
      atk.isCrit && dmg.rolls.length > dmg.keptRolls.length
        ? `Crít. [${dmg.rolls.join(', ')}] → ${dmg.total} Cinético (1d6)`
        : `${dmg.total} Cinético (1d6)`
    const detail = `${formatD20Detail(atk)} · Dano: ${dmgText}${autoNote}`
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
            <span class="rule-badge tone-overcharge">Sobrecarga Ativa: 1 Rápida Grátis</span>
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

      <div class="accordion-stack">
        <!-- Seção: Ações -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.actions}
            aria-expanded={openSections.actions}
            onclick={() => toggleSection('actions')}
          >
            <span>Ações</span>
            <span class="acc-chevron mono">{openSections.actions ? '▾' : '▸'}</span>
          </button>
          {#if openSections.actions}
            <div class="acc-body">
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
                  onclick={() =>
                    void sendActionToChat(
                      `Frame CORE System (${pilot?.frameName ?? ''})${coreSystemInfo?.activeName ? ` — ${coreSystemInfo.activeName}` : ''}`,
                      coreSystemInfo?.activeEffect || `Poder de Núcleo de ${pilot?.mechName ?? ''}.`
                    )}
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

                <!-- Agarrar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canGrapple}
                    disabled={!canGrapple}
                    title={checkActionGate('act_grapple', 'grapple', 'quick').reason ?? `Agarrar (Ação Rápida · rola 1d20 + ${pilot.grit} vs Evasão)`}
                    onclick={() => void executeGrappleAction()}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canGrapple}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Agarrar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canGrapple}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Agarrar', 'Ação Rápida: ataque corpo a corpo (1d20 + Brio) vs Evasão de um alvo adjacente. No acerto, ambos ficam Engajados e o menor porte fica Imobilizado.', 'attack')}
                  >
                    <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                  </button>
                </div>

                <!-- Empurrar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canRam}
                    disabled={!canRam}
                    title={checkActionGate('act_ram', 'ram', 'quick').reason ?? `Empurrar (Ação Rápida · rola 1d20 + ${pilot.grit} vs Evasão)`}
                    onclick={() => void executeRamAction()}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canRam}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Empurrar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canRam}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Empurrar', 'Ação Rápida: ataque corpo a corpo (1d20 + Brio) vs Evasão de um alvo adjacente para empurrar 1 espaço e deixar Prostrado.', 'attack')}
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

                <!-- Procurar -->
                <div class="act-pair">
                  <button
                    type="button"
                    class="act-btn act-quick"
                    class:act-unavailable={!canSearch}
                    disabled={!canSearch}
                    title={checkActionGate('act_search', 'search', 'quick').reason ?? `Procurar (Ação Rápida · Sistemas 1d20 + ${pilot.hase.sys} vs Agilidade)`}
                    onclick={() => void executeSearchAction()}
                  >
                    <span class="act-ico-wrap">
                      <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                      {#if !canSearch}<span class="act-excl" aria-hidden="true">!</span>{/if}
                    </span>
                    <span class="act-lbl">Procurar</span>
                  </button>
                  <button
                    type="button"
                    class="act-chat-btn act-chat-quick"
                    class:act-chat-disabled={!canSearch}
                    title="Enviar para o chat"
                    onclick={() => void sendActionToChat('Procurar', `Ação Rápida (Sensores ${pilot?.combatStats.sensorRange ?? 0}): teste contestado de Sistemas vs Agilidade para revelar alvo Escondido.`)}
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
            </div>
          {/if}
        </section>

        <!-- Seção: Armas -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.weapons}
            aria-expanded={openSections.weapons}
            onclick={() => toggleSection('weapons')}
          >
            <span>Armas ({pilot.weapons.length})</span>
            <span class="acc-chevron mono">{openSections.weapons ? '▾' : '▸'}</span>
          </button>
          {#if openSections.weapons}
            <div class="acc-body">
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
                    {@const wIdKey = weaponKey(w, flatIndex)}
                    {@const wLim = getLimitedState(wIdKey, w.tags, w.maxUses, w.uses)}
                    {@const wTagInfo = inspectWeaponTags(w.tags, w.size)}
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
                          {#if wTagInfo.loading}
                            <button
                              type="button"
                              class="wact-recharge-ind"
                              class:is-unloaded={!loaded}
                              disabled={readOnly}
                              title={loaded ? 'Recarga: Carregada (clique para descarregar)' : 'Recarga necessária (clique para recarregar)'}
                              onclick={() => toggleWeaponLoaded(w, flatIndex)}
                            >
                              <svg viewBox="0 0 24 24" class="wact-ind-svg" aria-hidden="true">
                                <path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z" />
                              </svg>
                              <span class="mono">{loaded ? 'PRONTO' : 'RECARREGAR'}</span>
                            </button>
                          {:else}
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
                          {/if}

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
                            <div class="weapon-stats-row">
                              {#each w.range as r, rIdx (`${r.type}_${rIdx}`)}
                                {@const rIcon = getRangeIcon(r.type)}
                                <span class="weapon-stat" title={`${rIcon.label} ${r.val}`}>
                                  <svg viewBox="-11.5 780.5 24 24" class="wstat-svg" aria-hidden="true">
                                    <path d={rIcon.path} />
                                  </svg>
                                  <b>{r.val}</b>
                                </span>
                              {/each}
                              {#if w.range.length > 0 && w.damage.length > 0}
                                <span class="wstat-sep">//</span>
                              {/if}
                              {#each w.damage as d, dIdx (`${d.type}_${dIdx}`)}
                                {@const dIcon = getDamageIcon(d.type)}
                                <span class="weapon-stat {dIcon.cls}" title={`${dIcon.label} ${d.val}`}>
                                  <svg viewBox="-11.5 780.5 24 24" class="wstat-svg" aria-hidden="true">
                                    {#if dIcon.flipX}
                                      <g transform="scale(-1,1)">
                                        <path d={dIcon.path} />
                                      </g>
                                    {:else}
                                      <path d={dIcon.path} />
                                    {/if}
                                  </svg>
                                  <b>{d.val}</b>
                                </span>
                              {/each}
                            </div>
                          </div>

                          {#if w.damage.length > 0 || w.effect}
                            <div class="item-actions">
                              {#if w.damage.length > 0}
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
                              {/if}
                              {#if w.effect}
                                <button
                                  type="button"
                                  class="btn btn-xs desc-toggle-btn"
                                  class:is-open={Boolean(expandedDescriptions[wIdKey])}
                                  aria-expanded={Boolean(expandedDescriptions[wIdKey])}
                                  title={expandedDescriptions[wIdKey] ? 'Fechar descrição' : 'Abrir descrição'}
                                  onclick={() => toggleDesc(wIdKey)}
                                >
                                  {expandedDescriptions[wIdKey] ? 'Ocultar ▴' : 'Desc. ▾'}
                                </button>
                              {/if}
                            </div>
                          {/if}
                        </div>

                        {#if w.tags.length > 0 || wLim || wTagInfo.dangerZone}
                          <div class="tags-row">
                            {#each w.tags as tag, tIdx (tIdx)}
                              <span class="tag-chip">{tag.name}</span>
                            {/each}
                            {#if wLim}
                              <div class="hex-uses-bar" title={`Usos disponíveis: ${wLim.remaining}/${wLim.max}`}>
                                {#each Array.from({ length: wLim.max }, (_, idx) => idx + 1) as n (n)}
                                  {@const filled = n <= wLim.remaining}
                                  <button
                                    type="button"
                                    class="hex-pip-btn"
                                    class:is-filled={filled}
                                    disabled={readOnly || destroyed}
                                    aria-label={`Definir ${n} usos de ${w.name}`}
                                    onclick={() => setLimitedUses(wIdKey, w.name, wLim.max, n)}
                                  >
                                    <svg viewBox="0 0 24 24" class="hex-svg" aria-hidden="true">
                                      {#if filled}
                                        <path d="M21 16.5C21 16.88 20.79 17.21 20.47 17.38L12.57 21.82C12.41 21.94 12.21 22 12 22S11.59 21.94 11.43 21.82L3.53 17.38C3.21 17.21 3 16.88 3 16.5V7.5C3 7.12 3.21 6.79 3.53 6.62L11.43 2.18C11.59 2.06 11.79 2 12 2S12.41 2.06 12.57 2.18L20.47 6.62C20.79 6.79 21 7.12 21 7.5V16.5Z" />
                                      {:else}
                                        <path d="M21 16.5C21 16.88 20.79 17.21 20.47 17.38L12.57 21.82C12.41 21.94 12.21 22 12 22S11.59 21.94 11.43 21.82L3.53 17.38C3.21 17.21 3 16.88 3 16.5V7.5C3 7.12 3.21 6.79 3.53 6.62L11.43 2.18C11.59 2.06 11.79 2 12 2S12.41 2.06 12.57 2.18L20.47 6.62C20.79 6.79 21 7.12 21 7.5V16.5M12 4.15L5 8.09V15.91L12 19.85L19 15.91V8.09L12 4.15Z" />
                                      {/if}
                                    </svg>
                                  </button>
                                {/each}
                                {#if !readOnly}
                                  <button
                                    type="button"
                                    class="hex-reset-btn"
                                    disabled={destroyed || wLim.remaining >= wLim.max}
                                    title="Restaurar cargas"
                                    aria-label={`Restaurar cargas de ${w.name}`}
                                    onclick={() => resetLimitedUses(wIdKey, w.name, wLim.max)}
                                  >
                                    <svg viewBox="0 0 24 24" class="hex-reset-svg" aria-hidden="true">
                                      <path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z" />
                                    </svg>
                                  </button>
                                {/if}
                              </div>
                            {/if}
                            {#if wTagInfo.dangerZone}
                              <span class="dz-chip mono" class:is-ok={inDangerZone}>
                                {inDangerZone ? 'Zona de Perigo: Ativa' : 'Requer Zona de Perigo'}
                              </span>
                            {/if}
                          </div>
                        {/if}
                        {#if w.effect && expandedDescriptions[wIdKey]}
                          <div class="item-desc">{w.effect}</div>
                        {/if}
                      </div>
                    </article>
                  {/each}
                </div>
              </section>
            {/each}
          {/if}
            </div>
          {/if}
        </section>

        <!-- Seção: Sistemas -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.systems}
            aria-expanded={openSections.systems}
            onclick={() => toggleSection('systems')}
          >
            <span>Sistemas ({pilot.systems.length})</span>
            <span class="acc-chevron mono">{openSections.systems ? '▾' : '▸'}</span>
          </button>
          {#if openSections.systems}
            <div class="acc-body">
          <div class="item-card core-card">
            <div class="item-head">
              <div>
                <div class="item-name">
                  PODER DE NÚCLEO ({pilot.frameName})
                  {#if coreSystemInfo?.name}
                    <span class="core-sys-name">— {coreSystemInfo.name}</span>
                  {/if}
                </div>
                {#if pilot.coreBonusNames.length > 0}
                  <div class="item-meta">Bônus de Núcleo: {pilot.coreBonusNames.join(', ')}</div>
                {/if}
              </div>
              <div class="item-actions">
                {#if coreSystemInfo?.description}
                  <button
                    type="button"
                    class="btn btn-xs desc-toggle-btn"
                    class:is-open={Boolean(expandedDescriptions['core_flavor_desc'])}
                    aria-expanded={Boolean(expandedDescriptions['core_flavor_desc'])}
                    title={expandedDescriptions['core_flavor_desc'] ? 'Fechar descrição' : 'Abrir descrição'}
                    onclick={() => toggleDesc('core_flavor_desc')}
                  >
                    {expandedDescriptions['core_flavor_desc'] ? 'Ocultar ▴' : 'Desc. ▾'}
                  </button>
                {/if}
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
                <button
                  type="button"
                  class="btn btn-xs"
                  title="Enviar Poder de Núcleo para o chat"
                  onclick={() =>
                    void sendActionToChat(
                      `Poder de Núcleo (${pilot?.frameName ?? ''})${coreSystemInfo?.activeName ? ` — ${coreSystemInfo.activeName}` : ''}`,
                      coreSystemInfo?.activeEffect ||
                        coreSystemInfo?.passiveEffect ||
                        `Poder de Núcleo de ${pilot?.mechName ?? ''}.`
                    )}
                >
                  Chat
                </button>
              </div>
            </div>

            {#if coreSystemInfo?.passiveEffect}
              <div class="talent-rank">
                <strong>Passivo{coreSystemInfo.passiveName ? ` — ${coreSystemInfo.passiveName}` : ''}:</strong>
                <div class="core-effect-text">{coreSystemInfo.passiveEffect}</div>
              </div>
            {/if}

            {#if coreSystemInfo?.activeEffect}
              <div class="talent-rank">
                <strong>Ativo{coreSystemInfo.activeName ? ` — ${coreSystemInfo.activeName}` : ''}:</strong>
                <div class="core-effect-text">{coreSystemInfo.activeEffect}</div>
              </div>
            {/if}

            {#if coreSystemInfo?.description && expandedDescriptions['core_flavor_desc']}
              <div class="item-desc">{coreSystemInfo.description}</div>
            {/if}
          </div>

          {#if pilot.systems.length === 0}
            <div class="empty-tab">Nenhum sistema equipado.</div>
          {:else}
            {#each pilot.systems as sys, i (`${sys.id}_${i}`)}
              {@const sysKey = `${sys.id}_${i}`}
              {@const sysLimKey = `sys_${sysKey}`}
              {@const sysLim = getLimitedState(sysLimKey, sys.tags, sys.maxUses, sys.uses)}
              {@const sysTags = inspectEquipmentTags(sys.tags)}
              {@const sysDestroyed = (combat.destroyedSystems ?? []).includes(sysKey)}
              {@const sysBlockedDz = sysTags.dangerZone && !inDangerZone}
              {@const sysBlockedLim = Boolean(sysLim && sysLim.remaining <= 0)}
              <div class="item-card" class:sys-destroyed={sysDestroyed}>
                <div class="item-head">
                  <div class="item-name">
                    <span class:struck={sysDestroyed}>{sys.name}</span>
                    {#if sysDestroyed}
                      <span class="state-badge badge-destroyed">DESTRUÍDO</span>
                    {:else if sysBlockedLim}
                      <span class="state-badge badge-unloaded">ESGOTADO</span>
                    {:else if sysBlockedDz}
                      <span class="state-badge badge-dz">ZONA PERIGO</span>
                    {/if}
                  </div>
                  <div class="item-actions">
                    <span class="tag-chip">{localizeSystemType(sys.type)}</span>
                    {#if sysLim}
                      <div class="hex-uses-bar" title={`Usos disponíveis: ${sysLim.remaining}/${sysLim.max}`}>
                        {#each Array.from({ length: sysLim.max }, (_, idx) => idx + 1) as n (n)}
                          {@const filled = n <= sysLim.remaining}
                          <button
                            type="button"
                            class="hex-pip-btn"
                            class:is-filled={filled}
                            disabled={readOnly || sysDestroyed}
                            aria-label={`Definir ${n} usos de ${sys.name}`}
                            onclick={() => setLimitedUses(sysLimKey, sys.name, sysLim.max, n)}
                          >
                            <svg viewBox="0 0 24 24" class="hex-svg" aria-hidden="true">
                              {#if filled}
                                <path d="M21 16.5C21 16.88 20.79 17.21 20.47 17.38L12.57 21.82C12.41 21.94 12.21 22 12 22S11.59 21.94 11.43 21.82L3.53 17.38C3.21 17.21 3 16.88 3 16.5V7.5C3 7.12 3.21 6.79 3.53 6.62L11.43 2.18C11.59 2.06 11.79 2 12 2S12.41 2.06 12.57 2.18L20.47 6.62C20.79 6.79 21 7.12 21 7.5V16.5Z" />
                              {:else}
                                <path d="M21 16.5C21 16.88 20.79 17.21 20.47 17.38L12.57 21.82C12.41 21.94 12.21 22 12 22S11.59 21.94 11.43 21.82L3.53 17.38C3.21 17.21 3 16.88 3 16.5V7.5C3 7.12 3.21 6.79 3.53 6.62L11.43 2.18C11.59 2.06 11.79 2 12 2S12.41 2.06 12.57 2.18L20.47 6.62C20.79 6.79 21 7.12 21 7.5V16.5M12 4.15L5 8.09V15.91L12 19.85L19 15.91V8.09L12 4.15Z" />
                              {/if}
                            </svg>
                          </button>
                        {/each}
                        {#if !readOnly}
                          <button
                            type="button"
                            class="hex-reset-btn"
                            disabled={sysDestroyed || sysLim.remaining >= sysLim.max}
                            title="Restaurar cargas"
                            aria-label={`Restaurar cargas de ${sys.name}`}
                            onclick={() => resetLimitedUses(sysLimKey, sys.name, sysLim.max)}
                          >
                            <svg viewBox="0 0 24 24" class="hex-reset-svg" aria-hidden="true">
                              <path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z" />
                            </svg>
                          </button>
                        {/if}
                      </div>
                    {/if}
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
                      disabled={sysDestroyed || sysBlockedDz || sysBlockedLim}
                      title={sysBlockedDz ? 'Requer Zona de Perigo (Calor ≥ metade do cap)' : sysBlockedLim ? 'Sem cargas restantes' : 'Ativar/enviar sistema para o chat'}
                      onclick={() => {
                        if (sysLim && !readOnly) {
                          adjustLimitedUses(sysLimKey, sys.name, sysLim.max, -1)
                        }
                        void publishCombatChatRoll({
                          category: 'system',
                          title: `Sistema: ${sys.name}`,
                          detail: sys.effect || 'Ativado.',
                          actorName: pilot?.callsign,
                        })
                      }}
                    >
                      {sysLim ? 'Usar' : 'Chat'}
                    </button>
                    {#if sys.effect}
                      <button
                        type="button"
                        class="btn btn-xs desc-toggle-btn"
                        class:is-open={Boolean(expandedDescriptions[sysKey])}
                        aria-expanded={Boolean(expandedDescriptions[sysKey])}
                        title={expandedDescriptions[sysKey] ? 'Fechar descrição' : 'Abrir descrição'}
                        onclick={() => toggleDesc(sysKey)}
                      >
                        {expandedDescriptions[sysKey] ? 'Ocultar ▴' : 'Desc. ▾'}
                      </button>
                    {/if}
                  </div>
                </div>
                {#if sys.effect && expandedDescriptions[sysKey]}
                  <div class="item-desc">{sys.effect}</div>
                {/if}
              </div>
            {/each}
          {/if}
            </div>
          {/if}
        </section>

        <!-- Seção: Traços do Chassi -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.traits}
            aria-expanded={openSections.traits}
            onclick={() => toggleSection('traits')}
          >
            <span>Traços ({frameTraitsList.length})</span>
            <span class="acc-chevron mono">{openSections.traits ? '▾' : '▸'}</span>
          </button>
          {#if openSections.traits}
            <div class="acc-body">
              {#if frameTraitsList.length === 0}
                <div class="empty-tab">Nenhum traço registrado para este chassi.</div>
              {:else}
                {#each frameTraitsList as tr, i (`${tr.name}_${i}`)}
                  <div class="item-card">
                    <div class="item-head">
                      <div class="item-name">{tr.name}</div>
                      <div class="item-actions">
                        {#if tr.use}
                          <span class="tag-chip">{tr.use === 'Encounter' ? '1/Cena' : tr.use}</span>
                        {/if}
                        <button
                          type="button"
                          class="btn btn-xs"
                          title="Enviar traço para o chat"
                          onclick={() =>
                            void publishCombatChatRoll({
                              category: 'system',
                              title: `Traço (${pilot?.frameName ?? ''}): ${tr.name}`,
                              detail: tr.description || tr.name,
                              actorName: pilot?.callsign,
                            })}
                        >
                          Chat
                        </button>
                      </div>
                    </div>
                    {#if tr.description}
                      <div class="item-desc">{tr.description}</div>
                    {/if}
                  </div>
                {/each}
              {/if}
            </div>
          {/if}
        </section>

        <!-- Seção: Talentos -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.talents}
            aria-expanded={openSections.talents}
            onclick={() => toggleSection('talents')}
          >
            <span>Talentos ({pilot.talents.length})</span>
            <span class="acc-chevron mono">{openSections.talents ? '▾' : '▸'}</span>
          </button>
          {#if openSections.talents}
            <div class="acc-body">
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
            </div>
          {/if}
        </section>

        <!-- Seção: Condições -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.conditions}
            aria-expanded={openSections.conditions}
            onclick={() => toggleSection('conditions')}
          >
            <span>Condições ({combat.conditions.length})</span>
            <span class="acc-chevron mono">{openSections.conditions ? '▾' : '▸'}</span>
          </button>
          {#if openSections.conditions}
            <div class="acc-body">
              <StatusConditionsGrid
                conditions={combat.conditions}
                {readOnly}
                onChange={handleConditionsChange}
              />
            </div>
          {/if}
        </section>

        <!-- Seção: Testes -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.checks}
            aria-expanded={openSections.checks}
            onclick={() => toggleSection('checks')}
          >
            <span>Testes</span>
            <span class="acc-chevron mono">{openSections.checks ? '▾' : '▸'}</span>
          </button>
          {#if openSections.checks}
            <div class="acc-body">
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
            </div>
          {/if}
        </section>
      </div>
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
        limitedUses={combat.limitedUses ?? {}}
        pilotEng={pilot.hase.eng}
        {inDangerZone}
        economy={normalizeTurnEconomy(combat.economy)}
        rolledWeaponKeys={rolledWeaponsInModal}
        critWeaponKeys={critWeaponsInModal}
        onOpenWeaponAttack={(weapon, flatIndex) => (attackDialogState = { weapon, flatIndex })}
        onOpenWeaponDamage={(weapon, flatIndex, isCrit) => openWeaponDamageModal(weapon, flatIndex, Boolean(isCrit))}
        onConfirm={(p) => void handleConfirmWeaponAction(p)}
        onCancel={() => {
          actionConfirmModal = null
          rolledWeaponsInModal = []
          critWeaponsInModal = []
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

    {#if genericRollState}
      <D20RollDialog
        config={genericRollState.config}
        talents={pilot.talents}
        pilotCallsign={pilot.callsign}
        onRollPublished={(p) => handleGenericRollPublished(p)}
        onClose={() => (genericRollState = null)}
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

  .rule-badge.tone-overcharge {
    border-color: var(--action-overcharge);
    color: var(--action-overcharge);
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

  .tile-full {
    background: var(--action-full);
  }

  .tile-quick {
    background: var(--action-quick);
  }

  .tile-move {
    background: var(--primary);
  }

  .tile-overcharge {
    background: var(--action-overcharge);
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

  .accordion-stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .acc-section {
    display: flex;
    flex-direction: column;
  }

  .acc-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
    border-radius: 0;
    color: var(--text);
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    cursor: pointer;
    text-align: left;
  }

  .acc-toggle:hover {
    background: var(--surface-hover);
    color: var(--stark);
  }

  .acc-toggle.active {
    background: var(--panel);
    border-color: var(--accent);
    border-left: 3px solid var(--primary);
    color: var(--stark);
  }

  .acc-chevron {
    font-size: 12px;
    color: var(--subtle);
  }

  .acc-toggle.active .acc-chevron {
    color: var(--stark);
  }

  .acc-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 6px;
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
    background: var(--action-quick);
  }

  .act-full,
  .act-full-tech {
    background: var(--action-full);
  }

  .act-overcharge {
    background: var(--action-overcharge);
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
    color: var(--action-quick);
  }

  .act-chat-full {
    color: var(--action-full);
  }

  .act-chat-overcharge {
    color: var(--action-overcharge);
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

  .weapon-stats-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    font-size: 12px;
    color: var(--stark);
    margin-top: 2px;
  }

  .weapon-stat {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }

  .weapon-stat b {
    font-weight: 700;
    color: var(--stark);
  }

  .wstat-svg {
    width: 15px;
    height: 15px;
    fill: currentColor;
    flex-shrink: 0;
  }

  .wstat-sep {
    opacity: 0.5;
    color: var(--subtle);
    font-family: var(--font-mono);
  }

  .dmg-kinetic { color: var(--subtle); }
  .dmg-energy { color: var(--secondary); }
  .dmg-explosive { color: var(--warning); }
  .dmg-burn { color: var(--error); }
  .dmg-heat { color: var(--accent); }
  .dmg-variable { color: var(--text); }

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

  .hex-uses-bar {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 1px 4px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
  }

  .hex-pip-btn {
    width: 17px;
    height: 17px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--subtle);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .hex-pip-btn.is-filled {
    color: var(--secondary);
  }

  .hex-pip-btn:hover:not(:disabled) {
    color: var(--stark);
  }

  .hex-svg {
    width: 15px;
    height: 15px;
    fill: currentColor;
  }

  .hex-reset-btn {
    width: 18px;
    height: 18px;
    padding: 0;
    margin-left: 2px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
    color: var(--subtle);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .hex-reset-btn:hover:not(:disabled) {
    color: var(--stark);
    border-color: var(--secondary);
  }

  .hex-reset-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .hex-reset-svg {
    width: 12px;
    height: 12px;
    fill: currentColor;
  }

  .wact-recharge-ind {
    height: 24px;
    padding: 0 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: var(--panel);
    border: 1px solid var(--success);
    color: var(--success);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.04em;
  }

  .wact-recharge-ind.is-unloaded {
    background: var(--primary);
    border-color: var(--error);
    color: var(--stark);
  }

  .wact-ind-svg {
    width: 13px;
    height: 13px;
    fill: currentColor;
  }

  .limited-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 5px;
    border: 1px solid var(--secondary);
    background: var(--panel);
    color: var(--stark);
    font-size: 10px;
    font-weight: 700;
  }

  .limited-pill.is-empty {
    border-color: var(--error);
    color: var(--error);
  }

  .lim-step {
    width: 15px;
    height: 15px;
    padding: 0;
    border: 1px solid var(--panel-border);
    background: var(--surface);
    color: var(--stark);
    font-size: 10px;
    line-height: 1;
  }

  .dz-chip,
  .badge-dz {
    font-size: 10px;
    padding: 1px 5px;
    border: 1px solid var(--warning);
    color: var(--warning);
  }

  .dz-chip.is-ok {
    border-color: var(--error);
    color: var(--error);
  }

  .item-desc {
    font-size: 12px;
    color: var(--subtle);
    line-height: 1.4;
    white-space: pre-line;
    border-top: 1px solid var(--panel-border);
    padding-top: 5px;
    margin-top: 2px;
  }

  .desc-toggle-btn {
    color: var(--subtle);
  }

  .desc-toggle-btn.is-open {
    border-color: var(--secondary);
    color: var(--secondary);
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

  .core-sys-name {
    color: var(--text);
    font-weight: 600;
  }

  .core-effect-text {
    white-space: pre-line;
    margin-top: 2px;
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
    background: var(--action-quick);
  }

  .wact-quick:hover:not(:disabled) {
    opacity: 0.9;
  }

  .wact-full {
    background: var(--action-full);
  }

  .wact-full:hover:not(:disabled) {
    opacity: 0.9;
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
    color: var(--action-quick);
  }

  .wact-chat-full {
    color: var(--action-full);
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
