import { HttpError, reply, type Data, type Reply, type Request } from './common.ts'
import type { Kanban, KanbanEvent } from './kanban/index.ts'

/** Where a project is: enough to say who reaches it. */
export type Spot = { host: string; path: string }
export type Scope = {
  /** Undefined means the whole account. */
  sees?: (spot: Spot) => boolean
  /** Whether everything of this machine is seen, whatever the project. */
  whole?: (host: string) => boolean
  /** Adds to a card what is of who is asking, such as having asked for it. */
  mark?: (card: Data) => Data
  /** Whether whoever is asking may already run commands on this machine. */
  commands: (host: string) => boolean
  /** Whether host.json of this machine closes the operations. Then no command is saved for it to run, whoever asks. */
  locked?: (host: string) => boolean
}

const SETTINGS = [(data: Data) => data.testCommand, (data: Data) => data.deployCommand, (data: Data) => data.dev?.deployCommand]
/** Read the same way as the board reads it: a path that means two things would go around the check. */
const routeOf = (path: string) => {
  const clean = path.split('?', 1)[0], at = clean.lastIndexOf('/kanban/')
  return (at < 0 ? clean : clean.slice(at + 7)).replace(/\/$/, '') || '/'
}
/** Of which card each picture is, learned from the cards that were read. The answer with the picture only says the machine. */
const pictures = new WeakMap<object, Map<string, string>>()
const plain = (value: unknown) => String(value ?? '').trim()

/**
 * The board as one credential may see and change it. A device paired with a code belongs to that machine only, so what
 * belongs to another machine does not exist for it. Commands saved here run on the machine, so changing them asks for the same as the terminal.
 */
export function scopeKanban(kanban: Kanban, { sees: reached, whole = () => false, mark = card => card, commands, locked }: Scope): Kanban {
  const sees = (project: Data | undefined) => !reached || (Boolean(project) && reached({ host: String(project!.host), path: String(project!.path) }))
  const get = (path: string) => kanban.handleClient({ method: 'GET', path: '/v1/kanban' + path, token: '' })
  const spots = new Map<string, Data | undefined>()
  if (!pictures.has(kanban.handleClient)) pictures.set(kanban.handleClient, new Map())
  const cardOf = pictures.get(kanban.handleClient)!
  const learn = (card: string, events: Data[]) => { for (const event of events) for (const image of event?.images ?? []) { cardOf.delete(image.id); cardOf.set(image.id, card); if (cardOf.size > 5000) cardOf.delete(cardOf.keys().next().value!) } }

  async function cardSpot(id: string): Promise<Data | undefined> {
    if (!spots.has(id)) spots.set(id, (await get('/cards/' + encodeURIComponent(id))).body.card?.project)
    return spots.get(id)
  }
  async function projectOf(id: unknown): Promise<Data> {
    const project = ((await get('/projects')).body.projects ?? []).find((item: Data) => item.id === String(id).toLowerCase())
    if (!project || !sees(project)) throw new HttpError(404, 'Projeto não encontrado.')
    return project
  }
  async function visible(item: KanbanEvent): Promise<boolean> {
    if (item.type === 'controls') return true
    if (item.type === 'project') return sees(item.project)
    if (item.type === 'card') { spots.set(item.card.id, item.card.project); return sees(item.card.project) }
    return typeof item.card === 'string' && sees(await cardSpot(item.card))
  }
  /** The card that comes before may be of a project that whoever is asking does not reach: then only its number goes, which is what holds this one. */
  const shown = (card: Data): Data => mark(card.after?.project && !sees(card.after.project) ? { ...card, after: { ...card.after, title: null, project: null } } : card)
  const told = (item: KanbanEvent): KanbanEvent => item.type === 'card' && item.card ? { ...item, card: shown(item.card) } : item
  async function only(items: KanbanEvent[]): Promise<KanbanEvent[]> {
    const found: KanbanEvent[] = []
    for (const item of items) if (await visible(item)) found.push(told(item))
    return found
  }

  async function check(request: Request, path: string) {
    const body: Data = request.body ?? {}
    const settings = request.method === 'PATCH' ? /^\/projects\/([^/]+)$/.exec(path) : null
    if (settings && SETTINGS.some(read => read(body) !== undefined)) {
      const project = await projectOf(settings[1])
      const changed = SETTINGS.filter(read => read(body) !== undefined && plain(read(body)) !== plain(read(project)))
      if (changed.length && !commands(project.host)) {
        throw new HttpError(403, 'Os comandos de teste e de publicação rodam na máquina. Abra o Terminal, confirme a senha do site e salve de novo.', { elevate: true })
      }
      // Taking a command out runs nothing.
      if (changed.some(read => plain(read(body))) && locked?.(project.host)) {
        throw new HttpError(403, 'Esta máquina não aceita operações pelo painel, e os comandos de teste e de publicação rodam nela. Só se destrava no host.json dela.', { lock: 'ops' })
      }
    }
    if (!reached) return
    const card = /^\/cards\/([^/]+)/.exec(path)
    const project = /^\/projects\/([^/]+)/.exec(path)
    if (card && !sees(await cardSpot(card[1]))) throw new HttpError(404, 'Card não encontrado.')
    if (project) await projectOf(project[1])
    const wanted = path.startsWith('/cards') ? body.project : undefined
    if (wanted !== undefined) await projectOf(typeof wanted === 'object' ? wanted?.id : wanted)
    if (path.startsWith('/cards') && typeof body.after === 'string' && !sees(await cardSpot(body.after))) throw new HttpError(404, 'Card não encontrado.')
    if (path === '/controls') throw new HttpError(403, 'A pausa geral vale para todas as máquinas. Use o console na web ou um aparelho liberado com a senha do site.')
  }

  async function events(from: Parameters<Kanban['events']>[0] = {}): ReturnType<Kanban['events']> {
    if (!reached) { const page = await kanban.events(from); return { ...page, events: page.events.map(told) } }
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
    if (answer.status >= 300) return answer
    const body: Data = answer.body
    const detail = request.method === 'GET' ? /^\/cards\/([^/]+)$/.exec(path) : null
    if (detail) learn(detail[1], body.events ?? [])
    if (body.card?.id) return { ...answer, body: { ...body, card: shown(body.card) } }
    if (!reached || request.method !== 'GET') return body.cards ? { ...answer, body: { ...body, cards: body.cards.map(shown) } } : answer
    if (path === '/board' || path === '/projects') {
      return { ...answer, body: { ...body, projects: body.projects.filter((item: Data) => sees(item)),
        ...(body.cards ? { cards: body.cards.filter((item: Data) => sees(item.project)).map(shown) } : {}) } }
    }
    if (path === '/events') return { ...answer, body: { ...body, events: await only(body.events) } }
    // Who sees only part of a machine gets the pictures of the cards that were read, since the answer does not say of which project it is.
    if (path.startsWith('/evidence/') && !whole(body.host)) {
      const card = cardOf.get(path.slice(10))
      if (!card || !sees(await cardSpot(card))) return reply({ error: 'Imagem não encontrada.' }, 404)
    }
    return answer
  }

  return {
    ...kanban, handleClient, events,
    live: async () => only(await kanban.live()),
    subscribe(listener) {
      if (!reached) return kanban.subscribe(item => listener(told(item)))
      // One at a time, so a lookup never lets a later event pass an earlier one.
      let queue = Promise.resolve()
      let ended = false
      const stop = kanban.subscribe(item => {
        queue = queue.then(async () => { if (await visible(item) && !ended) listener(told(item)) }).catch(() => {})
      })
      return () => { ended = true; stop() }
    },
  }
}
