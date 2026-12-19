import OBR from '@owlbear-rodeo/sdk'
import {
  DICE_3D_POPOVER_ID,
  DRAG_OVERLAY_POPOVER_ID,
  LOCAL_IPC_CHANNEL,
  MODAL_ID,
  SHEET_POPOVER_ID,
  STORAGE_KEY_ACTIVE_ROUTE,
  STORAGE_KEY_WINDOW_HIDDEN,
  STORAGE_KEY_WINDOW_MINIMIZED,
  STORAGE_KEY_WINDOW_POS,
} from '../constants.ts'
import {
  computeActionPopoverSize,
  computeMinimizedBarGeometry,
  computeSheetWindowGeometry,
  type ViewportSize,
} from './obrLayout.ts'

export type SheetNavigationTarget =
  | { view: 'hub' }
  | { view: 'pilot'; sheetId: string; readOnly?: boolean }
  | { view: 'npc'; sheetId: string; readOnly?: boolean }
  | { view: 'tracker' }
  | { view: 'chat' }
  | { view: 'import' }
  | { view: 'lcps' }
  | { view: 'status'; tokenId: string; tokenIds?: string[] }
  | { view: 'bind'; tokenId: string }
  | { view: 'settings' }

export type ModalViewType = 'import' | 'lcps' | 'status' | 'bind' | 'settings'

export interface ModalOpenOptions {
  view: ModalViewType
  tokenId?: string
  tokenIds?: string[]
  sheetId?: string
  width?: number
  height?: number
}

function readViewport(): ViewportSize {
  if (typeof window === 'undefined') return { width: 1280, height: 800 }
  return {
    width: Math.max(320, window.innerWidth || 1280),
    height: Math.max(320, window.innerHeight || 800),
  }
}

function waitForObrReady(timeoutMs = 2500): Promise<boolean> {
  if (!OBR.isAvailable) return Promise.resolve(false)
  if (OBR.isReady) return Promise.resolve(true)
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(OBR.isReady)
      }
    }, timeoutMs)
    OBR.onReady(() => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve(true)
      }
    })
  })
}

export async function getObrViewport(): Promise<ViewportSize> {
  if (!(await waitForObrReady())) return readViewport()
  try {
    const [width, height] = await Promise.all([
      OBR.viewport.getWidth(),
      OBR.viewport.getHeight(),
    ])
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 240 || height < 240) {
      return readViewport()
    }
    return {
      width: Math.round(width),
      height: Math.round(height),
    }
  } catch {
    return readViewport()
  }
}

async function getVerifiedObrViewport(): Promise<ViewportSize | null> {
  if (!(await waitForObrReady())) return null
  try {
    const [width, height] = await Promise.all([
      OBR.viewport.getWidth(),
      OBR.viewport.getHeight(),
    ])
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 240 || height < 240) {
      return null
    }
    return {
      width: Math.round(width),
      height: Math.round(height),
    }
  } catch {
    return null
  }
}

export function loadSavedSheetPosition(): { left: number; top: number } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_WINDOW_POS)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { left?: unknown; top?: unknown }
    if (typeof parsed.left === 'number' && typeof parsed.top === 'number') {
      return { left: parsed.left, top: parsed.top }
    }
  } catch {
    // ignore
  }
  return null
}

export function saveSheetPosition(pos: { left: number; top: number }): void {
  try {
    localStorage.setItem(STORAGE_KEY_WINDOW_POS, JSON.stringify(pos))
  } catch {
    // ignore
  }
}

export function isSheetMinimizedFlag(): boolean {
  try {
    return sessionStorage.getItem(STORAGE_KEY_WINDOW_MINIMIZED) === '1'
  } catch {
    return false
  }
}

export function setSheetMinimizedFlag(minimized: boolean): void {
  try {
    sessionStorage.setItem(STORAGE_KEY_WINDOW_MINIMIZED, minimized ? '1' : '0')
  } catch {
    // ignore
  }
}

export function saveStoredSheetRoute(target: SheetNavigationTarget): void {
  try {
    localStorage.setItem(STORAGE_KEY_ACTIVE_ROUTE, JSON.stringify(target))
  } catch {
    // ignore
  }
}

export function broadcastSheetRoute(target: SheetNavigationTarget): void {
  saveStoredSheetRoute(target)
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(LOCAL_IPC_CHANNEL)
    ch.postMessage({ scope: 'sheet_nav', target })
    ch.close()
  }
}

export function readStoredSheetRoute(): SheetNavigationTarget | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ACTIVE_ROUTE)
    if (!raw) return null
    return JSON.parse(raw) as SheetNavigationTarget
  } catch {
    return null
  }
}

/**
 * Prevents the dark blank iframe bug: if the iframe viewport actually has
 * visible dimensions (>= 40x40), immediately remove `sheet-window-hidden`.
 */
export function ensureVisibleIframeSelfRecovery(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}

  const check = () => {
    if (window.innerWidth >= 40 && window.innerHeight >= 40) {
      document.documentElement.classList.remove('sheet-window-hidden')
    }
  }

  check()
  window.addEventListener('resize', check)
  return () => window.removeEventListener('resize', check)
}

/**
 * Opens or focuses the single unified Action iframe (`action.html`)
 * and navigates it to `target` without spawning secondary popovers.
 */
export async function openOrShowSheetWindow(
  target?: SheetNavigationTarget,
  _options?: { forceReopen?: boolean; customPos?: { left: number; top: number } }
): Promise<void> {
  if (target) broadcastSheetRoute(target)

  if (!(await waitForObrReady())) return

  await applyResponsiveActionSize()
  try {
    await OBR.action.open()
  } catch {
    // ignore
  }
}

export async function minimizeSheetWindow(): Promise<void> {
  setSheetMinimizedFlag(true)
  if (!OBR.isAvailable) return
  const vp = await getObrViewport()
  const bar = computeMinimizedBarGeometry(vp)
  try {
    await OBR.popover.setWidth(SHEET_POPOVER_ID, bar.width)
    await OBR.popover.setHeight(SHEET_POPOVER_ID, bar.height)
  } catch {
    // ignore
  }
}

export async function restoreSheetWindow(): Promise<void> {
  setSheetMinimizedFlag(false)
  if (!OBR.isAvailable) return
  const vp = await getObrViewport()
  const geom = computeSheetWindowGeometry(vp, loadSavedSheetPosition())
  try {
    await OBR.popover.setWidth(SHEET_POPOVER_ID, geom.width)
    await OBR.popover.setHeight(SHEET_POPOVER_ID, geom.height)
  } catch {
    await openOrShowSheetWindow()
  }
}

export async function hideSheetWindow(): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY_WINDOW_HIDDEN, '1')
  } catch {
    // ignore
  }
  if (!OBR.isAvailable) return
  try {
    await OBR.popover.close(SHEET_POPOVER_ID)
  } catch {
    // ignore
  }
}

export async function openAppModal(options: ModalOpenOptions): Promise<void> {
  const target: SheetNavigationTarget =
    options.view === 'status'
      ? {
          view: 'status',
          tokenId: options.tokenId ?? options.tokenIds?.[0] ?? '',
          tokenIds: options.tokenIds,
        }
      : options.view === 'bind'
        ? { view: 'bind', tokenId: options.tokenId ?? '' }
        : { view: options.view }
  await openOrShowSheetWindow(target)
}

export async function closeAppModal(): Promise<void> {
  broadcastSheetRoute({ view: 'hub' })
  if (!(await waitForObrReady())) return
  try {
    await OBR.modal.close(MODAL_ID)
  } catch {
    // ignore
  }
}

export async function openDragOverlay(): Promise<void> {
  if (!(await waitForObrReady())) return
  const vp = await getObrViewport()
  const geom = computeSheetWindowGeometry(vp, loadSavedSheetPosition())
  const qs = new URLSearchParams({
    w: String(geom.width),
    h: String(geom.height),
    l: String(geom.left),
    t: String(geom.top),
  })
  await OBR.popover.open({
    id: DRAG_OVERLAY_POPOVER_ID,
    url: `/drag-overlay.html?${qs.toString()}`,
    width: vp.width,
    height: vp.height,
    anchorReference: 'POSITION',
    anchorPosition: { left: 0, top: 0 },
    anchorOrigin: { horizontal: 'LEFT', vertical: 'TOP' },
    transformOrigin: { horizontal: 'LEFT', vertical: 'TOP' },
    marginThreshold: 0,
    disableClickAway: true,
    hidePaper: true,
  })
}

export async function applyRepositionedSheet(pos: { left: number; top: number }): Promise<void> {
  saveSheetPosition(pos)
  if (!(await waitForObrReady())) return

  // Signal the current sheet to flush unsaved state before recreating popover at new anchorPosition
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(LOCAL_IPC_CHANNEL)
    ch.postMessage({ scope: 'flush_before_reposition' })
    ch.close()
  }

  await new Promise((r) => setTimeout(r, 60))

  // IMPORTANT: Reopen the sheet popover FIRST before closing this drag overlay iframe,
  // otherwise closing DRAG_OVERLAY_POPOVER_ID destroys the current JS execution context.
  const route = readStoredSheetRoute() ?? { view: 'hub' }
  await openOrShowSheetWindow(route, { forceReopen: true, customPos: pos })

  try {
    await OBR.popover.close(DRAG_OVERLAY_POPOVER_ID)
  } catch {
    // ignore
  }
}

export async function cancelDragOverlay(): Promise<void> {
  if (!(await waitForObrReady())) return
  try {
    await OBR.popover.close(DRAG_OVERLAY_POPOVER_ID)
  } catch {
    // ignore
  }
}

export async function applyResponsiveActionSize(): Promise<void> {
  if (!(await waitForObrReady())) return
  try {
    // IMPORTANT: Use OBR.viewport (the Owlbear host window), NEVER window.innerWidth
    // (which inside the action iframe is the iframe's own size and would cause a shrink loop).
    const [rawW, rawH] = await Promise.all([
      OBR.viewport.getWidth(),
      OBR.viewport.getHeight(),
    ])
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < 200 || rawH < 200) {
      await OBR.action.setWidth(500)
      await OBR.action.setHeight(700)
      return
    }
    const vp = { width: Math.round(rawW), height: Math.round(rawH) }
    const { width, height } = computeActionPopoverSize(vp)
    await OBR.action.setWidth(width)
    await OBR.action.setHeight(height)
  } catch {
    // Fallback to clean desktop size rather than shrinking based on iframe width
    try {
      await OBR.action.setWidth(500)
      await OBR.action.setHeight(700)
    } catch {
      // ignore
    }
  }
}

export async function openTableChatAction(): Promise<void> {
  await openOrShowSheetWindow({ view: 'chat' })
}

export const DICE_3D_POPOVER_WIDTH = 312
export const DICE_3D_POPOVER_HEIGHT = 304

const DICE_3D_ANCHOR_KEY = 'com.compcon.activemode.dice3d_anchor'

interface StoredDice3DAnchor {
  left: number
  top: number
  width: number
  height: number
}

function readStoredDice3DAnchor(): StoredDice3DAnchor | null {
  try {
    const raw = sessionStorage.getItem(DICE_3D_ANCHOR_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredDice3DAnchor>
    if (
      typeof parsed.left === 'number' &&
      typeof parsed.top === 'number' &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number'
    ) {
      return {
        left: parsed.left,
        top: parsed.top,
        width: parsed.width,
        height: parsed.height,
      }
    }
  } catch {
    // ignore
  }
  return null
}

function saveStoredDice3DAnchor(anchor: StoredDice3DAnchor | null): void {
  try {
    if (!anchor) {
      sessionStorage.removeItem(DICE_3D_ANCHOR_KEY)
    } else {
      sessionStorage.setItem(DICE_3D_ANCHOR_KEY, JSON.stringify(anchor))
    }
  } catch {
    // ignore
  }
}

function isRunningInsideDice3DFrame(): boolean {
  if (typeof window === 'undefined') return false
  return window.location.pathname.endsWith('/dice3d.html')
}

function computeBottomRightDice3DRect(vp: ViewportSize): {
  width: number
  height: number
  left: number
  top: number
} {
  const margin = 12
  const width = Math.min(DICE_3D_POPOVER_WIDTH, Math.max(240, vp.width - margin * 2))
  const height = Math.min(DICE_3D_POPOVER_HEIGHT, Math.max(220, vp.height - margin * 2))
  const left = Math.max(margin, vp.width - width - margin)
  const top = Math.max(margin, vp.height - height - margin)
  return { width, height, left, top }
}

/**
 * Ensures the persistent transparent 3D dice tray iframe (`/dice3d.html`) is mounted
 * anchored to the bottom-right corner of the Owlbear viewport.
 * When `visible` is false, opens it at 0×0 so the WebGL canvas stays warm without blocking the map.
 */
export async function ensureDice3DPopoverOpen(visible = false): Promise<void> {
  if (!(await waitForObrReady())) return
  const verifiedVp = await getVerifiedObrViewport()
  if (!verifiedVp) {
    // Avoid anchoring at bogus (0,0)/(12,12) coordinates before the OBR viewport finishes measuring
    if (!visible) return
  }
  const vp = verifiedVp ?? readViewport()
  const rect = computeBottomRightDice3DRect(vp)

  let isAlreadyOpen = false
  let existingW: number | undefined
  try {
    existingW = await OBR.popover.getWidth(DICE_3D_POPOVER_ID)
    isAlreadyOpen = typeof existingW === 'number' && existingW >= 0
  } catch {
    isAlreadyOpen = false
  }

  const stored = readStoredDice3DAnchor()
  const anchorMatches =
    stored !== null &&
    Math.abs(stored.left - rect.left) <= 4 &&
    Math.abs(stored.top - rect.top) <= 4

  if (isAlreadyOpen && anchorMatches) {
    if (visible && (existingW ?? 0) < 50) {
      try {
        await OBR.popover.setWidth(DICE_3D_POPOVER_ID, rect.width)
        await OBR.popover.setHeight(DICE_3D_POPOVER_ID, rect.height)
      } catch {
        // ignore
      }
    }
    return
  }

  // If the popover exists at a stale anchor (e.g. window resized or old corner) and we are
  // outside the dice3d frame, close first so MUI Popover recomputes the bottom-right anchor cleanly.
  if (isAlreadyOpen && !anchorMatches && !isRunningInsideDice3DFrame()) {
    try {
      await OBR.popover.close(DICE_3D_POPOVER_ID)
    } catch {
      // ignore
    }
  }

  try {
    await OBR.popover.open({
      id: DICE_3D_POPOVER_ID,
      url: '/dice3d.html',
      width: visible ? rect.width : 0,
      height: visible ? rect.height : 0,
      anchorReference: 'POSITION',
      anchorPosition: { left: rect.left, top: rect.top },
      anchorOrigin: { horizontal: 'LEFT', vertical: 'TOP' },
      transformOrigin: { horizontal: 'LEFT', vertical: 'TOP' },
      marginThreshold: 0,
      disableClickAway: true,
      hidePaper: true,
    })
    saveStoredDice3DAnchor(rect)
  } catch {
    // ignore
  }
}

/**
 * Reveals the persistent 3D dice tray popover (instant resize, no iframe reload).
 */
export async function showDice3DPopover(): Promise<void> {
  await ensureDice3DPopoverOpen(true)
}

/** Alias kept for compatibility. */
export async function openDice3DPopover(): Promise<void> {
  await showDice3DPopover()
}

/**
 * Hides the persistent 3D dice tray popover at 0×0 without destroying the WebGL canvas.
 */
export async function hideDice3DPopover(): Promise<void> {
  if (!(await waitForObrReady())) return
  try {
    await OBR.popover.setWidth(DICE_3D_POPOVER_ID, 0)
    await OBR.popover.setHeight(DICE_3D_POPOVER_ID, 0)
  } catch {
    // ignore
  }
}

/**
 * Fully closes and destroys the 3D dice tray popover (used when user disables 3D dice).
 */
export async function closeDice3DPopover(): Promise<void> {
  saveStoredDice3DAnchor(null)
  if (!(await waitForObrReady())) return
  try {
    await OBR.popover.close(DICE_3D_POPOVER_ID)
  } catch {
    // ignore
  }
}
