import { dayKey } from '@/lib/time'
import type { Message } from '@/lib/types'

export type TimelineItem =
  | { key: string; kind: 'day'; at: number }
  | { key: string; kind: 'message'; message: Message }
  | { key: string; kind: 'tools'; messages: Message[] }

/** Agrupa ações seguidas, separa por dia e pendura as ações de subagentes na ação que os criou. */
export function buildTimeline(messages: Message[]): { items: TimelineItem[]; children: Map<string, Message[]> } {
  const ids = new Set(messages.flatMap(m => m.tool ? [m.tool.id] : []))
  const children = new Map<string, Message[]>()
  const items: TimelineItem[] = []
  let day = ''
  for (const message of messages) {
    const parent = message.tool?.parent
    if (parent && ids.has(parent)) { const list = children.get(parent); if (list) list.push(message); else children.set(parent, [message]); continue }
    if (message.at && dayKey(message.at) !== day) { day = dayKey(message.at); items.push({ key: 'd' + day, kind: 'day', at: message.at }) }
    const last = items.at(-1)
    if (message.role === 'tool') {
      if (last?.kind === 'tools') last.messages.push(message)
      else items.push({ key: 't' + message.sequence, kind: 'tools', messages: [message] })
    } else items.push({ key: 'm' + message.sequence, kind: 'message', message })
  }
  return { items, children }
}
