/**
 * Single source of truth for Owlbear Rodeo popover & action geometry,
 * handling both desktop and mobile viewports cleanly.
 *
 * Owlbear Mobile UI chrome observed in live sessions:
 * - No left toolbar (LEFT = 8)
 * - Vertical right toolbar (RIGHT = 64)
 * - Top player/room pill (TOP = 56)
 * - Bottom ASSETS dock (BOTTOM = 68)
 */

export interface ViewportSize {
  width: number
  height: number
}

export interface WindowGeometry {
  left: number
  top: number
  width: number
  height: number
  isMobile: boolean
}

export interface SafeMargins {
  top: number
  right: number
  bottom: number
  left: number
}

export const BAR_WIDTH = 132
export const BAR_HEIGHT = 44
export const BAR_LEFT_DESKTOP = 90
export const BAR_TOP_DESKTOP = 12

export const DESKTOP_MAX_WIDTH = 520
export const DESKTOP_MAX_HEIGHT = 660

export function isMobileViewport(vp: ViewportSize): boolean {
  return vp.width < 640 || vp.height < 520
}

export function computeSafeMargins(vp: ViewportSize): SafeMargins {
  if (vp.width < 640) {
    // Portrait / narrow mobile
    return { top: 56, right: 64, bottom: 68, left: 8 }
  }
  if (vp.height < 560) {
    // Compact landscape mobile/tablet
    return { top: 12, right: 64, bottom: 56, left: 72 }
  }
  // Standard desktop
  return { top: 64, right: 72, bottom: 20, left: 76 }
}

export function clampSheetPosition(
  pos: { left: number; top: number },
  size: { width: number; height: number },
  vp: ViewportSize
): { left: number; top: number } {
  const m = computeSafeMargins(vp)
  const maxLeft = Math.max(m.left, vp.width - m.right - size.width)
  const maxTop = Math.max(m.top, vp.height - m.bottom - size.height)
  return {
    left: Math.round(Math.min(Math.max(m.left, pos.left), maxLeft)),
    top: Math.round(Math.min(Math.max(m.top, pos.top), maxTop)),
  }
}

export function computeSheetWindowGeometry(
  vp: ViewportSize,
  savedPos?: { left: number; top: number } | null
): WindowGeometry {
  const m = computeSafeMargins(vp)
  const availW = Math.max(260, vp.width - m.left - m.right)
  const availH = Math.max(300, vp.height - m.top - m.bottom)
  const mobile = isMobileViewport(vp)

  const width = mobile ? availW : Math.min(DESKTOP_MAX_WIDTH, availW)
  const height = mobile ? availH : Math.min(DESKTOP_MAX_HEIGHT, Math.round(availH * 0.86))

  if (savedPos && !mobile) {
    const clamped = clampSheetPosition(savedPos, { width, height }, vp)
    return { ...clamped, width, height, isMobile: false }
  }

  const left = mobile ? m.left : Math.round(m.left + (availW - width) / 2)
  const top = mobile ? m.top : Math.round(m.top + (availH - height) / 2)
  return { left, top, width, height, isMobile: mobile }
}

export function computeMinimizedBarGeometry(vp: ViewportSize): WindowGeometry {
  const mobile = isMobileViewport(vp)
  if (mobile) {
    return {
      left: 8,
      top: 56,
      width: BAR_WIDTH,
      height: BAR_HEIGHT,
      isMobile: true,
    }
  }
  return {
    left: BAR_LEFT_DESKTOP,
    top: BAR_TOP_DESKTOP,
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    isMobile: false,
  }
}

export function computeActionPopoverSize(vp: ViewportSize): { width: number; height: number } {
  if (vp.width < 640) {
    return {
      width: Math.max(260, Math.min(420, vp.width - 74)),
      height: Math.max(320, Math.min(620, vp.height - 140)),
    }
  }
  return {
    width: Math.min(500, Math.max(440, vp.width - 100)),
    height: Math.min(720, Math.max(540, vp.height - 96)),
  }
}
