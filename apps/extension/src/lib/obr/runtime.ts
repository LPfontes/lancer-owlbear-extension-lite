import OBR from '@owlbear-rodeo/sdk'
import {
  createChatMessage,
  TableChatClient,
  TableSyncClient,
  type ChatDamagePayload,
  type TableChatCategory,
  type TableChatMessage,
} from '@lancer-lite/obr'
import {
  delayDice3DChat,
  emitDice3DRoll,
  isDice3DEnabled,
  type VisualDieSpec,
} from '../dice3d/dice3dStore.ts'

export interface ObrPlayerIdentity {
  ready: boolean
  id: string
  name: string
  role: 'GM' | 'PLAYER'
}

let cachedIdentity: ObrPlayerIdentity = {
  ready: false,
  id: `local_${Math.random().toString(36).slice(2, 8)}`,
  name: 'Piloto',
  role: 'GM', // In standalone local preview outside OBR, allow GM controls for testing
}

export async function resolvePlayerIdentity(): Promise<ObrPlayerIdentity> {
  if (!OBR.isAvailable) {
    cachedIdentity = { ...cachedIdentity, ready: true }
    return cachedIdentity
  }

  return new Promise<ObrPlayerIdentity>((resolve) => {
    OBR.onReady(async () => {
      let role: 'GM' | 'PLAYER' = 'PLAYER'
      let name = 'Piloto'
      let id = cachedIdentity.id
      try {
        role = await OBR.player.getRole()
      } catch {
        role = 'PLAYER'
      }
      try {
        name = (await OBR.player.getName()) || 'Piloto'
      } catch {
        name = 'Piloto'
      }
      try {
        id = OBR.player.id || id
      } catch {
        // keep fallback
      }
      cachedIdentity = { ready: true, id, name, role }
      resolve(cachedIdentity)
    })
  })
}

export function getCachedIdentity(): ObrPlayerIdentity {
  return cachedIdentity
}

let chatSingleton: TableChatClient | null = null
let syncSingleton: TableSyncClient | null = null

export function getTableChatClient(options?: { isBadgeWriter?: boolean }): TableChatClient {
  if (!chatSingleton) {
    chatSingleton = new TableChatClient(options)
  }
  return chatSingleton
}

export function getTableSyncClient(): TableSyncClient {
  if (!syncSingleton) {
    syncSingleton = new TableSyncClient()
  }
  return syncSingleton
}

export async function publishCombatChatRoll(input: {
  category: TableChatCategory
  title: string
  detail: string
  rollTotal?: number
  rollBreakdown?: string
  isCrit?: boolean
  actorName?: string
  whisperTo?: 'GM'
  damageData?: ChatDamagePayload
  visualDice?: VisualDieSpec[]
}): Promise<TableChatMessage> {
  const idInfo = cachedIdentity.ready ? cachedIdentity : await resolvePlayerIdentity()
  const chat = getTableChatClient()
  await chat.start()

  const msg = createChatMessage({
    senderId: idInfo.id,
    senderName: input.actorName || idInfo.name,
    senderRole: idInfo.role,
    category: input.category,
    title: input.title,
    detail: input.detail,
    rollTotal: input.rollTotal,
    rollBreakdown: input.rollBreakdown,
    isCrit: input.isCrit,
    actorName: input.actorName,
    whisperTo: input.whisperTo,
    damageData: input.damageData,
  })
  if (input.visualDice && input.visualDice.length > 0 && !input.whisperTo && isDice3DEnabled()) {
    void emitDice3DRoll({
      actorName: input.actorName || idInfo.name,
      title: input.title,
      total: input.rollTotal,
      isCrit: input.isCrit,
      dice: input.visualDice,
    })
    await delayDice3DChat()
  }
  await chat.sendMessage(msg)
  return msg
}
