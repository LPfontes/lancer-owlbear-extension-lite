import { getStatusIconsConfig } from './statusIconConfig.ts'

export type StatusCategory = 'condition' | 'state' | 'cover' | 'special'

export interface StatusDefinition {
  id: string
  aliases: string[]
  label: string
  originalName: string
  category: StatusCategory
  color: string
  accentColor: string
}

export const STATUS_DEFINITIONS: StatusDefinition[] = [
  {
    id: 'lockon',
    aliases: ['lock_on', 'lock-on', 'lock on', 'travado em mira', 'trava de mira', 'mira travada'],
    label: 'Trava de Mira',
    originalName: 'Lock On',
    category: 'condition',
    color: '#D32F2F',
    accentColor: '#FF5252',
  },
  {
    id: 'impaired',
    aliases: ['impaired', 'impedido', 'debilitado'],
    label: 'Debilitado',
    originalName: 'Impaired',
    category: 'condition',
    color: '#E65100',
    accentColor: '#FF9800',
  },
  {
    id: 'slow',
    aliases: ['slowed', 'slow', 'lento', 'desacelerado', 'lentificado'],
    label: 'Lento',
    originalName: 'Slowed',
    category: 'condition',
    color: '#F57F17',
    accentColor: '#FFD54F',
  },
  {
    id: 'immobilized',
    aliases: ['immobilized', 'imobilizado'],
    label: 'Imobilizado',
    originalName: 'Immobilized',
    category: 'condition',
    color: '#BF360C',
    accentColor: '#FF7043',
  },
  {
    id: 'jammed',
    aliases: ['jammed', 'bloqueado', 'interferido', 'congestionado'],
    label: 'Bloqueado',
    originalName: 'Jammed',
    category: 'condition',
    color: '#6A1B9A',
    accentColor: '#BA68C8',
  },
  {
    id: 'shredded',
    aliases: ['shredded', 'dilacerado', 'retalhado', 'estracalhado', 'estraçalhado', 'fragmentado'],
    label: 'Dilacerado',
    originalName: 'Shredded',
    category: 'condition',
    color: '#B71C1C',
    accentColor: '#EF5350',
  },
  {
    id: 'stunned',
    aliases: ['stunned', 'atordoado'],
    label: 'Atordoado',
    originalName: 'Stunned',
    category: 'condition',
    color: '#FBC02D',
    accentColor: '#FFF176',
  },
  {
    id: 'braced',
    aliases: ['braced', 'suportando', 'suportar'],
    label: 'Suportando',
    originalName: 'Braced',
    category: 'state',
    color: '#0D47A1',
    accentColor: '#2196F3',
  },
  {
    id: 'hidden',
    aliases: ['hidden', 'escondido', 'oculto'],
    label: 'Escondido',
    originalName: 'Hidden',
    category: 'state',
    color: '#00838F',
    accentColor: '#26C6DA',
  },
  {
    id: 'invisible',
    aliases: ['invisible', 'invisivel', 'invisível'],
    label: 'Invisível',
    originalName: 'Invisible',
    category: 'state',
    color: '#283593',
    accentColor: '#5C6BC0',
  },
  {
    id: 'prone',
    aliases: ['prone', 'prostrado', 'caido', 'caído'],
    label: 'Prostrado',
    originalName: 'Prone',
    category: 'state',
    color: '#4E342E',
    accentColor: '#8D6E63',
  },
  {
    id: 'shutdown',
    aliases: ['shut-down', 'shutdown', 'desligado'],
    label: 'Desligado',
    originalName: 'Shut Down',
    category: 'state',
    color: '#37474F',
    accentColor: '#78909C',
  },
  {
    id: 'exposed',
    aliases: ['exposed', 'exposto'],
    label: 'Exposto',
    originalName: 'Exposed',
    category: 'state',
    color: '#C2185B',
    accentColor: '#FF4081',
  },
  {
    id: 'dangerzone',
    aliases: ['dangerzone', 'danger_zone', 'danger zone', 'zona de perigo'],
    label: 'Zona de Perigo',
    originalName: 'Danger Zone',
    category: 'state',
    color: '#E64A19',
    accentColor: '#FF5722',
  },
  {
    id: 'burn',
    aliases: ['burn', 'queimadura', 'burning', 'queimando', 'qmd'],
    label: 'Queimadura',
    originalName: 'Burn',
    category: 'condition',
    color: '#E65100',
    accentColor: '#FF9100',
  },
  {
    id: 'engaged',
    aliases: ['engaged', 'engajado'],
    label: 'Engajado',
    originalName: 'Engaged',
    category: 'state',
    color: '#00695C',
    accentColor: '#26A69A',
  },
  {
    id: 'downandout',
    aliases: ['downandout', 'down and out', 'fora de combate'],
    label: 'Fora de Combate',
    originalName: 'Down and Out',
    category: 'state',
    color: '#212121',
    accentColor: '#757575',
  },
  {
    id: 'softcover',
    aliases: ['softcover', 'soft-cover', 'soft_cover', 'soft cover', 'cobertura leve'],
    label: 'Cobertura Leve',
    originalName: 'Soft Cover (+1 Dif.)',
    category: 'cover',
    color: '#2E7D32',
    accentColor: '#81C784',
  },
  {
    id: 'hardcover',
    aliases: ['hardcover', 'hard-cover', 'hard_cover', 'hard cover', 'cobertura pesada'],
    label: 'Cobertura Pesada',
    originalName: 'Hard Cover (+2 Dif.)',
    category: 'cover',
    color: '#B71C1C',
    accentColor: '#E53935',
  },
  {
    id: 'intangible',
    aliases: ['intangible', 'intangivel', 'intangível'],
    label: 'Intangível',
    originalName: 'Intangible',
    category: 'special',
    color: '#4527A0',
    accentColor: '#B39DDB',
  },
]

export const COVER_DEFINITIONS: StatusDefinition[] = STATUS_DEFINITIONS.filter(
  (d) => d.category === 'cover'
)

export const CUSTOM_STATUS_PREFIX = 'custom:'
export const BURN_STATUS_PREFIX = 'burn:'

export function normalizeStatusId(input: string): string | null {
  if (!input) return null
  const cleaned = input.trim().toLowerCase().replace(/[\s_-]/g, '')
  for (const def of STATUS_DEFINITIONS) {
    if (def.id.replace(/[\s_-]/g, '') === cleaned) return def.id
    for (const alias of def.aliases) {
      if (alias.replace(/[\s_-]/g, '') === cleaned) return def.id
    }
  }
  return null
}

export function getStatusDefinition(statusIdOrAlias: string): StatusDefinition | null {
  const norm = normalizeStatusId(statusIdOrAlias)
  if (!norm) return null
  return STATUS_DEFINITIONS.find((d) => d.id === norm) ?? null
}

export function customStatusMarkerId(name: string): string {
  return `${CUSTOM_STATUS_PREFIX}${name.trim()}`
}

export function parseCustomStatusMarkerId(markerId: string): string | null {
  if (!markerId.startsWith(CUSTOM_STATUS_PREFIX)) return null
  const name = markerId.slice(CUSTOM_STATUS_PREFIX.length).trim()
  return name.length ? name : null
}

export function burnStatusMarkerId(amount: number): string {
  return `${BURN_STATUS_PREFIX}${Math.max(0, Math.round(amount))}`
}

export function parseBurnMarkerId(markerId: string): { amount: number } | null {
  if (!markerId || typeof markerId !== 'string') return null
  if (!markerId.startsWith(BURN_STATUS_PREFIX)) return null
  const numStr = markerId.slice(BURN_STATUS_PREFIX.length).trim()
  const amount = parseInt(numStr, 10)
  return Number.isNaN(amount) ? null : { amount }
}

export function getCustomStatusBadgeUrl(): string {
  const customUrl = getStatusIconsConfig().customUrls?.customstatus
  if (customUrl && customUrl.trim().startsWith('http')) {
    return customUrl.trim()
  }
  const origin =
    typeof window !== 'undefined' && window.location.origin ? window.location.origin : ''
  return `${origin}/status-icons/customstatus.svg`
}

export function getStatusBadgeUrl(statusIdOrAlias: string): string {
  const normKey = (normalizeStatusId(statusIdOrAlias) || statusIdOrAlias).trim().toLowerCase()
  const customUrl = getStatusIconsConfig().customUrls?.[normKey]
  if (customUrl && customUrl.trim().startsWith('http')) {
    return customUrl.trim()
  }
  const norm = normalizeStatusId(statusIdOrAlias) || statusIdOrAlias
  const origin =
    typeof window !== 'undefined' && window.location.origin ? window.location.origin : ''
  return `${origin}/status-icons/${norm}.svg`
}

/**
 * Ordena marcadores: Cobertura no topo (mutuamente exclusiva), Condições/Estados no meio, Customizados no final.
 */
export function sortStatusMarkers(statuses: string[]): string[] {
  const covers: string[] = []
  const standard: string[] = []
  const customs: string[] = []

  const seen = new Set<string>()
  for (const raw of statuses) {
    if (!raw || typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (parseCustomStatusMarkerId(trimmed)) {
      if (!seen.has(trimmed)) {
        seen.add(trimmed)
        customs.push(trimmed)
      }
      continue
    }
    const burnInfo = parseBurnMarkerId(trimmed)
    if (burnInfo !== null) {
      if (burnInfo.amount > 0) {
        const canonicalBurn = burnStatusMarkerId(burnInfo.amount)
        if (!seen.has(canonicalBurn)) {
          seen.add(canonicalBurn)
          standard.push(canonicalBurn)
        }
      }
      continue
    }
    const norm = normalizeStatusId(trimmed)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    if (norm === 'softcover' || norm === 'hardcover') {
      covers.push(norm)
    } else {
      standard.push(norm)
    }
  }

  const finalCover = covers.length > 0 ? [covers[covers.length - 1]] : []
  return [...finalCover, ...standard, ...customs]
}

export function toggleStatusInList(currentList: string[], statusId: string): string[] {
  const list = [...currentList]
  if (parseCustomStatusMarkerId(statusId)) {
    const idx = list.indexOf(statusId)
    if (idx >= 0) list.splice(idx, 1)
    else list.push(statusId)
    return sortStatusMarkers(list)
  }

  const norm = normalizeStatusId(statusId)
  if (!norm) return sortStatusMarkers(list)

  if (norm === 'softcover' || norm === 'hardcover') {
    const otherCover = norm === 'softcover' ? 'hardcover' : 'softcover'
    const filtered = list.filter((s) => normalizeStatusId(s) !== otherCover)
    const idx = filtered.findIndex((s) => normalizeStatusId(s) === norm)
    if (idx >= 0) filtered.splice(idx, 1)
    else filtered.unshift(norm)
    return sortStatusMarkers(filtered)
  }

  const idx = list.findIndex((s) => normalizeStatusId(s) === norm)
  if (idx >= 0) list.splice(idx, 1)
  else list.push(norm)
  return sortStatusMarkers(list)
}

export function setCoverInList(
  currentList: string[],
  cover: 'none' | 'softcover' | 'hardcover'
): string[] {
  const withoutCover = currentList.filter((s) => {
    const n = normalizeStatusId(s)
    return n !== 'softcover' && n !== 'hardcover'
  })
  if (cover !== 'none') {
    withoutCover.unshift(cover)
  }
  return sortStatusMarkers(withoutCover)
}

export function getActiveCoverFromList(
  currentList: string[]
): 'none' | 'softcover' | 'hardcover' {
  for (const s of currentList) {
    const n = normalizeStatusId(s)
    if (n === 'softcover' || n === 'hardcover') return n
  }
  return 'none'
}
