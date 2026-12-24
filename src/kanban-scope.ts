import { HttpError, reply, type Data, type Reply, type Request } from './common.ts'
import type { Kanban, KanbanEvent } from './kanban/index.ts'

export type Scope = {
  /** Undefined means the whole account. */
  hosts?: Set<string>
  /** Whether whoever is asking may already run commands on this PC. */
  commands: (host: string) => boolean
}

const SETTINGS = [(data: Data) => data.testCommand, (data: Data) => data.deployCommand, (data: Data) => data.dev?.deployCommand]
/** Read the same way as the board reads it: a path that means two things would go around the check. */
const routeOf = (path: string) => {
  const clean = path.split('?', 1)[0], at = clean.lastIndexOf('/kanban/')
  return (at < 0 ? clean : clean.slice(at + 7)).replace(/\/$/, '') || '/'
}
const plain = (value: unknown) => String(value ?? '').trim()

/**
 * The board as one credential may see and change it. A device paired with a code belongs to that PC only, so what
 * belongs to another PC does not exist for it. Commands saved here run on the PC, so changing them asks for the same as the terminal.
 */
export function scopeKanban(kanban: Kanban, { hosts, commands }: Scope): Kanban {
  const sees = (host: unknown) => !hosts || hosts.has(String(host))
  const get = (path: string) => kanban.handleClient({ method: 'GET', path: '/v1/kanban' + path, token: '' })
  const hostOf = new Map<string, string>()

  async function cardHost(id: string): Promise<string> {
    let host = hostOf.get(id)
    if (host === undefined) {
      host = String((await get('/cards/' + encodeURIComponent(id))).body.card?.project.host ?? '')
      hostOf.set(id, host)
    }
    return host
  }
  async function projectOf(id: unknown): Promise<Data> {
    const project = ((await get('/projects')).body.projects ?? []).find((item: Data) => item.id === String(id).toLowerCase())
    if (!project || !sees(project.host)) throw new HttpError(404, 'Projeto não encontrado.')
    return project
  }
  async function visible(item: KanbanEvent): Promise<boolean> {
    if (item.type === 'controls') return true
    if (item.type === 'project') return sees(item.project.host)
    if (item.type === 'card') { hostOf.set(item.card.id, item.card.project.host); return sees(item.card.project.host) }
    return typeof item.card === 'string' && sees(await cardHost(item.card))
  }
  async function only(items: KanbanEvent[]): Promise<KanbanEvent[]> {
    const found: KanbanEvent[] = []
    for (const item of items) if (await visible(item)) found.push(item)
    return found
  }

  async function check(request: Request, path: string) {
    const body: Data = request.body ?? {}
    const settings = request.method === 'PATCH' ? /^\/projects\/([^/]+)$/.exec(path) : null
    if (settings && SETTINGS.some(read => read(body) !== undefined)) {
      const project = await projectOf(settings[1])
      if (SETTINGS.some(read => read(body) !== undefined && plain(read(body)) !== plain(read(project))) && !commands(project.host)) {
        throw new HttpError(403, 'Os comandos de teste e de publicação rodam no PC. Abra o Terminal, confirme a senha do site e salve de novo.', { elevate: true })
      }
    }
    if (!hosts) return
    const card = /^\/cards\/([^/]+)/.exec(path)
    const project = /^\/projects\/([^/]+)/.exec(path)
    if (card && !sees(await cardHost(card[1]))) throw new HttpError(404, 'Card não encontrado.')
    if (project) await projectOf(project[1])
    const wanted = path.startsWith('/cards') ? body.project : undefined
    if (wanted !== undefined) await projectOf(typeof wanted === 'object' ? wanted?.id : wanted)
    if (path === '/controls') throw new HttpError(403, 'A pausa geral vale para todos os PCs. Use o console na web ou um aparelho liberado com a senha do site.')
  }

  async function events(from: Parameters<Kanban['events']>[0] = {}): ReturnType<Kanban['events']> {
    if (!hosts) return kanban.events(from)
    const limit = from.limit ?? 500
    const found: KanbanEvent[] = []
    for (let after = from.after ?? 0; ;) {
      const page = await kanban.events({ ...from, after })
      found.push(...await only(page.events))
      // A short answer means the end of the feed, so a page left short by the filter is completed first.
      if (page.events.length < limit || found.length >= limit) return { ...page, events: found }
      after = page.events.at(-1)!.seq
    }
  }

  async function handleClient(request: Request): Promise<Reply> {
    const path = routeOf(request.path)
    try { await check(request, path) } catch (error) {
      if (error instanceof HttpError) return reply({ ...error.data, error: error.message }, error.status)
      throw error
    }
    const answer = await kanban.handleClient(request)
    if (!hosts || request.method !== 'GET' || answer.status !== 200) return answer
    const body: Data = answer.body
    if (path === '/board' || path === '/projects') {
      return { ...answer, body: { ...body, projects: body.projects.filter((item: Data) => sees(item.host)),
        ...(body.cards ? { cards: body.cards.filter((item: Data) => sees(item.project.host)) } : {}) } }
    }
    if (path === '/events') return { ...answer, body: { ...body, events: await only(body.events) } }
    // An image carries no PC in the answer of an older board; its random id only reaches who can see the card.
    if (path.startsWith('/evidence/') && body.host !== undefined && !sees(body.host)) return reply({ error: 'Imagem não encontrada.' }, 404)
    return answer
  }

  return {
    ...kanban, handleClient, events,
    live: async () => hosts ? only(await kanban.live()) : kanban.live(),
    subscribe(listener) {
      if (!hosts) return kanban.subscribe(listener)
      // One at a time, so a lookup never lets a later event pass an earlier one.
      let queue = Promise.resolve()
      let ended = false
      const stop = kanban.subscribe(item => {
        queue = queue.then(async () => { if (await visible(item) && !ended) listener(item) }).catch(() => {})
      })
      return () => { ended = true; stop() }
    },
  }
}
