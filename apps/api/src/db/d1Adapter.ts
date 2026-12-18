import type {
  LcpBlobStorage,
  LcpCategory,
  LcpItemRow,
  LcpPackMeta,
  LcpRepository,
  LcpTranslationRow,
} from './repository.ts'

/** Tipagem mínima compatível com Cloudflare D1 sem exigir pacote global no Node. */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  first<T = Record<string, unknown>>(): Promise<T | null>
  run(): Promise<unknown>
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>
}

export interface R2BucketLike {
  put(key: string, value: Uint8Array): Promise<unknown>
}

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

export class CloudflareD1LcpRepository implements LcpRepository {
  private readonly db: D1DatabaseLike

  constructor(db: D1DatabaseLike) {
    this.db = db
  }

  public async listPacks(): Promise<LcpPackMeta[]> {
    const res = await this.db
      .prepare('SELECT * FROM lcp_packs ORDER BY is_official DESC, name ASC, version DESC')
      .all()
    return res.results.map(mapPackRow)
  }

  public async findPackBySha256(sha256: string): Promise<LcpPackMeta | null> {
    const row = await this.db
      .prepare('SELECT * FROM lcp_packs WHERE sha256 = ? LIMIT 1')
      .bind(sha256)
      .first()
    return row ? mapPackRow(row) : null
  }

  public async isOfficialPack(packId: string): Promise<boolean> {
    const row = await this.db
      .prepare('SELECT 1 AS found FROM lcp_packs WHERE id = ? AND is_official = 1 LIMIT 1')
      .bind(packId)
      .first()
    return Boolean(row)
  }

  public async resolveItemsByIds(ids: string[], preferredPacks?: string[]): Promise<LcpItemRow[]> {
    const unique = [...new Set(ids.filter(Boolean))]
    if (!unique.length) return []

    const preferredSet = new Set(preferredPacks ?? [])
    const best = new Map<string, { score: number; row: LcpItemRow }>()

    // Fatia em blocos de 80 para respeitar o limite de bind params do D1 (100)
    for (let i = 0; i < unique.length; i += 80) {
      const chunk = unique.slice(i, i + 80)
      const placeholders = chunk.map(() => '?').join(',')
      const res = await this.db
        .prepare(
          `SELECT i.*, p.is_official
           FROM lcp_items i
           JOIN lcp_packs p ON p.id = i.pack_id AND p.version = i.pack_version
           WHERE i.item_id IN (${placeholders})
           ORDER BY p.is_official DESC, i.pack_version DESC`
        )
        .bind(...chunk)
        .all()

      for (const raw of res.results) {
        const item = mapItemRow(raw)
        const key = `${item.category}:${item.itemId}`
        const score = (preferredSet.has(item.packId) ? 4 : 0) + (Number(raw.is_official) === 1 ? 2 : 0)
        const current = best.get(key)
        if (!current || score > current.score) {
          best.set(key, { score, row: item })
        }
      }
    }

    return [...best.values()].map(entry => entry.row)
  }

  public async resolveItemsByCategory(categories: LcpCategory[]): Promise<LcpItemRow[]> {
    if (!categories.length) return []
    const placeholders = categories.map(() => '?').join(',')
    const res = await this.db
      .prepare(
        `SELECT i.*, p.is_official
         FROM lcp_items i
         JOIN lcp_packs p ON p.id = i.pack_id AND p.version = i.pack_version
         WHERE i.category IN (${placeholders})
         ORDER BY p.is_official DESC, i.pack_version DESC`
      )
      .bind(...categories)
      .all()

    const seen = new Set<string>()
    const out: LcpItemRow[] = []
    for (const raw of res.results) {
      const item = mapItemRow(raw)
      const key = `${item.category}:${item.itemId}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(item)
    }
    return out
  }

  public async resolveTranslations(locale: string, itemIds: string[]): Promise<Record<string, string>> {
    const unique = [...new Set(itemIds.filter(Boolean))]
    if (!unique.length) return {}

    const out: Record<string, string> = {}
    // Agrupa consultas em lotes no D1
    for (let i = 0; i < unique.length; i += 25) {
      const chunk = unique.slice(i, i + 25)
      const clauses = chunk.map(() => '(item_key = ? OR (item_key >= ? AND item_key < ?))').join(' OR ')
      const params: unknown[] = [locale]
      for (const id of chunk) {
        params.push(id, `${id}.`, `${id}/`)
      }
      const res = await this.db
        .prepare(`SELECT item_key, value FROM lcp_translations WHERE locale = ? AND (${clauses})`)
        .bind(...params)
        .all<{ item_key: string; value: string }>()
      for (const row of res.results) {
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
    const stmts: D1PreparedStatementLike[] = [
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
        .bind(
          pack.id,
          pack.version,
          pack.name,
          pack.author,
          pack.sha256,
          pack.isOfficial ? 1 : 0,
          pack.storagePath,
          items.length,
          pack.createdAt
        ),
      this.db
        .prepare('DELETE FROM lcp_items WHERE pack_id = ? AND pack_version = ?')
        .bind(pack.id, pack.version),
    ]

    for (const item of items) {
      stmts.push(
        this.db
          .prepare(
            `INSERT OR REPLACE INTO lcp_items (pack_id, pack_version, category, item_id, name, data_json)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(
            pack.id,
            pack.version,
            item.category,
            item.itemId,
            item.name,
            JSON.stringify(item.data)
          )
      )
    }

    for (const t of translations) {
      stmts.push(
        this.db
          .prepare(
            `INSERT OR REPLACE INTO lcp_translations (locale, pack_id, item_key, value)
             VALUES (?, ?, ?, ?)`
          )
          .bind(t.locale, t.packId, t.itemKey, t.value)
      )
    }

    for (let i = 0; i < stmts.length; i += 100) {
      await this.db.batch(stmts.slice(i, i + 100))
    }
  }
}

export class CloudflareR2BlobStorage implements LcpBlobStorage {
  private readonly bucket: R2BucketLike

  constructor(bucket: R2BucketLike) {
    this.bucket = bucket
  }

  public async put(key: string, bytes: Uint8Array): Promise<void> {
    await this.bucket.put(key, bytes)
  }
}
