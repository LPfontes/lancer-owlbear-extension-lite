import OBR from '@owlbear-rodeo/sdk'
import { CHANNEL_SHEET_REQUEST } from '../constants.ts'
import {
  BroadcastChunkReassembler,
  compactSheetForSync,
  encodeBroadcastChunks,
  isBroadcastChunkEnvelope,
} from './obrSyncCodec.ts'

export interface SheetRequestPayload {
  kind: 'SHEET_REQUEST'
  requestId: string
  sheetId: string
  sheetType: 'pilot' | 'npc'
  requesterId: string
}

export interface SheetResponsePayload {
  kind: 'SHEET_RESPONSE'
  requestId: string
  sheetId: string
  sheetType: 'pilot' | 'npc'
  data: Record<string, unknown>
}

export type SheetLookupFn = (
  sheetId: string,
  sheetType: 'pilot' | 'npc'
) => Promise<Record<string, unknown> | null>

/**
 * Owlbear Broadcast channel `com.compcon.activemode.sheet_request`:
 * Allows the GM to request a player's sheet on demand when linking a token
 * to the Combat Tracker, and allows `background.html` to answer from IndexedDB
 * without ever loading the main sheet UI.
 */
export class SheetRequestChannel {
  private reassembler = new BroadcastChunkReassembler()
  private pending = new Map<
    string,
    {
      resolve: (data: Record<string, unknown> | null) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  private unsub?: () => void
  private started = false
  private lookup?: SheetLookupFn

  start(lookup?: SheetLookupFn): void {
    this.lookup = lookup
    if (this.started) return
    this.started = true

    if (!OBR.isAvailable) return

    OBR.onReady(() => {
      this.unsub = OBR.broadcast.onMessage(CHANNEL_SHEET_REQUEST, async (event) => {
        const raw = event.data
        let payload: SheetRequestPayload | SheetResponsePayload | null = null

        if (isBroadcastChunkEnvelope(raw)) {
          payload = await this.reassembler.ingest<SheetRequestPayload | SheetResponsePayload>(raw)
        } else if (raw && typeof raw === 'object' && 'kind' in raw) {
          payload = raw as SheetRequestPayload | SheetResponsePayload
        }

        if (!payload) return

        if (payload.kind === 'SHEET_REQUEST' && this.lookup) {
          const found = await this.lookup(payload.sheetId, payload.sheetType)
          if (!found) return

          const response: SheetResponsePayload = {
            kind: 'SHEET_RESPONSE',
            requestId: payload.requestId,
            sheetId: payload.sheetId,
            sheetType: payload.sheetType,
            data: compactSheetForSync(found, payload.sheetType),
          }

          const chunks = await encodeBroadcastChunks(response, `sres_${payload.requestId}`)
          for (const chunk of chunks) {
            await OBR.broadcast.sendMessage(CHANNEL_SHEET_REQUEST, chunk, { destination: 'REMOTE' })
          }
          return
        }

        if (payload.kind === 'SHEET_RESPONSE') {
          const waiter = this.pending.get(payload.requestId)
          if (waiter) {
            clearTimeout(waiter.timer)
            this.pending.delete(payload.requestId)
            waiter.resolve(payload.data)
          }
        }
      })
    })
  }

  stop(): void {
    this.unsub?.()
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer)
      waiter.resolve(null)
    }
    this.pending.clear()
    this.started = false
  }

  async requestSheet(
    sheetId: string,
    sheetType: 'pilot' | 'npc',
    timeoutMs = 7500
  ): Promise<Record<string, unknown> | null> {
    if (!OBR.isAvailable) return null

    const requestId = `sreq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    let requesterId = 'gm'
    try {
      requesterId = OBR.player.id || 'gm'
    } catch {
      // ignore
    }

    const req: SheetRequestPayload = {
      kind: 'SHEET_REQUEST',
      requestId,
      sheetId,
      sheetType,
      requesterId,
    }

    return new Promise<Record<string, unknown> | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId)
        resolve(null)
      }, timeoutMs)

      this.pending.set(requestId, { resolve, timer })

      OBR.broadcast
        .sendMessage(CHANNEL_SHEET_REQUEST, req, { destination: 'REMOTE' })
        .catch(() => {
          clearTimeout(timer)
          this.pending.delete(requestId)
          resolve(null)
        })
    })
  }
}
