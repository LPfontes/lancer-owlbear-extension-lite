import { describe, expect, it } from 'vitest'
import { DEFAULT_TOKEN_TRACKER_CONFIG, DEFAULT_TOKEN_TRACKER_LOCAL_PREFS } from './tokenTrackerTypes.ts'
import { layoutTokenTrackers, roundedBarPoints } from './tokenTrackerLayout.ts'
import { sanitizeTokenTrackerConfig } from './tokenTrackerPolicy.ts'
import { evaluateTokenRender } from './tokenTrackerModel.ts'
import {
  sanitizeTokenTrackerSummary,
  shouldPublishSummary,
  summaryToValues,
  valuesToSummary,
} from './tokenTrackerSummary.ts'
import {
  addToWatchlist,
  isTokenTracked,
  pruneWatchlist,
  removeFromWatchlist,
} from './tokenTrackerWatchlist.ts'
import {
  burnStatusMarkerId,
  normalizeStatusId,
  setCoverInList,
  sortStatusMarkers,
  toggleStatusInList,
} from './statusIcons.ts'

describe('Ported Lancer-Owlbear-Extension Token Logic', () => {
  it('lays out Structure, PV + Overshield, Stress, Heat, and top-left Speed badge in exact order', () => {
    const layout = layoutTokenTrackers({
      bounds: { min: { x: 0, y: 0 }, max: { x: 150, y: 150 } },
      values: {
        structure: { current: 3, max: 4 },
        pv: { current: 12, max: 20 },
        overshield: { current: 5, max: 5 },
        stress: { current: 4, max: 4 },
        heat: { current: 3, max: 6 },
        speed: { current: 3, max: 5 },
      },
      config: DEFAULT_TOKEN_TRACKER_CONFIG,
    })

    expect(layout.rows).toEqual(['structure', 'pv', 'stress', 'heat'])
    expect(layout.corner).toEqual(['speed'])

    const osBubble = layout.commands.find((c) => c.key === 'overshield_bg')
    expect(osBubble?.kind).toBe('circle')

    const speedIcon = layout.commands.find((c) => c.key === 'speed_icon')
    expect(speedIcon?.kind).toBe('icon')

    const speedText = layout.commands.find((c) => c.key === 'speed_text')
    expect(speedText?.kind).toBe('text')
    if (speedText?.kind === 'text') {
      expect(speedText.text).toBe('3/5')
    }

    const barPts = roundedBarPoints(140, 20, 10, 0.5)
    expect(barPts.length).toBeGreaterThan(4)
  })

  it('hides overshield bubble when 0 unless showBlindagemWhenZero is enabled', () => {
    const layout = layoutTokenTrackers({
      bounds: { min: { x: 0, y: 0 }, max: { x: 150, y: 150 } },
      values: {
        pv: { current: 10, max: 10 },
        overshield: { current: 0, max: 0 },
      },
      config: DEFAULT_TOKEN_TRACKER_CONFIG,
    })

    expect(layout.commands.some((c) => c.slot === 'overshield')).toBe(false)
    expect(layout.skipped).toContainEqual({ slot: 'overshield', reason: 'hidden-when-zero' })
  })

  it('enforces room visibility policy: GM sees all, players blocked on enemies by default', () => {
    const cfg = sanitizeTokenTrackerConfig({})
    expect(
      evaluateTokenRender({
        role: 'PLAYER',
        side: 'enemy',
        isTracked: true,
        hasValues: true,
        config: cfg,
      })
    ).toEqual({ render: false, reason: 'side-blocked' })

    expect(
      evaluateTokenRender({
        role: 'PLAYER',
        side: 'ally',
        isTracked: true,
        hasValues: true,
        config: cfg,
      })
    ).toEqual({ render: true, reason: 'ok' })

    expect(
      evaluateTokenRender({
        role: 'GM',
        side: 'enemy',
        hiddenFromPlayers: true,
        isTracked: true,
        hasValues: true,
        config: cfg,
      })
    ).toEqual({ render: true, reason: 'ok' })
  })

  it('round-trips compact TokenTrackerSummary and protects encounter rank from sheet overwrite', () => {
    const encSummary = valuesToSummary(
      {
        pv: { current: 8, max: 16 },
        overshield: { current: 2, max: 2 },
        heat: { current: 4, max: 6 },
        speed: { current: 4, max: 4 },
        structure: { current: 3, max: 4 },
        stress: { current: 4, max: 4 },
      },
      'gm/encounter',
      1000
    )

    const sanitized = sanitizeTokenTrackerSummary(encSummary)
    expect(sanitized).not.toBeNull()
    expect(summaryToValues(sanitized!).pv).toEqual({ current: 8, max: 16 })

    const weakerSheetSummary = valuesToSummary(
      { pv: { current: 16, max: 16 } },
      'p-1234/sheet',
      99999
    )
    expect(shouldPublishSummary(sanitized, weakerSheetSummary, 99999)).toBe(false)
  })

  it('manages local watchlist add, mute, and prune cleanly', () => {
    let prefs = DEFAULT_TOKEN_TRACKER_LOCAL_PREFS
    expect(isTokenTracked({ tokenId: 't1', hasValues: true, prefs })).toBe(true)

    prefs = removeFromWatchlist(prefs, 't1')
    expect(isTokenTracked({ tokenId: 't1', hasValues: true, prefs })).toBe(false)

    prefs = addToWatchlist(prefs, 't1')
    expect(isTokenTracked({ tokenId: 't1', hasValues: false, prefs })).toBe(true)

    prefs = pruneWatchlist(prefs, ['t2'])
    expect(prefs.watchlist).toEqual([])
  })

  it('sorts status markers (cover first, mutually exclusive, burn & custom preserved)', () => {
    expect(normalizeStatusId('Trava de Mira')).toBe('lockon')
    expect(normalizeStatusId('Retalhado')).toBe('shredded')

    const markers = sortStatusMarkers([
      'Impaired',
      'Lock On',
      'custom:Marcado',
      'hardcover',
      burnStatusMarkerId(4),
    ])
    expect(markers).toEqual(['hardcover', 'impaired', 'lockon', 'burn:4', 'custom:Marcado'])

    const switched = setCoverInList(markers, 'softcover')
    expect(switched[0]).toBe('softcover')
    expect(switched.includes('hardcover')).toBe(false)

    const toggledOff = toggleStatusInList(switched, 'lockon')
    expect(toggledOff.includes('lockon')).toBe(false)

    const sorted = sortStatusMarkers(['custom:Alpha', 'softcover', 'hardcover', 'stunned'])
    expect(sorted).toEqual(['hardcover', 'stunned', 'custom:Alpha'])
  })
})
