import {
  detectCompconKind,
  hydrateEncounterData,
  hydrateNpcSheet,
  hydratePilotSheet,
  unwrapCompconPayload,
  type SheetKind,
} from '@lancer-lite/engine'
import { LOCAL_IPC_CHANNEL } from '@lancer-lite/obr'
import { getApiBaseUrl, resolveLcpForSheet } from '../lcp/lcpClient.ts'
import {
  saveEncounter,
  saveNpc,
  savePilot,
  type StoredEncounterRecord,
  type StoredNpcRecord,
  type StoredPilotRecord,
} from '../storage/localDb.ts'

export interface ImportSummary {
  kind: SheetKind
  id: string
  name: string
  unresolvedLcpIds: string[]
  resolvedFromNetwork: number
  embeddedNpcCount?: number
}

const COMPCON_PUBLIC_API_BASE = 'https://api.compcon.app'
const COMPCON_PUBLIC_API_KEY = 'fcFvjjrnQy2hypelJQi4X9dRI55r5KuI4bC07Maf'
const COMPCON_PUBLIC_BUCKET_BASE = 'https://ds69h3g1zxwgy.cloudfront.net'

/**
 * Extracts a COMP/CON ShareCode from a raw code (`A1ZUAOE8SMKE`, `a1b2-c3d4`)
 * or full share URL (v3 `/link/pilot/CODE/full/` or v2 `/#/share/CODE`).
 */
export function extractShareCode(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''
  // Match COMP/CON v3 share links like https://compcon.app/link/pilot/A1ZUAOE8SMKE/full/
  const v3LinkMatch = trimmed.match(/link\/(?:pilot|npc|unit|encounter|mech)\/([A-Za-z0-9_-]{3,64})/i)
  if (v3LinkMatch) return v3LinkMatch[1]
  // Match legacy URLs like https://compcon.app/#/share/ABC123 or .../share/ABC123
  const urlMatch = trimmed.match(/share\/([A-Za-z0-9_-]{3,64})/i)
  if (urlMatch) return urlMatch[1]
  // Match query parameter ?code=ABC123
  const queryMatch = trimmed.match(/[?&]code=([A-Za-z0-9_-]{3,64})/i)
  if (queryMatch) return queryMatch[1]
  // Remove query/hash fragments
  return trimmed.replace(/^#/, '').split(/[?#/\s]/).filter(Boolean).pop() ?? ''
}

async function fetchCompconShareDirect(code: string): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-api-key': COMPCON_PUBLIC_API_KEY,
  }
  const variants = code === code.toUpperCase() ? [code] : [code, code.toUpperCase()]

  // 1. COMP/CON v3 public lookup (CORS-enabled)
  for (const candidate of variants) {
    try {
      const lookupUrl = `${COMPCON_PUBLIC_API_BASE}/v3/code?codes=${encodeURIComponent(JSON.stringify([candidate]))}&scope=items`
      const lookupResp = await fetch(lookupUrl, { headers })
      if (!lookupResp.ok) continue
      const entries = (await lookupResp.json()) as unknown
      const first = Array.isArray(entries) ? entries[0] : entries
      if (!first || typeof first !== 'object') continue
      const uri = typeof (first as Record<string, unknown>).uri === 'string'
        ? String((first as Record<string, unknown>).uri).replace(/^\/+/, '')
        : ''
      if (!uri || uri.includes('..') || /^[a-z]+:/i.test(uri)) continue
      const dataResp = await fetch(`${COMPCON_PUBLIC_BUCKET_BASE}/${uri}`, {
        headers: { Accept: 'application/json' },
      })
      if (dataResp.ok) {
        return await dataResp.json()
      }
    } catch {
      // tenta próxima variante / fallback v2
    }
  }

  // 2. COMP/CON v2 legacy lookup
  try {
    const v2Resp = await fetch(`${COMPCON_PUBLIC_API_BASE}/share?code=${encodeURIComponent(code)}`, { headers })
    if (v2Resp.ok) {
      const shareObj = (await v2Resp.json()) as Record<string, unknown>
      if (shareObj && typeof shareObj === 'object' && typeof shareObj.presigned === 'string') {
        const payloadResp = await fetch(shareObj.presigned, { headers: { Accept: 'application/json' } })
        if (payloadResp.ok) return await payloadResp.json()
      }
      return shareObj
    }
  } catch {
    // falha no fallback v2
  }

  throw new Error(`ShareCode "${code}" não encontrado no COMP/CON.`)
}

export async function fetchCompconShareCode(input: string): Promise<unknown> {
  const code = extractShareCode(input)
  if (!code || !/^[A-Za-z0-9_-]{3,64}$/.test(code)) {
    throw new Error('ShareCode inválido. Informe o código ou link completo do COMP/CON.')
  }

  // Tenta primeiro via proxy da API local/hospedada
  try {
    const baseUrl = await getApiBaseUrl()
    const resp = await fetch(`${baseUrl}/api/share/${encodeURIComponent(code)}`)
    const ct = resp.headers.get('content-type') || ''
    if (resp.ok && ct.includes('application/json')) {
      return await resp.json()
    }
  } catch {
    // API indisponível (ex.: dev:api não iniciado ou hospedagem estática) -> usa acesso público direto
  }

  return fetchCompconShareDirect(code)
}

export function notifyDbUpdated(kind: SheetKind, id: string): void {
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(LOCAL_IPC_CHANNEL)
    ch.postMessage({ scope: 'db_updated', kind, id, ts: Date.now() })
    ch.close()
  }
}

/**
 * Unified importer for COMP/CON Pilot, NPC (`unit | doodad | eidolon`), and Encounter JSON.
 * Supports both COMP/CON v2 and v3 (including `{ EXPORT_TYPE, data }` export wrappers).
 * Resolves required LCP items on demand, hydrates, and persists into IndexedDB.
 */
export async function importCompconJson(rawInput: unknown): Promise<ImportSummary> {
  const unwrapped = unwrapCompconPayload(rawInput)
  const kind = unwrapped ? detectCompconKind(unwrapped) : null
  if (!kind || !unwrapped) {
    throw new Error(
      'JSON não reconhecido. Envie uma ficha de Piloto, NPC ou Encontro exportada do COMP/CON.'
    )
  }

  const { catalog, unresolvedIds, resolvedFromNetwork } = await resolveLcpForSheet(unwrapped, kind)
  const raw = unwrapped
  const now = Date.now()

  if (kind === 'pilot') {
    const pilot = hydratePilotSheet(raw, catalog)
    const record: StoredPilotRecord = {
      id: pilot.id,
      name: pilot.name,
      callsign: pilot.callsign,
      level: pilot.level,
      mechName: pilot.mechName || 'Sem Mech',
      frameId: pilot.frameId || '',
      updatedAt: now,
      raw,
    }
    await savePilot(record)
    notifyDbUpdated('pilot', record.id)
    return {
      kind: 'pilot',
      id: record.id,
      name: `${record.callsign} (${record.name})`,
      unresolvedLcpIds: unresolvedIds,
      resolvedFromNetwork,
    }
  }

  if (kind === 'npc') {
    const npc = hydrateNpcSheet(raw, catalog)
    const record: StoredNpcRecord = {
      id: npc.id,
      name: npc.name,
      npcType: npc.npcType,
      classId: npc.classId,
      tier: npc.tier,
      updatedAt: now,
      raw,
    }
    await saveNpc(record)
    notifyDbUpdated('npc', record.id)
    return {
      kind: 'npc',
      id: record.id,
      name: record.name,
      unresolvedLcpIds: unresolvedIds,
      resolvedFromNetwork,
    }
  }

  // Encounter
  const enc = hydrateEncounterData(raw, catalog)
  let embeddedNpcCount = 0

  for (const npc of [...enc.npcs, ...enc.reinforcements]) {
    if (npc.rawSource && npc.classId) {
      await saveNpc({
        id: npc.id,
        name: npc.name,
        npcType: npc.npcType,
        classId: npc.classId,
        tier: npc.tier,
        updatedAt: now,
        raw: npc.rawSource,
      })
      embeddedNpcCount++
    }
  }

  const record: StoredEncounterRecord = {
    id: enc.id,
    name: enc.name,
    unitCount: enc.npcs.length + enc.reinforcements.length,
    updatedAt: now,
    raw,
  }
  await saveEncounter(record)
  notifyDbUpdated('encounter', record.id)

  return {
    kind: 'encounter',
    id: record.id,
    name: record.name,
    unresolvedLcpIds: unresolvedIds,
    resolvedFromNetwork,
    embeddedNpcCount,
  }
}
