/**
 * Tradução PT-BR padronizada de tipos de alcance, dano e perfis de arma LANCER.
 */
const RANGE_TYPE_PT: Record<string, string> = {
  range: 'Alcance',
  threat: 'Ameaça',
  line: 'Linha',
  cone: 'Cone',
  blast: 'Explosão',
  burst: 'Rajada',
  thrown: 'Arremesso',
}

const DAMAGE_TYPE_PT: Record<string, string> = {
  kinetic: 'Cinético',
  cinetico: 'Cinético',
  energy: 'Energia',
  energia: 'Energia',
  energetico: 'Energia',
  explosive: 'Explosivo',
  explosivo: 'Explosivo',
  heat: 'Calor',
  calor: 'Calor',
  burn: 'Queimadura',
  queimadura: 'Queimadura',
  variable: 'Variável',
  variavel: 'Variável',
}

const WEAPON_SIZE_PT: Record<string, string> = {
  auxiliary: 'Auxiliar',
  aux: 'Auxiliar',
  main: 'Principal',
  heavy: 'Pesada',
  superheavy: 'Superpesada',
}

const WEAPON_TYPE_PT: Record<string, string> = {
  rifle: 'Fuzil',
  melee: 'Corpo a Corpo',
  cannon: 'Canhão',
  launcher: 'Lançador',
  cqb: 'CQB',
  nexus: 'Nexo',
  tech: 'Tecnológico',
}

const SYSTEM_TYPE_PT: Record<string, string> = {
  ai: 'IA',
  drone: 'Drone',
  tech: 'Tecnológico',
  'flight system': 'Sistema de Voo',
  flight_system: 'Sistema de Voo',
  integrated: 'Integrado',
  mod: 'Mod',
  system: 'Sistema',
  shield: 'Escudo',
  deployable: 'Posicionável',
  invade: 'Invadir',
  mine: 'Mina',
  grenade: 'Granada',
}

function normalizeTerm(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
}

export function localizeRangeType(raw: string): string {
  const key = normalizeTerm(raw)
  return RANGE_TYPE_PT[key] ?? raw
}

export function localizeDamageType(raw: string): string {
  const clean = raw.replace(/\s*\(Bônus\)\s*$/i, '').trim()
  const key = normalizeTerm(clean)
  return DAMAGE_TYPE_PT[key] ?? clean
}

export function localizeWeaponProfile(size: string, weaponType: string): string {
  const s = WEAPON_SIZE_PT[normalizeTerm(size)] ?? size
  const t = WEAPON_TYPE_PT[normalizeTerm(weaponType)] ?? weaponType
  return [s, t].filter(Boolean).join(' ')
}

export function localizeSystemType(raw: string): string {
  const key = normalizeTerm(raw)
  return SYSTEM_TYPE_PT[key] ?? raw
}

export function formatRangeListPt(
  range: Array<{ type: string; val: number }>,
  emptyFallback = 'Alcance 10'
): string {
  if (!range || range.length === 0) return emptyFallback
  return range.map((r) => `${localizeRangeType(r.type)} ${r.val}`).join(', ')
}

export function formatDamageListPt(
  damage: Array<{ type: string; val: string | number }>,
  emptyFallback = 'Dano'
): string {
  if (!damage || damage.length === 0) return emptyFallback
  return damage.map((d) => `${d.val} ${localizeDamageType(String(d.type))}`).join(' + ')
}
