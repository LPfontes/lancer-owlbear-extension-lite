/**
 * Ícones do painel de trackers no canvas (`public/tracker-icons/`).
 * Precisa ser URL http(s) absoluta: o loader do Owlbear não renderiza `data:` URL.
 */

export const TRACKER_ICON_FILES = {
  speed: 'speed',
} as const

export type TokenTrackerIconName = keyof typeof TRACKER_ICON_FILES

export function getTrackerIconUrl(name: TokenTrackerIconName | string): string {
  const file = (TRACKER_ICON_FILES as Record<string, string>)[name] ?? name
  const origin =
    typeof window !== 'undefined' && window.location && window.location.origin
      ? window.location.origin
      : ''
  return `${origin}/tracker-icons/${file}.svg`
}
