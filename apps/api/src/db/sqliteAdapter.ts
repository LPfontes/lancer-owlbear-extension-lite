import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  SCHEMA_SQL,
  type LcpBlobStorage,
  type LcpCategory,
  type LcpItemRow,
  type LcpPackMeta,
  type LcpRepository,
  type LcpTranslationRow,
} from './repository.ts'

function mapPackRow(row: Record<string, unknown>): LcpPackMeta {
  return {
    id: String(row.id),
    version: String(row.version),
    name: String(row.name),
    author: String(row.author ?? ''),
    sha256: String(row.sha256),
    isOfficial: Number(row.is_official) === 1,
    storagePath: String(row.storage_path ?? ''),
    itemCount: Number(row.item_count ?? 0),
    createdAt: String(row.created_at),
  }
}

function mapItemRow(row: Record<string, unknown>): LcpItemRow {
  return {
    packId: String(row.pack_id),
    packVersion: String(row.pack_version),
    category: String(row.category) as LcpCategory,
    itemId: String(row.item_id),
    name: String(row.name ?? ''),
    data: JSON.parse(String(row.data_json)) as Record<string, unknown>,
  }
}

export class NodeSqliteLcpRepository implements LcpRepository {
  private readonly db: DatabaseSync

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec(SCHEMA_SQL)
  }

  public close(): void {
    this.db.close()
  }

  public async listPacks(): Promise<LcpPackMeta[]> {
    const rows = this.db
      .prepare('SELECT * FROM lcp_packs ORDER BY is_official DESC, name ASC, version DESC')
      .all() as Record<string, unknown>[]
    return rows.map(mapPackRow)
  }

  public async findPackBySha256(sha256: string): Promise<LcpPackMeta | null> {
    const row = this.db
      .prepare('SELECT * FROM lcp_packs WHERE sha256 = ? LIMIT 1')
      .get(sha256) as Record<string, unknown> | undefined
    return row ? mapPackRow(row) : null
  }

  public async isOfficialPack(packId: string): Promise<boolean> {
    const row = this.db
      .prepare('SELECT 1 AS found FROM lcp_packs WHERE id = ? AND is_official = 1 LIMIT 1')
      .get(packId) as Record<string, unknown> | undefined
    return Boolean(row)
  }

  public async resolveItemsByIds(ids: string[], preferredPacks?: string[]): Promise<LcpItemRow[]> {
    const unique = [...new Set(ids.filter(Boolean))]
    if (!unique.length) return []

    const preferredSet = new Set(preferredPacks ?? [])
    const placeholders = unique.map(() => '?').join(',')
    const rows = this.db
      .prepare(
        `SELECT i.*, p.is_official
         FROM lcp_items i
         JOIN lcp_packs p ON p.id = i.pack_id AND p.version = i.pack_version
         WHERE i.item_id IN (${placeholders})
         ORDER BY p.is_official DESC, i.pack_version DESC`
      )
      .all(...unique) as Array<Record<string, unknown>>

    // Deduplica por (category, item_id), priorizando preferredPacks → oficial → mais recente
    const best = new Map<string, { score: number; row: LcpItemRow }>()
    for (const raw of rows) {
      const item = mapItemRow(raw)
      const key = `${item.category}:${item.itemId}`
      const score = (preferredSet.has(item.packId) ? 4 : 0) + (Number(raw.is_official) === 1 ? 2 : 0)
      const current = best.get(key)
      if (!current || score > current.score) {
        best.set(key, { score, row: item })
      }
    }

    return [...best.values()].map(entry => entry.row)
  }

  public async resolveItemsByCategory(categories: LcpCategory[]): Promise<LcpItemRow[]> {
    if (!categories.length) return []
    const placeholders = categories.map(() => '?').join(',')
    const rows = this.db
      .prepare(
        `SELECT i.*, p.is_official
         FROM lcp_items i
         JOIN lcp_packs p ON p.id = i.pack_id AND p.version = i.pack_version
         WHERE i.category IN (${placeholders})
         ORDER BY p.is_official DESC, i.pack_version DESC`
      )
      .all(...categories) as Array<Record<string, unknown>>

    const seen = new Set<string>()
    const result: LcpItemRow[] = []
    for (const raw of rows) {
      const item = mapItemRow(raw)
      const key = `${item.category}:${item.itemId}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(item)
    }
    return result
  }

  public async resolveTranslations(locale: string, itemIds: string[]): Promise<Record<string, string>> {
    const unique = [...new Set(itemIds.filter(Boolean))]
    if (!unique.length) return {}

    const out: Record<string, string> = {}
    const stmt = this.db.prepare(
      `SELECT item_key, value FROM lcp_translations
       WHERE locale = ? AND (item_key = ? OR (item_key >= ? AND item_key < ?))`
    )

    for (const id of unique) {
      const prefix = `${id}.`
      const upper = `${id}/` // '.' é ASCII 46, '/' é ASCII 47 → range scan exato no índice B-Tree!
      const rows = stmt.all(locale, id, prefix, upper) as Array<{ item_key: string; value: string }>
      for (const row of rows) {
        out[row.item_key] = row.value
      }
    }
    return out
  }

  public async upsertPack(
    pack: LcpPackMeta,
    items: LcpItemRow[],
    translations: LcpTranslationRow[] = []
  ): Promise<void> {
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare(
          `INSERT INTO lcp_packs (id, version, name, author, sha256, is_official, storage_path, item_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id, version) DO UPDATE SET
             name = excluded.name,
             author = excluded.author,
             sha256 = excluded.sha256,
             is_official = excluded.is_official,
             storage_path = excluded.storage_path,
             item_count = excluded.item_count`
        )
        .run(
          pack.id,
          pack.version,
          pack.name,
          pack.author,
          pack.sha256,
          pack.isOfficial ? 1 : 0,
          pack.storagePath,
          items.length,
          pack.createdAt
        )

      this.db
        .prepare('DELETE FROM lcp_items WHERE pack_id = ? AND pack_version = ?')
        .run(pack.id, pack.version)

      const insertItem = this.db.prepare(
        `INSERT OR REPLACE INTO lcp_items (pack_id, pack_version, category, item_id, name, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      for (const item of items) {
        insertItem.run(
          pack.id,
          pack.version,
          item.category,
          item.itemId,
          item.name,
          JSON.stringify(item.data)
        )
      }

      if (translations.length > 0) {
        const insertTranslation = this.db.prepare(
          `INSERT OR REPLACE INTO lcp_translations (locale, pack_id, item_key, value)
           VALUES (?, ?, ?, ?)`
        )
        for (const t of translations) {
          insertTranslation.run(t.locale, t.packId, t.itemKey, t.value)
        }
      }

      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
}

export class LocalDiskBlobStorage implements LcpBlobStorage {
  private readonly baseDir: string

  constructor(baseDir: string) {
    this.baseDir = baseDir
  }

  public async put(key: string, bytes: Uint8Array): Promise<void> {
    const safeKey = key.replace(/[^a-zA-Z0-9._/-]/g, '_')
    const fullPath = join(this.baseDir, safeKey)
    await mkdir(dirname(fullPath), { recursive: true })
    await writeFile(fullPath, bytes)
  }
}
