import {
  LANCER_TOKEN_TRACKER_SLOTS,
  TOKEN_TRACKER_SLOT_ORDER,
  type TokenTrackerConfig,
  type TokenTrackerSlot,
  type TokenTrackerSlotId,
  type TokenTrackerValue,
  type TokenTrackerValues,
} from './tokenTrackerTypes.ts'

export interface TokenTrackerPoint {
  x: number
  y: number
}

export interface TokenTrackerBounds {
  min: TokenTrackerPoint
  max: TokenTrackerPoint
}

export const ROW_GAP = 4
export const ROW_KIND_GAP = 2
export const TRACKER_BAR_HEIGHT = 20
export const NUMBER_DIAMETER = 20
export const SQUARE_SIZE = 10
export const SQUARE_GAP = 4
export const SQUARES_ROW_HEIGHT = SQUARE_SIZE + 2
export const VALUE_FONT_SIZE = 12
export const PANEL_PADDING = 2
export const PANEL_GAP = 4
export const PANEL_BACKGROUND = '#000000'
export const BAR_BACKGROUND_OPACITY = 0.68
export const BAR_FILL_OPACITY = 0.9
export const BUBBLE_BACKGROUND_OPACITY = 0.68
export const SQUARE_FILL_OPACITY = 1
export const SQUARE_EMPTY_OPACITY = 0.14
export const OVERFLOW_FONT_SIZE = 10
export const OVERFLOW_RESERVE = 18
export const CORNER_BACKGROUND_OPACITY = 0.6
export const CORNER_PADDING = 2
export const VALUE_COLOR = '#FFFFFF'

interface DrawCommandBase {
  key: string
  slot: TokenTrackerSlotId
}

export interface RectCommand extends DrawCommandBase {
  kind: 'rect'
  x: number
  y: number
  width: number
  height: number
  radius: number
  fill: string
  opacity: number
  fillPortion: number
}

export interface CircleCommand extends DrawCommandBase {
  kind: 'circle'
  cx: number
  cy: number
  diameter: number
  fill: string
  opacity: number
}

export interface SquareCommand extends DrawCommandBase {
  kind: 'square'
  cx: number
  cy: number
  size: number
  fill: string
  opacity: number
  index: number
}

export interface TextCommand extends DrawCommandBase {
  kind: 'text'
  x: number
  y: number
  width: number
  height: number
  text: string
  fontSize: number
  color: string
  align: 'left' | 'center' | 'right'
  verticalAlign: 'top' | 'middle' | 'bottom'
}

export interface IconCommand extends DrawCommandBase {
  kind: 'icon'
  cx: number
  cy: number
  size: number
  icon: string
}

export type DrawCommand = RectCommand | CircleCommand | SquareCommand | TextCommand | IconCommand

export interface TokenTrackerLayoutInput {
  bounds: TokenTrackerBounds
  values: TokenTrackerValues
  config: TokenTrackerConfig
  above?: boolean
  verticalOffset?: number
  scale?: number
}

export type TokenTrackerSlotSkipReason =
  | 'disabled'
  | 'no-value'
  | 'no-max'
  | 'hidden-when-zero'
  | 'no-room'

export interface TokenTrackerLayoutResult {
  commands: DrawCommand[]
  rowCount: number
  rows: TokenTrackerSlotId[]
  corner: TokenTrackerSlotId[]
  skipped: Array<{ slot: TokenTrackerSlotId; reason: TokenTrackerSlotSkipReason }>
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(Math.max(value, min), max)
}

function meterText(value: TokenTrackerValue): string {
  if (value.max > 0) return `${value.current}/${value.max}`
  return `${value.current}`
}

function numberText(value: TokenTrackerValue): string {
  if (value.max > 0 && value.current !== value.max) return `${value.current}/${value.max}`
  return `${value.current}`
}

export function slotSkipReason(
  slot: TokenTrackerSlot,
  value: TokenTrackerValue | undefined,
  config: TokenTrackerConfig
): TokenTrackerSlotSkipReason | null {
  if (!value) return 'no-value'
  if (config.slots[slot.id] === false) return 'disabled'
  if (slot.kind === 'squares' && value.max <= 0) return 'no-max'
  if (slot.id === 'overshield' && !config.showBlindagemWhenZero && value.current === 0) {
    return 'hidden-when-zero'
  }
  return null
}

function isSlotVisible(
  slot: TokenTrackerSlot,
  value: TokenTrackerValue | undefined,
  config: TokenTrackerConfig
): boolean {
  return slotSkipReason(slot, value, config) === null
}

interface LayoutRow {
  slot: TokenTrackerSlot
  value: TokenTrackerValue
  paired?: { slot: TokenTrackerSlot; value: TokenTrackerValue }
}

function slotById(id: TokenTrackerSlotId): TokenTrackerSlot | undefined {
  return LANCER_TOKEN_TRACKER_SLOTS.find((slot) => slot.id === id)
}

function buildRows(values: TokenTrackerValues, config: TokenTrackerConfig): LayoutRow[] {
  const rows: LayoutRow[] = []

  for (const id of TOKEN_TRACKER_SLOT_ORDER) {
    const slot = slotById(id)
    if (!slot) continue
    if (slot.placement === 'top-left') continue
    const value = values[id]
    if (!isSlotVisible(slot, value, config)) continue

    if (slot.pairWith) {
      const host = rows.find((row) => row.slot.id === slot.pairWith)
      if (host) {
        host.paired = { slot, value: value as TokenTrackerValue }
        continue
      }
    }

    rows.push({ slot, value: value as TokenTrackerValue })
  }

  return rows
}

function buildCornerBadge(
  slot: TokenTrackerSlot,
  value: TokenTrackerValue,
  config: TokenTrackerConfig,
  origin: { x: number; y: number },
  tokenWidth: number
): DrawCommand[] {
  if (!isSlotVisible(slot, value, config)) return []

  const commands: DrawCommand[] = []
  const iconSize = clamp(tokenWidth * 0.18, 12, 20)
  const textWidth = Math.max(iconSize * 1.6, 18)
  const badgeHeight = iconSize + 4
  const badgeWidth = iconSize + 8 + textWidth

  commands.push({
    kind: 'rect',
    key: `${slot.id}_badge`,
    slot: slot.id,
    x: origin.x,
    y: origin.y,
    width: badgeWidth,
    height: badgeHeight,
    radius: badgeHeight / 2,
    fill: slot.color,
    opacity: CORNER_BACKGROUND_OPACITY,
    fillPortion: 1,
  })

  const centerY = origin.y + badgeHeight / 2
  if (slot.icon) {
    commands.push({
      kind: 'icon',
      key: `${slot.id}_icon`,
      slot: slot.id,
      cx: origin.x + 2 + iconSize / 2,
      cy: centerY,
      size: iconSize,
      icon: slot.icon,
    })
  }

  commands.push({
    kind: 'text',
    key: `${slot.id}_text`,
    slot: slot.id,
    x: origin.x + iconSize + 6,
    y: origin.y,
    width: textWidth,
    height: badgeHeight,
    text: numberText(value),
    fontSize: Math.max(9, iconSize - 6),
    color: VALUE_COLOR,
    align: 'center',
    verticalAlign: 'middle',
  })

  return commands
}

export function resolveSquares(
  value: TokenTrackerValue,
  config: TokenTrackerConfig
): { count: number; filled: number; overflow: number } {
  const count = clamp(Math.trunc(value.max), 0, config.maxSquares)
  const lost = Math.max(0, value.max - value.current)
  const marked = config.invertSquares ? lost : value.current
  return {
    count,
    filled: clamp(Math.trunc(marked), 0, count),
    overflow: Math.max(0, Math.trunc(value.max) - count),
  }
}

function rowHeightFor(row: LayoutRow): number {
  if (row.slot.kind === 'bar') return TRACKER_BAR_HEIGHT
  if (row.slot.kind === 'squares') return SQUARES_ROW_HEIGHT
  return NUMBER_DIAMETER
}

function rowGapAfter(previous: LayoutRow, next: LayoutRow | undefined): number {
  if (!next) return 0
  return previous.slot.kind !== next.slot.kind ? ROW_GAP + ROW_KIND_GAP : ROW_GAP
}

export function layoutTokenTrackers(input: TokenTrackerLayoutInput): TokenTrackerLayoutResult {
  const rows = buildRows(input.values, input.config)

  const cornerSlots = TOKEN_TRACKER_SLOT_ORDER.map(slotById).filter(
    (slot): slot is TokenTrackerSlot =>
      !!slot &&
      slot.placement === 'top-left' &&
      isSlotVisible(slot, input.values[slot.id], input.config)
  )

  const skipped: Array<{ slot: TokenTrackerSlotId; reason: TokenTrackerSlotSkipReason }> = []
  const drawnRows = new Set(rows.map((row) => row.slot.id))
  for (const row of rows) {
    if (row.paired) drawnRows.add(row.paired.slot.id)
  }
  const drawnCorner = new Set(cornerSlots.map((slot) => slot.id))
  for (const id of TOKEN_TRACKER_SLOT_ORDER) {
    if (drawnRows.has(id) || drawnCorner.has(id)) continue
    const slot = slotById(id)
    if (!slot) continue
    const reason = slotSkipReason(slot, input.values[id], input.config)
    skipped.push({ slot: id, reason: reason ?? 'no-room' })
  }

  const result = (commands: DrawCommand[]): TokenTrackerLayoutResult => ({
    commands,
    rowCount: rows.length,
    rows: rows.map((row) => row.slot.id),
    corner: cornerSlots.map((slot) => slot.id),
    skipped,
  })

  if (rows.length === 0 && cornerSlots.length === 0) return result([])

  const scale = Number.isFinite(input.scale) && input.scale && input.scale > 0 ? input.scale : 1
  const minX = Math.min(input.bounds.min.x, input.bounds.max.x)
  const maxX = Math.max(input.bounds.min.x, input.bounds.max.x)
  const minY = Math.min(input.bounds.min.y, input.bounds.max.y)
  const maxY = Math.max(input.bounds.min.y, input.bounds.max.y)

  const tokenWidth = (maxX - minX) * scale
  const left = minX
  const verticalOffset = input.verticalOffset ?? 0
  const panelGap = Number.isFinite(input.config.panelGap) ? input.config.panelGap : PANEL_GAP

  const commands: DrawCommand[] = []

  for (const slot of cornerSlots) {
    commands.push(
      ...buildCornerBadge(
        slot,
        input.values[slot.id] as TokenTrackerValue,
        input.config,
        { x: minX + CORNER_PADDING, y: minY + CORNER_PADDING },
        tokenWidth
      )
    )
  }

  if (rows.length === 0) return result(commands)

  const contentWidth = Math.max(8, tokenWidth - PANEL_PADDING * 2)
  const heights = rows.map(rowHeightFor)
  const gaps = rows.map((row, index) => rowGapAfter(row, rows[index + 1]))
  const totalHeight =
    heights.reduce((sum, h) => sum + h, 0) + gaps.reduce((sum, g) => sum + g, 0)

  let cursorY = input.above
    ? minY - panelGap - totalHeight - verticalOffset
    : maxY + panelGap + verticalOffset

  rows.forEach((row, rowIndex) => {
    const rowHeight = heights[rowIndex]
    const centerY = cursorY + rowHeight / 2
    const widgetX = left + PANEL_PADDING
    const widgetWidth = contentWidth

    if (row.slot.kind === 'bar') {
      let bubbleDiameter = 0
      if (row.paired) {
        bubbleDiameter = clamp(widgetWidth * 0.28, 14, NUMBER_DIAMETER)
      }
      const barWidth = Math.max(8, widgetWidth - (bubbleDiameter > 0 ? bubbleDiameter + 2 : 0))
      const fillPortion =
        row.value.max > 0
          ? clamp(row.value.current / row.value.max, 0, 1)
          : row.value.current > 0
            ? 1
            : 0

      commands.push({
        kind: 'rect',
        key: `${row.slot.id}_bg`,
        slot: row.slot.id,
        x: widgetX,
        y: cursorY,
        width: barWidth,
        height: TRACKER_BAR_HEIGHT,
        radius: TRACKER_BAR_HEIGHT / 2,
        fill: PANEL_BACKGROUND,
        opacity: BAR_BACKGROUND_OPACITY,
        fillPortion: 1,
      })

      if (fillPortion > 0) {
        commands.push({
          kind: 'rect',
          key: `${row.slot.id}_fill`,
          slot: row.slot.id,
          x: widgetX,
          y: cursorY,
          width: barWidth,
          height: TRACKER_BAR_HEIGHT,
          radius: TRACKER_BAR_HEIGHT / 2,
          fill: row.slot.color,
          opacity: BAR_FILL_OPACITY,
          fillPortion,
        })
      }

      commands.push({
        kind: 'text',
        key: `${row.slot.id}_text`,
        slot: row.slot.id,
        x: widgetX,
        y: cursorY,
        width: barWidth,
        height: TRACKER_BAR_HEIGHT,
        text: meterText(row.value),
        fontSize: VALUE_FONT_SIZE,
        color: VALUE_COLOR,
        align: 'center',
        verticalAlign: 'middle',
      })

      if (row.paired) {
        const cx = widgetX + barWidth + 2 + bubbleDiameter / 2
        commands.push({
          kind: 'circle',
          key: `${row.paired.slot.id}_bg`,
          slot: row.paired.slot.id,
          cx,
          cy: centerY,
          diameter: bubbleDiameter,
          fill: row.paired.slot.color,
          opacity: BUBBLE_BACKGROUND_OPACITY,
        })
        commands.push({
          kind: 'text',
          key: `${row.paired.slot.id}_text`,
          slot: row.paired.slot.id,
          x: cx - bubbleDiameter / 2,
          y: centerY - bubbleDiameter / 2,
          width: bubbleDiameter,
          height: bubbleDiameter,
          text: numberText(row.paired.value),
          fontSize: bubbleDiameter <= 15 ? 9 : 11,
          color: VALUE_COLOR,
          align: 'center',
          verticalAlign: 'middle',
        })
      }
    } else if (row.slot.kind === 'number') {
      const diameter = clamp(widgetWidth * 0.5, 16, NUMBER_DIAMETER)
      const cx = widgetX + diameter / 2
      commands.push({
        kind: 'circle',
        key: `${row.slot.id}_bg`,
        slot: row.slot.id,
        cx,
        cy: centerY,
        diameter,
        fill: row.slot.color,
        opacity: BUBBLE_BACKGROUND_OPACITY,
      })
      commands.push({
        kind: 'text',
        key: `${row.slot.id}_text`,
        slot: row.slot.id,
        x: cx - diameter / 2,
        y: centerY - diameter / 2,
        width: diameter,
        height: diameter,
        text: numberText(row.value),
        fontSize: diameter <= 17 ? 9 : 11,
        color: VALUE_COLOR,
        align: 'center',
        verticalAlign: 'middle',
      })
    } else {
      const { count, filled, overflow } = resolveSquares(row.value, input.config)
      const overflowText = overflow > 0 ? `+${overflow}` : ''
      const availableWidth = Math.max(8, widgetWidth - (overflowText ? OVERFLOW_RESERVE : 0))
      const squareSize = clamp(
        Math.min(SQUARE_SIZE, (availableWidth - SQUARE_GAP * (count - 1)) / Math.max(1, count)),
        6,
        SQUARE_SIZE
      )

      for (let i = 0; i < count; i++) {
        commands.push({
          kind: 'square',
          key: `${row.slot.id}_sq_${i}`,
          slot: row.slot.id,
          cx: widgetX + squareSize / 2 + i * (squareSize + SQUARE_GAP),
          cy: centerY,
          size: squareSize,
          fill: row.slot.color,
          opacity: i < filled ? SQUARE_FILL_OPACITY : SQUARE_EMPTY_OPACITY,
          index: i,
        })
      }

      const overflowX = widgetX + count * (squareSize + SQUARE_GAP)
      const overflowWidth = widgetWidth - count * (squareSize + SQUARE_GAP)
      if (overflowText && overflowWidth > 6) {
        commands.push({
          kind: 'text',
          key: `${row.slot.id}_overflow`,
          slot: row.slot.id,
          x: overflowX,
          y: cursorY,
          width: overflowWidth,
          height: rowHeight,
          text: overflowText,
          fontSize: OVERFLOW_FONT_SIZE,
          color: VALUE_COLOR,
          align: 'left',
          verticalAlign: 'middle',
        })
      }
    }

    cursorY += rowHeight + (gaps[rowIndex] ?? 0)
  })

  return result(commands)
}

function arcPoints(
  cx: number,
  cy: number,
  radius: number,
  startDegrees: number,
  endDegrees: number,
  segments: number
): TokenTrackerPoint[] {
  const points: TokenTrackerPoint[] = []
  for (let i = 0; i <= segments; i++) {
    const angle = ((startDegrees + ((endDegrees - startDegrees) * i) / segments) * Math.PI) / 180
    points.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) })
  }
  return points
}

function fullOutline(
  width: number,
  height: number,
  radius: number,
  segments = 6
): TokenTrackerPoint[] {
  if (width <= 0 || height <= 0) return []
  const r = clamp(radius, 0, Math.min(width / 2, height / 2))
  if (r === 0) {
    return [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ]
  }

  return [
    { x: r, y: 0 },
    { x: width - r, y: 0 },
    ...arcPoints(width - r, r, r, 270, 360, segments).slice(1),
    { x: width, y: height - r },
    ...arcPoints(width - r, height - r, r, 0, 90, segments).slice(1),
    { x: r, y: height },
    ...arcPoints(r, height - r, r, 90, 180, segments).slice(1),
    { x: 0, y: r },
    ...arcPoints(r, r, r, 180, 270, segments).slice(1, -1),
  ]
}

function leftBarOutline(
  width: number,
  height: number,
  radius: number,
  segments = 6
): TokenTrackerPoint[] {
  const r = clamp(radius, 0, Math.min(width / 2, height / 2))
  if (r === 0) {
    return [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ]
  }

  return [
    { x: r, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: r, y: height },
    ...arcPoints(r, height - r, r, 90, 180, segments).slice(1),
    { x: 0, y: r },
    ...arcPoints(r, r, r, 180, 270, segments).slice(1, -1),
  ]
}

export function roundedBarPoints(
  width: number,
  height: number,
  radius: number,
  fillPortion = 1
): TokenTrackerPoint[] {
  const w = Math.max(0, width)
  const h = Math.max(0, height)
  if (w <= 0 || h <= 0) return []
  if (fillPortion <= 0) return []
  if (fillPortion >= 1) return fullOutline(w, h, radius)

  const r = clamp(radius, 0, Math.min(w / 2, h / 2))
  const fillWidth = w * clamp(fillPortion, 0, 1)
  if (fillWidth <= r * 2) return fullOutline(fillWidth, h, Math.min(r, fillWidth / 2))
  return leftBarOutline(fillWidth, h, r)
}
