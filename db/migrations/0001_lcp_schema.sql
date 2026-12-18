-- Schema SQLite padrão para banco de LCPs sob demanda
-- Compatível com Cloudflare D1 e Node.js node:sqlite (VPS Docker)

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

CREATE INDEX IF NOT EXISTS idx_lcp_items_item_id
  ON lcp_items(item_id);

CREATE INDEX IF NOT EXISTS idx_lcp_items_category_id
  ON lcp_items(category, item_id);

CREATE INDEX IF NOT EXISTS idx_lcp_translations_locale_key
  ON lcp_translations(locale, item_key);

CREATE INDEX IF NOT EXISTS idx_lcp_packs_sha256
  ON lcp_packs(sha256);
