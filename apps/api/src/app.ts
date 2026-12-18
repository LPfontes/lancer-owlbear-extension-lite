import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { LcpBlobStorage, LcpCategory, LcpItemRow, LcpRepository } from './db/repository.ts'
import { parseAndValidateLcpArchive } from './lcp/ingestValidator.ts'
import { normalizeShareCode, validateExternalImageUrl } from './routes/proxySecurity.ts'

export interface ApiDependencies {
  repo: LcpRepository
  blobs?: LcpBlobStorage
  compconShareApiBase?: string
  compconShareApiKey?: string
  compconShareBucketBase?: string
  rateLimitMaxUploadsPerHour?: number
}

const DEFAULT_COMPCON_API_BASE = 'https://api.compcon.app'
const DEFAULT_COMPCON_API_KEY = 'fcFvjjrnQy2hypelJQi4X9dRI55r5KuI4bC07Maf'
const DEFAULT_COMPCON_BUCKET_BASE = 'https://ds69h3g1zxwgy.cloudfront.net'

const CORE_BASIC_CATEGORIES: LcpCategory[] = ['statuses', 'actions', 'tags']
const MAX_RESOLVE_IDS = 400

/**
 * Extrai IDs transitivos referenciados dentro de itens já resolvidos
 * (armas integradas em chassis/traços, tags de armas/sistemas, features base/opcionais de NPCs).
 */
function extractTransitiveIds(items: LcpItemRow[]): string[] {
  const out = new Set<string>()

  const pushStr = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) out.add(v.trim())
  }

  for (const item of items) {
    const d = item.data
    // Tags em armas, sistemas, mods, traits, deployables
    if (Array.isArray(d.tags)) {
      for (const tag of d.tags) {
        if (tag && typeof tag === 'object') pushStr((tag as Record<string, unknown>).id)
      }
    }
    // Perfis de arma
    if (Array.isArray(d.profiles)) {
      for (const profile of d.profiles) {
        if (profile && typeof profile === 'object' && Array.isArray((profile as Record<string, unknown>).tags)) {
          for (const tag of (profile as Record<string, unknown>).tags as unknown[]) {
            if (tag && typeof tag === 'object') pushStr((tag as Record<string, unknown>).id)
          }
        }
      }
    }
    // Armas/equipamentos integrados em Chassis (core_system + traits) e Talentos/Bônus
    if (Array.isArray(d.integrated)) {
      for (const id of d.integrated) pushStr(id)
    }
    if (d.core_system && typeof d.core_system === 'object') {
      const cs = d.core_system as Record<string, unknown>
      if (Array.isArray(cs.integrated)) {
        for (const id of cs.integrated) pushStr(id)
      }
    }
    if (Array.isArray(d.traits)) {
      for (const trait of d.traits) {
        if (trait && typeof trait === 'object' && Array.isArray((trait as Record<string, unknown>).integrated)) {
          for (const id of (trait as Record<string, unknown>).integrated as unknown[]) pushStr(id)
        }
      }
    }
    if (Array.isArray(d.ranks)) {
      for (const rank of d.ranks) {
        if (rank && typeof rank === 'object' && Array.isArray((rank as Record<string, unknown>).integrated)) {
          for (const id of (rank as Record<string, unknown>).integrated as unknown[]) pushStr(id)
        }
      }
    }
    // NPC Class base_features / optional_features
    if (Array.isArray(d.base_features)) {
      for (const id of d.base_features) pushStr(id)
    }
  }

  return [...out]
}

export function createApiApp(deps: ApiDependencies): Hono {
  const app = new Hono()
  const uploadRateMap = new Map<string, { count: number; resetAt: number }>()
  const maxUploads = deps.rateLimitMaxUploadsPerHour ?? 15

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Accept'],
    })
  )

  app.get('/api/health', c => c.json({ ok: true, service: 'lancer-owlbear-extension-lite-api' }))

  app.get('/api/lcp/packs', async c => {
    const packs = await deps.repo.listPacks()
    return c.json({ packs })
  })

  app.post('/api/lcp/resolve', async c => {
    let body: {
      ids?: unknown
      locale?: unknown
      includeCoreBasics?: unknown
      preferredPacks?: unknown
    }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Corpo JSON inválido.' }, 400)
    }

    const rawIds = Array.isArray(body.ids) ? body.ids : []
    const requestedIds = [
      ...new Set(
        rawIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map(id => id.trim())
      ),
    ].slice(0, MAX_RESOLVE_IDS)

    const locale = typeof body.locale === 'string' && body.locale.trim() ? body.locale.trim() : 'pt'
    const preferredPacks = Array.isArray(body.preferredPacks)
      ? body.preferredPacks.filter((p): p is string => typeof p === 'string')
      : undefined

    const resolvedMap = new Map<string, LcpItemRow>()

    if (body.includeCoreBasics) {
      const basics = await deps.repo.resolveItemsByCategory(CORE_BASIC_CATEGORIES)
      for (const item of basics) {
        resolvedMap.set(`${item.category}:${item.itemId}`, item)
      }
    }

    // Hop 1: IDs diretos da ficha
    const hop1 = await deps.repo.resolveItemsByIds(requestedIds, preferredPacks)
    for (const item of hop1) {
      resolvedMap.set(`${item.category}:${item.itemId}`, item)
    }

    // Hop 2: Dependências transitivas (armas integradas, tags, base_features de NPC)
    const alreadyIds = new Set([...resolvedMap.values()].map(i => i.itemId))
    const transitiveIds = extractTransitiveIds(hop1).filter(id => !alreadyIds.has(id))
    if (transitiveIds.length > 0) {
      const hop2 = await deps.repo.resolveItemsByIds(transitiveIds.slice(0, MAX_RESOLVE_IDS), preferredPacks)
      for (const item of hop2) {
        resolvedMap.set(`${item.category}:${item.itemId}`, item)
      }
    }

    const items = [...resolvedMap.values()]
    const resolvedIdSet = new Set(items.map(i => i.itemId))
    const unresolvedIds = requestedIds.filter(id => !resolvedIdSet.has(id))
    const packsUsed = [...new Set(items.map(i => `${i.packId}@${i.packVersion}`))]
    const translations = await deps.repo.resolveTranslations(locale, [...resolvedIdSet])

    return c.json({
      locale,
      items,
      translations,
      unresolvedIds,
      packsUsed,
    })
  })

  app.post('/api/lcp/ingest', async c => {
    const ip =
      c.req.header('cf-connecting-ip') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      'local'
    const now = Date.now()
    const bucket = uploadRateMap.get(ip)
    if (bucket && bucket.resetAt > now) {
      if (bucket.count >= maxUploads) {
        return c.json({ error: 'Limite temporário de uploads atingido. Tente novamente mais tarde.' }, 429)
      }
      bucket.count++
    } else {
      uploadRateMap.set(ip, { count: 1, resetAt: now + 60 * 60 * 1000 })
    }

    let bytes: Uint8Array
    const contentType = c.req.header('content-type') || ''
    try {
      if (contentType.includes('multipart/form-data')) {
        const form = await c.req.formData()
        const file = form.get('file')
        if (!(file instanceof File)) {
          return c.json({ error: 'Envie o arquivo .lcp no campo "file".' }, 400)
        }
        bytes = new Uint8Array(await file.arrayBuffer())
      } else {
        bytes = new Uint8Array(await c.req.arrayBuffer())
      }
    } catch {
      return c.json({ error: 'Falha ao ler arquivo enviado.' }, 400)
    }

    let parsed
    try {
      parsed = await parseAndValidateLcpArchive(bytes)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'LCP inválido.' }, 400)
    }

    // Deduplicação idempotente por SHA-256
    const existingByHash = await deps.repo.findPackBySha256(parsed.sha256)
    if (existingByHash) {
      return c.json({ ok: true, deduplicated: true, pack: existingByHash })
    }

    // Proteção absoluta contra sobrescrita de pacotes oficiais
    if (await deps.repo.isOfficialPack(parsed.manifest.id)) {
      return c.json(
        { error: `O pacote oficial "${parsed.manifest.id}" é protegido e não pode ser sobrescrito.` },
        403
      )
    }

    const storagePath = `community/${parsed.manifest.id}_${parsed.manifest.version}_${parsed.sha256.slice(0, 8)}.lcp`
    if (deps.blobs) {
      await deps.blobs.put(storagePath, bytes)
    }

    const packMeta = {
      id: parsed.manifest.id,
      version: parsed.manifest.version,
      name: parsed.manifest.name,
      author: parsed.manifest.author,
      sha256: parsed.sha256,
      isOfficial: false,
      storagePath,
      itemCount: parsed.items.length,
      createdAt: new Date().toISOString(),
    }

    await deps.repo.upsertPack(packMeta, parsed.items)

    return c.json({ ok: true, deduplicated: false, pack: packMeta }, 201)
  })

  app.get('/api/share/:code', async c => {
    let code: string
    try {
      code = normalizeShareCode(c.req.param('code'))
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'ShareCode inválido.' }, 400)
    }

    const apiBase = (deps.compconShareApiBase || DEFAULT_COMPCON_API_BASE).replace(/\/+$/, '')
    const bucketBase = (deps.compconShareBucketBase || DEFAULT_COMPCON_BUCKET_BASE).replace(/\/+$/, '')
    const apiKey = deps.compconShareApiKey || DEFAULT_COMPCON_API_KEY
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'x-api-key': apiKey,
    }

    const codeVariants = code === code.toUpperCase() ? [code] : [code, code.toUpperCase()]

    // 1. COMP/CON v3 ShareCode: GET /v3/code?codes=["CODE"]&scope=items -> [{ uri }] -> CloudFront JSON
    for (const candidate of codeVariants) {
      try {
        const lookupUrl = `${apiBase}/v3/code?codes=${encodeURIComponent(JSON.stringify([candidate]))}&scope=items`
        const res = await fetch(lookupUrl, { headers, signal: AbortSignal.timeout(10000) })
        if (!res.ok) continue
        const entries = (await res.json()) as unknown
        const first = Array.isArray(entries) ? entries[0] : entries
        if (!first || typeof first !== 'object') continue
        const uri = typeof (first as Record<string, unknown>).uri === 'string'
          ? String((first as Record<string, unknown>).uri).replace(/^\/+/, '')
          : ''
        if (!uri || uri.includes('..') || /^[a-z]+:/i.test(uri)) continue
        const dataRes = await fetch(`${bucketBase}/${uri}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        })
        if (!dataRes.ok) continue
        const payload = await dataRes.json()
        return c.json(payload)
      } catch {
        // tenta próxima variante ou fallback v2
      }
    }

    // 2. COMP/CON v2 ShareCode: GET /share?code=CODE -> { presigned: "https://..." } (ou JSON direto)
    const v2Endpoints = [
      `${apiBase}/share?code=${encodeURIComponent(code)}`,
      `${apiBase}/share/${encodeURIComponent(code)}`,
    ]

    for (const url of v2Endpoints) {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) })
        if (!res.ok) continue
        const data = (await res.json()) as Record<string, unknown>
        if (data && typeof data === 'object' && typeof data.presigned === 'string') {
          const target = validateExternalImageUrl(data.presigned)
          const presignedRes = await fetch(target.href, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(10000),
          })
          if (!presignedRes.ok) continue
          const payload = await presignedRes.json()
          return c.json(payload)
        }
        return c.json(data)
      } catch {
        // tenta próximo endpoint
      }
    }

    return c.json({ error: `ShareCode "${code}" não encontrado no COMP/CON.` }, 404)
  })

  app.get('/api/image', async c => {
    const rawUrl = c.req.query('url') || ''
    let target: URL
    try {
      target = validateExternalImageUrl(rawUrl)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'URL inválida.' }, 400)
    }

    try {
      const res = await fetch(target.href, {
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      })
      if (res.status >= 300 && res.status < 400) {
        return c.json({ error: 'Redirecionamentos de imagem não são permitidos.' }, 400)
      }
      if (!res.ok) {
        return c.json({ error: `Falha ao baixar imagem (${res.status}).` }, 502)
      }
      const ct = res.headers.get('content-type') || ''
      if (!ct.startsWith('image/')) {
        return c.json({ error: 'O recurso remoto não é uma imagem válida.' }, 415)
      }
      const buf = await res.arrayBuffer()
      if (buf.byteLength > 5 * 1024 * 1024) {
        return c.json({ error: 'Imagem excede o limite de 5 MB.' }, 413)
      }
      return new Response(buf, {
        status: 200,
        headers: {
          'Content-Type': ct,
          'Cache-Control': 'public, max-age=86400',
        },
      })
    } catch {
      return c.json({ error: 'Erro ao buscar imagem remota.' }, 502)
    }
  })

  return app
}
