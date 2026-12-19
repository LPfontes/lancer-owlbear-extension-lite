import OBR from '@owlbear-rodeo/sdk'
import { hydrateNpcSheet, hydratePilotSheet } from '@lancer-lite/engine'
import {
  applyResponsiveActionSize,
  applyStatusIconsConfigFromMetadata,
  closeDice3DPopover,
  ensureDice3DPopoverOpen,
  loadRoomIconsConfig,
  openAppModal,
  openOrShowSheetWindow,
  showDice3DPopover,
  readTokenBinding,
  reconcileAllSceneTokenStatuses,
  registerObrContextMenus,
  SheetRequestChannel,
  statusMarkerService,
  syncTokenTrackerStats,
  tokenTrackerService,
  type CombatantTrackerItem,
  type ResolvedTokenActorData,
  type SyncedTrackerSnapshot,
  type TokenTrackerBinding,
} from '@lancer-lite/obr'
import { buildCatalogFromLocalCache } from '../lib/lcp/lcpClient.ts'
import {
  isDice3DEnabled,
  savePendingDice3DRoll,
  subscribeDice3DPreference,
  subscribeDice3DRolls,
} from '../lib/dice3d/dice3dStore.ts'
import { getNpc, getPilot, saveNpc, savePilot } from '../lib/storage/localDb.ts'
import { getTableChatClient, getTableSyncClient, resolvePlayerIdentity } from '../lib/obr/runtime.ts'

/**
 * Ultra-lightweight Owlbear `background_url` script.
 *
 * Responsibilities:
 * 1. Sole writer of the OBR.action unread chat badge.
 * 2. Responds to `SHEET_REQUEST` from IndexedDB without mounting the Sheet UI.
 * 3. Runs `tokenTrackerService` (`OBR.scene.local` LANCER tracker bars/squares/speed badge)
 *    and status marker reconciliation.
 * 4. Registers full Owlbear token context menus (`Abrir Ficha`, `Vincular Ficha`,
 *    `Estados e Condições`, GM `Vincular ao Combat Tracker`).
 *
 * NEVER preloads a hidden 0x0 SPA iframe!
 */

async function lookupLocalSheet(
  sheetId: string,
  sheetType: 'pilot' | 'npc'
): Promise<Record<string, unknown> | null> {
  if (sheetType === 'pilot') {
    const p = await getPilot(sheetId)
    return p?.raw ?? null
  }
  const n = await getNpc(sheetId)
  return n?.raw ?? null
}

async function resolveActorForTokenTracker(
  binding: TokenTrackerBinding
): Promise<ResolvedTokenActorData | null> {
  const sync = getTableSyncClient()
  const state = sync.getState()
  const targetId = binding.sheetId.toLowerCase()
  const targetCombatantId = binding.combatantId?.toLowerCase()

  // 1. Encontro / Combat Tracker ativo (rank 2 — fonte mais forte durante combate)
  if (state.tracker?.combatants?.length) {
    const combatant = state.tracker.combatants.find((c) => {
      if (targetCombatantId && c.id.toLowerCase() === targetCombatantId) return true
      return c.sheetId.toLowerCase() === targetId
    })
    if (combatant) {
      let speed = 4
      if (combatant.sheetType === 'pilot') {
        const pRec = await getPilot(combatant.sheetId)
        if (pRec) {
          const cat = await buildCatalogFromLocalCache()
          speed = hydratePilotSheet(pRec.raw, cat).combatStats.speed
        }
      } else {
        const nRec = await getNpc(combatant.sheetId)
        if (nRec) {
          const cat = await buildCatalogFromLocalCache()
          speed = hydrateNpcSheet(nRec.raw, cat).combatStats.speed
        }
      }
      return {
        side: combatant.side,
        rank: 2,
        values: {
          pv: { current: combatant.hp, max: Math.max(1, combatant.maxHp) },
          overshield: { current: combatant.overshield, max: combatant.overshield },
          heat: { current: combatant.heat, max: combatant.maxHeat },
          speed: { current: speed, max: speed },
          structure: { current: combatant.structure, max: Math.max(1, combatant.maxStructure) },
          stress: { current: combatant.stress, max: combatant.maxStress },
        },
      }
    }
  }

  // 2. Ficha local no IndexedDB (rank 1)
  if (binding.sheetType !== 'npc') {
    const pRec = await getPilot(binding.sheetId)
    if (pRec) {
      const cat = await buildCatalogFromLocalCache()
      const p = hydratePilotSheet(pRec.raw, cat)
      const c = pRec.combatState
      return {
        side: 'ally',
        rank: c ? 1 : 0,
        values: {
          pv: { current: c?.hp ?? p.vitals.hp, max: Math.max(1, p.vitals.maxHp) },
          overshield: {
            current: c?.overshield ?? p.vitals.overshield,
            max: c?.overshield ?? p.vitals.overshield,
          },
          heat: { current: c?.heat ?? p.vitals.heat, max: p.vitals.heatcap },
          speed: { current: p.combatStats.speed, max: p.combatStats.speed },
          structure: {
            current: c?.structure ?? p.vitals.structure,
            max: Math.max(1, p.vitals.maxStructure),
          },
          stress: { current: c?.stress ?? p.vitals.stress, max: p.vitals.maxStress },
        },
      }
    }
  } else {
    const nRec = await getNpc(binding.sheetId)
    if (nRec) {
      const cat = await buildCatalogFromLocalCache()
      const n = hydrateNpcSheet(nRec.raw, cat)
      const c = nRec.combatState
      return {
        side: n.side,
        rank: c ? 1 : 0,
        values: {
          pv: { current: c?.hp ?? n.vitals.hp, max: Math.max(1, n.vitals.maxHp) },
          overshield: {
            current: c?.overshield ?? n.vitals.overshield,
            max: c?.overshield ?? n.vitals.overshield,
          },
          heat: { current: c?.heat ?? n.vitals.heat, max: n.vitals.heatcap },
          speed: { current: n.combatStats.speed, max: n.combatStats.speed },
          structure: {
            current: c?.structure ?? n.vitals.structure,
            max: Math.max(1, n.vitals.maxStructure),
          },
          stress: { current: c?.stress ?? n.vitals.stress, max: n.vitals.maxStress },
        },
      }
    }
  }

  return null
}

async function resolveSheetSpeed(sheetId: string, sheetType: 'pilot' | 'npc'): Promise<number | null> {
  try {
    const cat = await buildCatalogFromLocalCache()
    if (sheetType === 'pilot') {
      const pRec = await getPilot(sheetId)
      if (pRec) return hydratePilotSheet(pRec.raw, cat).combatStats.speed
    } else {
      const nRec = await getNpc(sheetId)
      if (nRec) return hydrateNpcSheet(nRec.raw, cat).combatStats.speed
    }
  } catch {
    // ignore
  }
  return null
}

async function bootBackground(): Promise<void> {
  const identity = await resolvePlayerIdentity()
  const chat = getTableChatClient({ isBadgeWriter: true })
  const sync = getTableSyncClient()
  const sheetRequest = new SheetRequestChannel()

  await Promise.all([chat.start(), sync.start()])
  sheetRequest.start(lookupLocalSheet)

  if (!OBR.isAvailable) return

  await applyResponsiveActionSize()

  // Mantém o iframe transparente de dados 3D persistente (0×0 quando ocioso, expandido na rolagem)
  if (isDice3DEnabled()) {
    void ensureDice3DPopoverOpen(false)
  }
  subscribeDice3DRolls((ev) => {
    savePendingDice3DRoll(ev)
    void showDice3DPopover()
  })
  subscribeDice3DPreference((enabled) => {
    if (enabled) {
      void ensureDice3DPopoverOpen(false)
    } else {
      void closeDice3DPopover()
    }
  })

  // Carrega configuração visual de ícones de status da sala e observa alterações
  await loadRoomIconsConfig().catch(() => {})
  OBR.room.onMetadataChange((metadata) => {
    if (applyStatusIconsConfigFromMetadata(metadata)) {
      void reconcileAllSceneTokenStatuses()
    }
  })

  OBR.scene.onReadyChange((ready) => {
    if (ready) {
      void statusMarkerService.cleanupLegacyMarkers().catch(() => {})
      void reconcileAllSceneTokenStatuses().catch(() => {})
      if (isDice3DEnabled()) {
        void ensureDice3DPopoverOpen(false)
      }
    }
  })

  // Inicia Token Trackers locais (`OBR.scene.local`)
  tokenTrackerService.setActorResolver(resolveActorForTokenTracker)
  await tokenTrackerService.start().catch(() => {})

  sync.subscribe(() => {
    tokenTrackerService.scheduleRefreshAll()
  })

  void statusMarkerService.cleanupLegacyMarkers().catch(() => {})
  void reconcileAllSceneTokenStatuses().catch(() => {})

  await registerObrContextMenus({
    onOpenSheet: async (binding) => {
      const hasLocal = Boolean(await lookupLocalSheet(binding.sheetId, binding.sheetType))
      if (!hasLocal && identity.role === 'GM') {
        const fetched = await sheetRequest.requestSheet(binding.sheetId, binding.sheetType)
        if (fetched) {
          await sync.publishSheet({
            id: binding.sheetId,
            type: binding.sheetType,
            name: binding.name ?? binding.sheetId,
            updatedAt: Date.now(),
            data: fetched,
          })
        }
      }
      await openOrShowSheetWindow({
        view: binding.sheetType,
        sheetId: binding.sheetId,
        readOnly: !hasLocal,
      })
    },

    onBindToken: async (tokenId) => {
      await openAppModal({ view: 'bind', tokenId, width: 460, height: 500 })
    },

    onOpenStatus: async (tokenIds) => {
      await openAppModal({
        view: 'status',
        tokenId: tokenIds[0],
        tokenIds,
        width: 480,
        height: 520,
      })
    },

    onLinkToTracker: async (items) => {
      if (identity.role !== 'GM') return

      const currentState = sync.getState()
      const tracker: SyncedTrackerSnapshot = currentState.tracker
        ? {
            ...currentState.tracker,
            combatants: [...currentState.tracker.combatants],
          }
        : {
            encounterName: 'Combate Ativo',
            round: 1,
            activeTurnId: null,
            combatants: [],
            updatedAt: Date.now(),
          }

      const catalog = await buildCatalogFromLocalCache()
      let addedCount = 0

      for (const token of items) {
        const binding = readTokenBinding(token)
        const tokenName = token.name || binding?.name || 'Combatente'

        if (!binding) {
          // Token sem ficha vinculada: se for seleção única, abre o vínculo de ficha como no repo original
          if (items.length === 1) {
            await OBR.notification
              .show('Este token não possui ficha vinculada. Escolha uma ficha para vincular.')
              .catch(() => {})
            await openAppModal({ view: 'bind', tokenId: token.id })
            return
          }
          if (!tracker.combatants.some((c) => c.tokenId === token.id)) {
            tracker.combatants.push({
              id: `tok_${token.id}`,
              sheetId: `tok_${token.id}`,
              sheetType: 'npc',
              name: tokenName,
              side: 'enemy',
              activations: 1,
              activationsLeft: 1,
              acted: false,
              hp: 10,
              maxHp: 10,
              heat: 0,
              maxHeat: 6,
              structure: 1,
              maxStructure: 1,
              stress: 1,
              maxStress: 1,
              overshield: 0,
              burn: 0,
              armor: 0,
              evasion: 8,
              edef: 8,
              conditions: [],
              tokenId: token.id,
            })
            addedCount++
          }
          continue
        }

        let rawSheet: Record<string, unknown> | null =
          (await lookupLocalSheet(binding.sheetId, binding.sheetType)) ??
          currentState.sheets[binding.sheetId]?.data ??
          null

        if (!rawSheet) {
          rawSheet = await sheetRequest.requestSheet(binding.sheetId, binding.sheetType)
          if (rawSheet) {
            if (binding.sheetType === 'pilot') {
              const p = hydratePilotSheet(rawSheet, catalog)
              await savePilot({
                id: p.id,
                name: p.name,
                callsign: p.callsign,
                level: p.level,
                mechName: p.mechName || 'Mech',
                frameId: p.frameId || '',
                updatedAt: Date.now(),
                raw: rawSheet,
              })
            } else {
              const n = hydrateNpcSheet(rawSheet, catalog)
              await saveNpc({
                id: n.id,
                name: n.name,
                npcType: n.npcType,
                classId: n.classId,
                tier: n.tier,
                updatedAt: Date.now(),
                raw: rawSheet,
              })
            }
          }
        }

        const existingIdx = tracker.combatants.findIndex(
          (c) => c.sheetId === binding.sheetId || c.tokenId === token.id
        )

        let entry: CombatantTrackerItem
        if (rawSheet && binding.sheetType === 'pilot') {
          const p = hydratePilotSheet(rawSheet, catalog)
          const pRec = await getPilot(binding.sheetId)
          const c = pRec?.combatState
          entry = {
            id: `c_${p.id}`,
            sheetId: p.id,
            sheetType: 'pilot',
            name: `${p.callsign} · ${p.mechName || p.name}`,
            side: 'ally',
            activations: 1,
            activationsLeft: 1,
            acted: false,
            hp: c?.hp ?? p.vitals.hp,
            maxHp: p.vitals.maxHp,
            heat: c?.heat ?? p.vitals.heat,
            maxHeat: p.vitals.heatcap,
            structure: c?.structure ?? p.vitals.structure,
            maxStructure: p.vitals.maxStructure,
            stress: c?.stress ?? p.vitals.stress,
            maxStress: p.vitals.maxStress,
            overshield: c?.overshield ?? p.vitals.overshield,
            burn: c?.burn ?? p.vitals.burn,
            armor: p.combatStats.armor,
            evasion: p.combatStats.evasion,
            edef: p.combatStats.edef,
            conditions: c?.conditions ?? p.statuses,
            tokenId: token.id,
          }
        } else if (rawSheet && binding.sheetType === 'npc') {
          const n = hydrateNpcSheet(rawSheet, catalog)
          const nRec = await getNpc(binding.sheetId)
          const c = nRec?.combatState
          entry = {
            id: `c_${n.id}`,
            sheetId: n.id,
            sheetType: 'npc',
            name: n.name,
            side: n.side,
            activations: n.activations,
            activationsLeft: n.activations,
            acted: false,
            hp: c?.hp ?? n.vitals.hp,
            maxHp: n.vitals.maxHp,
            heat: c?.heat ?? n.vitals.heat,
            maxHeat: n.vitals.heatcap,
            structure: c?.structure ?? n.vitals.structure,
            maxStructure: n.vitals.maxStructure,
            stress: c?.stress ?? n.vitals.stress,
            maxStress: n.vitals.maxStress,
            overshield: c?.overshield ?? n.vitals.overshield,
            burn: c?.burn ?? n.vitals.burn,
            armor: n.combatStats.armor,
            evasion: n.combatStats.evasion,
            edef: n.combatStats.edef,
            conditions: c?.conditions ?? n.statuses,
            tokenId: token.id,
          }
        } else {
          entry = {
            id: `c_${binding.sheetId}`,
            sheetId: binding.sheetId,
            sheetType: binding.sheetType,
            name: tokenName,
            side: binding.sheetType === 'pilot' ? 'ally' : 'enemy',
            activations: 1,
            activationsLeft: 1,
            acted: false,
            hp: 10,
            maxHp: 10,
            heat: 0,
            maxHeat: 6,
            structure: binding.sheetType === 'pilot' ? 4 : 1,
            maxStructure: binding.sheetType === 'pilot' ? 4 : 1,
            stress: binding.sheetType === 'pilot' ? 4 : 1,
            maxStress: binding.sheetType === 'pilot' ? 4 : 1,
            overshield: 0,
            burn: 0,
            armor: 0,
            evasion: 8,
            edef: 8,
            conditions: [],
            tokenId: token.id,
          }
        }

        if (existingIdx >= 0) {
          tracker.combatants[existingIdx] = { ...tracker.combatants[existingIdx], tokenId: token.id }
        } else {
          tracker.combatants.push(entry)
          addedCount++
        }

        const speed = (await resolveSheetSpeed(entry.sheetId, entry.sheetType)) ?? 4
        await syncTokenTrackerStats({
          sheetId: entry.sheetId,
          hp: entry.hp,
          maxHp: entry.maxHp,
          overshield: entry.overshield,
          heat: entry.heat,
          maxHeat: entry.maxHeat,
          speed,
          maxSpeed: speed,
          structure: entry.structure,
          maxStructure: entry.maxStructure,
          stress: entry.stress,
          maxStress: entry.maxStress,
          conditions: entry.conditions,
          burn: entry.burn,
          source: 'encounter',
        })
      }

      tracker.updatedAt = Date.now()
      await sync.publishTrackerSnapshot(tracker)
      if (addedCount > 0) {
        await OBR.notification
          .show(`${addedCount} combatente(s) vinculado(s) ao Combat Tracker.`, 'SUCCESS')
          .catch(() => {})
      }
      await openOrShowSheetWindow({ view: 'tracker' })
    },
  })
}

void bootBackground()
