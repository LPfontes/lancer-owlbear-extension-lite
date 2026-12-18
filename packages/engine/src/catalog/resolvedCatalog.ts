export type SheetKind = 'pilot' | 'npc' | 'encounter'

export interface LcpCatalogItem {
  packId: string
  packVersion: string
  category: string
  itemId: string
  name: string
  data: Record<string, unknown>
}

export interface SheetDependencyReport {
  kind: SheetKind
  itemIds: string[]
  brews: string[]
}

export interface ResolvedCatalog {
  locale: string
  get(category: string, id: string): Record<string, unknown> | undefined
  getAny(id: string): LcpCatalogItem | undefined
  listByCategory(category: string): LcpCatalogItem[]
  t(key: string, fallback: string): string
  itemName(id: string, fallback?: string): string
  itemField(id: string, field: string, fallback?: string): string
  allItems(): LcpCatalogItem[]
  allTranslations(): Record<string, string>
}

export function createResolvedCatalog(
  items: LcpCatalogItem[],
  translations: Record<string, string> = {},
  locale = 'pt'
): ResolvedCatalog {
  const byCategoryAndId = new Map<string, LcpCatalogItem>()
  const byId = new Map<string, LcpCatalogItem>()
  const byCategory = new Map<string, LcpCatalogItem[]>()

  for (const item of items) {
    byCategoryAndId.set(`${item.category}:${item.itemId}`, item)
    if (!byId.has(item.itemId)) byId.set(item.itemId, item)
    const bucket = byCategory.get(item.category) ?? []
    bucket.push(item)
    byCategory.set(item.category, bucket)
  }

  return {
    locale,
    get(category: string, id: string) {
      return byCategoryAndId.get(`${category}:${id}`)?.data ?? byId.get(id)?.data
    },
    getAny(id: string) {
      return byId.get(id)
    },
    listByCategory(category: string) {
      return byCategory.get(category) ?? []
    },
    t(key: string, fallback: string) {
      return translations[key] ?? fallback
    },
    itemName(id: string, fallback?: string) {
      const translated = translations[`${id}.name`]
      if (translated) return translated
      const item = byId.get(id)
      return String(item?.data?.name ?? item?.name ?? fallback ?? id)
    },
    itemField(id: string, field: string, fallback = '') {
      const translated = translations[`${id}.${field}`]
      if (translated) return translated
      const item = byId.get(id)
      const val = item?.data?.[field]
      return typeof val === 'string' ? val : fallback
    },
    allItems() {
      return [...byCategoryAndId.values()]
    },
    allTranslations() {
      return { ...translations }
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function readObjectId(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (isRecord(value)) {
    const id = value.id ?? value.itemID
    if (typeof id === 'string') return id.trim()
  }
  return ''
}

function detectDirectCompconKind(obj: Record<string, unknown>): SheetKind | null {
  const itemType = typeof obj.itemType === 'string' ? obj.itemType.trim().toLowerCase() : ''
  if (itemType === 'pilot') return 'pilot'
  if (itemType === 'npc' || itemType === 'unit' || itemType === 'doodad' || itemType === 'eidolon') {
    return 'npc'
  }
  if (itemType === 'encounter') return 'encounter'

  if (
    Array.isArray(obj.combatants) ||
    Array.isArray(obj.npcs) ||
    Array.isArray(obj.reinforcements) ||
    typeof obj.sitrep === 'string' ||
    isRecord(obj.sitrep) ||
    typeof obj.environment === 'string' ||
    isRecord(obj.environment)
  ) {
    if (
      Array.isArray(obj.combatants) ||
      Array.isArray(obj.npcs) ||
      obj.gmNotes !== undefined ||
      obj.sitrep !== undefined
    ) {
      return 'encounter'
    }
  }

  const hasNpcClass = typeof obj.class === 'string' || (isRecord(obj.class) && typeof obj.class.id === 'string')
  if (
    hasNpcClass &&
    (Array.isArray(obj.items) ||
      Array.isArray(obj.features) ||
      obj.tier !== undefined ||
      obj.npcType !== undefined ||
      isRecord(obj.combat_data))
  ) {
    return 'npc'
  }
  if (typeof obj.npcType === 'string' && (Array.isArray(obj.features) || Array.isArray(obj.items) || isRecord(obj.combat_data))) {
    return 'npc'
  }

  if (
    typeof obj.callsign === 'string' ||
    Array.isArray(obj.mechs) ||
    Array.isArray(obj.talents) ||
    Array.isArray(obj.mechSkills)
  ) {
    return 'pilot'
  }
  return null
}

/**
 * Unwraps COMP/CON v3 export wrappers (`{ EXPORT_TYPE: "Save Pilot", data: { ... } }`)
 * as well as raw JSON strings, returning the inner COMP/CON record when valid.
 */
export function unwrapCompconPayload(raw: unknown): Record<string, unknown> | null {
  let candidate: unknown = raw
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate)
    } catch {
      return null
    }
  }

  if (!isRecord(candidate)) return null

  if (detectDirectCompconKind(candidate)) {
    return candidate
  }

  // COMP/CON v3 "Save Pilot" / export wrapper: { EXPORT_TYPE: "...", data: { ... } }
  if (isRecord(candidate.data)) {
    if (detectDirectCompconKind(candidate.data)) {
      return candidate.data
    }
    if (typeof candidate.EXPORT_TYPE === 'string') {
      return candidate.data
    }
  }

  return null
}

export function detectCompconKind(raw: unknown): SheetKind | null {
  const obj = unwrapCompconPayload(raw)
  if (!obj) return null
  return detectDirectCompconKind(obj)
}

function collectNpcDependencies(npc: Record<string, unknown>, ids: Set<string>): void {
  const push = (v: unknown) => {
    const id = readObjectId(v)
    if (id) ids.add(id)
  }
  push(npc.class)
  if (Array.isArray(npc.templates)) {
    for (const tpl of npc.templates) push(tpl)
  }
  for (const listKey of ['items', 'features']) {
    const list = npc[listKey]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      push(item)
    }
  }
}

function collectPilotDependencies(pilot: Record<string, unknown>, ids: Set<string>, brews: Set<string>): void {
  const push = (v: unknown) => {
    const id = readObjectId(v)
    if (id) ids.add(id)
  }

  if (Array.isArray(pilot.brews)) {
    for (const b of pilot.brews) {
      if (typeof b === 'string' && b.trim()) brews.add(b.trim())
      else if (isRecord(b) && typeof b.LcpId === 'string' && b.LcpId.trim()) {
        brews.add(b.LcpId.trim())
      }
    }
  }

  for (const key of ['skills', 'talents', 'core_bonuses', 'reserves']) {
    const list = pilot[key]
    if (!Array.isArray(list)) continue
    for (const entry of list) {
      push(entry)
    }
  }

  const pilotLoadouts: Record<string, unknown>[] = []
  if (isRecord(pilot.loadout)) pilotLoadouts.push(pilot.loadout)
  if (Array.isArray(pilot.loadouts)) {
    for (const lo of pilot.loadouts) {
      if (isRecord(lo)) pilotLoadouts.push(lo)
    }
  }
  for (const lo of pilotLoadouts) {
    for (const slotKey of ['armor', 'weapons', 'gear', 'extendedWeapons', 'extendedGear']) {
      const list = lo[slotKey]
      if (!Array.isArray(list)) continue
      for (const item of list) {
        push(item)
      }
    }
  }

  if (Array.isArray(pilot.mechs)) {
    for (const mech of pilot.mechs) {
      if (!isRecord(mech)) continue
      push(mech.frame)
      if (!Array.isArray(mech.loadouts)) continue
      for (const loadout of mech.loadouts) {
        if (!isRecord(loadout)) continue
        for (const sysKey of ['systems', 'integratedSystems']) {
          const systems = loadout[sysKey]
          if (!Array.isArray(systems)) continue
          for (const sys of systems) {
            push(sys)
          }
        }
        for (const mountKey of [
          'mounts',
          'integratedMounts',
          'improved_armament',
          'integratedWeapon',
          'superheavy_mounting',
        ]) {
          const mounts = loadout[mountKey]
          const mountArr = Array.isArray(mounts) ? mounts : isRecord(mounts) ? [mounts] : []
          for (const mount of mountArr) {
            if (!isRecord(mount)) continue
            if (isRecord(mount.weapon)) {
              push(mount.weapon)
              if (isRecord(mount.weapon.mod)) push(mount.weapon.mod)
            }
            for (const slotKey of ['slots', 'extra']) {
              const slots = mount[slotKey]
              if (!Array.isArray(slots)) continue
              for (const slot of slots) {
                if (!isRecord(slot)) continue
                if (isRecord(slot.weapon)) {
                  push(slot.weapon)
                  if (isRecord(slot.weapon.mod)) push(slot.weapon.mod)
                }
              }
            }
          }
        }
      }
    }
  }
}

/**
 * Extrai somente a lista exata de IDs LCP referenciados por uma ficha COMP/CON
 * (Piloto, NPC ou Encontro), permitindo carregamento sob demanda em 1 lote.
 */
export function extractSheetDependencies(raw: unknown): SheetDependencyReport {
  const obj = unwrapCompconPayload(raw)
  const kind = obj ? detectDirectCompconKind(obj) : null
  if (!kind || !obj) {
    throw new Error('Formato JSON do COMP/CON não reconhecido (esperado Piloto, NPC ou Encontro).')
  }

  const ids = new Set<string>()
  const brews = new Set<string>()

  if (kind === 'pilot') {
    collectPilotDependencies(obj, ids, brews)
  } else if (kind === 'npc') {
    collectNpcDependencies(obj, ids)
  } else if (kind === 'encounter') {
    const envId = readObjectId(obj.environment)
    const sitrepId = readObjectId(obj.sitrep)
    if (envId) ids.add(envId)
    if (sitrepId) ids.add(sitrepId)

    if (Array.isArray(obj.combatants)) {
      for (const entry of obj.combatants) {
        if (!isRecord(entry)) continue
        if (isRecord(entry.actor)) {
          collectNpcDependencies(entry.actor, ids)
        } else if (isRecord(entry.npc)) {
          collectNpcDependencies(entry.npc, ids)
        } else {
          collectNpcDependencies(entry, ids)
        }
      }
    }
    if (Array.isArray(obj.npcs)) {
      for (const entry of obj.npcs) {
        if (!isRecord(entry)) continue
        if (isRecord(entry.npc)) {
          collectNpcDependencies(entry.npc, ids)
        } else {
          collectNpcDependencies(entry, ids)
        }
      }
    }
    if (Array.isArray(obj.reinforcements)) {
      for (const entry of obj.reinforcements) {
        if (!isRecord(entry)) continue
        if (isRecord(entry.actor)) {
          collectNpcDependencies(entry.actor, ids)
        } else if (isRecord(entry.npc)) {
          collectNpcDependencies(entry.npc, ids)
        } else {
          collectNpcDependencies(entry, ids)
        }
      }
    }
  }

  return {
    kind,
    itemIds: [...ids],
    brews: [...brews],
  }
}
