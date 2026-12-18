import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeSqliteLcpRepository } from '../apps/api/src/db/sqliteAdapter.ts'
import {
  LCP_CATEGORIES,
  type LcpCategory,
  type LcpItemRow,
  type LcpTranslationRow,
} from '../apps/api/src/db/repository.ts'
import { parseAndValidateLcpArchive, sanitizeValue, sha256Hex } from '../apps/api/src/lcp/ingestValidator.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')
const legacyRepoDir = resolve(process.env.LEGACY_REPO_DIR || resolve(rootDir, '../Lancer-Owlbear-Extension'))
const dbPath = resolve(process.env.LCP_DB_PATH || resolve(rootDir, 'data/lcp.sqlite'))

mkdirSync(dirname(dbPath), { recursive: true })

const repo = new NodeSqliteLcpRepository(dbPath)

async function seedCoreLancerData(): Promise<number> {
  const coreDir = join(legacyRepoDir, 'node_modules', '@massif', 'lancer-data', 'lib')
  if (!existsSync(coreDir)) {
    console.warn(`[seed] Core lancer-data não encontrado em ${coreDir}; pulando.`)
    return 0
  }

  const infoPath = join(coreDir, 'info.json')
  const info = existsSync(infoPath)
    ? (JSON.parse(readFileSync(infoPath, 'utf8')) as { version?: string })
    : {}
  const version = String(info.version || '1.0.0')

  const items: LcpItemRow[] = []
  const seen = new Set<string>()
  const hashParts: string[] = [`core@${version}`]

  for (const category of LCP_CATEGORIES) {
    const filePath = join(coreDir, `${category}.json`)
    if (!existsSync(filePath)) continue
    const rawText = readFileSync(filePath, 'utf8')
    hashParts.push(`${category}:${rawText.length}`)
    const parsed = JSON.parse(rawText) as unknown
    if (!Array.isArray(parsed)) continue

    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const sanitized = sanitizeValue(entry as Record<string, unknown>)
      const itemId = String(sanitized.id ?? '').trim()
      if (!itemId) continue
      const key = `${category}:${itemId}`
      if (seen.has(key)) continue
      seen.add(key)

      items.push({
        packId: 'lancer_core',
        packVersion: version,
        category: category as LcpCategory,
        itemId,
        name: String(sanitized.name ?? itemId),
        data: sanitized,
      })
    }
  }

  const sha256 = await sha256Hex(new TextEncoder().encode(hashParts.join('|')))
  await repo.upsertPack(
    {
      id: 'lancer_core',
      version,
      name: 'LANCER Core Data',
      author: 'Massif Press',
      sha256,
      isOfficial: true,
      storagePath: 'official/lancer_core',
      itemCount: items.length,
      createdAt: new Date().toISOString(),
    },
    items
  )

  console.log(`[seed] Core LANCER (${version}): ${items.length} itens indexados.`)
  return items.length
}

async function seedOfficialLcps(): Promise<number> {
  const lcpsDir = join(legacyRepoDir, 'public', 'lcps')
  if (!existsSync(lcpsDir)) {
    console.warn(`[seed] Pasta public/lcps não encontrada em ${lcpsDir}; pulando.`)
    return 0
  }

  const files = readdirSync(lcpsDir).filter(f => f.toLowerCase().endsWith('.lcp'))
  let totalItems = 0

  for (const file of files) {
    const fullPath = join(lcpsDir, file)
    const bytes = new Uint8Array(readFileSync(fullPath))
    const parsed = await parseAndValidateLcpArchive(bytes)
    await repo.upsertPack(
      {
        id: parsed.manifest.id,
        version: parsed.manifest.version,
        name: parsed.manifest.name,
        author: parsed.manifest.author,
        sha256: parsed.sha256,
        isOfficial: true,
        storagePath: `official/${file}`,
        itemCount: parsed.items.length,
        createdAt: new Date().toISOString(),
      },
      parsed.items
    )
    totalItems += parsed.items.length
    console.log(
      `[seed] LCP oficial "${parsed.manifest.name}" (${parsed.manifest.id}@${parsed.manifest.version}): ${parsed.items.length} itens.`
    )
  }

  return totalItems
}

async function seedTranslations(locale: string): Promise<number> {
  const contentDir = join(legacyRepoDir, 'content', locale)
  if (!existsSync(contentDir)) {
    console.warn(`[seed] Traduções "${locale}" não encontradas em ${contentDir}; pulando.`)
    return 0
  }

  const files = readdirSync(contentDir).filter(f => f.toLowerCase().endsWith('.json'))
  const rows: LcpTranslationRow[] = []

  for (const file of files) {
    const packId = basename(file, '.json')
    const json = JSON.parse(readFileSync(join(contentDir, file), 'utf8')) as Record<string, unknown>
    for (const [itemKey, rawVal] of Object.entries(json)) {
      if (typeof rawVal !== 'string' || !itemKey) continue
      rows.push({
        locale,
        packId,
        itemKey,
        value: rawVal,
      })
    }
  }

  // Persiste em uma transação usando um pack virtual ou direto no repositório
  await repo.upsertPack(
    {
      id: `i18n_${locale}`,
      version: '1.0.0',
      name: `Catálogo de Traduções (${locale})`,
      author: 'Comunidade LANCER',
      sha256: await sha256Hex(new TextEncoder().encode(`i18n:${locale}:${rows.length}`)),
      isOfficial: true,
      storagePath: `official/i18n_${locale}`,
      itemCount: 0,
      createdAt: new Date().toISOString(),
    },
    [],
    rows
  )

  console.log(`[seed] Traduções "${locale}": ${rows.length} chaves importadas de ${files.length} arquivos.`)
  return rows.length
}

const coreCount = await seedCoreLancerData()
const lcpCount = await seedOfficialLcps()
const ptCount = await seedTranslations('pt')

repo.close()
console.log(`[seed] Concluído em ${dbPath} — ${coreCount + lcpCount} itens LCP e ${ptCount} traduções pt-BR.`)
