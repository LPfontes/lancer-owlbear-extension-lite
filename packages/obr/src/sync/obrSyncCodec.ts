/**
 * Deadlock-free compression + chunking codec for Owlbear Rodeo Broadcast
 * (~16 kB message limit) and Scene Metadata (25 MB budget).
 */

export const MAX_BROADCAST_CHUNK_CHARS = 9000

export interface BroadcastChunkEnvelope {
  __chunked: true
  transferId: string
  index: number
  total: number
  compressed: boolean
  data: string
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

async function readStreamFully(readable: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = readable.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      total += value.byteLength
    }
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

/**
 * Compresses a UTF-8 string using gzip when CompressionStream is available.
 * IMPORTANT: Always starts reading `readable` BEFORE writing/closing `writable`
 * to prevent backpressure deadlocks on payloads >16-64 kB.
 */
export async function compressStringToBase64(text: string): Promise<{ compressed: boolean; payload: string }> {
  const raw = new TextEncoder().encode(text)
  const safeCopy = new Uint8Array(new ArrayBuffer(raw.byteLength))
  safeCopy.set(raw)

  if (typeof CompressionStream === 'undefined') {
    return { compressed: false, payload: uint8ToBase64(safeCopy) }
  }

  try {
    const cs = new CompressionStream('gzip')
    const readPromise = readStreamFully(cs.readable)
    const writer = cs.writable.getWriter()
    await writer.write(safeCopy)
    await writer.close()
    const gzBytes = await readPromise
    return { compressed: true, payload: uint8ToBase64(gzBytes) }
  } catch {
    return { compressed: false, payload: uint8ToBase64(safeCopy) }
  }
}

export async function decompressBase64ToString(payload: string, compressed: boolean): Promise<string> {
  const bytes = base64ToUint8(payload)
  const safeCopy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  safeCopy.set(bytes)

  if (!compressed || typeof DecompressionStream === 'undefined') {
    return new TextDecoder().decode(safeCopy)
  }

  const ds = new DecompressionStream('gzip')
  const readPromise = readStreamFully(ds.readable)
  const writer = ds.writable.getWriter()
  await writer.write(safeCopy)
  await writer.close()
  const rawBytes = await readPromise
  return new TextDecoder().decode(rawBytes)
}

export async function encodeBroadcastChunks(
  message: unknown,
  transferId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  chunkSize = MAX_BROADCAST_CHUNK_CHARS
): Promise<BroadcastChunkEnvelope[]> {
  const json = JSON.stringify(message)
  const { compressed, payload } = await compressStringToBase64(json)
  const total = Math.max(1, Math.ceil(payload.length / chunkSize))
  const chunks: BroadcastChunkEnvelope[] = []
  for (let i = 0; i < total; i++) {
    chunks.push({
      __chunked: true,
      transferId,
      index: i,
      total,
      compressed,
      data: payload.slice(i * chunkSize, (i + 1) * chunkSize),
    })
  }
  return chunks
}

export function isBroadcastChunkEnvelope(value: unknown): value is BroadcastChunkEnvelope {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    v.__chunked === true &&
    typeof v.transferId === 'string' &&
    typeof v.index === 'number' &&
    typeof v.total === 'number' &&
    typeof v.data === 'string'
  )
}

interface PendingTransfer {
  total: number
  compressed: boolean
  parts: (string | undefined)[]
  received: number
  createdAt: number
}

/**
 * Reassembles chunked OBR broadcast messages safely with TTL eviction.
 */
export class BroadcastChunkReassembler {
  private readonly pending = new Map<string, PendingTransfer>()
  private readonly ttlMs: number

  constructor(ttlMs = 15_000) {
    this.ttlMs = ttlMs
  }

  async ingest<T = unknown>(chunk: BroadcastChunkEnvelope): Promise<T | null> {
    this.evictStale()
    if (chunk.total <= 0 || chunk.index < 0 || chunk.index >= chunk.total) return null

    let entry = this.pending.get(chunk.transferId)
    if (!entry) {
      entry = {
        total: chunk.total,
        compressed: chunk.compressed,
        parts: new Array<string | undefined>(chunk.total),
        received: 0,
        createdAt: Date.now(),
      }
      this.pending.set(chunk.transferId, entry)
    }

    if (entry.parts[chunk.index] === undefined) {
      entry.parts[chunk.index] = chunk.data
      entry.received++
    }

    if (entry.received < entry.total) return null

    this.pending.delete(chunk.transferId)
    const joined = entry.parts.join('')
    const json = await decompressBase64ToString(joined, entry.compressed)
    return JSON.parse(json) as T
  }

  private evictStale(): void {
    const cutoff = Date.now() - this.ttlMs
    for (const [id, entry] of this.pending.entries()) {
      if (entry.createdAt < cutoff) this.pending.delete(id)
    }
  }
}

/**
 * Strips heavy non-combat fields (long base64 portraits, rich text journals, unused inactive mechs)
 * before transmitting a Pilot or NPC sheet over OBR broadcast or scene metadata.
 */
export function compactSheetForSync(sheet: Record<string, unknown>, type: 'pilot' | 'npc'): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(sheet)) as Record<string, unknown>

  const stripDataUrl = (obj: Record<string, unknown>, key: string) => {
    const val = obj[key]
    if (typeof val === 'string' && val.startsWith('data:') && val.length > 4000) {
      obj[key] = ''
    }
  }

  stripDataUrl(clone, 'portrait')
  stripDataUrl(clone, 'cloud_portrait')

  if (type === 'pilot') {
    delete clone.history
    delete clone.notes
    delete clone.text_appearance
    delete clone.quirk
    delete clone.combat_history

    const mechs = Array.isArray(clone.mechs) ? (clone.mechs as Record<string, unknown>[]) : []
    const activeId = typeof clone.state === 'object' && clone.state
      ? String((clone.state as Record<string, unknown>).active_mech_id ?? '')
      : ''

    // Keep only the active mech (or first mech) to drastically cut broadcast size
    if (mechs.length > 1) {
      const selected = mechs.find((m) => String(m.id ?? '') === activeId) ?? mechs[0]
      clone.mechs = selected ? [selected] : []
    }
    for (const m of (clone.mechs as Record<string, unknown>[]) ?? []) {
      stripDataUrl(m, 'portrait')
      stripDataUrl(m, 'cloud_portrait')
      delete m.notes
    }
  } else {
    delete clone.note
    delete clone.notes
    delete clone.campaign
  }

  return clone
}
