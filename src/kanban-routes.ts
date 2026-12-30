import { HttpError, type Data, type Reply, type Request } from './common.ts'
import { SITUATIONS, type Situation } from './contract.ts'
import type { Kanban, KanbanEvent } from './kanban/index.ts'
import type { Push } from './push.ts'

const frame = (data: Data, seq?: number) => (seq === undefined ? '' : 'id: ' + seq + '\n') + 'data: ' + JSON.stringify(data) + '\n\n'

/** The board's own event stream: saved in the database, so it resumes even after the relay restarts. */
export function kanbanStream(kanban: Pick<Kanban, 'events' | 'subscribe' | 'live'>, query: Record<string, string> = {}, allowed: () => boolean,
  /** Receives what ends the stream right away, and gives back what forgets it. */
  cut: (end: () => void) => () => void = () => () => {}): Reply {
  return {
    status: 200, body: {},
    stream: async (write, signal) => {
      const late: KanbanEvent[] = []
      let ready = false, sent = 0
      let finish = () => {}
      const ended = new Promise<void>(resolve => { finish = resolve })
      // Live values are not saved: they go without a number and the cursor of the reader stays where it was.
      const passing = ({ seq: _, ...item }: KanbanEvent) => { if (!write(frame(item))) finish() }
      const send = (item: KanbanEvent) => {
        if (item.type === 'card.live') return passing(item)
        if (item.seq <= sent) return
        sent = item.seq
        if (!write(frame(item, item.seq))) finish()
      }
      const stop = kanban.subscribe(item => { if (ready) send(item); else late.push(item) })
      const ping = setInterval(() => { if (!allowed()) finish(); else write(': ping\n\n') }, 15_000)
      signal.addEventListener('abort', finish, { once: true })
      const forget = cut(() => finish())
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
        for (const item of await kanban.live()) passing(item)
        await ended
      } finally {
        clearInterval(ping)
        signal.removeEventListener('abort', finish)
        forget()
        stop()
      }
    },
  }
}

/** A conversation that stopped with something open is not "Impedida": the notice says what to do about it. */
const titleOf = (card: Data): string => card.situation === 'blocked' && card.check ? card.check.state === 'pending' ? 'Falta terminar' : 'Confira antes de concluir' : SITUATIONS[card.situation as Situation].label

/**
 * Rings when a card enters a state the owner should know about; never twice for the same state. An open request is told by the
 * session that made it, and so is everything a conversation asks before it ends.
 */
export async function kanbanNotices(kanban: Pick<Kanban, 'subscribe' | 'handleClient'>, push: Push) {
  const state = (card: Data): string => {
    const situation = card.situation as Situation
    const worth = SITUATIONS[situation]?.needsYou || situation === 'done' || situation === 'delivered' || (situation === 'interrupted' && card.stoppedBy !== 'user')
    if (!worth || situation === 'permission' || (situation === 'question' && (card.origin === 'session' || card.hold === 'pending'))) return ''
    // Concluding a conversation by hand is a click of the owner, not news. One that the check concluded is.
    return situation === 'delivered' && card.origin === 'session' && card.check?.state !== 'complete' ? '' : situation + ':' + (card.situationAt ?? 0)
  }
  const known = new Map<string, string>()
  const projects = new Map<string, string>()
  const { body } = await kanban.handleClient({ method: 'GET', path: '/v1/kanban/board', token: '' })
  for (const card of body.cards ?? []) known.set(card.id, state(card))
  for (const project of body.projects ?? []) projects.set(project.id, project.pausedReason ?? '')
  return kanban.subscribe(item => {
    if (item.type === 'project') {
      const { id, name, pausedReason } = item.project
      if ((projects.get(id) ?? '') === (pausedReason ?? '')) return
      projects.set(id, pausedReason ?? '')
      const tag = 'project:' + id
      push.cancel(tag)
      if (pausedReason) push.notify({ title: { text: 'Projeto pausado' }, body: { text: '{{name}}: {{reason}}', params: { name, reason: pausedReason.slice(0, 200) } }, tag, hash: '#/kanban', to: { project: { host: item.project.host, path: item.project.path } } }, String(item.at))
      return
    }
    if (item.type !== 'card') return
    const { card } = item, now = state(card)
    if (now === (known.get(card.id) ?? '')) return
    known.set(card.id, now)
    const tag = 'card:' + card.id
    push.cancel(tag)
    // A provisional title is a piece of what the owner wrote, and a notice shows on a locked screen.
    const name = card.titleBy === 'auto' ? `Card #${card.number}` : `#${card.number} ${card.title}`
    if (now) push.notify({ title: { text: titleOf(card) }, body: { text: name.slice(0, 200) }, tag, hash: '#/kanban/' + card.id, to: { project: { host: card.project.host, path: card.project.path }, card: card.id } }, now)
  })
}

export function kanbanRequest(kanban: Kanban | undefined, request: Request, allowed: () => boolean, cut?: (end: () => void) => () => void): Reply | Promise<Reply> {
  if (!allowed()) throw new HttpError(401, 'Entre com a senha do console.')
  if (!kanban) throw new HttpError(503, 'O Kanban ainda não foi configurado no intermediador.')
  return request.method === 'GET' && request.path === '/v1/kanban/events' ? kanbanStream(kanban, request.query, allowed, cut) : kanban.handleClient(request)
}
