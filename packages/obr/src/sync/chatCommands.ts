import { rollDamageExpression, rollLancerD20, type DamageType } from '@lancer-lite/engine'

export type TableChatCategory = 'chat' | 'roll' | 'attack' | 'damage' | 'check' | 'structure' | 'heat' | 'system' | 'whisper'

export interface ChatDamageLine {
  amount: number
  type: DamageType
}

export interface ChatDamagePayload {
  lines: ChatDamageLine[]
  ap?: boolean
  paracausal?: boolean
}

export interface TableChatMessage {
  id: string
  senderId: string
  senderName: string
  senderRole: 'GM' | 'PLAYER'
  category: TableChatCategory
  title: string
  detail: string
  rollTotal?: number
  rollBreakdown?: string
  isCrit?: boolean
  whisperTo?: 'GM' | string
  actorName?: string
  damageData?: ChatDamagePayload
  timestamp: number
}

export type ParsedChatCommand =
  | { kind: 'clear' }
  | { kind: 'whisper_gm'; text: string }
  | { kind: 'roll'; message: Omit<TableChatMessage, 'id' | 'senderId' | 'senderName' | 'senderRole' | 'timestamp'> }
  | { kind: 'chat'; text: string }
  | { kind: 'error'; error: string }

/**
 * Parses slash commands typed in the Table Chat:
 * - `/clear`
 * - `/w gm <msg>` or `/gm <msg>`
 * - `/r <expr>` or `/roll <expr>` (supports `1d20+2 +1acc`, `2d6+3`, `1d6`, `d20 -2diff`)
 */
export function parseChatCommand(rawInput: string): ParsedChatCommand {
  const input = rawInput.trim()
  if (!input) return { kind: 'error', error: 'Mensagem vazia.' }

  if (/^\/clear$/i.test(input)) {
    return { kind: 'clear' }
  }

  const whisperMatch = input.match(/^\/(?:w\s+gm|gm)\s+(.+)$/i)
  if (whisperMatch) {
    return { kind: 'whisper_gm', text: whisperMatch[1].trim() }
  }

  const rollMatch = input.match(/^\/(?:r|roll)\s+(.+)$/i)
  if (rollMatch) {
    const expr = rollMatch[1].trim()
    return evaluateRollCommand(expr)
  }

  return { kind: 'chat', text: input }
}

function evaluateRollCommand(expr: string): ParsedChatCommand {
  // Check if it looks like a LANCER d20 roll: `1d20`, `d20+3`, `1d20 +2 +1acc`, `d20 -1diff`
  const d20Match = expr.match(
    /^(?:1)?d20(?:\s*([+-]\s*\d+))?(?:\s+([+-]\d+)\s*(acc|diff|prec|dif))?(?:\s+(.*))?$/i
  )
  if (d20Match) {
    const flatMod = d20Match[1] ? Number(d20Match[1].replace(/\s+/g, '')) : 0
    let accDiff = 0
    if (d20Match[2] && d20Match[3]) {
      const n = Number(d20Match[2])
      const tag = d20Match[3].toLowerCase()
      accDiff = tag.startsWith('dif') ? -Math.abs(n) : Math.abs(n)
    }
    const label = d20Match[4]?.trim() || `Rolagem ${expr}`
    const result = rollLancerD20({
      modifier: flatMod,
      accuracy: accDiff > 0 ? accDiff : 0,
      difficulty: accDiff < 0 ? Math.abs(accDiff) : 0,
    })
    const diceDetail =
      result.accDiffDice.length > 0
        ? `d20(${result.rawD20}) ${result.netAccDiff > 0 ? '+' : '-'} d6[${result.accDiffDice.join(',')}] (${result.formula})`
        : `d20(${result.rawD20}) (${result.formula})`
    return {
      kind: 'roll',
      message: {
        category: 'check',
        title: label,
        detail: diceDetail,
        rollTotal: result.total,
        rollBreakdown: diceDetail,
        isCrit: result.isCrit,
      },
    }
  }

  // Otherwise evaluate as a standard dice expression (e.g. 2d6+3, 1d3, 3d6)
  if (/\d*d\d+/i.test(expr) || /^\d+$/.test(expr)) {
    const normalized = expr.replace(/^d(\d+)/i, '1d$1')
    const dmg = rollDamageExpression(normalized)
    const detail =
      dmg.keptRolls.length > 0
        ? `[${dmg.keptRolls.join('+')}]${dmg.flatBonus ? ` + ${dmg.flatBonus}` : ''} (${dmg.formula})`
        : `${dmg.total} (${dmg.formula})`
    return {
      kind: 'roll',
      message: {
        category: 'damage',
        title: `Rolagem ${expr}`,
        detail,
        rollTotal: dmg.total,
        rollBreakdown: detail,
        damageData: dmg.total > 0 ? { lines: [{ amount: dmg.total, type: 'Kinetic' }] } : undefined,
      },
    }
  }

  return {
    kind: 'error',
    error: `Expressão inválida: "${expr}". Use ex: /r 1d20+2 +1acc ou /r 2d6+3`,
  }
}

export function createChatMessage(
  partial: Omit<TableChatMessage, 'id' | 'timestamp'> & { id?: string; timestamp?: number }
): TableChatMessage {
  return {
    ...partial,
    id: partial.id ?? `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: partial.timestamp ?? Date.now(),
  }
}
