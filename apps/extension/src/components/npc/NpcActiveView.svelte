<script lang="ts">
  import { onMount } from 'svelte'
  import {
    OVERCHARGE_COSTS,
    activateOverchargeInEconomy,
    addConditionLabel,
    applyDisengageConditions,
    applyHeatWithRules,
    applyPrepareInEconomy,
    applyStabilizeEffects,
    canTakeEconomyAction,
    createFreshTurnEconomy,
    createTurnEconomyForNextTurn,
    dropHiddenCondition,
    evaluateStatusEffects,
    hydrateNpcSheet,
    inspectEquipmentTags,
    isInDangerZone,
    normalizeTurnEconomy,
    resolveBurnEndTurn,
    rollDamageExpression,
    rollLancerD20,
    rollStressCheck,
    rollStructureCheck,
    spendEconomyAction,
    type ActiveNpcFeatureView,
    type ActiveNpcSheet,
    type CombatActionKey,
    type CombatVitalState,
    type DamageResolutionResult,
    type ExtendedTurnEconomy,
    type PendingCheck,
    type PendingCheckKind,
    type PendingResolutionEffect,
  } from '@lancer-lite/engine'
  import {
    syncTokenTrackerStats,
    type ChatDamagePayload,
    type TableSyncClient,
  } from '@lancer-lite/obr'
  import { resolveLcpForSheet } from '../../lib/lcp/lcpClient.ts'
  import {
    getNpc,
    saveNpc,
    type CoverLevel,
    type StoredNpcCombatState,
    type StoredNpcRecord,
  } from '../../lib/storage/localDb.ts'
  import { publishCombatChatRoll } from '../../lib/obr/runtime.ts'
  import { buildD20VisualDice, buildDamageVisualDice } from '../../lib/dice3d/dice3dStore.ts'
  import { formatDamageListPt, formatRangeListPt, localizeSystemType } from '../../lib/lancerTerms.ts'
  import { getDamageIcon, getRangeIcon } from '../../lib/lancerIcons.ts'
  import MechStatsHud from '../hud/MechStatsHud.svelte'
  import StatusConditionsGrid from '../hud/StatusConditionsGrid.svelte'
  import PendingCheckBanner from '../hud/PendingCheckBanner.svelte'
  import TagChip from '../hud/TagChip.svelte'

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
  let storedRecord = $state.raw<StoredNpcRecord | null>(null)
  let rawNpc = $state.raw<Record<string, unknown> | null>(null)
  let npc = $state<ActiveNpcSheet | null>(null)
  type NpcSectionKey = 'actions' | 'weapons' | 'systems' | 'traits' | 'conditions' | 'checks'
  let openSections = $state<Record<NpcSectionKey, boolean>>({
    actions: false,
    weapons: true,
    systems: true,
    traits: false,
    conditions: false,
    checks: false,
  })
  let expandedDescriptions = $state<Record<string, boolean>>({})
  let notice = $state('')
  let burnPromptOpen = $state(false)

  function toggleSection(key: NpcSectionKey) {
    openSections = { ...openSections, [key]: !openSections[key] }
  }

  function toggleDesc(key: string) {
    expandedDescriptions = { ...expandedDescriptions, [key]: !expandedDescriptions[key] }
  }

  interface IndexedNpcFeature {
    feature: ActiveNpcFeatureView
    index: number
  }

  function classifyNpcFeature(f: ActiveNpcFeatureView): 'weapon' | 'system' | 'trait' {
    const t = String(f.type || '').trim().toLowerCase()
    if (t === 'weapon') return 'weapon'
    if (t === 'system' || t === 'tech' || t === 'reaction') return 'system'
    if (t === 'trait') return 'trait'
    if ((f.damage && f.damage.length > 0) || f.attackBonus !== undefined) return 'weapon'
    return 'trait'
  }

  let npcWeapons = $derived<IndexedNpcFeature[]>(
    (npc?.features ?? [])
      .map((feature, index) => ({ feature, index }))
      .filter(({ feature }) => classifyNpcFeature(feature) === 'weapon')
  )
  let npcSystems = $derived<IndexedNpcFeature[]>(
    (npc?.features ?? [])
      .map((feature, index) => ({ feature, index }))
      .filter(({ feature }) => classifyNpcFeature(feature) === 'system')
  )
  let npcTraits = $derived<IndexedNpcFeature[]>(
    (npc?.features ?? [])
      .map((feature, index) => ({ feature, index }))
      .filter(({ feature }) => classifyNpcFeature(feature) === 'trait')
  )

  let quickSlotUsed = $state<[boolean, boolean]>([false, false])

  let combat = $state<StoredNpcCombatState>({
    tier: 1,
    hp: 10,
    overshield: 0,
    burn: 0,
    heat: 0,
    structure: 1,
    stress: 1,
    cover: 'none',
    conditions: [],
    economy: createFreshTurnEconomy(),
    recharged: {},
    limitedUses: {},
    pendingChecks: [],
    meltdown: null,
  })

  function syncEconomy(next: Required<ExtendedTurnEconomy>) {
    combat.economy = next
    quickSlotUsed = [next.quickSlots[0], next.quickSlots[1]]
  }

  let normalizedEconomy = $derived(normalizeTurnEconomy(combat.economy ?? createFreshTurnEconomy()))

  let statusEval = $derived(evaluateStatusEffects(combat.conditions))
  let evasionInfo = $derived(
    npc ? statusEval.effectiveEvasion(npc.combatStats.evasion) : { value: 0, capped: false }
  )

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let lastSavedHash = ''

  async function hydrateWithTier(raw: Record<string, unknown>, tierOverride?: 1 | 2 | 3) {
    const { catalog } = await resolveLcpForSheet(raw, 'npc')
    const patched = tierOverride ? { ...raw, tier: tierOverride } : raw
    return hydrateNpcSheet(patched, catalog)
  }

  function formatNpcDamage(f: ActiveNpcFeatureView): string {
    if (!f.damage || f.damage.length === 0) return ''
    return formatDamageListPt(f.damage, '')
  }

  function formatNpcRange(f: ActiveNpcFeatureView): string {
    if (!f.range || f.range.length === 0) return ''
    return formatRangeListPt(f.range, '')
  }

  async function flushSave() {
    if (readOnly || !storedRecord || !npc) return
    const hash = JSON.stringify(combat)
    if (hash === lastSavedHash) return
    lastSavedHash = hash

    const updated: StoredNpcRecord = {
      ...storedRecord,
      tier: combat.tier,
      updatedAt: Date.now(),
      combatState: JSON.parse(hash) as StoredNpcCombatState,
    }
    storedRecord = updated
    await saveNpc(updated)

    await syncClient.publishCombatDelta({
      sheetId: npc.id,
      sheetType: 'npc',
      hp: combat.hp,
      maxHp: npc.vitals.maxHp,
      heat: combat.heat,
      maxHeat: npc.vitals.heatcap,
      structure: combat.structure,
      maxStructure: npc.vitals.maxStructure,
      stress: combat.stress,
      maxStress: npc.vitals.maxStress,
      overshield: combat.overshield,
      burn: combat.burn,
      conditions: [...combat.conditions],
      updatedAt: Date.now(),
    })

    await syncTokenTrackerStats({
      sheetId: npc.id,
      hp: combat.hp,
      maxHp: npc.vitals.maxHp,
      overshield: combat.overshield,
      heat: combat.heat,
      maxHeat: npc.vitals.heatcap,
      speed: npc.combatStats.speed,
      maxSpeed: npc.combatStats.speed,
      structure: combat.structure,
      maxStructure: npc.vitals.maxStructure,
      stress: combat.stress,
      maxStress: npc.vitals.maxStress,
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
        const local = await getNpc(sheetId)
        const remote = syncClient.getState().sheets[sheetId]
        const raw = local?.raw ?? remote?.data
        if (!raw) {
          loadError = 'Ficha de NPC não encontrada localmente.'
          return
        }
        rawNpc = raw
        storedRecord = local ?? null
        const initialTier = local?.combatState?.tier ?? local?.tier
        const hydrated = await hydrateWithTier(raw, initialTier)
        npc = hydrated

        if (local?.combatState) {
          const parsed = JSON.parse(JSON.stringify(local.combatState)) as StoredNpcCombatState
          const normEcon = normalizeTurnEconomy(parsed.economy ?? createFreshTurnEconomy())
          combat = {
            ...parsed,
            cover: parsed.cover ?? 'none',
            economy: normEcon,
            limitedUses: parsed.limitedUses ?? {},
            pendingChecks: parsed.pendingChecks ?? [],
            meltdown: parsed.meltdown ?? null,
          }
          quickSlotUsed = [normEcon.quickSlots[0], normEcon.quickSlots[1]]
        } else {
          const freshEcon = normalizeTurnEconomy(createFreshTurnEconomy())
          combat = {
            tier: hydrated.tier,
            hp: hydrated.vitals.hp,
            overshield: hydrated.vitals.overshield,
            burn: hydrated.vitals.burn,
            heat: hydrated.vitals.heat,
            structure: hydrated.vitals.structure,
            stress: hydrated.vitals.stress,
            cover: 'none',
            conditions: [...hydrated.statuses],
            economy: freshEcon,
            recharged: {},
            limitedUses: {},
            pendingChecks: [],
            meltdown: null,
          }
          quickSlotUsed = [freshEcon.quickSlots[0], freshEcon.quickSlots[1]]
        }
        lastSavedHash = JSON.stringify(combat)
      } catch (err) {
        loadError = err instanceof Error ? err.message : 'Erro ao carregar NPC.'
      } finally {
        loading = false
      }
    })()

    return () => {
      if (saveTimer) clearTimeout(saveTimer)
      void flushSave()
    }
  })

  async function switchTier(nextTier: 1 | 2 | 3) {
    if (readOnly || !rawNpc || combat.tier === nextTier) return
    const hydrated = await hydrateWithTier(rawNpc, nextTier)
    npc = hydrated
    combat.tier = nextTier
    combat.hp = Math.min(combat.hp, hydrated.vitals.maxHp)
    if (combat.hp === 0) combat.hp = hydrated.vitals.maxHp
    combat.structure = hydrated.vitals.maxStructure
    combat.stress = hydrated.vitals.maxStress
    scheduleSave()
  }

  function currentNpcVitals(): CombatVitalState {
    return {
      hp: combat.hp,
      maxHp: npc?.vitals.maxHp ?? combat.hp,
      armor: npc?.combatStats.armor ?? 0,
      overshield: combat.overshield,
      burn: combat.burn,
      heat: combat.heat,
      heatcap: npc?.vitals.heatcap ?? 0,
      structure: combat.structure,
      maxStructure: npc?.vitals.maxStructure ?? 1,
      stress: combat.stress,
      maxStress: npc?.vitals.maxStress ?? 1,
      repairs: 0,
      maxRepairs: 0,
    }
  }

  function applyNpcVitalResult(res: DamageResolutionResult) {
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
      if (lost > 0 && (npc?.vitals.maxStructure ?? 1) > 1) {
        const added: PendingCheck[] = Array.from({ length: lost }, () => ({
          id: crypto.randomUUID(),
          kind: 'structure' as const,
        }))
        combat.pendingChecks = [...(combat.pendingChecks ?? []), ...added]
      }
    } else if (field === 'stress') {
      const lost = Math.max(0, combat.stress - value)
      combat.stress = value
      if (lost > 0 && (npc?.vitals.maxStress ?? 1) > 1) {
        const added: PendingCheck[] = Array.from({ length: lost }, () => ({
          id: crypto.randomUUID(),
          kind: 'stress' as const,
        }))
        combat.pendingChecks = [...(combat.pendingChecks ?? []), ...added]
      }
      if (value === 0 && (npc?.vitals.maxStress ?? 1) > 1 && !combat.meltdown) {
        combat.meltdown = { turnsRemaining: 1, source: 'stress' }
      }
    }
    scheduleSave()
  }

  function handleCoverChange(nextCover: CoverLevel) {
    if (readOnly) return
    combat.cover = nextCover
    scheduleSave()
  }

  async function handleApplyDamage(next: CombatVitalState, summary: string, res?: DamageResolutionResult) {
    if (readOnly || !npc) return
    if (res) {
      applyNpcVitalResult(res)
    } else {
      combat.hp = next.hp
      combat.overshield = next.overshield
      combat.burn = next.burn
      combat.heat = next.heat
      combat.structure = next.structure
      combat.stress = next.stress
    }
    scheduleSave()
    notice = `Dano aplicado: ${summary}`
    await publishCombatChatRoll({
      category: 'damage',
      title: `Dano recebido (${npc.name})`,
      detail: `${summary} · PV ${combat.hp}/${npc.vitals.maxHp} · CAL ${combat.heat}/${npc.vitals.heatcap}`,
      actorName: npc.name,
    })
  }

  function formatD20Detail(res: ReturnType<typeof rollLancerD20>): string {
    return res.accDiffDice.length > 0
      ? `d20(${res.rawD20}) ${res.netAccDiff > 0 ? '+' : '-'} d6[${res.accDiffDice.join(',')}] (${res.formula})`
      : `d20(${res.rawD20}) (${res.formula})`
  }

  function statKeyFromNpcLabel(label: string): 'hull' | 'agi' | 'sys' | 'eng' | null {
    const norm = label.trim().toLowerCase()
    if (norm.includes('casco') || norm === 'hull') return 'hull'
    if (norm.includes('agil') || norm === 'agi') return 'agi'
    if (norm.includes('sist') || norm === 'sys') return 'sys'
    if (norm.includes('eng')) return 'eng'
    return null
  }

  async function rollStat(label: string, mod: number) {
    if (!npc) return
    const statKey = statKeyFromNpcLabel(label)
    if (statKey && statusEval.autoFailsStat(statKey)) {
      notice = `${label}: FALHA AUTOMÁTICA (Atordoado)`
      await publishCombatChatRoll({
        category: 'check',
        title: `Teste de ${label}`,
        detail: 'Falha automática devido ao estado Atordoado/Desligado.',
        actorName: npc.name,
      })
      return
    }
    const auto = statusEval.autoDifficulty('check')
    const res = rollLancerD20({
      modifier: mod,
      accuracy: 0,
      difficulty: auto.difficulty,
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
      actorName: npc.name,
      visualDice: buildD20VisualDice(res, 'check'),
    })
    notice = `${label}: ${res.total}${autoNote}`
  }

  async function rollNpcAttack(f: ActiveNpcFeatureView) {
    if (!npc) return
    const rollKind = f.type === 'Tech' ? 'tech' : f.range?.every((r) => /threat|amea/i.test(r.type)) ? 'melee' : 'ranged'
    const auto = statusEval.autoDifficulty(rollKind)
    const totalAcc = (f.accuracy ?? 0) - auto.difficulty
    const res = rollLancerD20({
      modifier: f.attackBonus ?? npc.tier,
      accuracy: totalAcc > 0 ? totalAcc : 0,
      difficulty: totalAcc < 0 ? Math.abs(totalAcc) : 0,
    })
    const dmg = formatNpcDamage(f)
    const npcDamageLines = (f.damage ?? [])
      .map((d) => {
        const amt = typeof d.val === 'number' ? d.val : Number.parseInt(String(d.val), 10)
        const cleanType = String(d.type || 'Kinetic').trim().toLowerCase()
        const type: ChatDamagePayload['lines'][number]['type'] =
          cleanType === 'energy' || cleanType === 'energia'
            ? 'Energy'
            : cleanType === 'explosive' || cleanType === 'explosivo'
              ? 'Explosive'
              : cleanType === 'burn' || cleanType === 'queimadura'
                ? 'Burn'
                : cleanType === 'heat' || cleanType === 'calor'
                  ? 'Heat'
                  : cleanType === 'variable' || cleanType === 'variável'
                    ? 'Variable'
                    : 'Kinetic'
        return Number.isFinite(amt) && amt > 0 ? { amount: amt, type } : null
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    const npcTags = inspectEquipmentTags(f.tags ?? [])
    const npcDamageData: ChatDamagePayload | undefined =
      npcDamageLines.length > 0
        ? {
            lines: npcDamageLines,
            ap: npcTags.ap,
            paracausal: (f.tags ?? []).some((t) => /paracausal/i.test(t.id) || /paracausal/i.test(t.name)),
          }
        : undefined
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const detail = `${formatD20Detail(res)}${dmg ? ` · Dano: ${dmg}` : ''}${autoNote}`
    await publishCombatChatRoll({
      category: 'attack',
      title: `Ataque NPC: ${f.name}`,
      detail,
      rollTotal: res.total,
      rollBreakdown: detail,
      isCrit: res.isCrit,
      actorName: npc.name,
      damageData: npcDamageData,
      visualDice: buildD20VisualDice(res, 'd20'),
    })
    notice = `${f.name}: ${res.total}${dmg ? ` (${dmg})` : ''}${autoNote}`
  }

  let inDangerZone = $derived(
    npc ? isInDangerZone(combat.heat, npc.vitals.heatcap) : false
  )

  function featureKey(f: ActiveNpcFeatureView, idx: number): string {
    return `${f.id}_${idx}`
  }

  function getFeatureRechargeThreshold(f: ActiveNpcFeatureView): number {
    if (typeof f.recharge === 'number' && f.recharge > 0) return f.recharge
    return inspectEquipmentTags(f.tags ?? []).recharge
  }

  function getFeatureLimitedState(f: ActiveNpcFeatureView, idx: number): { max: number; remaining: number } | null {
    const tagSummary = inspectEquipmentTags(f.tags ?? [])
    const max = tagSummary.limited > 0 ? tagSummary.limited : f.maxUses && f.maxUses > 0 ? f.maxUses : 0
    if (max <= 0) return null
    const k = featureKey(f, idx)
    const stored = combat.limitedUses?.[k]
    const remaining =
      typeof stored === 'number'
        ? Math.max(0, Math.min(max, stored))
        : typeof f.uses === 'number'
          ? Math.max(0, Math.min(max, f.uses))
          : max
    return { max, remaining }
  }

  function setFeatureLimitedUses(f: ActiveNpcFeatureView, idx: number, max: number, n: number) {
    if (readOnly || max <= 0) return
    const k = featureKey(f, idx)
    const cur = combat.limitedUses?.[k] ?? max
    const next = cur === 1 && n === 1 ? 0 : Math.max(0, Math.min(max, n))
    combat.limitedUses = { ...(combat.limitedUses ?? {}), [k]: next }
    scheduleSave()
    notice = `${f.name}: usos ${next}/${max}.`
  }

  function resetFeatureLimitedUses(f: ActiveNpcFeatureView, idx: number, max: number) {
    if (readOnly || max <= 0) return
    const k = featureKey(f, idx)
    combat.limitedUses = { ...(combat.limitedUses ?? {}), [k]: max }
    scheduleSave()
    notice = `${f.name}: usos restaurados (${max}/${max}).`
  }

  function isFeatureCharged(f: ActiveNpcFeatureView, idx: number): boolean {
    const k = featureKey(f, idx)
    return combat.recharged[k] !== false && combat.recharged[f.id] !== false
  }

  function toggleFeatureCharged(f: ActiveNpcFeatureView, idx: number) {
    if (readOnly) return
    const k = featureKey(f, idx)
    const nextVal = !isFeatureCharged(f, idx)
    combat.recharged = { ...combat.recharged, [k]: nextVal, [f.id]: nextVal }
    scheduleSave()
    notice = `${f.name}: ${nextVal ? 'Recarregada / Pronta' : 'Gasta'}.`
  }

  async function rollRecharge(featKey: string, featId: string, featName: string, threshold = 5) {
    if (!npc) return
    const r = rollDamageExpression('1d6')
    const success = r.total >= threshold
    if (success && !readOnly) {
      combat.recharged = { ...combat.recharged, [featKey]: true, [featId]: true }
      scheduleSave()
    }
    await publishCombatChatRoll({
      category: 'system',
      title: `Recarga (${threshold}+): ${featName}`,
      detail: `1d6 = ${r.total} — ${success ? 'RECARREGADO' : 'Falhou'}`,
      rollTotal: r.total,
      actorName: npc.name,
      visualDice: [{ sides: 6, value: r.total, role: 'check' }],
    })
    notice = `Recarga ${featName}: ${r.total} (${success ? 'OK' : 'Falha'})`
  }

  function handleConditionsChange(next: string[]) {
    if (readOnly) return
    combat.conditions = next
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
    if (readOnly || !npc) return
    combat.pendingChecks = (combat.pendingChecks ?? []).filter((c) => c.id !== checkId)
    for (const ef of effects) {
      if (ef.type === 'status') {
        combat.conditions = addConditionLabel(combat.conditions, ef.label)
      } else if (ef.type === 'reactor_meltdown') {
        combat.meltdown = { turnsRemaining: ef.turns, source: 'stress' }
      } else if (ef.type === 'destroy_mech') {
        combat.structure = 0
      }
    }
    scheduleSave()
    notice = `${kind === 'structure' ? 'Estrutura' : 'Estresse'}: ${title}`
    await publishCombatChatRoll({
      category: kind === 'structure' ? 'structure' : 'heat',
      title,
      detail,
      rollTotal: rolls.length > 0 ? Math.min(...rolls) : undefined,
      actorName: npc.name,
    })
  }

  function handleDismissPendingCheck(checkId: string) {
    if (readOnly) return
    combat.pendingChecks = (combat.pendingChecks ?? []).filter((c) => c.id !== checkId)
    scheduleSave()
  }

  function toggleFullAction() {
    if (readOnly) return
    const current = normalizeTurnEconomy(combat.economy ?? createFreshTurnEconomy())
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
    const current = normalizeTurnEconomy(combat.economy ?? createFreshTurnEconomy())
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

  async function handleNpcOvercharge() {
    if (readOnly || !npc) return
    const cur = normalizeTurnEconomy(combat.economy ?? createFreshTurnEconomy())
    if (cur.overchargeUsed) {
      syncEconomy({ ...cur, overchargeUsed: false, inOvercharge: false })
      scheduleSave()
      return
    }
    const step = Math.min(cur.overchargeStep, OVERCHARGE_COSTS.length - 1)
    const costExpr = OVERCHARGE_COSTS[step]
    const dmg = rollDamageExpression(costExpr)
    const heatRes = applyHeatWithRules(currentNpcVitals(), dmg.total, { isNpc: true })
    combat.heat = heatRes.next.heat
    combat.stress = heatRes.next.stress
    if (heatRes.applyExposed) {
      combat.conditions = addConditionLabel(combat.conditions, 'Exposto')
    }
    if (heatRes.pendingChecks.length > 0) {
      combat.pendingChecks = [...(combat.pendingChecks ?? []), ...heatRes.pendingChecks]
    }
    syncEconomy(activateOverchargeInEconomy(cur))
    scheduleSave()
    const stressNote =
      heatRes.preview.stressLost > 0
        ? ` · ESTRESSE -${heatRes.preview.stressLost}!`
        : heatRes.applyExposed
          ? ' · EXPOSTO!'
          : ''
    notice = `Sobrecarga (${costExpr}): +${dmg.total} Calor${stressNote}`
    await publishCombatChatRoll({
      category: 'heat',
      title: `Sobrecarga (${costExpr}) — ${npc.name}`,
      detail: `+${dmg.total} Calor · CAL ${combat.heat}/${npc.vitals.heatcap}${stressNote}`,
      rollTotal: dmg.total,
      actorName: npc.name,
      visualDice:
        dmg.rolls.length > 0
          ? buildDamageVisualDice([{ formula: costExpr, rolls: dmg.rolls, keptRolls: dmg.keptRolls }], 'heat')
          : undefined,
    })
  }

  async function triggerNpcStructureCheck() {
    if (!npc) return
    const res = rollStructureCheck(combat.structure, npc.vitals.maxStructure)
    await publishCombatChatRoll({
      category: 'structure',
      title: `Teste de Estrutura (${npc.name}): ${res.title}`,
      detail: `Dados [${res.rolls.join(', ')}] (menor ${res.lowest}) — ${res.detail}`,
      rollTotal: res.lowest,
      actorName: npc.name,
      visualDice: res.rolls.map((v) => ({ sides: 6 as const, value: v, role: 'heat' as const })),
    })
    notice = `Estrutura: ${res.title}`
  }

  async function triggerNpcStressCheck() {
    if (!npc) return
    const res = rollStressCheck(combat.stress, npc.vitals.maxStress)
    await publishCombatChatRoll({
      category: 'heat',
      title: `Teste de Estresse (${npc.name}): ${res.title}`,
      detail: `Dados [${res.rolls.join(', ')}] (menor ${res.lowest}) — ${res.detail}`,
      rollTotal: res.lowest,
      actorName: npc.name,
      visualDice: res.rolls.map((v) => ({ sides: 6 as const, value: v, role: 'heat' as const })),
    })
    notice = `Estresse: ${res.title}`
  }

  async function finalizeNpcEndTurn() {
    if (readOnly || !npc) return
    syncEconomy(createTurnEconomyForNextTurn(combat.economy ?? createFreshTurnEconomy()))
    let meltdownMsg = ''
    if (combat.meltdown) {
      const nextTurns = combat.meltdown.turnsRemaining - 1
      if (nextTurns <= 0) {
        combat.meltdown = null
        meltdownMsg = ' · COLAPSO DO REATOR ATINGIDO! Explosão 2 (4d6 Explosivo)!'
      } else {
        combat.meltdown = { ...combat.meltdown, turnsRemaining: nextTurns }
        meltdownMsg = ` · Fusão do Reator: ${nextTurns} turno(s) restante(s).`
      }
    }
    scheduleSave()
    notice = meltdownMsg ? `Turno NPC encerrado${meltdownMsg}` : 'Turno NPC finalizado.'
    await publishCombatChatRoll({
      category: meltdownMsg.includes('ATINGIDO') ? 'heat' : 'system',
      title: `Fim de Turno — ${npc.name}`,
      detail: `${npc.name} encerrou o turno.${meltdownMsg}`,
      actorName: npc.name,
    })
  }

  async function endNpcTurn() {
    if (readOnly || !npc) return
    if ((combat.pendingChecks?.length ?? 0) > 0) {
      notice = 'Resolva os testes pendentes de Estrutura/Estresse antes de finalizar o turno.'
      return
    }
    if (combat.burn > 0) {
      burnPromptOpen = true
      return
    }
    await finalizeNpcEndTurn()
  }

  async function handleResolveBurn(outcome: {
    passed: boolean
    skipped?: boolean
    rollTotal?: number
    detail?: string
  }) {
    burnPromptOpen = false
    if (readOnly || !npc) return
    if (outcome.skipped) {
      await finalizeNpcEndTurn()
      return
    }
    const burnRes = resolveBurnEndTurn(currentNpcVitals(), outcome.passed, { isNpc: true })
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
      title: outcome.passed ? 'Queimadura Controlada (NPC)' : 'Dano de Queimadura (NPC)',
      detail: outcome.passed
        ? `Sucesso${outcome.detail ? ` (${outcome.detail})` : ''}: Queimadura zerada.`
        : `Falha${outcome.detail ? ` (${outcome.detail})` : ''}: -${burnRes.damageApplied} dano de Queimadura · PV ${combat.hp}/${npc.vitals.maxHp}${burnRes.destroyed ? ' · DESTRUÍDO!' : ''}`,
      rollTotal: outcome.rollTotal,
      actorName: npc.name,
    })
    if (burnRes.pendingChecks.length > 0) {
      notice = 'Dano de Queimadura causou perda de Estrutura — role o teste pendente!'
      return
    }
    await finalizeNpcEndTurn()
  }

  function npcEconomy(): ExtendedTurnEconomy {
    return normalizeTurnEconomy(combat.economy ?? createFreshTurnEconomy())
  }

  function checkNpcActionGate(
    actionId: string,
    actionKey: CombatActionKey,
    activation: 'quick' | 'full' | 'protocol' | 'reaction' | 'overcharge' | 'free'
  ): { allowed: boolean; reason?: string } {
    if (readOnly) return { allowed: false, reason: 'Modo somente leitura' }
    const statusGate = statusEval.canPerform(actionKey)
    if (!statusGate.allowed) return statusGate
    const ecoGate = canTakeEconomyAction(npcEconomy(), actionId, activation)
    if (!ecoGate.allowed) return ecoGate
    return { allowed: true }
  }

  async function sendNpcActionToChat(
    title: string,
    detail: string,
    category: 'system' | 'attack' | 'heat' = 'system'
  ) {
    if (!npc) return
    await publishCombatChatRoll({
      category,
      title,
      detail,
      actorName: npc.name,
    })
    notice = `${title} enviado ao chat.`
  }

  let canBoost = $derived(checkNpcActionGate('act_boost', 'boost', 'quick').allowed)
  let canGrapple = $derived(checkNpcActionGate('act_grapple', 'grapple', 'quick').allowed)
  let canRam = $derived(checkNpcActionGate('act_ram', 'ram', 'quick').allowed)
  let canInvade = $derived(checkNpcActionGate('act_invade', 'invade', 'quick').allowed)
  let canHide = $derived(checkNpcActionGate('act_hide', 'hide', 'quick').allowed)
  let canSearch = $derived(checkNpcActionGate('act_search', 'search', 'quick').allowed)
  let canPrepare = $derived(checkNpcActionGate('act_prepare', 'prepare', 'quick').allowed)
  let canDisengage = $derived(checkNpcActionGate('act_disengage', 'disengage', 'full').allowed)
  let canStabilize = $derived(checkNpcActionGate('act_stabilize', 'stabilize', 'full').allowed)
  let canImprovised = $derived(
    checkNpcActionGate('act_improvised_attack', 'improvised_attack', 'full').allowed
  )
  let canSkillCheck = $derived(checkNpcActionGate('act_skill_check', 'skill_check', 'full').allowed)
  let canFullTech = $derived(checkNpcActionGate('act_full_tech', 'full_tech', 'full').allowed)
  let canOverwatch = $derived(checkNpcActionGate('act_overwatch', 'overwatch', 'reaction').allowed)

  async function executeNpcBoost() {
    if (!npc || !canBoost) return
    syncEconomy(spendEconomyAction(npcEconomy(), 'act_boost', 'quick'))
    combat.conditions = dropHiddenCondition(combat.conditions).next
    scheduleSave()
    await sendNpcActionToChat(
      'Impulsionar (Ação Rápida)',
      `${npc.name} move até +${npc.combatStats.speed} espaços adicionais.`
    )
    notice = `Impulsionar (+${npc.combatStats.speed} espaços).`
  }

  async function executeNpcSimpleQuickAction(
    actionId: string,
    actionKey: CombatActionKey,
    name: string,
    detail: string,
    onApply?: () => void
  ) {
    if (!npc || !checkNpcActionGate(actionId, actionKey, 'quick').allowed) return
    syncEconomy(spendEconomyAction(npcEconomy(), actionId, 'quick'))
    onApply?.()
    scheduleSave()
    await sendNpcActionToChat(`${name} (Ação Rápida)`, detail)
    notice = `${name} executado.`
  }

  async function executeNpcSimpleFullAction(
    actionId: string,
    actionKey: CombatActionKey,
    name: string,
    detail: string,
    onApply?: () => void
  ) {
    if (!npc || !checkNpcActionGate(actionId, actionKey, 'full').allowed) return
    syncEconomy(spendEconomyAction(npcEconomy(), actionId, 'full'))
    onApply?.()
    scheduleSave()
    await sendNpcActionToChat(`${name} (Ação Completa)`, detail)
    notice = `${name} executado.`
  }

  async function executeNpcGrappleOrRam(kind: 'grapple' | 'ram') {
    if (!npc) return
    const actionId = kind === 'grapple' ? 'act_grapple' : 'act_ram'
    const actionKey: CombatActionKey = kind === 'grapple' ? 'grapple' : 'ram'
    const gate = checkNpcActionGate(actionId, actionKey, 'quick')
    if (!gate.allowed) {
      notice = gate.reason ?? 'Ação indisponível.'
      return
    }
    const auto = statusEval.autoDifficulty('melee')
    const res = rollLancerD20({
      modifier: npc.hase.hull,
      accuracy: 0,
      difficulty: auto.difficulty,
    })
    syncEconomy(spendEconomyAction(npcEconomy(), actionId, 'quick'))
    combat.conditions = dropHiddenCondition(combat.conditions).next
    scheduleSave()
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const name = kind === 'grapple' ? 'Agarrar' : 'Empurrar'
    const effect =
      kind === 'grapple'
        ? 'No acerto: ambos ficam Engajados e o combatente de menor porte fica Imobilizado.'
        : 'No acerto: empurra o alvo 1 espaço em linha reta e pode derrubá-lo Prostrado.'
    const detail = `${formatD20Detail(res)}${autoNote} · 1d20 + Casco (${npc.hase.hull}) vs Evasão · ${effect}`
    await publishCombatChatRoll({
      category: 'attack',
      title: `${name} (Ação Rápida)`,
      detail,
      rollTotal: res.total,
      rollBreakdown: detail,
      isCrit: res.isCrit,
      actorName: npc.name,
      visualDice: buildD20VisualDice(res, 'd20'),
    })
    notice = `${name}: ${res.total}${autoNote}`
  }

  async function executeNpcSearch() {
    if (!npc) return
    const gate = checkNpcActionGate('act_search', 'search', 'quick')
    if (!gate.allowed) {
      notice = gate.reason ?? 'Ação indisponível.'
      return
    }
    const auto = statusEval.autoDifficulty('check')
    const res = rollLancerD20({
      modifier: npc.hase.sys,
      accuracy: 0,
      difficulty: auto.difficulty,
    })
    syncEconomy(spendEconomyAction(npcEconomy(), 'act_search', 'quick'))
    scheduleSave()
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const detail = `${formatD20Detail(res)}${autoNote} · Sistemas 1d20 + ${npc.hase.sys} vs Agilidade · Sensores ${npc.combatStats.sensorRange}`
    await publishCombatChatRoll({
      category: 'check',
      title: 'Procurar (Ação Rápida)',
      detail,
      rollTotal: res.total,
      rollBreakdown: detail,
      isCrit: res.isCrit,
      actorName: npc.name,
      visualDice: buildD20VisualDice(res, 'check'),
    })
    notice = `Procurar: ${res.total}${autoNote}`
  }

  async function executeNpcImprovisedAttack() {
    if (!npc) return
    const gate = checkNpcActionGate('act_improvised_attack', 'improvised_attack', 'full')
    if (!gate.allowed) {
      notice = gate.reason ?? 'Ação indisponível.'
      return
    }
    const auto = statusEval.autoDifficulty('melee')
    const atk = rollLancerD20({
      modifier: npc.hase.hull,
      accuracy: 0,
      difficulty: auto.difficulty,
    })
    const dmg = rollDamageExpression('1d6', { crit: atk.isCrit })
    syncEconomy(spendEconomyAction(npcEconomy(), 'act_improvised_attack', 'full'))
    combat.conditions = dropHiddenCondition(combat.conditions).next
    scheduleSave()
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const dmgText =
      atk.isCrit && dmg.rolls.length > dmg.keptRolls.length
        ? `Crít. [${dmg.rolls.join(', ')}] → ${dmg.total} Cinético (1d6)`
        : `${dmg.total} Cinético (1d6)`
    const detail = `${formatD20Detail(atk)}${autoNote} · Dano: ${dmgText}`
    await publishCombatChatRoll({
      category: 'attack',
      title: 'Improvisar Ataque (Ação Completa)',
      detail,
      rollTotal: atk.total,
      rollBreakdown: detail,
      isCrit: atk.isCrit,
      actorName: npc.name,
      visualDice: [
        ...buildD20VisualDice(atk, 'd20'),
        ...buildDamageVisualDice([{ formula: '1d6', rolls: dmg.rolls, keptRolls: dmg.keptRolls }], 'dmg'),
      ],
    })
    notice = `Improvisar Ataque: ${atk.total} (Dano ${dmg.total} Cinético)`
  }

  async function executeNpcSkillCheck() {
    if (!npc) return
    const gate = checkNpcActionGate('act_skill_check', 'skill_check', 'full')
    if (!gate.allowed) {
      notice = gate.reason ?? 'Ação indisponível.'
      return
    }
    const auto = statusEval.autoDifficulty('check')
    const res = rollLancerD20({
      modifier: npc.hase.hull,
      accuracy: 0,
      difficulty: auto.difficulty,
    })
    syncEconomy(spendEconomyAction(npcEconomy(), 'act_skill_check', 'full'))
    scheduleSave()
    const autoNote = auto.reasons.length > 0 ? ` [${auto.reasons.join(', ')}]` : ''
    const detail = `${formatD20Detail(res)}${autoNote} · 1d20 + Casco (${npc.hase.hull})`
    await publishCombatChatRoll({
      category: 'check',
      title: 'Teste de Perícia (Ação Completa)',
      detail,
      rollTotal: res.total,
      rollBreakdown: detail,
      isCrit: res.isCrit,
      actorName: npc.name,
      visualDice: buildD20VisualDice(res, 'check'),
    })
    notice = `Teste de Perícia: ${res.total}${autoNote}`
  }

  async function executeNpcStabilize() {
    if (!npc) return
    const gate = checkNpcActionGate('act_stabilize', 'stabilize', 'full')
    if (!gate.allowed) {
      notice = gate.reason ?? 'Ação indisponível.'
      return
    }
    const res = applyStabilizeEffects(
      {
        hp: combat.hp,
        maxHp: npc.vitals.maxHp,
        heat: combat.heat,
        burn: combat.burn,
        repairs: 0,
        conditions: [...combat.conditions],
        weaponStates: {},
      },
      'cool',
      'reload'
    )
    combat.heat = res.heat
    combat.conditions = res.conditions
    combat.recharged = {}
    syncEconomy(spendEconomyAction(npcEconomy(), 'act_stabilize', 'full'))
    scheduleSave()
    await publishCombatChatRoll({
      category: 'system',
      title: 'Estabilizar (Ação Completa)',
      detail: `Armas recarregadas, Calor zerado e Exposto encerrado · ${npc.name}`,
      actorName: npc.name,
    })
    notice = 'Estabilizar: armas recarregadas, Calor zerado e Exposto encerrado.'
  }

  async function executeNpcOverwatchReaction() {
    if (!npc) return
    const gate = checkNpcActionGate('act_overwatch', 'overwatch', 'reaction')
    if (!gate.allowed) {
      notice = gate.reason ?? 'Ação indisponível.'
      return
    }
    combat.conditions = dropHiddenCondition(combat.conditions).next
    syncEconomy(spendEconomyAction(npcEconomy(), 'act_overwatch', 'reaction'))
    scheduleSave()
    await sendNpcActionToChat(
      'Retaliar (Reação)',
      'Usa Reação para Alvejar um inimigo que iniciou movimento dentro da Ameaça de uma arma.'
    )
    notice = 'Retaliar ativado.'
  }

</script>

<div class="npc-shell">
  {#if loading}
    <div class="state-box">Carregando NPC e resolvendo LCPs...</div>
  {:else if loadError || !npc}
    <div class="state-box error">
      <p>{loadError || 'NPC indisponível.'}</p>
      <button type="button" class="btn btn-xs" onclick={onBack}>Voltar</button>
    </div>
  {:else}
    <div class="npc-scroll">
      {#if readOnly}
        <div class="readonly-banner">Modo somente leitura</div>
      {/if}

      <div class="npc-top-strip">
        <div class="tier-switch">
          <span class="lbl">TIER</span>
          {#each [1, 2, 3] as t (t)}
            <button
              type="button"
              class="btn btn-xs mono"
              class:btn-accent={combat.tier === t}
              disabled={readOnly}
              onclick={() => void switchTier(t as 1 | 2 | 3)}
            >
              T{t}
            </button>
          {/each}
          <span class="type-pill">{npc.npcType.toUpperCase()}</span>
        </div>

        {#if inDangerZone}
          <span class="dz-pill mono">ZONA DE PERIGO</span>
        {/if}
      </div>

      <MechStatsHud
        name={npc.name}
        ribbonTitle={`T${combat.tier} — ${npc.name}`}
        subtitle={`${npc.className} · ${npc.role}`}
        portraitUrl={npc.portrait}
        size={npc.combatStats.size}
        speed={npc.combatStats.speed}
        armor={npc.combatStats.armor}
        evasion={evasionInfo.value}
        evasionCapped={evasionInfo.capped}
        edef={npc.combatStats.edef}
        saveTarget={npc.combatStats.saveTarget}
        sensors={npc.combatStats.sensorRange}
        hull={npc.hase.hull}
        agility={npc.hase.agi}
        systems={npc.hase.sys}
        engineering={npc.hase.eng}
        hp={combat.hp}
        maxHp={npc.vitals.maxHp}
        overshield={combat.overshield}
        burn={combat.burn}
        heat={combat.heat}
        maxHeat={npc.vitals.heatcap}
        structure={combat.structure}
        maxStructure={npc.vitals.maxStructure}
        stress={combat.stress}
        maxStress={npc.vitals.maxStress}
        cover={combat.cover ?? 'none'}
        exposed={statusEval.isExposed}
        shredded={statusEval.isShredded}
        isNpc={true}
        {readOnly}
        onRollStat={rollStat}
        onChangeStat={handleHudStatChange}
        onChangeCover={handleCoverChange}
        onApplyDamage={(next, summary, res) => void handleApplyDamage(next, summary, res)}
      />

      {#if statusEval.activeSummaryBadges.length > 0 || normalizedEconomy.inOvercharge}
        <div class="active-rules-strip">
          {#each statusEval.activeSummaryBadges as b (b.id)}
            <span class="rule-badge tone-{b.tone}">{b.label}</span>
          {/each}
          {#if normalizedEconomy.inOvercharge}
            <span class="rule-badge tone-overcharge">Sobrecarga Ativa: 1 Rápida Grátis</span>
          {/if}
        </div>
      {/if}

      <section class="actions-strip">
        <div class="actions-header">
          <span class="actions-overline">AÇÕES</span>
        </div>

        <div class="action-tiles-row">
          <!-- Protocolo -->
          <button
            type="button"
            class="action-tile tile-protocol"
            class:spent={normalizedEconomy.protocolUsed}
            disabled={readOnly}
            aria-label="Protocolo"
            title="Protocolo"
            onclick={() => {
              syncEconomy({
                ...normalizedEconomy,
                protocolUsed: !normalizedEconomy.protocolUsed,
              })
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
            class:spent={normalizedEconomy.fullUsed || normalizedEconomy.quickRemaining < 2}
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
              <path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5L7 9.4V14.6L12 17.5V6.5Z" />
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
            class:spent={normalizedEconomy.moveUsed}
            disabled={readOnly}
            aria-label="Mover"
            title={`Movimento (Velocidade ${npc.combatStats.speed})`}
            onclick={() => {
              const nextMove = !normalizedEconomy.moveUsed
              syncEconomy({
                ...normalizedEconomy,
                moveUsed: nextMove,
                protocolUsed: nextMove ? true : normalizedEconomy.protocolUsed,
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
            class:spent={normalizedEconomy.overchargeUsed}
            disabled={readOnly}
            aria-label="Sobrecarregar"
            title={`Sobrecarregar (${OVERCHARGE_COSTS[Math.min(normalizedEconomy.overchargeStep, 3)]} Calor)`}
            onclick={() => void handleNpcOvercharge()}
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
            class:spent={normalizedEconomy.reactionUsed}
            disabled={readOnly}
            aria-label="Reação"
            title="Reação"
            onclick={() => {
              syncEconomy({
                ...normalizedEconomy,
                reactionUsed: !normalizedEconomy.reactionUsed,
              })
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
                        title={checkNpcActionGate('act_boost', 'boost', 'quick').reason ?? `Impulsionar (Ação Rápida · +${npc.combatStats.speed} espaços)`}
                        onclick={() => void executeNpcBoost()}
                      >
                        <span class="act-ico-wrap">
                          <svg viewBox="0 0 24 24" class="act-svg"><path d="M12 2L21 7V17L12 22L3 17V7L12 2M12 4.3L5 8.2V15.8L12 19.7L19 15.8V8.2L12 4.3M12 6.5V17.5L17 14.6V9.4L12 6.5Z" /></svg>
                          {#if !canBoost}<span class="act-excl" aria-hidden="true">!</span>{/if}
                        </span>
                        <span class="act-lbl">Impulsionar</span>
                      </button>
                      <button
                        type="button"
                        class="act-chat-btn act-chat-quick"
                        class:act-chat-disabled={!canBoost}
                        title="Enviar para o chat"
                        onclick={() => void sendNpcActionToChat('Impulsionar', `Move até +${npc?.combatStats.speed ?? 0} espaços adicionais.`)}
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
                        title={checkNpcActionGate('act_grapple', 'grapple', 'quick').reason ?? `Agarrar (Ação Rápida · rola 1d20 + ${npc.hase.hull} vs Evasão)`}
                        onclick={() => void executeNpcGrappleOrRam('grapple')}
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
                        onclick={() => void sendNpcActionToChat('Agarrar', 'Ação Rápida: ataque corpo a corpo (1d20 + Casco) vs Evasão de um alvo adjacente. No acerto, ambos ficam Engajados e o combatente de menor porte fica Imobilizado.', 'attack')}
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
                        title={checkNpcActionGate('act_ram', 'ram', 'quick').reason ?? `Empurrar (Ação Rápida · rola 1d20 + ${npc.hase.hull} vs Evasão)`}
                        onclick={() => void executeNpcGrappleOrRam('ram')}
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
                        onclick={() => void sendNpcActionToChat('Empurrar', 'Ação Rápida: ataque corpo a corpo (1d20 + Casco) vs Evasão de um alvo adjacente para empurrar 1 espaço e deixar Prostrado.', 'attack')}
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
                        title={checkNpcActionGate('act_invade', 'invade', 'quick').reason ?? `Invadir (Ação Rápida Tec. · Sistemas 1d20 + ${npc.hase.sys})`}
                        onclick={() => void executeNpcSimpleQuickAction('act_invade', 'invade', 'Invadir', `Ataque Tecnológico contra Defesa Eletrônica dentro dos Sensores (${npc?.combatStats.sensorRange ?? 0}): Sistemas 1d20 + ${npc?.hase.sys ?? 0} · +2 Calor + efeito de invasão.`)}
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
                        onclick={() => void sendNpcActionToChat('Invadir (Ação Rápida · Tec.)', `Ataque Tecnológico contra Defesa Eletrônica dentro dos Sensores (${npc?.combatStats.sensorRange ?? 0}): Sistemas 1d20 + ${npc?.hase.sys ?? 0} · +2 Calor + efeito de invasão.`, 'attack')}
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
                        title={checkNpcActionGate('act_hide', 'hide', 'quick').reason ?? 'Esconder-se (Ação Rápida · aplica condição Escondido)'}
                        onclick={() => void executeNpcSimpleQuickAction('act_hide', 'hide', 'Esconder-se', 'Fica Escondido fora da linha de visão ou em cobertura pesada.', () => { combat.conditions = addConditionLabel(combat.conditions, 'Escondido') })}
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
                        onclick={() => void sendNpcActionToChat('Esconder-se', 'Ação Rápida: adquire o estado Escondido.')}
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
                        title={checkNpcActionGate('act_search', 'search', 'quick').reason ?? `Procurar (Ação Rápida · Sistemas 1d20 + ${npc.hase.sys} vs Agilidade)`}
                        onclick={() => void executeNpcSearch()}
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
                        onclick={() => void sendNpcActionToChat('Procurar', `Ação Rápida (Sensores ${npc?.combatStats.sensorRange ?? 0}): teste contestado de Sistemas 1d20 + ${npc?.hase.sys ?? 0} vs Agilidade para revelar alvo Escondido.`)}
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
                        title={checkNpcActionGate('act_prepare', 'prepare', 'quick').reason ?? 'Preparar (Ação Rápida · consome turno restante para agir como Reação)'}
                        onclick={() => void executeNpcSimpleQuickAction('act_prepare', 'prepare', 'Preparar', 'Prepara uma Ação Rápida como Reação; turno atual encerrado.', () => { syncEconomy(applyPrepareInEconomy(npcEconomy())) })}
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
                        onclick={() => void sendNpcActionToChat('Preparar', 'Ação Rápida: prepara uma ação condicional como Reação.')}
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
                        title={checkNpcActionGate('act_disengage', 'disengage', 'full').reason ?? 'Desengajar (Ação Completa · limpa Engajado e ignora reações de movimento)'}
                        onclick={() => void executeNpcSimpleFullAction('act_disengage', 'disengage', 'Desengajar', 'Movimento neste turno ignora engajamento e não provoca reações; condição Engajado removida.', () => { combat.conditions = applyDisengageConditions(combat.conditions); syncEconomy(normalizeTurnEconomy({ ...npcEconomy(), disengaged: true })) })}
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
                        onclick={() => void sendNpcActionToChat('Desengajar', 'Ação Completa: ignora engajamento e reações ao se mover neste turno.')}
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
                        title={checkNpcActionGate('act_stabilize', 'stabilize', 'full').reason ?? 'Estabilizar (Ação Completa · recarrega armas, zera Calor e encerra Exposto)'}
                        onclick={() => void executeNpcStabilize()}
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
                        onclick={() => void sendNpcActionToChat('Estabilizar', 'Ação Completa: recarrega todas as armas, zera o Calor e encerra Exposto.')}
                      >
                        <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                      </button>
                    </div>

                    <!-- Improvisar Ataque -->
                    <div class="act-pair">
                      <button
                        type="button"
                        class="act-btn act-full"
                        class:act-unavailable={!canImprovised}
                        disabled={!canImprovised}
                        title={checkNpcActionGate('act_improvised_attack', 'improvised_attack', 'full').reason ?? `Improvisar Ataque (Ação Completa · rola 1d20 + ${npc.hase.hull} (Casco), dano 1d6 Cinético)`}
                        onclick={() => void executeNpcImprovisedAttack()}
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
                        onclick={() => void sendNpcActionToChat('Improvisar Ataque', 'Ação Completa: ataque corpo a corpo (Ameaça 1, 1d6 Cinético).', 'attack')}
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
                        title={checkNpcActionGate('act_skill_check', 'skill_check', 'full').reason ?? `Teste de Perícia (Ação Completa · rola 1d20 + ${npc.hase.hull} (Casco))`}
                        onclick={() => void executeNpcSkillCheck()}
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
                        onclick={() => void sendNpcActionToChat('Teste de Perícia', `Ação Completa: realiza um teste de perícia tático em combate (1d20 + ${npc?.hase.hull ?? 0} (Casco)).`)}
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
                        title={checkNpcActionGate('act_full_tech', 'full_tech', 'full').reason ?? `Programar Completo (Ação Completa Tec. · Sistemas 1d20 + ${npc.hase.sys})`}
                        onclick={() => void executeNpcSimpleFullAction('act_full_tech', 'full_tech', 'Programar Completo', `Ação Completa Tec. (Sensores ${npc?.combatStats.sensorRange ?? 0}): executa duas ações tecnológicas ou uma Ação Completa Tec.`)}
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
                        onclick={() => void sendNpcActionToChat('Programar Completo', `Ação Completa Tec. (Sensores ${npc?.combatStats.sensorRange ?? 0}): executa duas ações tecnológicas ou uma Ação Completa Tec.`, 'attack')}
                      >
                        <svg viewBox="0 0 24 24" class="act-chat-svg"><path d="M20 2H4C2.9 2 2 2.9 2 4V22L6 18H20C21.1 18 22 17.1 22 16V4C22 2.9 21.1 2 20 2M18 14H6V12H18V14M18 11H6V9H18V11M18 8H6V6H18V8Z" /></svg>
                      </button>
                    </div>
                  </div>
                </div>

                <hr class="act-divider" />

                <!-- Linha inferior: Retaliar -->
                <div class="act-bottom-grid">
                  <!-- Retaliar -->
                  <div class="act-pair">
                    <button
                      type="button"
                      class="act-btn act-reaction"
                      class:act-unavailable={!canOverwatch}
                      disabled={!canOverwatch}
                      title={checkNpcActionGate('act_overwatch', 'overwatch', 'reaction').reason ?? 'Retaliar (Reação · Alvejar inimigo que inicia movimento dentro da Ameaça)'}
                      onclick={() => void executeNpcOverwatchReaction()}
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
                      onclick={() => void sendNpcActionToChat('Retaliar', 'Reação: realiza um Alvejar imediato contra alvo movendo-se dentro da Ameaça.')}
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
            <span>Armas ({npcWeapons.length})</span>
            <span class="acc-chevron mono">{openSections.weapons ? '▾' : '▸'}</span>
          </button>
          {#if openSections.weapons}
            <div class="acc-body">
              {#if npcWeapons.length === 0}
                <div class="empty-tab">Nenhuma arma equipada.</div>
              {:else}
                {#each npcWeapons as { feature: f, index: i } (`${f.id}_${i}`)}
                  {@const fKey = featureKey(f, i)}
                  {@const rechargeReq = getFeatureRechargeThreshold(f)}
                  {@const charged = isFeatureCharged(f, i)}
                  {@const fLim = getFeatureLimitedState(f, i)}
                  <article class="item-card">
                    <div class="item-head">
                      <div>
                        <div class="item-name">
                          {f.name}
                          {#if rechargeReq > 0}
                            <button
                              type="button"
                              class="recharge-ind-btn mono"
                              class:is-spent={!charged}
                              disabled={readOnly}
                              title={charged ? `Recarga ${rechargeReq}+ pronta (clique para marcar como gasta)` : `Gasta · Recarga ${rechargeReq}+ (clique para forçar recarga)`}
                              onclick={() => toggleFeatureCharged(f, i)}
                            >
                              <svg viewBox="0 0 24 24" class="recharge-ind-svg" aria-hidden="true">
                                <path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z" />
                              </svg>
                              <span>{charged ? `PRONTO (${rechargeReq}+)` : `RECARGAR ${rechargeReq}+`}</span>
                            </button>
                          {/if}
                        </div>

                        <div class="weapon-stats-row">
                          {#if f.attackBonus !== undefined}
                            <span class="weapon-stat mono" title="Bônus de Ataque">
                              <b>{f.attackBonus >= 0 ? `+${f.attackBonus}` : f.attackBonus}</b> ATQ
                            </span>
                            {#if f.accuracy}
                              <span class="weapon-stat mono" title="Precisão / Dificuldade">
                                <b>{f.accuracy > 0 ? `+${f.accuracy}P` : `${f.accuracy}D`}</b>
                              </span>
                            {/if}
                            {#if (f.range && f.range.length > 0) || (f.damage && f.damage.length > 0)}
                              <span class="wstat-sep">//</span>
                            {/if}
                          {/if}

                          {#each f.range ?? [] as r, rIdx (rIdx)}
                            {@const rIcon = getRangeIcon(r.type)}
                            <span class="weapon-stat" title={`${rIcon.label} ${r.val}`}>
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="wstat-svg" aria-hidden="true">
                                <path d={rIcon.path} />
                              </svg>
                              <b>{r.val}</b>
                            </span>
                          {/each}

                          {#if (f.range && f.range.length > 0) && (f.damage && f.damage.length > 0)}
                            <span class="wstat-sep">//</span>
                          {/if}

                          {#each f.damage ?? [] as d, dIdx (dIdx)}
                            {@const dIcon = getDamageIcon(d.type)}
                            <span class="weapon-stat {dIcon.cls}" title={`${dIcon.label} ${d.val}`}>
                              <svg xmlns="http://www.w3.org/2000/svg" viewBox="-11.5 780.5 24 24" class="wstat-svg" aria-hidden="true">
                                {#if dIcon.flipX}
                                  <g transform="translate(1,0) scale(-1,1)">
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

                      <div class="item-actions">
                        <button type="button" class="btn btn-primary btn-xs" onclick={() => void rollNpcAttack(f)}>
                          Rolar
                        </button>
                        {#if rechargeReq > 0}
                          <button
                            type="button"
                            class="btn btn-xs"
                            onclick={() => void rollRecharge(fKey, f.id, f.name, rechargeReq)}
                            title={`Rolar 1d6 para recarga (${rechargeReq}+)`}
                          >
                            Recarga {rechargeReq}+
                          </button>
                        {/if}
                        <button
                          type="button"
                          class="btn btn-xs"
                          onclick={() =>
                            void publishCombatChatRoll({
                              category: 'system',
                              title: f.name,
                              detail: f.effect || `${formatNpcRange(f)} ${formatNpcDamage(f)}`.trim() || 'Arma NPC.',
                              actorName: npc?.name,
                            })}
                        >
                          Chat
                        </button>
                        {#if f.effect}
                          <button
                            type="button"
                            class="btn btn-xs desc-toggle-btn"
                            class:is-open={Boolean(expandedDescriptions[fKey])}
                            aria-expanded={Boolean(expandedDescriptions[fKey])}
                            title={expandedDescriptions[fKey] ? 'Fechar descrição' : 'Abrir descrição'}
                            onclick={() => toggleDesc(fKey)}
                          >
                            {expandedDescriptions[fKey] ? 'Ocultar ▴' : 'Desc. ▾'}
                          </button>
                        {/if}
                      </div>
                    </div>

                    {#if (f.tags && f.tags.length > 0) || fLim}
                      <div class="tags-row">
                        {#each f.tags ?? [] as tag, tIdx (tIdx)}
                          <TagChip {tag} />
                        {/each}
                        {#if fLim}
                          <div class="hex-uses-bar" title={`Usos disponíveis: ${fLim.remaining}/${fLim.max}`}>
                            {#each Array.from({ length: fLim.max }, (_, idx) => idx + 1) as n (n)}
                              {@const filled = n <= fLim.remaining}
                              <button
                                type="button"
                                class="hex-pip-btn"
                                class:is-filled={filled}
                                disabled={readOnly}
                                aria-label={`Definir ${n} usos de ${f.name}`}
                                onclick={() => setFeatureLimitedUses(f, i, fLim.max, n)}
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
                                disabled={fLim.remaining >= fLim.max}
                                title="Restaurar usos"
                                aria-label={`Restaurar usos de ${f.name}`}
                                onclick={() => resetFeatureLimitedUses(f, i, fLim.max)}
                              >
                                <svg viewBox="0 0 24 24" class="hex-reset-svg" aria-hidden="true">
                                  <path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z" />
                                </svg>
                              </button>
                            {/if}
                          </div>
                        {/if}
                      </div>
                    {/if}

                    {#if f.effect && expandedDescriptions[fKey]}
                      <div class="item-desc">{f.effect}</div>
                    {/if}
                  </article>
                {/each}
              {/if}
            </div>
          {/if}
        </section>

        <!-- Seção: Sistemas e Tech -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.systems}
            aria-expanded={openSections.systems}
            onclick={() => toggleSection('systems')}
          >
            <span>Sistemas ({npcSystems.length})</span>
            <span class="acc-chevron mono">{openSections.systems ? '▾' : '▸'}</span>
          </button>
          {#if openSections.systems}
            <div class="acc-body">
              {#if npcSystems.length === 0}
                <div class="empty-tab">Nenhum sistema equipado.</div>
              {:else}
                {#each npcSystems as { feature: f, index: i } (`${f.id}_${i}`)}
                  {@const fKey = featureKey(f, i)}
                  {@const rechargeReq = getFeatureRechargeThreshold(f)}
                  {@const charged = isFeatureCharged(f, i)}
                  {@const fLim = getFeatureLimitedState(f, i)}
                  <article class="item-card">
                    <div class="item-head">
                      <div class="item-name">
                        {f.name}
                        {#if rechargeReq > 0}
                          <button
                            type="button"
                            class="recharge-ind-btn mono"
                            class:is-spent={!charged}
                            disabled={readOnly}
                            title={charged ? `Recarga ${rechargeReq}+ pronta (clique para marcar como gasta)` : `Gasta · Recarga ${rechargeReq}+ (clique para forçar recarga)`}
                            onclick={() => toggleFeatureCharged(f, i)}
                          >
                            <svg viewBox="0 0 24 24" class="recharge-ind-svg" aria-hidden="true">
                              <path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z" />
                            </svg>
                            <span>{charged ? `PRONTO (${rechargeReq}+)` : `RECARGAR ${rechargeReq}+`}</span>
                          </button>
                        {/if}
                      </div>
                      <div class="item-actions">
                        <span class="type-chip">{localizeSystemType(f.type)}</span>
                        {#if f.attackBonus !== undefined || f.type === 'Tech'}
                          <button type="button" class="btn btn-primary btn-xs" onclick={() => void rollNpcAttack(f)}>
                            Rolar
                          </button>
                        {/if}
                        {#if rechargeReq > 0}
                          <button
                            type="button"
                            class="btn btn-xs"
                            onclick={() => void rollRecharge(fKey, f.id, f.name, rechargeReq)}
                            title={`Rolar 1d6 para recarga (${rechargeReq}+)`}
                          >
                            Recarga {rechargeReq}+
                          </button>
                        {/if}
                        <button
                          type="button"
                          class="btn btn-xs"
                          onclick={() =>
                            void publishCombatChatRoll({
                              category: 'system',
                              title: `Sistema: ${f.name}`,
                              detail: f.effect || 'Ativado.',
                              actorName: npc?.name,
                            })}
                        >
                          Chat
                        </button>
                        {#if f.effect}
                          <button
                            type="button"
                            class="btn btn-xs desc-toggle-btn"
                            class:is-open={Boolean(expandedDescriptions[fKey])}
                            aria-expanded={Boolean(expandedDescriptions[fKey])}
                            title={expandedDescriptions[fKey] ? 'Fechar descrição' : 'Abrir descrição'}
                            onclick={() => toggleDesc(fKey)}
                          >
                            {expandedDescriptions[fKey] ? 'Ocultar ▴' : 'Desc. ▾'}
                          </button>
                        {/if}
                      </div>
                    </div>

                    {#if (f.tags && f.tags.length > 0) || fLim}
                      <div class="tags-row">
                        {#each f.tags ?? [] as tag, tIdx (tIdx)}
                          <TagChip {tag} />
                        {/each}
                        {#if fLim}
                          <div class="hex-uses-bar" title={`Usos disponíveis: ${fLim.remaining}/${fLim.max}`}>
                            {#each Array.from({ length: fLim.max }, (_, idx) => idx + 1) as n (n)}
                              {@const filled = n <= fLim.remaining}
                              <button
                                type="button"
                                class="hex-pip-btn"
                                class:is-filled={filled}
                                disabled={readOnly}
                                aria-label={`Definir ${n} usos de ${f.name}`}
                                onclick={() => setFeatureLimitedUses(f, i, fLim.max, n)}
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
                                disabled={fLim.remaining >= fLim.max}
                                title="Restaurar usos"
                                aria-label={`Restaurar usos de ${f.name}`}
                                onclick={() => resetFeatureLimitedUses(f, i, fLim.max)}
                              >
                                <svg viewBox="0 0 24 24" class="hex-reset-svg" aria-hidden="true">
                                  <path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z" />
                                </svg>
                              </button>
                            {/if}
                          </div>
                        {/if}
                      </div>
                    {/if}

                    {#if f.effect && expandedDescriptions[fKey]}
                      <div class="item-desc">{f.effect}</div>
                    {/if}
                  </article>
                {/each}
              {/if}
            </div>
          {/if}
        </section>

        <!-- Seção: Traços -->
        <section class="acc-section">
          <button
            type="button"
            class="acc-toggle"
            class:active={openSections.traits}
            aria-expanded={openSections.traits}
            onclick={() => toggleSection('traits')}
          >
            <span>Traços ({npcTraits.length})</span>
            <span class="acc-chevron mono">{openSections.traits ? '▾' : '▸'}</span>
          </button>
          {#if openSections.traits}
            <div class="acc-body">
              {#if npcTraits.length === 0}
                <div class="empty-tab">Nenhum traço encontrado.</div>
              {:else}
                {#each npcTraits as { feature: f, index: i } (`${f.id}_${i}`)}
                  {@const fKey = featureKey(f, i)}
                  {@const rechargeReq = getFeatureRechargeThreshold(f)}
                  {@const charged = isFeatureCharged(f, i)}
                  <article class="item-card">
                    <div class="item-head">
                      <div class="item-name">
                        {f.name}
                        {#if rechargeReq > 0}
                          <button
                            type="button"
                            class="recharge-ind-btn mono"
                            class:is-spent={!charged}
                            disabled={readOnly}
                            onclick={() => toggleFeatureCharged(f, i)}
                          >
                            <span>{charged ? `PRONTO (${rechargeReq}+)` : `RECARGAR ${rechargeReq}+`}</span>
                          </button>
                        {/if}
                      </div>
                      <div class="item-actions">
                        {#if rechargeReq > 0}
                          <button
                            type="button"
                            class="btn btn-xs"
                            onclick={() => void rollRecharge(fKey, f.id, f.name, rechargeReq)}
                            title={`Rolar 1d6 para recarga (${rechargeReq}+)`}
                          >
                            Recarga {rechargeReq}+
                          </button>
                        {/if}
                        <button
                          type="button"
                          class="btn btn-xs"
                          onclick={() =>
                            void publishCombatChatRoll({
                              category: 'system',
                              title: `Traço: ${f.name}`,
                              detail: f.effect || f.name,
                              actorName: npc?.name,
                            })}
                        >
                          Chat
                        </button>
                      </div>
                    </div>
                    {#if f.tags && f.tags.length > 0}
                      <div class="tags-row">
                        {#each f.tags as tag, tIdx (tIdx)}
                          <TagChip {tag} />
                        {/each}
                      </div>
                    {/if}
                    {#if f.effect}
                      <div class="item-desc">{f.effect}</div>
                    {/if}
                  </article>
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
                      <div class="item-meta">Tabela oficial LANCER · Estrutura atual: {combat.structure}/{npc.vitals.maxStructure}</div>
                    </div>
                    <button type="button" class="btn btn-primary btn-xs" onclick={() => void triggerNpcStructureCheck()}>
                      Rolar Estrutura
                    </button>
                  </div>
                </div>

                {#if npc.vitals.maxStress > 0}
                  <div class="item-card">
                    <div class="item-head">
                      <div>
                        <div class="item-name">Teste de Superaquecimento</div>
                        <div class="item-meta">Tabela oficial LANCER · Estresse atual: {combat.stress}/{npc.vitals.maxStress}</div>
                      </div>
                      <button type="button" class="btn btn-accent btn-xs" onclick={() => void triggerNpcStressCheck()}>
                        Rolar Estresse
                      </button>
                    </div>
                  </div>
                {/if}
              </div>
            </div>
          {/if}
        </section>
      </div>
    </div>

    <PendingCheckBanner
      actorName={npc.name}
      pendingChecks={combat.pendingChecks ?? []}
      currentStructure={combat.structure}
      maxStructure={npc.vitals.maxStructure}
      currentStress={combat.stress}
      maxStress={npc.vitals.maxStress}
      hullMod={npc.hase.hull}
      engMod={npc.hase.eng}
      impaired={statusEval.has('impaired')}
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

    {#if notice}
      <div class="notice-strip" role="status" aria-live="polite">
        <span class="notice-text">{notice}</span>
        <button
          type="button"
          class="notice-close"
          title="Fechar aviso"
          onclick={() => (notice = '')}
        >
          ×
        </button>
      </div>
    {/if}

    <footer class="npc-footer">
      <button type="button" class="btn btn-accent footer-btn" disabled={readOnly} onclick={() => void endNpcTurn()}>
        Finalizar Turno
      </button>
      <button type="button" class="btn footer-btn" onclick={onOpenChat}>
        Chat da Mesa
      </button>
    </footer>
  {/if}
</div>

<style>
  .npc-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .npc-scroll {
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

  .npc-top-strip {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 5px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
  }

  .tier-switch {
    display: flex;
    align-items: center;
    gap: 5px;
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

  .lbl {
    font-size: 12px;
    font-weight: 700;
    color: var(--subtle);
  }

  .type-pill {
    font-size: 10px;
    font-weight: 700;
    padding: 2px 6px;
    color: var(--secondary);
  }

  .dz-pill {
    font-size: 10px;
    font-weight: 800;
    padding: 2px 6px;
    border: 1px solid var(--error);
    color: var(--error);
  }

  .recharge-ind-btn {
    margin-left: 6px;
    padding: 1px 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: var(--panel);
    border: 1px solid var(--success);
    color: var(--success);
    font-size: 9px;
    font-weight: 800;
    vertical-align: middle;
  }

  .recharge-ind-btn.is-spent {
    background: var(--primary);
    border-color: var(--warning);
    color: var(--stark);
  }

  .recharge-ind-svg {
    width: 12px;
    height: 12px;
    fill: currentColor;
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

  .actions-strip {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 4px 0 2px;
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
    padding: 0 4px;
    cursor: pointer;
  }

  .notice-close:hover {
    color: var(--stark);
  }

  .accordion-stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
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
    font-size: 12px;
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

  .empty-tab {
    padding: 16px;
    text-align: center;
    color: var(--subtle);
    font-size: 12px;
    border: 1px solid var(--panel-border);
    background: var(--surface);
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
    grid-template-columns: minmax(0, 1fr);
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

  .act-quick,
  .act-quick-tech {
    background: var(--action-quick);
  }

  .act-full,
  .act-full-tech {
    background: var(--action-full);
  }

  .act-reaction {
    background: var(--action-reaction);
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

  .act-chat-quick {
    color: var(--action-quick);
  }

  .act-chat-full {
    color: var(--action-full);
  }

  .act-chat-reaction {
    color: var(--action-reaction);
  }

  .act-chat-disabled {
    color: var(--subtle);
    opacity: 0.55;
  }

  .item-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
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
    align-items: center;
  }

  .type-chip {
    font-size: 9px;
    padding: 1px 5px;
    background: var(--bg);
    border: 1px solid var(--panel-border);
    color: var(--subtle);
    text-transform: uppercase;
  }

  .tags-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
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

  .checks-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .npc-footer {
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
