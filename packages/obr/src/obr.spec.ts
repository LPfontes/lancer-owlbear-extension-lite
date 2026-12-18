import { describe, expect, it } from 'vitest'
import {
  BroadcastChunkReassembler,
  compactSheetForSync,
  encodeBroadcastChunks,
} from './sync/obrSyncCodec.ts'
import { parseChatCommand } from './sync/chatCommands.ts'
import {
  clampSheetPosition,
  computeActionPopoverSize,
  computeSheetWindowGeometry,
} from './window/obrLayout.ts'

describe('@lancer-lite/obr', () => {
  it('round-trips a >150 kB payload through deadlock-free gzip chunking', async () => {
    const largePayload = {
      kind: 'sheet_upsert',
      sheetId: 'p-big',
      // High entropy + repetition to simulate a large serialized sheet
      entries: Array.from({ length: 1200 }, (_, i) => ({
        idx: i,
        id: `mw_item_${i}`,
        notes: `Tactical entry #${i} - ${(i * 2654435761).toString(36)}`,
      })),
    }

    const chunks = await encodeBroadcastChunks(largePayload, 'tr_large', 4000)
    expect(chunks.length).toBeGreaterThan(1)

    const reassembler = new BroadcastChunkReassembler()
    let assembled: typeof largePayload | null = null
    // Deliver out of order to ensure index reassembly works
    for (const chunk of [...chunks].reverse()) {
      assembled = await reassembler.ingest<typeof largePayload>(chunk)
    }

    expect(assembled).not.toBeNull()
    expect(assembled?.sheetId).toBe('p-big')
    expect(assembled?.entries.length).toBe(1200)
    expect(assembled?.entries[1199].id).toBe('mw_item_1199')
  })

  it('compacts pilot sheet by stripping large data URLs and inactive mechs', () => {
    const bigDataUrl = 'data:image/png;base64,' + 'A'.repeat(10_000)
    const pilot = {
      id: 'p1',
      portrait: bigDataUrl,
      history: 'very long text',
      state: { active_mech_id: 'm2' },
      mechs: [
        { id: 'm1', name: 'Inactive', portrait: bigDataUrl },
        { id: 'm2', name: 'Active', portrait: bigDataUrl },
      ],
    }

    const compacted = compactSheetForSync(pilot, 'pilot')
    expect(compacted.portrait).toBe('')
    expect(compacted.history).toBeUndefined()
    expect((compacted.mechs as { id: string }[]).length).toBe(1)
    expect((compacted.mechs as { id: string }[])[0].id).toBe('m2')
  })

  it('parses /r, /w gm, and /clear chat commands', () => {
    expect(parseChatCommand('/clear')).toEqual({ kind: 'clear' })
    expect(parseChatCommand('/w gm segredo tático')).toEqual({
      kind: 'whisper_gm',
      text: 'segredo tático',
    })

    const d20 = parseChatCommand('/r 1d20+2 +1acc Teste de Casco')
    expect(d20.kind).toBe('roll')
    if (d20.kind === 'roll') {
      expect(d20.message.title).toBe('Teste de Casco')
      expect(typeof d20.message.rollTotal).toBe('number')
    }

    const dmg = parseChatCommand('/r 2d6+3')
    expect(dmg.kind).toBe('roll')
    if (dmg.kind === 'roll') {
      expect(dmg.message.rollTotal).toBeGreaterThanOrEqual(5)
      expect(dmg.message.rollTotal).toBeLessThanOrEqual(15)
    }
  })

  it('computes mobile-safe geometry respecting right toolbar (64px) and bottom dock (68px)', () => {
    const mobileVp = { width: 390, height: 844 }
    const sheetGeom = computeSheetWindowGeometry(mobileVp)
    expect(sheetGeom.isMobile).toBe(true)
    expect(sheetGeom.left).toBe(8)
    expect(sheetGeom.top).toBe(56)
    expect(sheetGeom.left + sheetGeom.width).toBeLessThanOrEqual(mobileVp.width - 64)
    expect(sheetGeom.top + sheetGeom.height).toBeLessThanOrEqual(mobileVp.height - 68)

    const actionSize = computeActionPopoverSize(mobileVp)
    expect(actionSize.width).toBeLessThanOrEqual(mobileVp.width - 74)
    expect(actionSize.height).toBeLessThanOrEqual(mobileVp.height - 140)

    const clamped = clampSheetPosition(
      { left: 5000, top: 5000 },
      { width: 800, height: 600 },
      { width: 1280, height: 800 }
    )
    expect(clamped.left).toBe(1280 - 72 - 800)
    expect(clamped.top).toBe(800 - 20 - 600)
  })
})
