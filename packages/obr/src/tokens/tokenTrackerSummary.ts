import {
  TOKEN_TRACKER_SUMMARY_VERSION,
  type TokenTrackerConfig,
  type TokenTrackerSummary,
  type TokenTrackerValues,
} from './tokenTrackerTypes.ts'

const MAX_WRITER_LENGTH = 64
export const SUMMARY_WRITE_THROTTLE_MS = 1000
export const SUMMARY_OTHER_WRITER_GRACE_MS = 3000

function toFiniteInt(value: unknown, fallback = 0): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.trunc(n)
}

function clampNonNegative(value: unknown): number {
  return Math.max(0, toFiniteInt(value, 0))
}

function normalizeWriter(writer: unknown): string {
  if (typeof writer !== 'string') return 'unknown'
  const trimmed = writer.trim()
  if (!trimmed) return 'unknown'
  return trimmed.slice(0, MAX_WRITER_LENGTH)
}

export function valuesToSummary(
  values: TokenTrackerValues,
  writer: string,
  updatedAt: number
): TokenTrackerSummary {
  const meter = (id: keyof TokenTrackerValues): [number, number] => {
    const value = values[id]
    return [clampNonNegative(value?.current), clampNonNegative(value?.max)]
  }

  return {
    v: TOKEN_TRACKER_SUMMARY_VERSION,
    pv: meter('pv'),
    ov: clampNonNegative(values.overshield?.current),
    heat: meter('heat'),
    sp: meter('speed'),
    st: meter('structure'),
    ss: meter('stress'),
    w: normalizeWriter(writer),
    t: toFiniteInt(updatedAt, 0),
  }
}

export function summaryToValues(summary: TokenTrackerSummary): TokenTrackerValues {
  return {
    pv: { current: summary.pv[0], max: summary.pv[1] },
    overshield: { current: summary.ov, max: summary.ov },
    heat: { current: summary.heat[0], max: summary.heat[1] },
    speed: { current: summary.sp[0], max: summary.sp[1] },
    structure: { current: summary.st[0], max: summary.st[1] },
    stress: { current: summary.ss[0], max: summary.ss[1] },
  }
}

function readMeter(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null
  const current = Number(value[0])
  const max = Number(value[1])
  if (!Number.isFinite(current) || !Number.isFinite(max)) return null
  return [Math.max(0, Math.trunc(current)), Math.max(0, Math.trunc(max))]
}

export function sanitizeTokenTrackerSummary(value: unknown): TokenTrackerSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const raw = value as Record<string, unknown>
  if (raw.v !== TOKEN_TRACKER_SUMMARY_VERSION) return null

  const pv = readMeter(raw.pv)
  const heat = readMeter(raw.heat)
  const sp = readMeter(raw.sp)
  const st = readMeter(raw.st)
  const ss = readMeter(raw.ss)
  const ov = Number(raw.ov)
  if (!pv || !heat || !sp || !st || !ss || !Number.isFinite(ov)) return null

  return {
    v: TOKEN_TRACKER_SUMMARY_VERSION,
    pv,
    ov: Math.max(0, Math.trunc(ov)),
    heat,
    sp,
    st,
    ss,
    w: normalizeWriter(raw.w),
    t: toFiniteInt(raw.t, 0),
  }
}

export function summaryValueSignature(summary: TokenTrackerSummary | null): string {
  if (!summary) return ''
  return [summary.v, summary.pv, summary.ov, summary.heat, summary.sp, summary.st, summary.ss].join(
    '|'
  )
}

export function writerRank(writer: unknown): number {
  if (typeof writer !== 'string') return 0
  if (writer.includes('encounter')) return 2
  if (writer.includes('sheet') || writer.includes('token')) return 1
  return 0
}

export function summaryWriterId(
  role: 'GM' | 'PLAYER',
  source: 'encounter' | 'sheet',
  playerId = ''
): string {
  if (role === 'GM') return `gm/${source}`
  const short = playerId ? `-${playerId.slice(0, 8)}` : ''
  return `p${short}/${source}`
}

export interface SummaryWriterInput {
  role: 'GM' | 'PLAYER'
  ownSheetIds: string[]
  binding: { sheetType?: string; sheetId?: string; mechId?: string } | null | undefined
  config: TokenTrackerConfig
}

export function shouldWriteSummary(input: SummaryWriterInput): boolean {
  if (!input.config.enabled) return false
  const binding = input.binding
  if (!binding || !binding.sheetId) return false
  if (input.role === 'GM') return true

  const own = new Set(input.ownSheetIds.filter((id) => typeof id === 'string' && id !== ''))
  if (own.has(binding.sheetId)) return true
  if (binding.mechId && own.has(binding.mechId)) return true
  return false
}

export interface PublishSummaryOptions {
  throttleMs?: number
  otherWriterGraceMs?: number
}

export function shouldPublishSummary(
  prev: TokenTrackerSummary | null,
  next: TokenTrackerSummary,
  now: number,
  options: PublishSummaryOptions = {}
): boolean {
  const throttleMs = options.throttleMs ?? SUMMARY_WRITE_THROTTLE_MS
  const otherWriterGraceMs = options.otherWriterGraceMs ?? SUMMARY_OTHER_WRITER_GRACE_MS

  if (!prev) return true
  if (summaryValueSignature(prev) === summaryValueSignature(next)) return false

  const prevRank = writerRank(prev.w)
  const nextRank = writerRank(next.w)

  if (nextRank > prevRank) return true
  if (nextRank < prevRank) return false

  const elapsed = now - prev.t
  if (prev.w === next.w) return elapsed >= throttleMs
  return elapsed >= otherWriterGraceMs
}
