import OBR from '@owlbear-rodeo/sdk'
import { CHANNEL_DICE_3D, LOCAL_IPC_CHANNEL } from '@lancer-lite/obr'
import type { DiceThemeId, DieVisualRole, SupportedDieSides } from './diceMeshes.ts'

export const DICE_3D_ROLL_DURATION_MS = 1050

export function delayDice3DChat(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, DICE_3D_ROLL_DURATION_MS))
}

export interface VisualDieSpec {
  sides: SupportedDieSides | 3
  value: number
  role?: DieVisualRole
}

export function buildD20VisualDice(
  res: { rawD20: number; netAccDiff: number; accDiffDice: number[] },
  role: DieVisualRole = 'd20'
): VisualDieSpec[] {
  const list: VisualDieSpec[] = [{ sides: 20, value: res.rawD20, role }]
  const modRole: DieVisualRole = res.netAccDiff >= 0 ? 'acc' : 'diff'
  for (const d of res.accDiffDice) {
    list.push({ sides: 6, value: d, role: modRole })
  }
  return list
}

export function buildDamageVisualDice(
  lines: Array<{ formula: string; rolls?: number[]; keptRolls?: number[]; type?: string }>,
  defaultRole: DieVisualRole = 'dmg'
): VisualDieSpec[] {
  const out: VisualDieSpec[] = []
  for (const line of lines) {
    const match = line.formula.match(/d(\d+)/i)
    const sidesRaw = match ? Number.parseInt(match[1], 10) : 6
    const sides = (
      sidesRaw === 3
        ? 6
        : sidesRaw === 4 || sidesRaw === 8 || sidesRaw === 10 || sidesRaw === 12 || sidesRaw === 20 || sidesRaw === 100
          ? sidesRaw
          : 6
    ) as VisualDieSpec['sides']
    const role: DieVisualRole = /heat|calor|burn|queim/i.test(line.type ?? '') ? 'heat' : defaultRole
    const vals = line.rolls && line.rolls.length > 0 ? line.rolls : (line.keptRolls ?? [])
    for (const v of vals) {
      out.push({ sides, value: v, role })
    }
  }
  return out
}

export function extractVisualDiceFromDetail(detail: string): VisualDieSpec[] {
  const dice: VisualDieSpec[] = []
  const d20Match = detail.match(/d20\((\d+)\)/i)
  if (d20Match) {
    dice.push({ sides: 20, value: Number.parseInt(d20Match[1], 10), role: 'd20' })
    const modMatch = detail.match(/([+-])\s*d6\[([0-9,\s]+)\]/i)
    if (modMatch) {
      const role: DieVisualRole = modMatch[1] === '-' ? 'diff' : 'acc'
      for (const n of modMatch[2].split(',')) {
        const val = Number.parseInt(n.trim(), 10)
        if (Number.isFinite(val)) dice.push({ sides: 6, value: val, role })
      }
    }
    return dice
  }

  const bracketMatch = detail.match(/^\[([0-9+]+)\].*?\(\d*d(\d+)/i)
  if (bracketMatch) {
    const rawSides = Number.parseInt(bracketMatch[2], 10)
    const sides = (
      rawSides === 3
        ? 6
        : rawSides === 4 || rawSides === 8 || rawSides === 10 || rawSides === 12 || rawSides === 20 || rawSides === 100
          ? rawSides
          : 6
    ) as VisualDieSpec['sides']
    for (const n of bracketMatch[1].split('+')) {
      const val = Number.parseInt(n.trim(), 10)
      if (Number.isFinite(val)) dice.push({ sides, value: val, role: 'dmg' })
    }
  }
  return dice
}

export interface Dice3DRollEvent {
  id: string
  actorName: string
  title: string
  total?: number
  isCrit?: boolean
  dice: VisualDieSpec[]
  timestamp: number
}

const STORAGE_KEY_DICE_3D = 'lancer_lite_dice3d_enabled'
const STORAGE_KEY_DICE_THEME = 'lancer_lite_dice3d_theme'
const STORAGE_KEY_DICE_PENDING = 'lancer_lite_dice3d_pending_roll'
const PENDING_ROLL_TTL_MS = 4500
const MAX_VISUAL_DICE = 12
const TAB_ID = `d3d_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

const rollListeners = new Set<(event: Dice3DRollEvent) => void>()
const prefListeners = new Set<(enabled: boolean) => void>()
const seenIds = new Set<string>()
let listenerStarted = false
let localChannel: BroadcastChannel | null = null

export function isDice3DEnabled(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DICE_3D)
    return raw === null ? true : raw === '1'
  } catch {
    return true
  }
}

export function setDice3DEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY_DICE_3D, enabled ? '1' : '0')
  } catch {
    // ignore storage quota / private mode
  }
  for (const cb of prefListeners) cb(enabled)
  startDice3DListener()
  if (localChannel) {
    try {
      localChannel.postMessage({ kind: 'dice3d_pref', senderTabId: TAB_ID, enabled })
    } catch {
      // ignore
    }
  }
}

export function subscribeDice3DPreference(cb: (enabled: boolean) => void): () => void {
  startDice3DListener()
  prefListeners.add(cb)
  return () => prefListeners.delete(cb)
}

export function savePendingDice3DRoll(event: Dice3DRollEvent): void {
  try {
    localStorage.setItem(STORAGE_KEY_DICE_PENDING, JSON.stringify(event))
  } catch {
    // ignore
  }
}

export function consumePendingDice3DRoll(): Dice3DRollEvent | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DICE_PENDING)
    if (!raw) return null
    localStorage.removeItem(STORAGE_KEY_DICE_PENDING)
    const parsed = JSON.parse(raw) as Dice3DRollEvent | null
    if (!parsed || !parsed.id || !Array.isArray(parsed.dice) || parsed.dice.length === 0) {
      return null
    }
    if (Date.now() - (parsed.timestamp || 0) > PENDING_ROLL_TTL_MS) {
      return null
    }
    if (seenIds.has(parsed.id)) return null
    seenIds.add(parsed.id)
    return parsed
  } catch {
    return null
  }
}

export function getDice3DTheme(): DiceThemeId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DICE_THEME)
    if (raw === 'gms' || raw === 'ha' || raw === 'horus' || raw === 'ipsn' || raw === 'ssc') {
      return raw
    }
  } catch {
    // ignore
  }
  return 'gms'
}

export function setDice3DTheme(theme: DiceThemeId): void {
  try {
    localStorage.setItem(STORAGE_KEY_DICE_THEME, theme)
  } catch {
    // ignore
  }
}

function deliverEvent(event: Dice3DRollEvent) {
  if (!event?.id || seenIds.has(event.id)) return
  seenIds.add(event.id)
  if (seenIds.size > 100) {
    const first = seenIds.values().next().value
    if (first) seenIds.delete(first)
  }
  if (!isDice3DEnabled()) return
  for (const cb of rollListeners) {
    cb(event)
  }
}

export function subscribeDice3DRolls(cb: (event: Dice3DRollEvent) => void): () => void {
  startDice3DListener()
  rollListeners.add(cb)
  return () => rollListeners.delete(cb)
}

export function startDice3DListener(): void {
  if (listenerStarted) return
  listenerStarted = true

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      localChannel = new BroadcastChannel(LOCAL_IPC_CHANNEL)
      localChannel.addEventListener('message', (ev) => {
        const data = ev.data as {
          kind?: string
          senderTabId?: string
          event?: Dice3DRollEvent
          enabled?: boolean
        } | null
        if (!data || data.senderTabId === TAB_ID) return
        if (data.kind === 'dice3d' && data.event) {
          deliverEvent(data.event)
        } else if (data.kind === 'dice3d_pref' && typeof data.enabled === 'boolean') {
          for (const cb of prefListeners) cb(data.enabled)
        }
      })
    } catch {
      localChannel = null
    }
  }

  if (OBR.isAvailable) {
    OBR.onReady(() => {
      OBR.broadcast.onMessage(CHANNEL_DICE_3D, (ev) => {
        const payload = ev.data as { senderTabId?: string; event?: Dice3DRollEvent } | null
        if (payload?.senderTabId !== TAB_ID && payload?.event) {
          deliverEvent(payload.event)
        }
      })
    })
  }
}

export async function emitDice3DRoll(input: {
  actorName: string
  title: string
  total?: number
  isCrit?: boolean
  dice: VisualDieSpec[]
}): Promise<void> {
  if (!input.dice.length) return
  const event: Dice3DRollEvent = {
    id: `roll3d_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    actorName: input.actorName,
    title: input.title,
    total: input.total,
    isCrit: input.isCrit,
    dice: input.dice.slice(0, MAX_VISUAL_DICE),
    timestamp: Date.now(),
  }

  savePendingDice3DRoll(event)
  deliverEvent(event)
  startDice3DListener()

  if (localChannel) {
    try {
      localChannel.postMessage({ kind: 'dice3d', senderTabId: TAB_ID, event })
    } catch {
      // ignore local IPC errors
    }
  }

  if (OBR.isAvailable) {
    try {
      await OBR.broadcast.sendMessage(CHANNEL_DICE_3D, { senderTabId: TAB_ID, event }, { destination: 'REMOTE' })
    } catch {
      // ignore broadcast errors outside active room
    }
  }
}
