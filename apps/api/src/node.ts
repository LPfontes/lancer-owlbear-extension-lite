import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { createApiApp } from './app.ts'
import { LocalDiskBlobStorage, NodeSqliteLcpRepository } from './db/sqliteAdapter.ts'

const port = Number(process.env.PORT || 8787)
const dbPath = resolve(process.env.LCP_DB_PATH || resolve(process.cwd(), '../../data/lcp.sqlite'))
const storageDir = resolve(process.env.LCP_STORAGE_DIR || resolve(process.cwd(), '../../data/lcp-files'))

mkdirSync(dirname(dbPath), { recursive: true })
mkdirSync(storageDir, { recursive: true })

const repo = new NodeSqliteLcpRepository(dbPath)
const blobs = new LocalDiskBlobStorage(storageDir)

const app = createApiApp({
  repo,
  blobs,
  compconShareApiBase: process.env.COMPCON_API_URL,
  compconShareApiKey: process.env.COMPCON_API_KEY,
})

serve({ fetch: app.fetch, port }, info => {
  console.log(`[lancer-lite-api] Node + SQLite rodando em http://127.0.0.1:${info.port}`)
  console.log(`[lancer-lite-api] Banco SQLite: ${dbPath}`)
})
