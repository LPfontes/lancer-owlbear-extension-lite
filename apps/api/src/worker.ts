import { createApiApp } from './app.ts'
import {
  CloudflareD1LcpRepository,
  CloudflareR2BlobStorage,
  type D1DatabaseLike,
  type R2BucketLike,
} from './db/d1Adapter.ts'

export interface WorkerEnv {
  DB: D1DatabaseLike
  LCP_BUCKET?: R2BucketLike
  COMPCON_API_URL?: string
  COMPCON_API_KEY?: string
}

export default {
  fetch(request: Request, env: WorkerEnv, ctx: unknown) {
    const repo = new CloudflareD1LcpRepository(env.DB)
    const blobs = env.LCP_BUCKET ? new CloudflareR2BlobStorage(env.LCP_BUCKET) : undefined
    const app = createApiApp({
      repo,
      blobs,
      compconShareApiBase: env.COMPCON_API_URL,
      compconShareApiKey: env.COMPCON_API_KEY,
    })
    return app.fetch(request, env, ctx as never)
  },
}
