import { HttpError, type Data, type Reply, type Request } from './common.ts'
import type { Kanban, KanbanEvent } from './kanban/index.ts'
import type { Push } from './push.ts'

const frame = (data: Data, seq?: number) => (seq === undefined ? '' : 'id: ' + seq + '\n') + 'data: ' + JSON.stringify(data) + '\n\n'

/** The board's own event stream: saved in the database, so it resumes even after the relay restarts. */
export function kanbanStream(kanban: Pick<Kanban, 'events' | 'subscribe'>, query: Record<string, string> = {}, allowed: () => boolean): Reply {
  return {
    status: 200, body: {},
    stream: async (write, signal) => {
      const late: KanbanEvent[] = []
      let ready = false, sent = 0
      let finish = () => {}
      const ended = new Promise<void>(resolve => { finish = resolve })
      const send = (item: KanbanEvent) => {
        if (item.seq <= sent) return
        sent = item.seq
        if (!write(frame(item, item.seq))) finish()
      }
      const stop = kanban.subscribe(item => { if (ready) send(item); else late.push(item) })
      const ping = setInterval(() => { if (!allowed()) finish(); else write(': ping\n\n') }, 15_000)
      signal.addEventListener('abort', finish, { once: true })
      if (signal.aborted) finish()
      try {
        const from = /^\d{1,15}$/.test(query.after ?? '') ? Number(query.after) : undefined
        let page = await kanban.events(from === undefined ? { after: 0, limit: 1 } : { after: from, epoch: query.epoch })
        write(frame({ type: 'hello', epoch: page.epoch, seq: page.seq }))
        if (from === undefined) sent = page.seq
        else if (page.reset) { write(frame({ type: 'reset' })); sent = page.seq }
        else {
          sent = from
          for (;;) {
            for (const item of page.events) send(item)
            if (page.events.length < 500) break
            page = await kanban.events({ after: sent, epoch: page.epoch })
          }
        }
        ready = true
        for (const item of late) send(item)
        await ended
      } finally {
        clearInterval(ping)
        signal.removeEventListener('abort', finish)
        stop()
      }
    },
  }
}

/** Rings when a card starts to need somebody, fails or is delivered; never twice for the same state. */
export async function kanbanNotices(kanban: Pick<Kanban, 'subscribe' | 'handleClient'>, push: Push) {
  const state = (card: Data) => card.column === 'delivered' ? 'delivered' : ['needs_you', 'failed'].includes(card.flag) ? String(card.flag) : ''
  const known = new Map<string, string>()
  const { body } = await kanban.handleClient({ method: 'GET', path: '/v1/kanban/board', token: '' })
  for (const card of body.cards ?? []) known.set(card.id, state(card))
  return kanban.subscribe(item => {
    if (item.type !== 'card') return
    const { card } = item, now = state(card)
    if (now === (known.get(card.id) ?? '')) return
    known.set(card.id, now)
    const tag = 'card:' + card.id
    push.cancel(tag)
    if (now) push.notify({ title: now === 'delivered' ? 'Entregue' : now === 'failed' ? 'Card falhou' : 'Precisa de você', body: `#${card.number} ${card.title}`.slice(0, 200), tag, hash: '#/kanban/' + card.id })
  })
}

export function kanbanRequest(kanban: Kanban | undefined, request: Request, allowed: () => boolean): Reply | Promise<Reply> {
  if (!allowed()) throw new HttpError(401, 'Entre com a senha do console.')
  if (!kanban) throw new HttpError(503, 'O Kanban ainda não foi configurado no intermediador.')
  return request.method === 'GET' && request.path === '/v1/kanban/events' ? kanbanStream(kanban, request.query, allowed) : kanban.handleClient(request)
}
