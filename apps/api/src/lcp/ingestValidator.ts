import { unzipSync, strFromU8 } from 'fflate'
import { LCP_CATEGORIES, type LcpCategory, type LcpItemRow } from '../db/repository.ts'

export const MAX_LCP_COMPRESSED_BYTES = 5 * 1024 * 1024 // 5 MB
export const MAX_LCP_UNCOMPRESSED_BYTES = 15 * 1024 * 1024 // 15 MB (anti-zip-bomb)
export const MAX_LCP_FILES = 60

const CATEGORY_FILES = new Map<string, LcpCategory>(
  LCP_CATEGORIES.map(category => [`${category}.json`, category])
)

export interface ParsedLcpManifest {
  id: string
  version: string
  name: string
  author: string
}

export interface ParsedLcpArchive {
  manifest: ParsedLcpManifest
  sha256: string
  items: LcpItemRow[]
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
}

/**
 * Sanitiza HTML/strings vindas de LCPs públicos contra XSS (sem dependências pesadas).
 * Remove scripts, iframes, objetos, event handlers inline e URIs javascript:/data:text/html.
 */
export function sanitizeLcpText(input: string): string {
  return input
    .replace(/<\s*(script|iframe|object|embed|style|link|meta)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|style|link|meta)[^>]*\/?\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html):[\s\S]*?\2/gi, '$1=$2#$2')
}

export function sanitizeValue<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeLcpText(value) as T
  }
  if (Array.isArray(value)) {
    return value.map(item => sanitizeValue(item)) as T
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      out[k] = sanitizeValue(v)
    }
    return out as T
  }
  return value
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Valida, descomprime com proteção anti-zip-bomb e extrai os itens indexáveis de um arquivo `.lcp`.
 */
export async function parseAndValidateLcpArchive(bytes: Uint8Array): Promise<ParsedLcpArchive> {
  if (bytes.byteLength === 0) {
    throw new Error('Arquivo .lcp vazio.')
  }
  if (bytes.byteLength > MAX_LCP_COMPRESSED_BYTES) {
    throw new Error(`Arquivo .lcp excede o limite de ${MAX_LCP_COMPRESSED_BYTES / (1024 * 1024)} MB.`)
  }

  let totalUncompressed = 0
  let fileCount = 0
  let entries: Record<string, Uint8Array>

  try {
    entries = unzipSync(bytes, {
      filter(file) {
        fileCount++
        if (fileCount > MAX_LCP_FILES) {
          throw new Error(`Arquivo .lcp excede o limite de ${MAX_LCP_FILES} arquivos internos.`)
        }
        totalUncompressed += file.originalSize
        if (totalUncompressed > MAX_LCP_UNCOMPRESSED_BYTES) {
          throw new Error('Arquivo .lcp excede o limite descomprimido permitido (proteção anti-zip-bomb).')
        }
        const base = file.name.split('/').pop()?.toLowerCase() ?? ''
        return base === 'lcp_manifest.json' || CATEGORY_FILES.has(base)
      },
    })
  } catch (err) {
    if (err instanceof Error && err.message.includes('Arquivo .lcp')) throw err
    throw new Error('Arquivo .lcp inválido ou corrompido (esperado ZIP válido).')
  }

  // Revalida soma real descomprimida (headers ZIP podem ser falsificados)
  let actualTotal = 0
  const byBaseName = new Map<string, Uint8Array>()
  for (const [entryPath, content] of Object.entries(entries)) {
    actualTotal += content.byteLength
    if (actualTotal > MAX_LCP_UNCOMPRESSED_BYTES) {
      throw new Error('Conteúdo descomprimido do .lcp excede 15 MB.')
    }
    const base = entryPath.split('/').pop()?.toLowerCase() ?? ''
    if (base && !byBaseName.has(base)) {
      byBaseName.set(base, content)
    }
  }

  const manifestBytes = byBaseName.get('lcp_manifest.json')
  if (!manifestBytes) {
    throw new Error('lcp_manifest.json não encontrado no arquivo .lcp.')
  }

  let rawManifest: Record<string, unknown>
  try {
    rawManifest = JSON.parse(strFromU8(manifestBytes)) as Record<string, unknown>
  } catch {
    throw new Error('lcp_manifest.json contém JSON inválido.')
  }

  const name = sanitizeLcpText(String(rawManifest.name ?? '').trim())
  const version = sanitizeLcpText(String(rawManifest.version ?? '1.0.0').trim()) || '1.0.0'
  const author = sanitizeLcpText(String(rawManifest.author ?? '').trim())
  const rawId = String(rawManifest.item_prefix || rawManifest.id || name).trim()
  const id = slugify(rawId || name)

  if (!name || !id) {
    throw new Error('lcp_manifest.json precisa informar "name".')
  }

  const items: LcpItemRow[] = []
  const seenItemKeys = new Set<string>()

  for (const [filename, category] of CATEGORY_FILES.entries()) {
    const fileBytes = byBaseName.get(filename)
    if (!fileBytes) continue

    let parsed: unknown
    try {
      parsed = JSON.parse(strFromU8(fileBytes))
    } catch {
      throw new Error(`JSON inválido em ${filename}.`)
    }

    if (!Array.isArray(parsed)) continue

    for (const rawEntry of parsed) {
      if (!rawEntry || typeof rawEntry !== 'object') continue
      const sanitized = sanitizeValue(rawEntry as Record<string, unknown>)
      const itemId = String(sanitized.id ?? '').trim()
      if (!itemId) continue
      const dedupeKey = `${category}:${itemId}`
      if (seenItemKeys.has(dedupeKey)) continue
      seenItemKeys.add(dedupeKey)

      items.push({
        packId: id,
        packVersion: version,
        category,
        itemId,
        name: String(sanitized.name ?? itemId),
        data: sanitized,
      })
    }
  }

  const sha256 = await sha256Hex(bytes)

  return {
    manifest: { id, version, name, author },
    sha256,
    items,
  }
}
