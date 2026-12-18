import { STORAGE_KEY_TOKEN_TRACKER_PREFS } from '../constants.ts'
import {
  DEFAULT_TOKEN_TRACKER_LOCAL_PREFS,
  TOKEN_TRACKER_LOCAL_PREFS_ID,
  type TokenTrackerLocalPrefs,
} from './tokenTrackerTypes.ts'

export function isTokenTracked(input: {
  tokenId: string
  hasValues: boolean
  prefs: TokenTrackerLocalPrefs
}): boolean {
  const { tokenId, hasValues, prefs } = input
  if (!tokenId) return false
  if (prefs.muted.includes(tokenId)) return false
  return hasValues || prefs.watchlist.includes(tokenId)
}

export function addToWatchlist(
  prefs: TokenTrackerLocalPrefs,
  tokenId: string
): TokenTrackerLocalPrefs {
  if (!tokenId) return prefs
  return {
    ...prefs,
    muted: prefs.muted.filter((id) => id !== tokenId),
    watchlist: prefs.watchlist.includes(tokenId) ? prefs.watchlist : [...prefs.watchlist, tokenId],
  }
}

export function removeFromWatchlist(
  prefs: TokenTrackerLocalPrefs,
  tokenId: string
): TokenTrackerLocalPrefs {
  if (!tokenId) return prefs
  return {
    ...prefs,
    muted: prefs.muted.includes(tokenId) ? prefs.muted : [...prefs.muted, tokenId],
    watchlist: prefs.watchlist.filter((id) => id !== tokenId),
  }
}

export function pruneWatchlist(
  prefs: TokenTrackerLocalPrefs,
  validTokenIds: string[]
): TokenTrackerLocalPrefs {
  const valid = new Set(validTokenIds)
  const watchlist = prefs.watchlist.filter((id) => valid.has(id))
  const muted = prefs.muted.filter((id) => valid.has(id))
  if (watchlist.length === prefs.watchlist.length && muted.length === prefs.muted.length) return prefs
  return { ...prefs, watchlist, muted }
}

function readIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = entry.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function sanitizeLocalPrefs(value: unknown): TokenTrackerLocalPrefs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_TOKEN_TRACKER_LOCAL_PREFS, watchlist: [], muted: [] }
  }
  const raw = value as Partial<TokenTrackerLocalPrefs>
  return {
    id: TOKEN_TRACKER_LOCAL_PREFS_ID,
    watchlist: readIdList(raw.watchlist),
    muted: readIdList(raw.muted),
  }
}

export function loadLocalTrackerPrefs(): TokenTrackerLocalPrefs {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_TOKEN_TRACKER_LOCAL_PREFS, watchlist: [], muted: [] }
    }
    const raw = localStorage.getItem(STORAGE_KEY_TOKEN_TRACKER_PREFS)
    if (!raw) return { ...DEFAULT_TOKEN_TRACKER_LOCAL_PREFS, watchlist: [], muted: [] }
    return sanitizeLocalPrefs(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_TOKEN_TRACKER_LOCAL_PREFS, watchlist: [], muted: [] }
  }
}

export function saveLocalTrackerPrefs(prefs: TokenTrackerLocalPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(
      STORAGE_KEY_TOKEN_TRACKER_PREFS,
      JSON.stringify({ ...prefs, id: TOKEN_TRACKER_LOCAL_PREFS_ID })
    )
  } catch {
    // ignore
  }
}
