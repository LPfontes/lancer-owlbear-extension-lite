export const LCP_CATEGORIES = [
  'frames',
  'weapons',
  'systems',
  'mods',
  'talents',
  'core_bonuses',
  'skills',
  'pilot_gear',
  'statuses',
  'tags',
  'actions',
  'npc_classes',
  'npc_templates',
  'npc_features',
  'environments',
  'sitreps',
  'manufacturers',
  'reserves',
  'backgrounds',
  'bonds',
] as const

export type LcpCategory = (typeof LCP_CATEGORIES)[number]

export interface LcpPackMeta {
  id: string
  version: string
  name: string
  author: string
  sha256: string
  isOfficial: boolean
  storagePath: string
  itemCount: number
  createdAt: string
}

export interface LcpItemRow {
  packId: string
  packVersion: string
  category: LcpCategory
  itemId: string
  name: string
  data: Record<string, unknown>
}

export interface LcpTranslationRow {
  locale: string
  packId: string
  itemKey: string
  value: string
}

export interface LcpRepository {
  listPacks(): Promise<LcpPackMeta[]>
  findPackBySha256(sha256: string): Promise<LcpPackMeta | null>
  isOfficialPack(packId: string): Promise<boolean>
  resolveItemsByIds(ids: string[], preferredPacks?: string[]): Promise<LcpItemRow[]>
  resolveItemsByCategory(categories: LcpCategory[]): Promise<LcpItemRow[]>
  resolveTranslations(locale: string, itemIds: string[]): Promise<Record<string, string>>
  upsertPack(
    pack: LcpPackMeta,
    items: LcpItemRow[],
    translations?: LcpTranslationRow[]
  ): Promise<void>
}

export interface LcpBlobStorage {
  put(key: string, bytes: Uint8Array): Promise<void>
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS lcp_packs (
  id TEXT NOT NULL,
  version TEXT NOT NULL,
  name TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL UNIQUE,
  is_official INTEGER NOT NULL DEFAULT 0,
  storage_path TEXT NOT NULL DEFAULT '',
  item_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, version)
);

CREATE TABLE IF NOT EXISTS lcp_items (
  pack_id TEXT NOT NULL,
  pack_version TEXT NOT NULL,
  category TEXT NOT NULL,
  item_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  data_json TEXT NOT NULL,
  PRIMARY KEY (pack_id, pack_version, category, item_id),
  FOREIGN KEY (pack_id, pack_version) REFERENCES lcp_packs(id, version) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS lcp_translations (
  locale TEXT NOT NULL,
  pack_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (locale, pack_id, item_key)
);

CREATE INDEX IF NOT EXISTS idx_lcp_items_item_id ON lcp_items(item_id);
CREATE INDEX IF NOT EXISTS idx_lcp_items_category_id ON lcp_items(category, item_id);
CREATE INDEX IF NOT EXISTS idx_lcp_translations_locale_key ON lcp_translations(locale, item_key);
CREATE INDEX IF NOT EXISTS idx_lcp_packs_sha256 ON lcp_packs(sha256);
`
