import { dayKey } from '@/lib/time'
import type { Review } from '../../../../shared/slash'
import type { Message } from '@/lib/types'

export type TimelineItem =
  | { key: string; kind: 'day'; at: number }
  | { key: string; kind: 'message'; message: Message }
  | { key: string; kind: 'tools'; messages: Message[] }
  | { key: string; kind: 'review'; message: Message; review: Review }

/**
 * A última mensagem do sistema costuma ser o motivo da parada, que o aviso logo acima do campo de mensagem já mostra
 * com a ação para retomar: com o aviso à vista ela sai da lista, para o motivo não aparecer duas vezes.
 */
export function withoutStopEcho(messages: Message[], stop: string | undefined): Message[] {
  const last = messages.at(-1)
  return stop && last?.role === 'system' && last.text.trim() === stop.trim() ? messages.slice(0, -1) : messages
}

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
    // O que a revisão achou fica à vista, fora do grupo de ações.
    if (message.tool?.review) items.push({ key: 'r' + message.sequence, kind: 'review', message, review: message.tool.review })
    else if (message.role === 'tool') {
      if (last?.kind === 'tools') last.messages.push(message)
      else items.push({ key: 't' + message.sequence, kind: 'tools', messages: [message] })
    } else items.push({ key: 'm' + message.sequence, kind: 'message', message })
  }
  return { items, children }
}
