import OBR from '@owlbear-rodeo/sdk'
import {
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
    return {
      width: Math.max(320, Math.round(width)),
      height: Math.max(320, Math.round(height)),
    }
  } catch {
    return readViewport()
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
