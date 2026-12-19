import { unwrapCompconPayload, type ResolvedCatalog } from '../catalog/resolvedCatalog.ts'
import { createFreshTurnEconomy, type CombatVitalState, type TurnActionEconomy } from '../combat/rules.ts'

export interface ActiveTagView {
  id: string
  name: string
  val?: number | string
  description?: string
}

export interface ActiveWeaponView {
  id: string
  instanceKey?: string
  name: string
  mount: string
  mountIndex?: number
  size: string
  weaponType: string
  range: Array<{ type: string; val: number }>
  damage: Array<{ type: string; val: string }>
  tags: ActiveTagView[]
  effect: string
  loaded: boolean
  destroyed: boolean
  uses?: number
  maxUses?: number
}

export interface ActiveSystemActionView {
  id: string
  name: string
  activation: string
  terse: string
  detail: string
}

export interface ActiveSystemView {
  id: string
  name: string
  type: string
  effect: string
  destroyed: boolean
  uses?: number
  maxUses?: number
  tags: ActiveTagView[]
  actions?: ActiveSystemActionView[]
}

export interface ActiveTalentView {
  id: string
  name: string
  rank: number
  ranks: Array<{ rank: number; name: string; description: string }>
}

export interface ActiveCoreSystemView {
  name: string
  description: string
  activeName: string
  activeEffect: string
  activation: string
  passiveName?: string
  passiveEffect?: string
}

export interface ActiveFrameTraitView {
  name: string
  description: string
  use?: string
}

export interface ActivePilotSheet {
  kind: 'pilot'
  id: string
  name: string
  callsign: string
  level: number
  grit: number
  portrait: string
  mechId: string
  mechName: string
  frameId: string
  frameName: string
  mechPortrait: string
  hase: { hull: number; agi: number; sys: number; eng: number }
  combatStats: {
    size: number
    speed: number
    evasion: number
    edef: number
    saveTarget: number
    sensorRange: number
    techAttack: number
    armor: number
  }
  vitals: CombatVitalState
  economy: TurnActionEconomy
  statuses: string[]
  weapons: ActiveWeaponView[]
  systems: ActiveSystemView[]
  talents: ActiveTalentView[]
  coreBonusNames: string[]
  corePowerReady: boolean
  coreSystem?: ActiveCoreSystemView
  frameTraits?: ActiveFrameTraitView[]
  rawSource: Record<string, unknown>
  updatedAt: number
}

export interface ActiveNpcFeatureView {
  id: string
  name: string
  type: string
  effect: string
  charged: boolean
  destroyed: boolean
  uses?: number
  maxUses?: number
  recharge?: number
  tags?: ActiveTagView[]
  attackBonus?: number
  accuracy?: number
  damage?: Array<{ type: string; val: number | string }>
  range?: Array<{ type: string; val: number }>
}

export interface ActiveNpcSheet {
  kind: 'npc'
  npcType: 'unit' | 'doodad' | 'eidolon'
  id: string
  name: string
  classId: string
  className: string
  role: string
  tier: 1 | 2 | 3
  side: 'enemy' | 'ally' | 'neutral'
  portrait: string
  activations: number
  hase: { hull: number; agi: number; sys: number; eng: number }
  combatStats: {
    size: number
    speed: number
    evasion: number
    edef: number
    saveTarget: number
    sensorRange: number
    armor: number
  }
  vitals: CombatVitalState
  statuses: string[]
  features: ActiveNpcFeatureView[]
  rawSource: Record<string, unknown>
  updatedAt: number
}

export interface ActiveEncounterData {
  kind: 'encounter'
  id: string
  name: string
  sitrepId: string
  sitrepName: string
  environmentId: string
  environmentName: string
  npcs: ActiveNpcSheet[]
  reinforcements: ActiveNpcSheet[]
  updatedAt: number
}

function isRec(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function tierPick(arr: unknown, tier: 1 | 2 | 3, fallback = 0): number {
  if (typeof arr === 'number') return arr
  if (Array.isArray(arr) && arr.length > 0) {
    const idx = Math.min(arr.length - 1, Math.max(0, tier - 1))
    return num(arr[idx], fallback)
  }
  return fallback
}

function pickPortrait(obj: Record<string, unknown>, fallback = ''): string {
  const img = isRec(obj.img) ? obj.img : null
  const candidate =
    img?.cloud_portrait ||
    img?.portrait ||
    obj.cloud_portrait ||
    obj.portrait ||
    fallback
  return typeof candidate === 'string' ? candidate : fallback
}

function normalizeStatuses(rawStatuses: unknown): string[] {
  if (!Array.isArray(rawStatuses)) return []
  const out: string[] = []
  for (const s of rawStatuses) {
    if (typeof s === 'string' && s.trim()) {
      out.push(s.trim())
    } else if (isRec(s)) {
      const label = s.name ?? s.id
      if (typeof label === 'string' && label.trim()) out.push(label.trim())
    }
  }
  return out
}

function stripBasicHtml(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim()
}

function toTranslationSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function resolveEffectText(def: Record<string, unknown>, catalog: ResolvedCatalog, id: string): string {
  const direct = catalog.itemField(id, 'effect', typeof def.effect === 'string' ? def.effect : '')
  if (direct.trim()) return stripBasicHtml(direct)

  const parts: string[] = []
  if (Array.isArray(def.actions)) {
    for (let i = 0; i < def.actions.length; i++) {
      const act = def.actions[i]
      if (!isRec(act)) continue
      const rawName = typeof act.name === 'string' ? act.name : ''
      const slug = rawName ? toTranslationSlug(rawName) : ''
      const keyBase = slug ? `${id}.action_${slug}` : `${id}.action_${i}`
      const name =
        catalog.t(`${keyBase}.name`, '') || catalog.t(`${id}.action_${i}.name`, '') || rawName
      const rawDetail =
        catalog.t(`${keyBase}.detail`, '') ||
        catalog.t(`${id}.action_${i}.detail`, '') ||
        (typeof act.detail === 'string' ? act.detail : '')
      const title = [name, act.activation ? `(${act.activation})` : ''].filter(Boolean).join(' ')
      const detail = rawDetail ? stripBasicHtml(rawDetail) : ''
      if (title && detail) parts.push(`${title}: ${detail}`)
      else if (detail) parts.push(detail)
    }
  }
  if (parts.length === 0 && Array.isArray(def.active_effects)) {
    for (let i = 0; i < def.active_effects.length; i++) {
      const eff = def.active_effects[i]
      if (!isRec(eff)) continue
      const rawName = typeof eff.name === 'string' ? eff.name : ''
      const slug = rawName ? toTranslationSlug(rawName) : ''
      const keyBase = slug ? `${id}.active_effect_${slug}` : `${id}.active_effect_${i}`
      const rawDetail =
        catalog.t(`${keyBase}.detail`, '') ||
        catalog.t(`${id}.active_effect_${i}.detail`, '') ||
        (typeof eff.detail === 'string' ? eff.detail : '')
      const detail = rawDetail ? stripBasicHtml(rawDetail) : ''
      if (detail) parts.push(detail)
    }
  }
  if (parts.length > 0) return parts.join('\n')
  const desc = catalog.itemField(
    id,
    'description',
    typeof def.description === 'string' ? def.description : ''
  )
  return desc.trim() ? stripBasicHtml(desc) : ''
}

const FALLBACK_TAG_DESCRIPTIONS_PT: Record<string, string> = {
  tg_accurate: 'Ataques feitos com esta arma recebem +{VAL} de Precisão.',
  tg_inaccurate: 'Ataques feitos com esta arma recebem +{VAL} de Dificuldade.',
  tg_ap: 'O dano causado por esta arma ignora Armadura.',
  tg_reliable: 'Mesmo em um erro, esta arma causa no mínimo {VAL} de dano (mesmo tipo da arma).',
  tg_loading: 'Esta arma precisa ser recarregada (Estabilizar ou efeito equivalente) após disparar.',
  tg_ordnance: 'Só pode disparar antes de se mover ou realizar outras ações no turno; não pode atacar alvos Engajados nem fazer Vigília.',
  tg_overkill: 'Ao rolar 1 em qualquer dado de dano, sofra 1 de Calor e rerole o dado (repetindo para novos 1s).',
  tg_seeking: 'Ignora Cobertura e linha de visão, desde que exista um caminho até o alvo dentro do Alcance.',
  tg_smart: 'Ataca a Defesa-E do alvo em vez da Evasão.',
  tg_knockback: 'Em um acerto, você pode empurrar o alvo até {VAL} espaços em linha reta para longe de você.',
  tg_arcing: 'Pode disparar sobre obstáculos sem linha de visão (ainda sujeito à Cobertura).',
  tg_heat_self: 'Ao disparar ou usar este item, seu mecha sofre {VAL} de Calor.',
  tg_burn: 'Ignora Armadura; o alvo marca Queimadura e faz Teste de Engenharia no fim do turno.',
  tg_limited: 'Pode ser usado apenas {VAL} vezes por missão (recarrega em Reparo Completo).',
  tg_unique: 'Você só pode instalar uma cópia deste item por mecha.',
  tg_ai: 'Concede ou exige uma IA/PNH instalada (máximo 1 sistema de IA por mecha por padrão).',
  tg_danger_zone: 'Só pode ser usado enquanto seu mecha estiver na Zona de Perigo (Calor ≥ metade do limite).',
  tg_recharge: 'No início do seu turno, role 1d6; em {VAL}+ este equipamento recarrega.',
  tg_protocol: 'Só pode ser ativado ou desativado no início do seu turno como uma Ação Livre.',
  tg_reaction: 'Ativado fora do seu turno quando o gatilho especificado ocorrer.',
  tg_free_action: 'Pode ser usado como uma Ação Livre durante o seu turno.',
  tg_quick_tech: 'Requer uma Ação Rápida de Tecnologia para ativar.',
  tg_full_tech: 'Requer uma Ação Completa de Tecnologia para ativar.',
  tg_invade: 'Opção de Invasão usada ao acertar um Ataque Tecnológico.',
  tg_deployable: 'Objeto posicionado no campo de batalha com PV, Evasão e tamanho próprios.',
  tg_drone: 'Drone autônomo posicionado no campo de batalha que atua sob suas ordens.',
  tg_mine: 'Mina plantada em um espaço adjacente que arma no início do próximo turno.',
  tg_grenade: 'Granada arremessada dentro do Alcance especificado.',
  tg_shield: 'Sistema defensivo de barreira ou campo energético.',
  tg_mod: 'Modificação acoplada a uma arma; cada arma aceita apenas 1 Mod.',
  tg_indestructible: 'Este equipamento não pode ser destruído por Trauma de Sistema ou efeitos similares.',
  tg_efficient: 'No final de qualquer cena em que este sistema for usado, você recupera 1 Energia do Núcleo.',
  tg_exotic: 'Equipamento exótico especial obtido em narrativa; no máximo 2 instalados por mecha.',
  tg_thrown: 'Pode ser arremessada até Alcance {VAL}, exigindo recuperação posterior.',
  tg_overshield: 'Concede Blindagem temporária que absorve dano antes dos PV (não acumula, fica o maior valor).',
  tg_resistance: 'Reduz pela metade (arredondado para cima) o dano do tipo indicado após Armadura.',
  tg_archaic: 'Arma antiquada; não consegue causar dano a mechas.',
  tg_sidearm: 'Pode ser usada em combate próximo sem penalidades adicionais de engajamento.',
}

function formatTagName(catalog: ResolvedCatalog, tagId: string, val?: unknown): string {
  const rawName = catalog.itemName(tagId, tagId)
  if (val !== undefined && val !== null && val !== '') {
    return rawName.replace(/\{VAL\}/gi, String(val))
  }
  return rawName.replace(/\s*\{VAL\}/gi, '')
}

function formatTagDescription(
  catalog: ResolvedCatalog,
  tagId: string,
  val?: unknown
): string | undefined {
  const fromCatalog = catalog.itemField(tagId, 'description', '')
  const rawDesc = fromCatalog.trim()
    ? stripBasicHtml(fromCatalog)
    : (FALLBACK_TAG_DESCRIPTIONS_PT[tagId.toLowerCase()] ?? '')
  if (!rawDesc) return undefined
  if (val !== undefined && val !== null && val !== '') {
    return rawDesc.replace(/\{VAL\}/gi, String(val))
  }
  return rawDesc.replace(/\{VAL\}/gi, '1')
}

function resolveTags(
  catalog: ResolvedCatalog,
  rawTags: unknown
): ActiveTagView[] {
  if (!Array.isArray(rawTags)) return []
  return rawTags
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && (t as Record<string, unknown>).id))
    .map(t => {
      const id = String(t.id)
      const val = typeof t.val === 'number' || typeof t.val === 'string' ? t.val : undefined
      const description = formatTagDescription(catalog, id, val)
      return description
        ? { id, name: formatTagName(catalog, id, val), val, description }
        : { id, name: formatTagName(catalog, id, val), val }
    })
}

export function hydratePilotSheet(
  rawInput: Record<string, unknown>,
  catalog: ResolvedCatalog
): ActivePilotSheet {
  const raw = unwrapCompconPayload(rawInput) ?? rawInput
  const id = String(raw.id || `pilot_${Date.now()}`)
  const level = Math.max(0, Math.trunc(num(raw.level, 0)))
  const grit = Math.ceil(level / 2)
  const mechSkills = Array.isArray(raw.mechSkills) ? raw.mechSkills : [0, 0, 0, 0]
  const hase = {
    hull: num(mechSkills[0], 0),
    agi: num(mechSkills[1], 0),
    sys: num(mechSkills[2], 0),
    eng: num(mechSkills[3], 0),
  }

  const mechs = Array.isArray(raw.mechs) ? (raw.mechs as Record<string, unknown>[]) : []
  const activeMechId = String(
    (isRec(raw.state) ? raw.state.active_mech_id : '') ||
      (typeof raw.favorite_mech === 'string' ? raw.favorite_mech : '')
  )
  const hasMech = mechs.length > 0
  const mech = mechs.find(m => String(m.id) === activeMechId) ?? mechs[0] ?? {}
  const embeddedFrame = isRec(mech.frameData) ? mech.frameData : {}
  const frameId = hasMech
    ? String(
        (typeof mech.frame === 'string' ? mech.frame : isRec(mech.frame) ? mech.frame.id : '') ||
          embeddedFrame.id ||
          'mf_standard_pattern_i_everest'
      )
    : ''
  const catalogFrame = frameId ? catalog.get('frames', frameId) ?? {} : {}
  const frame = { ...embeddedFrame, ...catalogFrame }
  const fStats = (isRec(frame.stats) ? frame.stats : isRec(embeddedFrame.stats) ? embeddedFrame.stats : {}) as Record<
    string,
    unknown
  >

  const loadouts = Array.isArray(mech.loadouts) ? (mech.loadouts as Record<string, unknown>[]) : []
  const activeLoadoutIdx = Math.max(0, Math.trunc(num(mech.active_loadout_index, 0)))
  const loadout = loadouts[activeLoadoutIdx] ?? loadouts[0] ?? {}

  const weapons: ActiveWeaponView[] = []
  let mountCounter = 0
  const pushWeapon = (wObj: Record<string, unknown>, mountLabel: string, mountIndex: number) => {
    const wid = String(wObj.id || '')
    if (!wid) return
    const embedded = isRec(wObj.data) ? wObj.data : {}
    const catalogDef = catalog.get('weapons', wid) ?? {}
    const def = { ...embedded, ...catalogDef }
    const selectedProfile = Math.max(0, Math.trunc(num(wObj.selectedProfile, 0)))
    const profile =
      Array.isArray(def.profiles) && isRec(def.profiles[selectedProfile] ?? def.profiles[0])
        ? ((def.profiles[selectedProfile] ?? def.profiles[0]) as Record<string, unknown>)
        : def

    const rawRange = Array.isArray(profile.range)
      ? (profile.range as Record<string, unknown>[])
      : Array.isArray(def.range)
        ? (def.range as Record<string, unknown>[])
        : []
    const rawDamage = Array.isArray(profile.damage)
      ? (profile.damage as Record<string, unknown>[])
      : Array.isArray(def.damage)
        ? (def.damage as Record<string, unknown>[])
        : []
    const fallbackName = String(wObj.flavorName || def.name || wid)
    const usesVal =
      typeof wObj.uses === 'number'
        ? wObj.uses
        : typeof wObj.currentUses === 'number' && num(wObj.maxUses, 0) > 0
          ? wObj.currentUses
          : undefined
    const maxUsesVal = typeof wObj.maxUses === 'number' && wObj.maxUses > 0 ? wObj.maxUses : undefined
    const instanceKey =
      typeof wObj.instanceId === 'string' && wObj.instanceId.trim()
        ? wObj.instanceId.trim()
        : `${mountIndex}_${wid}_${weapons.length}`

    weapons.push({
      id: wid,
      instanceKey,
      name: catalog.itemName(wid, fallbackName),
      mount: mountLabel,
      mountIndex,
      size: String(def.size ?? def.mount ?? 'Main'),
      weaponType: String(profile.type ?? def.type ?? 'Weapon'),
      range: rawRange.map(r => ({ type: String(r.type ?? 'Range'), val: num(r.val, 0) })),
      damage: rawDamage.map(d => ({ type: String(d.type ?? 'Kinetic'), val: String(d.val ?? '0') })),
      tags: resolveTags(catalog, profile.tags ?? def.tags),
      effect: resolveEffectText({ ...def, ...profile }, catalog, wid),
      loaded: wObj.loaded !== false,
      destroyed: Boolean(wObj.destroyed),
      uses: usesVal,
      maxUses: maxUsesVal,
    })
  }

  const mountFallbackLabels: Record<string, string> = {
    mounts: 'Mount',
    integratedMounts: 'Integrated',
    improved_armament: 'Flex',
    integratedWeapon: 'Integrated',
    superheavy_mounting: 'Superheavy',
  }

  for (const mountKey of [
    'mounts',
    'integratedMounts',
    'improved_armament',
    'integratedWeapon',
    'superheavy_mounting',
  ]) {
    const rawMounts = loadout[mountKey]
    const mountList = Array.isArray(rawMounts)
      ? (rawMounts as Record<string, unknown>[])
      : isRec(rawMounts)
        ? [rawMounts]
        : []
    for (const mount of mountList) {
      if (!isRec(mount)) continue
      const currentMountIdx = mountCounter++
      const mountName = String(mount.mount_type || mountFallbackLabels[mountKey] || 'Mount')
      if (isRec(mount.weapon)) {
        pushWeapon(mount.weapon, mountName, currentMountIdx)
      }
      for (const slotKey of ['slots', 'extra']) {
        const slots = Array.isArray(mount[slotKey]) ? (mount[slotKey] as Record<string, unknown>[]) : []
        for (const slot of slots) {
          if (isRec(slot) && isRec(slot.weapon)) {
            pushWeapon(slot.weapon, mountName, currentMountIdx)
          }
        }
      }
    }
  }

  const systems: ActiveSystemView[] = []
  const bonusTotals = {
    hp: 0,
    armor: 0,
    evasion: 0,
    edef: 0,
    speed: 0,
    heatcap: 0,
    repcap: 0,
    save: 0,
    sensor_range: 0,
  }

  for (const sysKey of ['systems', 'integratedSystems']) {
    const rawSystems = Array.isArray(loadout[sysKey]) ? (loadout[sysKey] as Record<string, unknown>[]) : []
    for (const sysObj of rawSystems) {
      if (!isRec(sysObj)) continue
      const sid = String(sysObj.id || '')
      if (!sid) continue
      const embedded = isRec(sysObj.data) ? sysObj.data : {}
      const catalogDef = catalog.get('systems', sid) ?? {}
      const def = { ...embedded, ...catalogDef }
      const destroyed = Boolean(sysObj.destroyed)

      if (!destroyed && Array.isArray(def.bonuses)) {
        for (const bonus of def.bonuses) {
          if (!isRec(bonus) || typeof bonus.id !== 'string') continue
          const val = num(bonus.val, 0)
          if (bonus.id === 'hp') bonusTotals.hp += val
          else if (bonus.id === 'armor') bonusTotals.armor += val
          else if (bonus.id === 'evasion') bonusTotals.evasion += val
          else if (bonus.id === 'edef') bonusTotals.edef += val
          else if (bonus.id === 'speed') bonusTotals.speed += val
          else if (bonus.id === 'heatcap') bonusTotals.heatcap += val
          else if (bonus.id === 'repcap') bonusTotals.repcap += val
          else if (bonus.id === 'save') bonusTotals.save += val
          else if (bonus.id === 'sensor') bonusTotals.sensor_range += val
        }
      }

      const usesVal =
        typeof sysObj.uses === 'number'
          ? sysObj.uses
          : typeof sysObj.currentUses === 'number' && num(sysObj.maxUses, 0) > 0
            ? sysObj.currentUses
            : undefined
      const maxUsesVal = typeof sysObj.maxUses === 'number' && sysObj.maxUses > 0 ? sysObj.maxUses : undefined

      const sysActions: ActiveSystemActionView[] = []
      if (Array.isArray(def.actions)) {
        def.actions.forEach((act, idx) => {
          if (!isRec(act)) return
          const rawName = typeof act.name === 'string' ? act.name.trim() : ''
          if (!rawName) return
          const actId =
            typeof act.id === 'string' && act.id.trim()
              ? act.id.trim()
              : `${sid}_act_${idx}`
          const activation = typeof act.activation === 'string' ? act.activation.trim() : 'Quick'
          const terse = typeof act.terse === 'string' ? stripBasicHtml(act.terse) : ''
          const detail = typeof act.detail === 'string' ? stripBasicHtml(act.detail) : ''
          sysActions.push({
            id: actId,
            name: rawName,
            activation,
            terse,
            detail: detail || terse,
          })
        })
      }

      systems.push({
        id: sid,
        name: catalog.itemName(sid, String(sysObj.flavorName || def.name || sid)),
        type: String(def.type ?? 'System'),
        effect: resolveEffectText(def, catalog, sid),
        destroyed,
        uses: usesVal,
        maxUses: maxUsesVal,
        tags: resolveTags(catalog, def.tags),
        ...(sysActions.length > 0 ? { actions: sysActions } : {}),
      })
    }
  }

  const maxHp = num(fStats.hp, 10) + hase.hull * 2 + grit + bonusTotals.hp
  const maxHeat = num(fStats.heatcap, 6) + hase.eng + bonusTotals.heatcap
  const maxStructure = num(fStats.structure, 4)
  const maxStress = num(fStats.stress, 4)
  const maxRepairs = num(fStats.repcap, 5) + Math.floor(hase.hull / 2) + bonusTotals.repcap
  const armor = Math.min(4, num(fStats.armor, 0) + bonusTotals.armor)
  const evasion = num(fStats.evasion, 8) + hase.agi + bonusTotals.evasion
  const edef = num(fStats.edef, 8) + hase.sys + bonusTotals.edef
  const speed = num(fStats.speed, 4) + Math.floor(hase.agi / 2) + bonusTotals.speed
  const saveTarget = num(fStats.save, 10) + grit + bonusTotals.save
  const sensorRange = num(fStats.sensor_range, 10) + bonusTotals.sensor_range
  const techAttack = num(fStats.tech_attack, 0) + hase.sys
  const size = num(fStats.size, 1)

  const talents: ActiveTalentView[] = []
  const rawTalents = Array.isArray(raw.talents) ? (raw.talents as Record<string, unknown>[]) : []
  for (const tObj of rawTalents) {
    if (!isRec(tObj)) continue
    const tid = String(tObj.id || '')
    if (!tid) continue
    const rank = Math.max(1, Math.trunc(num(tObj.rank, 1)))
    const embedded = isRec(tObj.data) ? tObj.data : {}
    const catalogDef = catalog.get('talents', tid) ?? {}
    const def = { ...embedded, ...catalogDef }
    const defRanks = Array.isArray(def.ranks) ? (def.ranks as Record<string, unknown>[]) : []
    talents.push({
      id: tid,
      name: catalog.itemName(tid, String(def.name ?? tid)),
      rank,
      ranks: defRanks.slice(0, rank).map((r, idx) => {
        const slug = toTranslationSlug(String(r.name ?? ''))
        const rPrefix = `${tid}.rank_${slug}`
        return {
          rank: idx + 1,
          name: catalog.t(`${rPrefix}.name`, String(r.name ?? `Grau ${idx + 1}`)),
          description: stripBasicHtml(catalog.t(`${rPrefix}.description`, String(r.description ?? ''))),
        }
      }),
    })
  }

  const coreBonuses = Array.isArray(raw.core_bonuses) ? (raw.core_bonuses as Record<string, unknown>[]) : []
  const coreBonusNames = coreBonuses
    .map(cb => (typeof cb === 'string' ? cb : isRec(cb) ? String(cb.id || '') : ''))
    .filter(Boolean)
    .map(cbId => catalog.itemName(cbId, cbId))

  // COMP/CON v3 leaves mech.stats.max/current at 0 until combat starts; only read v3 current stats when max.hp > 0
  const v3Stats = isRec(mech.stats) ? mech.stats : null
  const v3Max = v3Stats && isRec(v3Stats.max) ? v3Stats.max : null
  const v3Cur = v3Stats && isRec(v3Stats.current) ? v3Stats.current : null
  const hasInitializedV3Stats = Boolean(v3Max && v3Cur && num(v3Max.hp, 0) > 0)

  const currentHp =
    mech.current_hp !== undefined
      ? num(mech.current_hp, maxHp)
      : hasInitializedV3Stats
        ? num(v3Cur?.hp, maxHp)
        : maxHp
  const currentHeat =
    mech.current_heat !== undefined
      ? num(mech.current_heat, 0)
      : hasInitializedV3Stats
        ? num(v3Cur?.heat, 0)
        : 0
  const currentStructure =
    mech.current_structure !== undefined
      ? num(mech.current_structure, maxStructure)
      : hasInitializedV3Stats && num(v3Max?.structure, 0) > 0
        ? num(v3Cur?.structure, maxStructure)
        : maxStructure
  const currentStress =
    mech.current_stress !== undefined
      ? num(mech.current_stress, maxStress)
      : hasInitializedV3Stats && num(v3Max?.stress, 0) > 0
        ? num(v3Cur?.stress, maxStress)
        : maxStress
  const currentRepairs = mech.current_repairs !== undefined ? num(mech.current_repairs, maxRepairs) : maxRepairs
  const overshield =
    mech.overshield !== undefined ? num(mech.overshield, 0) : hasInitializedV3Stats ? num(v3Cur?.overshield, 0) : 0
  const burn = mech.burn !== undefined ? num(mech.burn, 0) : hasInitializedV3Stats ? num(v3Cur?.burn, 0) : 0
  const statuses = normalizeStatuses(mech.statuses)
  const pilotPortrait = pickPortrait(raw)
  const frameImageUrl = typeof frame.image_url === 'string' && frame.image_url.trim() ? frame.image_url.trim() : ''
  const mechPortrait = pickPortrait(mech, frameImageUrl || pilotPortrait)

  const corePowerReady =
    typeof mech.corePower === 'boolean'
      ? mech.corePower
      : mech.current_core_energy === undefined
        ? true
        : num(mech.current_core_energy, 1) > 0

  const rawCore = isRec(frame.core_system)
    ? frame.core_system
    : isRec(embeddedFrame.core_system)
      ? embeddedFrame.core_system
      : null
  let coreSystem: ActiveCoreSystemView | undefined
  if (rawCore) {
    const csName = catalog.itemField(
      frameId,
      'core_system.name',
      typeof rawCore.name === 'string' ? rawCore.name : ''
    )
    const csDesc = stripBasicHtml(
      catalog.itemField(
        frameId,
        'core_system.description',
        typeof rawCore.description === 'string' ? rawCore.description : ''
      )
    )
    const csActiveName = catalog.itemField(
      frameId,
      'core_system.active_name',
      typeof rawCore.active_name === 'string' ? rawCore.active_name : ''
    )
    const csActiveEffect = stripBasicHtml(
      catalog.itemField(
        frameId,
        'core_system.active_effect',
        typeof rawCore.active_effect === 'string' ? rawCore.active_effect : ''
      )
    )
    const csPassiveName = catalog.itemField(
      frameId,
      'core_system.passive_name',
      typeof rawCore.passive_name === 'string' ? rawCore.passive_name : ''
    )
    const csPassiveEffect = stripBasicHtml(
      catalog.itemField(
        frameId,
        'core_system.passive_effect',
        typeof rawCore.passive_effect === 'string' ? rawCore.passive_effect : ''
      )
    )
    const csActivation =
      typeof rawCore.activation === 'string' && rawCore.activation.trim()
        ? rawCore.activation.trim()
        : 'Protocol'
    if (csName || csActiveName || csActiveEffect || csPassiveEffect || csDesc) {
      coreSystem = {
        name: csName || csActiveName || 'Sistema CORE',
        description: csDesc,
        activeName: csActiveName || csName,
        activeEffect: csActiveEffect,
        activation: csActivation,
        ...(csPassiveName ? { passiveName: csPassiveName } : {}),
        ...(csPassiveEffect ? { passiveEffect: csPassiveEffect } : {}),
      }
    }
  }

  const rawTraits = Array.isArray(frame.traits)
    ? frame.traits
    : Array.isArray(embeddedFrame.traits)
      ? embeddedFrame.traits
      : []
  const frameTraits: ActiveFrameTraitView[] = []
  rawTraits.forEach((tr, idx) => {
    if (!isRec(tr)) return
    const rawName = typeof tr.name === 'string' ? tr.name.trim() : ''
    if (!rawName) return
    const slug = toTranslationSlug(rawName)
    const trKey = slug ? `trait_${slug}` : `trait_${idx}`
    const name = catalog.itemField(frameId, `${trKey}.name`, rawName)
    const fallbackEffectDetail =
      Array.isArray(tr.active_effects) &&
      isRec(tr.active_effects[0]) &&
      typeof tr.active_effects[0].detail === 'string'
        ? tr.active_effects[0].detail
        : ''
    const rawDesc = typeof tr.description === 'string' ? tr.description : fallbackEffectDetail
    const description = stripBasicHtml(catalog.itemField(frameId, `${trKey}.description`, rawDesc))
    const useVal = typeof tr.use === 'string' && tr.use.trim() ? tr.use.trim() : undefined
    frameTraits.push({
      name,
      description,
      ...(useVal ? { use: useVal } : {}),
    })
  })

  return {
    kind: 'pilot',
    id,
    name: String(raw.name || 'Piloto'),
    callsign: String(raw.callsign || raw.name || 'PILOTO'),
    level,
    grit,
    portrait: pilotPortrait,
    mechId: String(mech.id || `${id}_mech`),
    mechName: hasMech
      ? String(mech.name || catalog.itemName(frameId, String(frame.name ?? frameId)))
      : 'Sem Mech',
    frameId,
    frameName: hasMech ? catalog.itemName(frameId, String(frame.name ?? frameId)) : 'Sem Chassi',
    mechPortrait,
    hase,
    combatStats: {
      size,
      speed,
      evasion,
      edef,
      saveTarget,
      sensorRange,
      techAttack,
      armor,
    },
    vitals: {
      hp: Math.max(0, Math.min(maxHp, currentHp)),
      maxHp,
      armor,
      overshield: Math.max(0, overshield),
      burn: Math.max(0, burn),
      heat: Math.max(0, currentHeat),
      heatcap: maxHeat,
      structure: Math.max(0, Math.min(maxStructure, currentStructure)),
      maxStructure,
      stress: Math.max(0, Math.min(maxStress, currentStress)),
      maxStress,
      repairs: Math.max(0, Math.min(maxRepairs, currentRepairs)),
      maxRepairs,
    },
    economy: createFreshTurnEconomy(
      mech.current_overcharge !== undefined
        ? num(mech.current_overcharge, 0)
        : hasInitializedV3Stats
          ? num(v3Cur?.overcharge, 0)
          : 0
    ),
    statuses,
    weapons,
    systems,
    talents,
    coreBonusNames,
    corePowerReady,
    ...(coreSystem ? { coreSystem } : {}),
    ...(frameTraits.length > 0 ? { frameTraits } : {}),
    rawSource: raw,
    updatedAt: Date.now(),
  }
}

export function hydrateNpcSheet(
  rawInput: Record<string, unknown>,
  catalog: ResolvedCatalog,
  sideOverride?: 'enemy' | 'ally' | 'neutral'
): ActiveNpcSheet {
  const raw = unwrapCompconPayload(rawInput) ?? rawInput
  const id = String(raw.id || `npc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`)
  const tierVal = Math.max(1, Math.min(3, Math.trunc(num(raw.tier, 1)))) as 1 | 2 | 3

  const rawClass = raw.class
  const classId = typeof rawClass === 'string' ? rawClass : isRec(rawClass) ? String(rawClass.id ?? '') : ''
  const embeddedClass = isRec(rawClass) && isRec(rawClass.data) ? rawClass.data : {}
  const catalogClass = catalog.get('npc_classes', classId) ?? {}
  const npcClass = { ...embeddedClass, ...catalogClass }
  const stats = (isRec(npcClass.stats) ? npcClass.stats : isRec(embeddedClass.stats) ? embeddedClass.stats : {}) as Record<
    string,
    unknown
  >

  const templates = Array.isArray(raw.templates)
    ? raw.templates
        .map(t => (typeof t === 'string' ? t : isRec(t) ? String(t.id ?? '') : ''))
        .filter(Boolean)
    : []

  const isElite = templates.includes('npct_elite')
  const isUltra = templates.includes('npct_ultra')
  const isVeteran = templates.includes('npct_veteran')

  // COMP/CON v3 NPCs may store precomputed stats under combat_data.stats
  const v3CombatData = isRec(raw.combat_data) ? raw.combat_data : null
  const v3Stats = v3CombatData && isRec(v3CombatData.stats) ? v3CombatData.stats : null
  const v3Max = v3Stats && isRec(v3Stats.max) ? v3Stats.max : null
  const v3Cur = v3Stats && isRec(v3Stats.current) ? v3Stats.current : null
  const hasClassStats = Object.keys(stats).length > 0
  const useV3MaxFallback = !hasClassStats && Boolean(v3Max && num(v3Max.hp, 0) > 0)

  const baseStructure = hasClassStats
    ? tierPick(stats.structure, tierVal, 1)
    : useV3MaxFallback
      ? num(v3Max?.structure, 1)
      : 1
  const baseStress = hasClassStats
    ? tierPick(stats.stress, tierVal, 1)
    : useV3MaxFallback
      ? num(v3Max?.stress, 1)
      : 1
  const maxStructure = isUltra ? 4 : isElite || isVeteran ? Math.max(2, baseStructure) : baseStructure
  const maxStress = isUltra ? 4 : isElite ? Math.max(2, baseStress) : baseStress
  const activations = isUltra || isElite
    ? 2
    : hasClassStats
      ? tierPick(stats.activations, tierVal, 1)
      : useV3MaxFallback
        ? num(v3Max?.activations, 1)
        : 1

  const maxHp = hasClassStats
    ? tierPick(stats.hp, tierVal, 10) + (isUltra ? 5 : 0)
    : useV3MaxFallback
      ? num(v3Max?.hp, 10)
      : 10
  const maxHeat = hasClassStats
    ? tierPick(stats.heatcap, tierVal, 6)
    : useV3MaxFallback
      ? num(v3Max?.heatcap, 6)
      : 6
  const armor = hasClassStats ? tierPick(stats.armor, tierVal, 0) : useV3MaxFallback ? num(v3Max?.armor, 0) : 0
  const evasion = hasClassStats ? tierPick(stats.evade, tierVal, 8) : useV3MaxFallback ? num(v3Max?.evasion, 8) : 8
  const edef = hasClassStats ? tierPick(stats.edef, tierVal, 8) : useV3MaxFallback ? num(v3Max?.edef, 8) : 8
  const speed = hasClassStats ? tierPick(stats.speed, tierVal, 4) : useV3MaxFallback ? num(v3Max?.speed, 4) : 4
  const saveTarget = hasClassStats
    ? tierPick(stats.save, tierVal, 10)
    : useV3MaxFallback
      ? num(v3Max?.saveTarget, 10)
      : 10
  const sensorRange = hasClassStats
    ? tierPick(stats.sensor, tierVal, 10)
    : useV3MaxFallback
      ? num(v3Max?.sensorRange, 10)
      : 10
  const size = hasClassStats ? tierPick(stats.size, tierVal, 1) : useV3MaxFallback ? num(v3Max?.size, 1) : 1

  const rawItems = Array.isArray(raw.items)
    ? (raw.items as Record<string, unknown>[])
    : Array.isArray(raw.features)
      ? (raw.features as Record<string, unknown>[])
      : []

  const features: ActiveNpcFeatureView[] = rawItems
    .map(entry => {
      if (!isRec(entry)) return null
      const fid = String(entry.itemID ?? entry.id ?? '')
      if (!fid) return null
      const embedded = isRec(entry.data) ? entry.data : {}
      const catalogDef = catalog.get('npc_features', fid) ?? {}
      const def = { ...embedded, ...catalogDef }
      const rawDamage = Array.isArray(def.damage) ? (def.damage as Record<string, unknown>[]) : []
      const rawRange = Array.isArray(def.range) ? (def.range as Record<string, unknown>[]) : []
      const rawTags = Array.isArray(def.tags) ? (def.tags as Record<string, unknown>[]) : []
      const tags = resolveTags(catalog, rawTags)
      const rechargeTag = tags.find(t => t.id.toLowerCase() === 'tg_recharge' || /recharge|recarga/i.test(t.name))
      const rechargeVal =
        typeof def.recharge === 'number'
          ? def.recharge
          : rechargeTag
            ? Number.parseInt(String(rechargeTag.val ?? rechargeTag.name).match(/\d+/)?.[0] ?? '0', 10) || undefined
            : undefined
      return {
        id: fid,
        name: catalog.itemName(fid, String(entry.flavorName || def.name || fid)),
        type: String(def.type ?? 'Feature'),
        effect: resolveEffectText(def, catalog, fid),
        charged: entry.charged !== false,
        destroyed: Boolean(entry.destroyed),
        uses: typeof entry.uses === 'number' ? entry.uses : undefined,
        recharge: rechargeVal,
        tags,
        attackBonus: def.attack_bonus !== undefined ? tierPick(def.attack_bonus, tierVal, 0) : undefined,
        accuracy: def.accuracy !== undefined ? tierPick(def.accuracy, tierVal, 0) : undefined,
        damage: rawDamage.map(d => ({
          type: String(d.type ?? 'Kinetic'),
          val: Array.isArray(d.damage)
            ? tierPick(d.damage, tierVal, 0)
            : Array.isArray(d.val)
              ? tierPick(d.val, tierVal, 0)
              : String(d.val ?? 0),
        })),
        range: rawRange.map(r => ({ type: String(r.type ?? 'Range'), val: num(r.val, 0) })),
      } as ActiveNpcFeatureView
    })
    .filter((f): f is ActiveNpcFeatureView => f !== null)

  const rawNpcType = String(raw.npcType || 'unit').toLowerCase()
  const npcType: 'unit' | 'doodad' | 'eidolon' =
    rawNpcType === 'doodad' || rawNpcType === 'eidolon' ? rawNpcType : 'unit'

  const rawSide = sideOverride ?? (raw.side === 'ally' || raw.side === 'neutral' ? raw.side : 'enemy')
  const hasInitializedV3Cur = Boolean(v3Max && v3Cur && num(v3Max.hp, 0) > 0)

  return {
    kind: 'npc',
    npcType,
    id,
    name: String(raw.name || catalog.itemName(classId, String(npcClass.name ?? 'NPC'))),
    classId,
    className: catalog.itemName(classId, String(npcClass.name ?? classId)),
    role: String(npcClass.role ?? 'NPC'),
    tier: tierVal,
    side: rawSide,
    portrait: pickPortrait(raw),
    activations,
    hase: {
      hull: hasClassStats ? tierPick(stats.hull, tierVal, 0) : useV3MaxFallback ? num(v3Max?.hull, 0) : 0,
      agi: hasClassStats ? tierPick(stats.agility, tierVal, 0) : useV3MaxFallback ? num(v3Max?.agi, 0) : 0,
      sys: hasClassStats ? tierPick(stats.systems, tierVal, 0) : useV3MaxFallback ? num(v3Max?.sys, 0) : 0,
      eng: hasClassStats ? tierPick(stats.engineering, tierVal, 0) : useV3MaxFallback ? num(v3Max?.eng, 0) : 0,
    },
    combatStats: {
      size,
      speed,
      evasion,
      edef,
      saveTarget,
      sensorRange,
      armor,
    },
    vitals: {
      hp:
        raw.current_hp !== undefined
          ? num(raw.current_hp, maxHp)
          : hasInitializedV3Cur
            ? Math.min(maxHp, num(v3Cur?.hp, maxHp))
            : maxHp,
      maxHp,
      armor,
      overshield:
        raw.overshield !== undefined ? num(raw.overshield, 0) : hasInitializedV3Cur ? num(v3Cur?.overshield, 0) : 0,
      burn: raw.burn !== undefined ? num(raw.burn, 0) : hasInitializedV3Cur ? num(v3Cur?.burn, 0) : 0,
      heat: raw.current_heat !== undefined ? num(raw.current_heat, 0) : hasInitializedV3Cur ? num(v3Cur?.heat, 0) : 0,
      heatcap: maxHeat,
      structure:
        raw.current_structure !== undefined
          ? num(raw.current_structure, maxStructure)
          : hasInitializedV3Cur && num(v3Max?.structure, 0) > 0
            ? Math.min(maxStructure, num(v3Cur?.structure, maxStructure))
            : maxStructure,
      maxStructure,
      stress:
        raw.current_stress !== undefined
          ? num(raw.current_stress, maxStress)
          : hasInitializedV3Cur && num(v3Max?.stress, 0) > 0
            ? Math.min(maxStress, num(v3Cur?.stress, maxStress))
            : maxStress,
      maxStress,
      repairs: 0,
      maxRepairs: 0,
    },
    statuses: normalizeStatuses(raw.statuses ?? v3CombatData?.statuses),
    features,
    rawSource: raw,
    updatedAt: Date.now(),
  }
}

export function hydrateEncounterData(
  rawInput: Record<string, unknown>,
  catalog: ResolvedCatalog
): ActiveEncounterData {
  const raw = unwrapCompconPayload(rawInput) ?? rawInput
  const id = String(raw.id || `enc_${Date.now()}`)

  const rawSitrep = raw.sitrep
  const sitrepId = typeof rawSitrep === 'string' ? rawSitrep : isRec(rawSitrep) ? String(rawSitrep.id ?? '') : ''
  const sitrepFallback = isRec(rawSitrep) && typeof rawSitrep.name === 'string' ? rawSitrep.name : sitrepId

  const rawEnv = raw.environment
  const environmentId = typeof rawEnv === 'string' ? rawEnv : isRec(rawEnv) ? String(rawEnv.id ?? '') : ''
  const envFallback = isRec(rawEnv) && typeof rawEnv.name === 'string' ? rawEnv.name : environmentId

  const normalizeSide = (v: unknown): 'enemy' | 'ally' | 'neutral' => {
    const s = String(v ?? '').toLowerCase()
    if (s === 'ally' || s === 'allied' || s === 'friendly') return 'ally'
    if (s === 'neutral') return 'neutral'
    return 'enemy'
  }

  const parseNpcList = (list: unknown): ActiveNpcSheet[] => {
    if (!Array.isArray(list)) return []
    const out: ActiveNpcSheet[] = []
    for (const entry of list) {
      if (!isRec(entry)) continue
      const side = normalizeSide(entry.side)
      const npcRaw = isRec(entry.actor)
        ? entry.actor
        : isRec(entry.npc)
          ? entry.npc
          : entry
      out.push(hydrateNpcSheet(npcRaw, catalog, side))
    }
    return out
  }

  const npcs: ActiveNpcSheet[] = []
  const reinforcements: ActiveNpcSheet[] = []

  if (Array.isArray(raw.combatants)) {
    for (const entry of raw.combatants) {
      if (!isRec(entry)) continue
      const side = normalizeSide(entry.side)
      const npcRaw = isRec(entry.actor)
        ? entry.actor
        : isRec(entry.npc)
          ? entry.npc
          : entry
      const hydrated = hydrateNpcSheet(npcRaw, catalog, side)
      if (entry.reinforcement) {
        reinforcements.push(hydrated)
      } else {
        npcs.push(hydrated)
      }
    }
  } else {
    npcs.push(...parseNpcList(raw.npcs))
    reinforcements.push(...parseNpcList(raw.reinforcements))
  }

  return {
    kind: 'encounter',
    id,
    name: String(raw.name || 'Encontro Importado'),
    sitrepId,
    sitrepName: sitrepId ? catalog.itemName(sitrepId, sitrepFallback) : sitrepFallback,
    environmentId,
    environmentName: environmentId ? catalog.itemName(environmentId, envFallback) : envFallback,
    npcs,
    reinforcements,
    updatedAt: Date.now(),
  }
}
