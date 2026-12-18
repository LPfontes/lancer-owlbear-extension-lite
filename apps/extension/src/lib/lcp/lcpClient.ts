import {
  createResolvedCatalog,
  extractSheetDependencies,
  type LcpCatalogItem,
  type ResolvedCatalog,
  type SheetKind,
} from '@lancer-lite/engine'
import {
  clearLcpCache,
  getAllCachedLcpItems,
  getAllCachedTranslations,
  getCachedLcpItemsByIds,
  getLcpCacheStats,
  getSetting,
  putCachedLcpItems,
  putCachedTranslations,
  setSetting,
} from '../storage/localDb.ts'

export interface LcpPackSummary {
  id: string
  name: string
  author: string
  version: string
  isOfficial: boolean
  itemCount: number
}

export interface SheetLcpResolution {
  catalog: ResolvedCatalog
  unresolvedIds: string[]
  resolvedFromNetwork: number
  cachedHits: number
}

const DEFAULT_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || ''

export async function getApiBaseUrl(): Promise<string> {
  const custom = await getSetting<string>('api_base_url', '')
  return (custom || DEFAULT_API_BASE).replace(/\/$/, '')
}

export async function setApiBaseUrl(url: string): Promise<void> {
  await setSetting('api_base_url', url.trim().replace(/\/$/, ''))
}

/**
 * Resolves ONLY the LCP items referenced by `rawSheet` (plus core statuses/tags/actions once),
 * checking the local IndexedDB cache first and fetching misses in a single batched POST.
 */
export async function resolveLcpForSheet(
  rawSheet: unknown,
  _kind: SheetKind,
  locale = 'pt'
): Promise<SheetLcpResolution> {
  const deps = extractSheetDependencies(rawSheet)
  const cachedMap = await getCachedLcpItemsByIds(deps.itemIds)
  const missingIds = deps.itemIds.filter((id) => !cachedMap.has(id))

  const coreBasicsLoaded = await getSetting<boolean>('lcp_core_basics_loaded', false)
  let resolvedFromNetwork = 0
  let unresolvedIds: string[] = []

  if (missingIds.length > 0 || !coreBasicsLoaded) {
    try {
      const baseUrl = await getApiBaseUrl()
      const resp = await fetch(`${baseUrl}/api/lcp/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: missingIds,
          locale,
          includeCoreBasics: !coreBasicsLoaded,
        }),
      })

      const ct = resp.headers.get('content-type') || ''
      if (resp.ok && ct.includes('application/json')) {
        const data = (await resp.json()) as {
          items?: LcpCatalogItem[]
          translations?: Record<string, string>
          unresolvedIds?: string[]
          unresolved?: string[]
        }

        const fetchedItems = data.items ?? []
        resolvedFromNetwork = fetchedItems.length
        unresolvedIds = data.unresolvedIds ?? data.unresolved ?? []

        await putCachedLcpItems(fetchedItems)
        if (data.translations) {
          await putCachedTranslations(data.translations)
        }
        if (!coreBasicsLoaded && fetchedItems.length > 0) {
          await setSetting('lcp_core_basics_loaded', true)
        }
      } else {
        unresolvedIds = missingIds
      }
    } catch {
      unresolvedIds = missingIds
    }
  }

  // Build catalog from all locally cached items (small & fast: only what user's sheets needed)
  const [allItems, translations] = await Promise.all([
    getAllCachedLcpItems(),
    getAllCachedTranslations(),
  ])

  const catalog = createResolvedCatalog(allItems, translations)
  return {
    catalog,
    unresolvedIds,
    resolvedFromNetwork,
    cachedHits: cachedMap.size,
  }
}

export async function buildCatalogFromLocalCache(): Promise<ResolvedCatalog> {
  const [allItems, translations] = await Promise.all([
    getAllCachedLcpItems(),
    getAllCachedTranslations(),
  ])
  return createResolvedCatalog(allItems, translations)
}

export async function listServerLcpPacks(): Promise<LcpPackSummary[]> {
  const baseUrl = await getApiBaseUrl()
  const resp = await fetch(`${baseUrl}/api/lcp/packs`)
  if (!resp.ok) throw new Error(`Falha ao listar LCPs (${resp.status})`)
  const data = (await resp.json()) as { packs?: LcpPackSummary[] }
  return data.packs ?? []
}

export interface LcpUploadResult {
  status: 'ingested' | 'duplicate'
  packId: string
  name: string
  version: string
  itemCount: number
  translationCount?: number
}

/**
 * Uploads any community `.lcp` file to the public API (`POST /api/lcp/ingest`).
 * Server runs anti-zip-bomb, allowlist, XSS sanitization, and sha256 deduplication.
 */
export async function uploadPublicLcp(file: File): Promise<LcpUploadResult> {
  const baseUrl = await getApiBaseUrl()
  const form = new FormData()
  form.append('file', file, file.name)

  const resp = await fetch(`${baseUrl}/api/lcp/ingest`, {
    method: 'POST',
    body: form,
  })
  const payload = (await resp.json().catch(() => ({}))) as Partial<LcpUploadResult> & {
    error?: string
    deduplicated?: boolean
    pack?: { id?: string; name?: string; version?: string; itemCount?: number }
  }
  if (!resp.ok) {
    throw new Error(payload.error || `Erro ao enviar LCP (${resp.status})`)
  }
  return {
    status: payload.deduplicated || payload.status === 'duplicate' ? 'duplicate' : 'ingested',
    packId: payload.pack?.id ?? payload.packId ?? '',
    name: payload.pack?.name ?? payload.name ?? file.name,
    version: payload.pack?.version ?? payload.version ?? '0.0.0',
    itemCount: payload.pack?.itemCount ?? payload.itemCount ?? 0,
    translationCount: payload.translationCount,
  }
}

export async function resetLocalLcpCache(): Promise<void> {
  await clearLcpCache()
  await setSetting('lcp_core_basics_loaded', false)
}

export { getLcpCacheStats }
