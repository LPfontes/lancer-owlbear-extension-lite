import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  BraceState,
  ExtendedTurnEconomy,
  LcpCatalogItem,
  PendingCheck,
  ReactorMeltdownState,
} from '@lancer-lite/engine'

export type CoverLevel = 'none' | 'soft' | 'hard'

export interface WeaponCombatState {
  loaded?: boolean
  destroyed?: boolean
}

export interface StoredPilotCombatState {
  hp: number
  overshield: number
  burn: number
  heat: number
  structure: number
  stress: number
  repairs: number
  corePowerReady: boolean
  cover?: CoverLevel
  weaponStates?: Record<string, WeaponCombatState>
  limitedUses?: Record<string, number>
  destroyedSystems?: string[]
  conditions: string[]
  economy: ExtendedTurnEconomy
  brace?: BraceState
  pendingChecks?: PendingCheck[]
  meltdown?: ReactorMeltdownState | null
}

export interface StoredPilotRecord {
  id: string
  name: string
  callsign: string
  level: number
  mechName: string
  frameId: string
  updatedAt: number
  raw: Record<string, unknown>
  combatState?: StoredPilotCombatState
}

export interface StoredNpcCombatState {
  tier: 1 | 2 | 3
  hp: number
  overshield: number
  burn: number
  heat: number
  structure: number
  stress: number
  cover?: CoverLevel
  conditions: string[]
  economy?: ExtendedTurnEconomy
  recharged: Record<string, boolean>
  limitedUses?: Record<string, number>
  pendingChecks?: PendingCheck[]
  meltdown?: ReactorMeltdownState | null
}

export interface StoredNpcRecord {
  id: string
  name: string
  npcType: 'unit' | 'doodad' | 'eidolon'
  classId: string
  tier: 1 | 2 | 3
  updatedAt: number
  raw: Record<string, unknown>
  combatState?: StoredNpcCombatState
}

export interface StoredEncounterRecord {
  id: string
  name: string
  unitCount: number
  updatedAt: number
  raw: Record<string, unknown>
}

export interface CachedLcpItem {
  itemId: string
  category: string
  packId: string
  packVersion: string
  name: string
  data: Record<string, unknown>
  cachedAt: number
}

export interface CachedLcpTranslation {
  key: string
  value: string
}

interface LancerLiteSchema extends DBSchema {
  pilots: {
    key: string
    value: StoredPilotRecord
  }
  npcs: {
    key: string
    value: StoredNpcRecord
  }
  encounters: {
    key: string
    value: StoredEncounterRecord
  }
  lcp_items: {
    key: string
    value: CachedLcpItem
    indexes: { by_category: string }
  }
  lcp_translations: {
    key: string
    value: CachedLcpTranslation
  }
  settings: {
    key: string
    value: { key: string; value: unknown }
  }
}

const DB_NAME = 'lancer_owlbear_lite_v1'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<LancerLiteSchema>> | null = null

export function getDb(): Promise<IDBPDatabase<LancerLiteSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<LancerLiteSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('pilots')) {
          db.createObjectStore('pilots', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('npcs')) {
          db.createObjectStore('npcs', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('encounters')) {
          db.createObjectStore('encounters', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('lcp_items')) {
          const store = db.createObjectStore('lcp_items', { keyPath: 'itemId' })
          store.createIndex('by_category', 'category')
        }
        if (!db.objectStoreNames.contains('lcp_translations')) {
          db.createObjectStore('lcp_translations', { keyPath: 'key' })
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' })
        }
      },
    })
  }
  return dbPromise
}

// --- Pilots ---
export async function listPilots(): Promise<StoredPilotRecord[]> {
  const db = await getDb()
  const rows = await db.getAll('pilots')
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getPilot(id: string): Promise<StoredPilotRecord | undefined> {
  const db = await getDb()
  return db.get('pilots', id)
}

function toPlainClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export async function savePilot(record: StoredPilotRecord): Promise<void> {
  const db = await getDb()
  await db.put('pilots', toPlainClone(record))
}

export async function deletePilot(id: string): Promise<void> {
  const db = await getDb()
  await db.delete('pilots', id)
}

// --- NPCs ---
export async function listNpcs(): Promise<StoredNpcRecord[]> {
  const db = await getDb()
  const rows = await db.getAll('npcs')
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getNpc(id: string): Promise<StoredNpcRecord | undefined> {
  const db = await getDb()
  return db.get('npcs', id)
}

export async function saveNpc(record: StoredNpcRecord): Promise<void> {
  const db = await getDb()
  await db.put('npcs', toPlainClone(record))
}

export async function deleteNpc(id: string): Promise<void> {
  const db = await getDb()
  await db.delete('npcs', id)
}

// --- Encounters ---
export async function listEncounters(): Promise<StoredEncounterRecord[]> {
  const db = await getDb()
  const rows = await db.getAll('encounters')
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getEncounter(id: string): Promise<StoredEncounterRecord | undefined> {
  const db = await getDb()
  return db.get('encounters', id)
}

export async function saveEncounter(record: StoredEncounterRecord): Promise<void> {
  const db = await getDb()
  await db.put('encounters', toPlainClone(record))
}

export async function deleteEncounter(id: string): Promise<void> {
  const db = await getDb()
  await db.delete('encounters', id)
}

// --- Granular LCP Cache ---
export async function getCachedLcpItemsByIds(ids: string[]): Promise<Map<string, LcpCatalogItem>> {
  const db = await getDb()
  const result = new Map<string, LcpCatalogItem>()
  const tx = db.transaction('lcp_items', 'readonly')
  for (const id of ids) {
    const row = await tx.store.get(id)
    if (row) {
      result.set(row.itemId, {
        itemId: row.itemId,
        category: row.category,
        packId: row.packId,
        packVersion: row.packVersion,
        name: row.name,
        data: row.data,
      })
    }
  }
  await tx.done
  return result
}

export async function getAllCachedLcpItems(): Promise<LcpCatalogItem[]> {
  const db = await getDb()
  const rows = await db.getAll('lcp_items')
  return rows.map((r) => ({
    itemId: r.itemId,
    category: r.category,
    packId: r.packId,
    packVersion: r.packVersion,
    name: r.name,
    data: r.data,
  }))
}

export async function putCachedLcpItems(items: LcpCatalogItem[]): Promise<void> {
  if (items.length === 0) return
  const db = await getDb()
  const tx = db.transaction('lcp_items', 'readwrite')
  const now = Date.now()
  for (const item of items) {
    await tx.store.put({
      itemId: item.itemId,
      category: item.category,
      packId: item.packId ?? 'unknown',
      packVersion: item.packVersion ?? '0.0.0',
      name: item.name ?? item.itemId,
      data: toPlainClone(item.data),
      cachedAt: now,
    })
  }
  await tx.done
}

export async function getAllCachedTranslations(): Promise<Record<string, string>> {
  const db = await getDb()
  const rows = await db.getAll('lcp_translations')
  const out: Record<string, string> = {}
  for (const r of rows) out[r.key] = r.value
  return out
}

export async function putCachedTranslations(translations: Record<string, string>): Promise<void> {
  const entries = Object.entries(translations)
  if (entries.length === 0) return
  const db = await getDb()
  const tx = db.transaction('lcp_translations', 'readwrite')
  for (const [key, value] of entries) {
    await tx.store.put({ key, value })
  }
  await tx.done
}

export async function clearLcpCache(): Promise<void> {
  const db = await getDb()
  await Promise.all([db.clear('lcp_items'), db.clear('lcp_translations')])
}

export async function getLcpCacheStats(): Promise<{ items: number; translations: number }> {
  const db = await getDb()
  const [items, translations] = await Promise.all([
    db.count('lcp_items'),
    db.count('lcp_translations'),
  ])
  return { items, translations }
}

// --- Settings ---
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const db = await getDb()
  const row = await db.get('settings', key)
  return row ? (row.value as T) : fallback
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  const db = await getDb()
  await db.put('settings', { key, value: toPlainClone(value) })
}
