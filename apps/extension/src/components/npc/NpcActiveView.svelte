<script lang="ts">
  import { onMount } from 'svelte'
  import {
    addConditionLabel,
    evaluateStatusEffects,
    hydrateNpcSheet,
    inspectEquipmentTags,
    isInDangerZone,
    removeConditionByCanonical,
    resolveBurnEndTurn,
    rollBatchRecharge,
    rollDamageExpression,
    rollLancerD20,
    type ActiveNpcFeatureView,
    type ActiveNpcSheet,
    type CombatVitalState,
    type DamageResolutionResult,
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
  import { buildD20VisualDice } from '../../lib/dice3d/dice3dStore.ts'
  import { formatDamageListPt, formatRangeListPt } from '../../lib/lancerTerms.ts'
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
  let activeTab = $state<'features' | 'conditions'>('features')
  let accDiff = $state(0)
  let notice = $state('')
  let burnPromptOpen = $state(false)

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
    recharged: {},
    limitedUses: {},
    pendingChecks: [],
    meltdown: null,
  })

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
          combat = {
            ...parsed,
            cover: parsed.cover ?? 'none',
            limitedUses: parsed.limitedUses ?? {},
            pendingChecks: parsed.pendingChecks ?? [],
            meltdown: parsed.meltdown ?? null,
          }
        } else {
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
            recharged: {},
            limitedUses: {},
            pendingChecks: [],
            meltdown: null,
          }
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
      actorName: npc.name,
      visualDice: buildD20VisualDice(res, 'check'),
    })
    notice = `${label}: ${res.total}${autoNote}`
  }

  async function rollNpcAttack(f: ActiveNpcFeatureView) {
    if (!npc) return
    const rollKind = f.type === 'Tech' ? 'tech' : f.range?.every((r) => /threat|amea/i.test(r.type)) ? 'melee' : 'ranged'
    const auto = statusEval.autoDifficulty(rollKind)
    const totalAcc = accDiff + (f.accuracy ?? 0) - auto.difficulty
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

  async function rollAllRecharges() {
    if (!npc) return
    const candidates = npc.features
      .map((f, idx) => ({
        key: featureKey(f, idx),
        id: f.id,
        name: f.name,
        threshold: getFeatureRechargeThreshold(f),
        charged: isFeatureCharged(f, idx),
        destroyed: f.destroyed,
      }))
      .filter((c) => c.threshold > 0 && !c.charged && !c.destroyed)

    if (candidates.length === 0) {
      notice = 'Nenhuma habilidade com Recarga X+ está gasta.'
      return
    }

    const res = rollBatchRecharge(candidates)
    const nextMap = { ...combat.recharged }
    for (const c of candidates) {
      if (res.rechargedKeys.includes(c.key)) {
        nextMap[c.key] = true
        nextMap[c.id] = true
      }
    }
    combat.recharged = nextMap
    scheduleSave()

    const itemNotes = res.items
      .map((i) => `${i.name} (${i.threshold}+): ${i.recharged ? 'RECARREGADA' : 'Falhou'}`)
      .join(' · ')
    notice = `Recarga 1d6 = ${res.roll} (${res.rechargedKeys.length}/${res.checkedCount} recarregada(s))`
    await publishCombatChatRoll({
      category: 'system',
      title: `Recarga de Turno (${npc.name})`,
      detail: `1d6 = ${res.roll} · ${itemNotes}`,
      rollTotal: res.roll,
      actorName: npc.name,
      visualDice: [{ sides: 6, value: res.roll, role: 'check' }],
    })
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

  async function stabilizeNpc() {
    if (readOnly || !npc) return
    combat.heat = 0
    combat.conditions = removeConditionByCanonical(combat.conditions, 'exposed')
    scheduleSave()
    notice = 'Estabilizar NPC: Calor zerado e Exposto removido.'
    await publishCombatChatRoll({
      category: 'system',
      title: `Estabilizar NPC (${npc.name})`,
      detail: 'Recarrega armas Loading, zera Calor e remove Exposto.',
      actorName: npc.name,
    })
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

  async function finalizeNpcEndTurn() {
    if (readOnly || !npc) return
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
          {#if inDangerZone}
            <span class="dz-pill mono">ZONA DE PERIGO</span>
          {/if}
        </div>

        <div class="acc-control">
          <span class="lbl">P/Dif</span>
          <button type="button" class="btn btn-xs mono" onclick={() => (accDiff = Math.max(-6, accDiff - 1))}>-</button>
          <span class="mono">{accDiff > 0 ? `+${accDiff}` : accDiff}</span>
          <button type="button" class="btn btn-xs mono" onclick={() => (accDiff = Math.min(6, accDiff + 1))}>+</button>
        </div>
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

      {#if notice}
        <div class="notice-strip">{notice}</div>
      {/if}

      <div class="subtabs">
        <button
          type="button"
          class="subtab"
          class:active={activeTab === 'features'}
          onclick={() => (activeTab = 'features')}
        >
          Traços, Armas e Sistemas ({npc.features.length})
        </button>
        <button
          type="button"
          class="subtab"
          class:active={activeTab === 'conditions'}
          onclick={() => (activeTab = 'conditions')}
        >
          Condições ({combat.conditions.length})
        </button>
      </div>

      {#if activeTab === 'features'}
        <div class="feat-list">
          {#each npc.features as f, i (`${f.id}_${i}`)}
            {@const fKey = featureKey(f, i)}
            {@const rechargeReq = getFeatureRechargeThreshold(f)}
            {@const charged = isFeatureCharged(f, i)}
            {@const fLim = getFeatureLimitedState(f, i)}
            <article class="feat-card">
              <div class="feat-head">
                <div>
                  <div class="feat-name">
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
                  <div class="feat-meta mono">
                    {f.type}
                    {#if f.attackBonus !== undefined} · ATQ +{f.attackBonus}{/if}
                    {#if formatNpcDamage(f)} · DANO {formatNpcDamage(f)}{/if}
                    {#if formatNpcRange(f)} · {formatNpcRange(f)}{/if}
                  </div>
                </div>
                <div class="feat-actions">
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
                  {#if f.attackBonus !== undefined || f.type === 'Weapon' || f.type === 'Tech'}
                    <button type="button" class="btn btn-primary btn-xs" onclick={() => void rollNpcAttack(f)}>
                      Rolar
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="btn btn-xs"
                    onclick={() => void rollRecharge(fKey, f.id, f.name, rechargeReq || 5)}
                    title={`Rolar 1d6 para recarga (${rechargeReq || 5}+)`}
                  >
                    Recarga {rechargeReq > 0 ? `${rechargeReq}+` : ''}
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onclick={() =>
                      void publishCombatChatRoll({
                        category: 'system',
                        title: f.name,
                        detail: f.effect || 'Habilidade de NPC ativada.',
                        actorName: npc?.name,
                      })}
                  >
                    Chat
                  </button>
                </div>
              </div>
              {#if f.tags && f.tags.length > 0}
                <div class="feat-tags">
                  {#each f.tags as tag, tIdx (tIdx)}
                    <TagChip {tag} />
                  {/each}
                </div>
              {/if}
              {#if f.effect}
                <div class="feat-desc">{f.effect}</div>
              {/if}
            </article>
          {/each}
        </div>
      {:else}
        <StatusConditionsGrid
          conditions={combat.conditions}
          {readOnly}
          onChange={handleConditionsChange}
        />
      {/if}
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

    <footer class="npc-footer">
      <button type="button" class="btn footer-btn" onclick={onBack}>Voltar</button>
      {#if !readOnly}
        <button type="button" class="btn footer-btn" onclick={() => void rollAllRecharges()} title="Rola 1d6 único para todas as habilidades Recarga X+ gastas">
          Recarga (1d6)
        </button>
        <button type="button" class="btn footer-btn" onclick={() => void stabilizeNpc()}>
          Estabilizar NPC
        </button>
        <button type="button" class="btn btn-accent footer-btn" onclick={() => void endNpcTurn()}>
          Fim de Turno
        </button>
      {/if}
      <button type="button" class="btn btn-accent footer-btn" onclick={onOpenChat}>
        Chat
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

  .npc-top-strip {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 6px 8px;
    background: var(--surface);
    border: 1px solid var(--panel-border);
  }

  .tier-switch,
  .acc-control {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .lbl {
    font-size: 11px;
    font-weight: 700;
    color: var(--subtle);
  }

  .type-pill {
    font-size: 10px;
    font-weight: 700;
    padding: 2px 6px;
    border: 1px solid var(--panel-border);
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

  .notice-strip {
    padding: 5px 8px;
    background: var(--panel);
    border-left: 3px solid var(--secondary);
    font-size: 12px;
    color: var(--stark);
  }

  .subtabs {
    display: flex;
    gap: 4px;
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

  .feat-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .feat-card {
    background: var(--surface);
    border: 1px solid var(--panel-border);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .feat-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .feat-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--stark);
  }

  .feat-meta {
    font-size: 11px;
    color: var(--subtle);
  }

  .feat-actions {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .feat-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
  }

  .feat-desc {
    font-size: 12px;
    color: var(--subtle);
    line-height: 1.4;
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
