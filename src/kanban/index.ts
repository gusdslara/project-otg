import { placeOf } from '../../shared/forge.ts'
import { digest, HttpError, id, object, reply, string, type Data, type Reply, type Request } from '../common.ts'
import { act, advance, cardInput, cardView, checkDev, claim, claimable, Conflict, edit, ensureAgent, follow, inEnvironment, limited, live, message, move, observe, observedInput, order,
  projectAfter, projectInput, projectView, reportInput, sessionInput, spoke, uuid, webUrl, type Agent, type Card, type Change, type Context, type Entry, type Image, type Project } from './domain.ts'
import { decodePicture, MAX_THUMB, thumbnail, type Picture } from './evidence.ts'
import { APP_ROLE, bypasses, migrateBoard } from './migrate.ts'
import type { AddressByAi } from '../../shared/dev.ts'
import type { AddressAnswer, AddressAsk } from '../names/service.ts'
import type { DomainsAnswer } from '../names/talk.ts'
import { createAnswers } from '../projects/answers.ts'
import { provision, type NamesPort } from './names.ts'
import { Repository, type Row } from './repository.ts'
import { clip, mask } from './text.ts'

export type KanbanOptions = {
  databaseUrl: string
  /** Owner of the schema, when the service itself connects with a role that cannot run DDL. */
  migrationUrl?: string
  now?: () => number
  /** Single-tenant installation: always this one, never taken from a request. */
  tenantId?: string
  leaseMs?: number
  /** Without a call for this long, a machine is taken as turned off. It calls every 5 seconds. */
  awayMs?: number
  names?: NamesPort | (() => NamesPort | undefined)
  /** What a card asks for goes to the book of names, which keeps the limits. The board only says that the card is of that machine and still held by that run. */
  askName?: (input: AddressAsk) => Promise<AddressAnswer> | undefined
  /** The domains, for the AI of a conversation. It is not of the board, which only opens the door of the machines. */
  domains?: (machine: string, ask: Data) => Promise<DomainsAnswer> | undefined
  /** Whether the AI of a project may ask for an address. PATCH projects/:id, which is of who takes care of cards, does not reach it. */
  addressByAi?: (project: string, mode: AddressByAi, by: { token: string; machine: string }) => Promise<void>
  defaults?: { coder: Agent; reviewer: Agent }
  /** Looks from time to time at whether the production address of each project answers. Off, nothing is asked outside. */
  watchSites?: boolean
  onError?: (error: unknown) => void
}
/** "card.live" and the check of an address are never saved, so they carry sequence 0. */
export type KanbanEvent = Data & { seq: number; type: string }
export type Kanban = Awaited<ReturnType<typeof createKanban>>

const DEFAULT_TENANT = '00000000-0000-4000-8000-000000000001'
const FORGET_MS = 7 * 24 * 3_600_000
const MAX_PICTURES = { round: 30, card: 200 }
const DEFAULTS = {
  coder: { agent: 'claude', model: null, effort: null },
  reviewer: { agent: 'claude', model: 'claude-opus-5-5', effort: null },
}

/** Applies the migrations before returning: nothing can be served with an old schema. */
export async function createKanban(options: KanbanOptions) {
  const { default: pg } = await import('pg')
  const now = options.now ?? Date.now
  const tenant = uuid(options.tenantId ?? DEFAULT_TENANT, 'Tenant')
  const leaseMs = options.leaseMs ?? 60_000
  const awayMs = options.awayMs ?? 30_000
  const defaults = options.defaults ?? DEFAULTS
  // After a restart of the relay every machine gets the full time to call again.
  const booted = now()
  const calls = new Map<string, number>()
  const seen = (host: string) => now() - (calls.get(host) ?? booted) <= awayMs

  const owner = new pg.Client({ connectionString: options.migrationUrl ?? options.databaseUrl, connectionTimeoutMillis: 10_000 })
  await owner.connect()
  try { await migrateBoard(owner) } finally { await owner.end() }

  const pool = new pg.Pool({ connectionString: options.databaseUrl, max: 8, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 20_000 })
  pool.on('error', (error: unknown) => options.onError?.(error))
  const listeners = new Set<(event: KanbanEvent) => void>()
  let closing: Promise<void> | undefined
  let demote = false
  let published = 0
  let epoch = ''
  /** Cards with news only for who is watching now. */
  const moving = new Set<string>()

  async function transaction<T>(work: (repo: Repository) => Promise<T>, begin = 'begin'): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const client = await pool.connect()
      let broken: Error | undefined
      try {
        await client.query(begin)
        if (demote) await client.query('set local role ' + APP_ROLE)
        await client.query("select set_config('app.tenant_id', $1, true)", [tenant])
        const repo = new Repository(client, tenant, now(), seen)
        const result = await work(repo)
        const { news, quiet } = await repo.flush()
        await client.query('commit')
        for (const card of quiet) moving.add(card)
        if (news || quiet.length) void publish()
        return result
      } catch (error) {
        await client.query('rollback').catch(failure => { broken = failure })
        if (attempt < 3 && ['40001', '40P01'].includes((error as Data)?.code)) continue
        throw error
      } finally {
        client.release(broken)
      }
    }
  }

  // One reader at a time walks the persisted feed, so listeners always see it in order and without gaps.
  let publishing: Promise<void> | undefined
  let again = false
  let retry: NodeJS.Timeout | undefined
  const tell = (event: KanbanEvent) => { for (const listener of listeners) try { listener(event) } catch (error) { options.onError?.(error) } }
  function publish(): Promise<void> {
    again = true
    publishing ??= (async () => {
      while (again) {
        again = false
        for (;;) {
          const batch = await transaction(repo => repo.feed(published))
          for (const event of batch) {
            published = event.seq
            tell(event as KanbanEvent)
          }
          if (batch.length < 500) break
        }
        // Read after the feed, so a live value is never older than the card that was just sent.
        const cards = [...moving]
        moving.clear()
        for (const event of await liveCards(cards)) tell(event)
      }
    })().catch(error => {
      options.onError?.(error)
      // The feed is saved: whoever is watching gets it when the database answers again.
      clearTimeout(retry)
      if (!closing) retry = setTimeout(() => void publish(), 1000).unref()
    }).finally(() => { publishing = undefined })
    return publishing
  }

  /** What the cards with an agent at work look like now; with a list, only those cards. */
  async function liveCards(only?: string[]): Promise<KanbanEvent[]> {
    if (only && !only.length) return []
    return transaction(async repo => {
      const context = await repo.context()
      return (await repo.board()).filter(({ card }) => only ? only.includes(card.id) : live(card, repo.now) || (card.origin === 'session' && card.column === 'coding')).map(({ card, project, before }) => {
        const { progress, now, situation, situationText, tests, costUsd } = cardView(card, project, false, context, before)
        return { seq: 0, type: 'card.live', card: card.id, percent: progress.percent, progress, now, situation, situationText, tests, costUsd }
      })
    })
  }

  /** What changes only because time passed: a machine that went away or came back, a usage limit that ended, a conversation nobody touched. */
  const sweep = () => transaction(async repo => {
    for (const card of await repo.forgotten(repo.now - FORGET_MS)) {
      await repo.save(card, { ...card, archivedAt: repo.now, archivedBy: 'auto', version: card.version + 1 })
      repo.record(card.id, [{ author: 'system', kind: 'state', text: 'Arquivado sozinho depois de 7 dias sem novidade. Se a conversa continuar, o card volta.' }])
      await repo.dropMessages(card.id)
    }
    await repo.review()
  })

  // The address that was written here may not be known by any machine, so the panel itself looks at it. Nothing of this is saved.
  const siteOf = (project: Project) => project.available || project.url ? project.url ?? project.detectedUrl : null
  const sites = options.watchSites ? createAnswers(() => { heard = true }, now) : undefined
  let heard = false
  const withCheck = (project: Project): Data => { const url = siteOf(project), check = url ? sites?.of(url) : undefined; return check ? { ...projectView(project), check } : projectView(project) }
  async function watchSites() {
    if (!sites) return
    const all = () => transaction(repo => repo.projects())
    sites.want((await all()).flatMap(project => siteOf(project) ?? []))
    await sites.beat()
    if (!heard || closing) return
    heard = false
    for (const project of await all()) { const view = withCheck(project); if (view.check) tell({ seq: 0, type: 'project', project: view }) }
  }

  try {
    const client = await pool.connect()
    try { demote = await bypasses(client) } finally { client.release() }
    await transaction(async repo => {
      await repo.query("insert into kanban.tenants (id, slug) values ($1::uuid, 'tenant-' || $1::text) on conflict do nothing")
      const state = await repo.controls()
      published = state.seq
      epoch = state.epoch
    })
  } catch (error) {
    await pool.end()
    throw error
  }

  let sweeping: Promise<unknown> = Promise.resolve()
  const tick = () => { sweeping = sweep().catch(error => { options.onError?.(error) }) }
  tick()
  const sweeper = setInterval(tick, 10_000).unref()
  let watching: Promise<void> | undefined
  const watch = () => { watching ??= watchSites().catch(error => { options.onError?.(error) }).finally(() => { watching = undefined }); return watching }
  const watcher = sites && setInterval(() => void watch(), 60_000).unref()
  if (sites) void watch()

  const failure = (error: unknown): Reply => {
    if (error instanceof Conflict) return reply({ error: error.message, ...error.extra }, 409)
    if (error instanceof HttpError) return reply({ ...error.data, error: error.message }, error.status)
    if (options.onError) options.onError(error)
    else console.error('Falha interna no Kanban:', error instanceof Error ? (error as Data).code ?? error.name : 'erro desconhecido')
    return reply({ error: 'Falha interna.' }, 500)
  }

  /** Runs once per key. The answer is saved with the effect, so a lost reply can be asked for again. */
  async function once(scope: string, request: Request, work: (repo: Repository) => Promise<Reply>, required = true): Promise<Reply> {
    if (request.requestId === undefined && !required) return transaction(work)
    const key = operationKey(scope, request)
    const fingerprint = digest(JSON.stringify([request.method, route(request.path), request.body ?? {}]))
    return transaction(async repo => {
      if (!await repo.reserveOperation(key, fingerprint)) {
        const previous = (await repo.operation(key))!
        if (previous.fingerprint !== fingerprint) throw new HttpError(409, 'ID de operação já usado com outros dados.')
        return reply(previous.body, previous.status)
      }
      await repo.savepoint()
      let result: Reply
      try { result = await work(repo) } catch (error) {
        if (!(error instanceof HttpError)) throw error
        await repo.rollback()
        result = failure(error)
      }
      await repo.finishOperation(key, result.status, result.body)
      return result
    })
  }

  /** Asks again for the card it comes after: the change that is being answered may be about it. */
  const view = async (repo: Repository, row: { card: Card; project: Row['project'] }, full = true) => {
    const { card, project, before } = await repo.withBefore(row.card, row.project)
    return cardView(card, project, full, await repo.context(), before)
  }

  /** What changes when "after" is asked for, already checked. Only for who called serializeOrder() first. */
  async function ordered(repo: Repository, card: Card, after: string | null): Promise<Entry[]> {
    const target = after === null ? null : (await repo.card(after)).card
    return order(card, target, target ? await repo.chain(target.id) : [])
  }

  async function apply(repo: Repository, before: Row, change: Change, placed = false): Promise<Row> {
    const card = await repo.save(before.card, change.card, placed)
    repo.record(card.id, change.events)
    if (change.command) await repo.command(before.project.host, card.id, change.command, change.halfway ? 'publicacao' : null)
    const started = !['ideas', 'todo'].includes(before.card.column)
    if (card.archivedAt || (started && ['ideas', 'todo'].includes(card.column)) || (card.origin === 'board' && card.column === 'delivered')) await repo.dropMessages(card.id)
    return { card, project: before.project, before: before.before }
  }

  async function locked(repo: Repository, cardId: string, version?: unknown): Promise<Row> {
    const row = await repo.card(uuid(cardId, 'Card'), true)
    if (row.card.archivedAt) throw new HttpError(404, 'Card arquivado.')
    if (version !== undefined && version !== row.card.version) throw new Conflict('O card mudou enquanto você editava.', { card: await view(repo, row) })
    return row
  }
  function versionOf(body: Data) {
    if (!Number.isInteger(body.version)) throw new HttpError(400, 'Informe a versão do card.')
    return body.version
  }

  async function client(request: Request): Promise<Reply> {
    const path = route(request.path)
    const { method } = request
    if (method === 'GET') {
      if (path === '/board') {
        return transaction(async repo => {
          const [cards, projects, controls, running, context] = [await repo.board(), await repo.projects(), await repo.controls(), await repo.running(), await repo.context()]
          return reply({ cards: cards.map(({ card, project, before }) => cardView(card, project, false, context, before)), projects: projects.map(withCheck), seq: controls.seq, epoch,
            controls: { paused: controls.paused, reason: controls.reason, running, perHost: controls.perHost } })
        // One picture of everything: a card of a project born between two queries would have no project, or be older than "seq".
        }, 'begin isolation level repeatable read, read only')
      }
      if (path === '/projects') return transaction(async repo => reply({ projects: (await repo.projects()).map(withCheck) }))
      if (path === '/events') {
        const query = new URL(request.path, 'http://otg.invalid').searchParams
        return reply(await events({ after: Number(query.get('after') ?? 0), epoch: query.get('epoch') ?? undefined }))
      }
      const picture = /^\/evidence\/([^/]+)$/.exec(path)
      if (picture) {
        const size = new URL(request.path, 'http://otg.invalid').searchParams.get('size') ?? request.query?.size ?? 'full'
        if (!['thumb', 'full'].includes(size)) throw new HttpError(400, 'Tamanho inválido.')
        return transaction(async repo => {
          const { data, mime, width, height, host } = await repo.evidence(uuid(picture[1], 'Imagem'), size === 'thumb')
          return reply({ data, mime, width, height, host })
        })
      }
      const detail = /^\/cards\/([^/]+)$/.exec(path)
      if (detail) {
        return transaction(async repo => {
          const row = await repo.card(uuid(detail[1], 'Card'))
          return reply({ card: await view(repo, row), events: await repo.history(row.card.id) })
        })
      }
      throw new HttpError(404, 'Operação inexistente.')
    }
    const body = object(request.body ?? {})
    const patch = /^\/(cards|projects)\/([^/]+)$/.exec(path)
    if (method === 'PATCH' && patch?.[1] === 'cards') {
      return once('client', request, async repo => {
        const input = cardInput(body), version = versionOf(body)
        if (input.afterId !== undefined) await repo.serializeOrder()
        const row = await locked(repo, patch[2], version)
        if (input.projectId) row.project = await repo.project(row.card.projectId)
        const change = edit(row.card, input)
        if (input.afterId !== undefined) change.events.push(...await ordered(repo, row.card, input.afterId))
        const project = change.card.projectId === row.project.id ? row.project : await repo.project(change.card.projectId)
        for (const role of ['coder', 'reviewer'] as const) if (input[role] !== undefined) ensureAgent(project, input[role], role)
        return reply({ card: await view(repo, await apply(repo, { ...row, project }, change)) })
      }, false)
    }
    if (method === 'PATCH' && patch) {
      return once('client', request, async repo => {
        const project = await repo.project(uuid(patch[2], 'Projeto'), true)
        const input = projectInput(body)
        const after = { ...project, ...input }
        checkDev(after)
        for (const role of ['coder', 'reviewer'] as const) if (input[role]) ensureAgent(after, input[role], role)
        await repo.saveProject(project.id, input)
        await repo.review()
        return reply({ project: projectView(await repo.project(project.id)) })
      }, false)
    }
    if (method !== 'POST') throw new HttpError(404, 'Operação inexistente.')
    if (path === '/cards') {
      return once('client', request, async repo => {
        const input = cardInput(body)
        if (!input.title || !input.projectId) throw new HttpError(400, 'Informe título e projeto.')
        const column = body.column ?? 'ideas'
        if (!['ideas', 'todo'].includes(column)) throw new HttpError(400, 'Um card novo começa em Ideias ou A fazer.')
        const project = await repo.project(input.projectId)
        for (const role of ['coder', 'reviewer'] as const) ensureAgent(project, input[role], role)
        const { afterId = null, ...fields } = input
        const card = await repo.create({ ...fields, column, queued: column === 'todo' })
        const events = afterId ? await ordered(repo, card, afterId) : []
        if (afterId) await repo.save(card, { ...card, afterId })
        repo.record(card.id, [{ author: 'user', kind: 'state', text: 'Card criado.' }, ...events])
        return reply({ card: await view(repo, { card: { ...card, afterId }, project }) }, 201)
      })
    }
    if (path === '/controls') {
      return once('client', request, async repo => {
        if (typeof body.paused !== 'boolean') throw new HttpError(400, 'Informe paused.')
        await repo.setControls(body.paused, body.paused && body.reason ? clip(mask(string(body.reason, 'Motivo', 500)), 500) : null)
        await repo.review()
        const controls = await repo.controls()
        return reply({ controls: { paused: controls.paused, reason: controls.reason, running: await repo.running(), perHost: controls.perHost } })
      })
    }
    const domain = /^\/projects\/([^/]+)\/domain$/.exec(path)
    if (domain) return address(uuid(domain[1], 'Projeto'), body, request)
    const evidence = /^\/cards\/([^/]+)\/evidence$/.exec(path)
    if (evidence) return ownPicture(uuid(evidence[1], 'Card'), body, request)
    const action = /^\/cards\/([^/]+)\/(move|comment|action)$/.exec(path)
    if (!action) throw new HttpError(404, 'Operação inexistente.')
    return once('client', request, async repo => {
      const row = await locked(repo, action[1], action[2] === 'move' ? versionOf(body) : undefined)
      if (action[2] === 'action') return reply({ card: await view(repo, await apply(repo, row, act(row.card, body.action, inEnvironment(row.card, row.project), repo.now, body.force === true))) })
      if (action[2] === 'move') {
        const change = move(row.card, body.column, repo.now)
        if (change.card.column !== row.card.column || body.before !== undefined) {
          change.card.position = await repo.place(change.card, body.before === undefined || body.before === null ? undefined : uuid(body.before, 'Card de referência'))
        }
        return reply({ card: await view(repo, await apply(repo, row, change, true)) })
      }
      const text = string(body.text, 'Comentário', 16_000)
      const images = await repo.images(row.card.id, idsOf(body.images ?? body.attachments))
      const change: Change = { card: row.card, events: [{ author: 'user', kind: 'comment', text, url: body.url ? webUrl(body.url) : null, images }] }
      if (body.toSession !== true) return reply({ card: await view(repo, await apply(repo, row, change)) }, 201)
      const { card, delivered } = message(row.card, row.project, await repo.context())
      if (delivered === 'reopened' && card.origin === 'board') change.events.push({ author: 'system', kind: 'state', text: 'O card voltou para a IA por causa da sua mensagem.' })
      const after = await apply(repo, row, { ...change, card })
      await repo.command(card.origin === 'session' ? card.sessionHost! : row.project.host, card.id, card.origin === 'session' ? 'message' : 'comment', text, images.map(image => image.id))
      return reply({ card: await view(repo, after), delivered }, 201)
    })
  }

  function idsOf(value: unknown): string[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value) || value.length > 10) throw new HttpError(400, 'Lista de anexos inválida.')
    return [...new Set(value.map(item => uuid(item, 'Anexo')))]
  }

  async function attach(repo: Repository, row: Row, picture: Picture, thumb: Picture | null, entry: Pick<Entry, 'author' | 'text'>): Promise<{ image: Image; fresh: boolean }> {
    const count = await repo.countEvidence(row.card)
    if (count.round >= MAX_PICTURES.round || count.total >= MAX_PICTURES.card) throw new HttpError(409, 'Este card já tem imagens demais. Limite: ' + MAX_PICTURES.round + ' por rodada.')
    const { id, fresh } = await repo.addEvidence(row.card, picture, thumb, digest(picture.data.toString('base64')))
    const image: Image = { id, width: picture.width, height: picture.height, caption: entry.text, mime: picture.mime }
    if (fresh) repo.record(row.card.id, [{ key: 'evidence:' + id, kind: 'evidence', author: entry.author, text: entry.text, images: [image] }])
    return { image, fresh }
  }

  const captionOf = (body: Data) => clip(mask(String(body.caption ?? body.name ?? '').replace(/\s+/g, ' ').trim()), 300) || 'Imagem'

  /** Works with the machine turned off. The small version is made here, or the full one is served when this server cannot reduce it. */
  async function ownPicture(cardId: string, body: Data, request: Request): Promise<Reply> {
    const picture = decodePicture(body.data)
    const thumb = body.thumb ? decodePicture(body.thumb, MAX_THUMB) : await thumbnail(picture).catch(() => null)
    return once('client', request, async repo => {
      const row = await locked(repo, cardId)
      return reply({ image: (await attach(repo, row, picture, thumb, { author: 'user', text: captionOf(body) })).image }, 201)
    })
  }

  /** The provider is slow and outside the database, so it is called between transactions. Repeating is safe by itself. */
  async function address(projectId: string, body: Data, request: Request): Promise<Reply> {
    if (body.addressByAi !== undefined) {
      if (!['never', 'ask', 'auto'].includes(body.addressByAi)) throw new HttpError(400, 'Escolha inválida para o endereço pela IA.')
      if (body.domain !== undefined || body.name !== undefined) throw new HttpError(400, 'Mude uma coisa de cada vez.')
      const { host } = await transaction(repo => repo.project(projectId))
      if (!options.addressByAi) throw new HttpError(503, 'O DNS de projetos novos não está configurado.', { setup: true })
      await options.addressByAi(projectId, body.addressByAi, { token: request.token, machine: host })
      return reply({ ok: true, addressByAi: body.addressByAi })
    }
    const names = typeof options.names === 'function' ? options.names() : options.names
    if (!names) throw new HttpError(503, 'O DNS de projetos novos não está configurado.', { setup: true })
    const save = (result?: Awaited<ReturnType<typeof provision>>) => once('client', request, async repo => {
      if (!result) throw new HttpError(409, 'Resultado anterior incerto.')
      const url = 'https://' + result.fqdn + '/'
      await repo.saveProject(projectId, { url })
      return reply({ ok: true, ...result, url, project: projectView(await repo.project(projectId)) }, result.created ? 201 : 200)
    })
    const key = operationKey('client', request)
    const repeated = await transaction(async repo => { await repo.project(projectId); return repo.operation(key) })
    if (repeated) return save()
    const made = await provision(names, body)
    await names.belongs?.(projectId, String(body.domain).toLowerCase())
    return save(made)
  }

  // ---- Machine side. The relay already proved which machine is calling; it can only touch its own projects.

  const job = ({ card, project }: Pick<Row, 'card' | 'project'>, comments: Data[], context: Context) => ({
    card: { ...cardView(card, project, false, context), snapshot: card.snapshot, round: card.round, cycle: card.cycle, approvals: card.approvals, released: undefined },
    project: { ...inEnvironment(card, project), failedCards: undefined }, fence: card.fence, leaseUntil: card.leaseUntil, comments,
  })
  const pairs = (value: unknown): (Data & { card: string; fence: number })[] => {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > 50) throw new HttpError(400, 'Lista de cards inválida.')
    return value.map(item => ({ ...object(item), card: uuid(object(item).card, 'Card'), fence: fenceOf(object(item).fence) }))
  }
  const fenceOf = (value: unknown) => {
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw new HttpError(400, 'Cerca inválida.')
    return value as number
  }

  async function host(hostId: string, request: Request): Promise<Reply> {
    const path = route(request.path)
    if (request.method !== 'POST') throw new HttpError(404, 'Operação inexistente.')
    const body = object(request.body ?? {})
    if (path === '/register') {
      if (!Array.isArray(body.projects) || body.projects.length > 500) throw new HttpError(400, 'Lista de projetos inválida.')
      const found = body.projects.map((raw: unknown) => {
        const item = object(raw)
        const folder = string(item.path, 'Pasta', 4096)
        if (!folder.startsWith('/')) throw new HttpError(400, 'Pasta inválida.')
        if (item.repo && !placeOf(item.repo)) throw new HttpError(400, 'Repositório inválido.')
        return { path: folder, name: string(item.name, 'Nome', 240), repo: item.repo || null, url: item.url ? webUrl(item.url) : null,
          testCommand: item.testCommand ? string(item.testCommand, 'Comando de teste', 2000) : null,
          targetBranch: projectInput({ targetBranch: item.targetBranch ?? 'main' }).targetBranch }
      })
      const agents = body.agents === undefined ? undefined : Object.fromEntries(Object.entries(object(body.agents)).slice(0, 10).map(([name, raw]) => {
        const item = object(raw)
        return [name.slice(0, 40), { coder: item.coder === true, reviewer: item.reviewer === true, reason: item.reason ? clip(mask(String(item.reason)), 300) : null }]
      }))
      return transaction(async repo => {
        await repo.discover(hostId, found, defaults, agents)
        return reply({ projects: (await repo.projects(hostId)).map(projectView) })
      })
    }
    if (path === '/claim') {
      const held = pairs(body.held)
      const capacity = body.capacity ?? 1
      if (!Number.isInteger(capacity) || capacity < 0 || capacity > 20) throw new HttpError(400, 'Capacidade inválida.')
      return transaction(async repo => {
        await repo.serializeClaims()
        const controls = await repo.controls()
        if (controls.paused || !capacity) return reply({ jobs: [], paused: controls.paused })
        const candidates = await repo.candidates(hostId, held)
        const mine = new Set(candidates.filter(({ card }) => held.some(item => item.card === card.id && item.fence === card.fence)).map(({ card }) => card.id))
        const busy = await repo.busy(hostId, [...mine]), limits = await repo.limits(hostId)
        const jobs = []
        for (const row of candidates) {
          const repository = row.project.repo?.toLowerCase() ?? row.project.id
          if (jobs.length >= capacity || busy.here + jobs.length >= controls.perHost) break
          if (busy.repos.has(repository) || !claimable(row.card, row.project, repo.now, mine.has(row.card.id), row.before) || limited(row.card, row.project, limits)) continue
          busy.repos.add(repository)
          const claimed = await apply(repo, row, claim(row.card, row.project, repo.now + leaseMs))
          jobs.push(job(claimed, await repo.unread(row.card.id), await repo.context()))
        }
        return reply({ jobs, paused: false })
      })
    }
    if (path === '/lease') {
      const held = pairs(body.cards)
      return transaction(async repo => {
        const controls = await repo.controls()
        const cards = []
        for (const { card: cardId, fence, ...seen } of held.sort((a, b) => a.card < b.card ? -1 : 1)) {
          const row = await repo.card(cardId, true).catch(() => undefined)
          if (!row || row.project.host !== hostId || row.card.fence !== fence || row.card.leaseUntil === null) {
            cards.push({ card: cardId, ok: false })
            continue
          }
          const leaseUntil = repo.now + leaseMs
          const card = { ...row.card, leaseUntil }
          observe(card, observedInput(seen))
          await repo.save(row.card, card, false, true)
          cards.push({ card: cardId, ok: true, leaseUntil, paused: controls.paused || !row.project.enabled })
        }
        return reply({ cards, paused: controls.paused, commands: await repo.commands(hostId) })
      })
    }
    if (path === '/commands') {
      const done = doneOf(body.done)
      return transaction(async repo => {
        await repo.finishCommands(hostId, done)
        return reply({ commands: await repo.commands(hostId) })
      })
    }
    if (path === '/report') {
      const cardId = uuid(body.card, 'Card')
      const fence = fenceOf(body.fence)
      const report = reportInput(body)
      return once('host:' + hostId, request, async repo => {
        const row = await repo.card(cardId, true)
        if (row.project.host !== hostId) throw new HttpError(404, 'Card não encontrado.')
        if (row.card.fence !== fence || row.card.leaseUntil === null) throw new Conflict('Esta execução perdeu a reserva do card.', { stale: true })
        const controls = await repo.controls()
        if (body.done !== undefined) await repo.finishCommands(hostId, doneOf(body.done))
        const unread = await repo.unread(cardId)
        const result = advance(row.card, report, inEnvironment(row.card, row.project), { leaseUntil: repo.now + leaseMs, stopped: controls.paused || !row.project.enabled, unread: unread.length > 0 })
        const after = await apply(repo, row, result)
        const project = await repo.project(row.project.id, true)
        const change = projectAfter(project, row.card, after.card)
        if (change) {
          await repo.saveProject(project.id, change)
          if (change.pausedReason) repo.record(cardId, [{ author: 'system', kind: 'blocker', text: change.pausedReason, important: true }])
        }
        return reply({ card: job(after, [], await repo.context()).card, comments: await repo.unread(cardId), leaseUntil: after.card.leaseUntil, stopped: result.stopped })
      })
    }
    if (path === '/domains') {
      const answer = await options.domains?.(hostId, body)
      if (!answer) throw new HttpError(503, 'O caderno de nomes ainda não abriu. Tente de novo em um minuto.')
      return reply(answer as unknown as Data)
    }
    if (path === '/address') {
      const cardId = uuid(body.card, 'Card'), fence = fenceOf(body.fence), reason = clip(mask(string(body.reason, 'Motivo', 1000).replace(/\s+/g, ' ').trim()), 500)
      const asked = await transaction(async repo => {
        const { card, project } = await repo.card(cardId, true)
        if (project.host !== hostId || card.origin !== 'board') throw new HttpError(404, 'Card não encontrado.')
        if (card.fence !== fence || card.leaseUntil === null || card.leaseUntil <= repo.now) throw new Conflict('Esta execução perdeu a reserva do card.', { stale: true })
        return { machine: hostId, card: { id: card.id, number: card.number }, project: { id: project.id, name: project.name, url: project.url ?? project.detectedUrl }, others: (await repo.projects()).filter(({ id }) => id !== project.id).map(({ name }) => name) }
      })
      const answer = await options.askName?.({ ...asked, fence, label: body.label, reason, ...(typeof body.zone === 'string' ? { zone: body.zone } : {}) }) ?? { state: 'refused' as const, why: 'O painel ainda não cuida do DNS. Siga sem o endereço.' }
      const said = answer.state === 'waiting' ? 'A IA pediu o endereço ' + answer.name + '.' : answer.state === 'ready' && answer.created ? 'Endereço criado pela IA: ' + answer.url : undefined
      if (said) await transaction(async repo => { const row = await repo.card(cardId, true); repo.record(row.card.id, [{ key: 'address:' + fence + ':' + said, author: 'system', kind: 'decision', text: said, important: true }]) })
      return reply(answer)
    }
    if (path === '/resume') {
      const cardId = uuid(body.card, 'Card')
      const session = string(body.session, 'Sessão', 128)
      const said = saidInput(body.said)
      return transaction(async repo => {
        const row = await repo.card(cardId, true)
        if (row.project.host !== hostId || row.card.origin !== 'board') throw new HttpError(404, 'Card não encontrado.')
        // What was already told before does not answer a newer question.
        const known = await repo.known(cardId, said.map(item => item.key))
        const news = said.filter(item => !known.has(item.key))
        const change = said.length && !news.length ? undefined : spoke(row.card, session, repo.now)
        if (news.length || change) await apply(repo, row, { card: change?.card ?? row.card, events: [...news, ...change?.events ?? []] })
        return reply({ resumed: Boolean(change) })
      })
    }
    if (path === '/history') {
      const cardId = uuid(body.card, 'Card')
      return transaction(async repo => {
        const { project } = await repo.card(cardId)
        if (project.host !== hostId) throw new HttpError(404, 'Card não encontrado.')
        return reply({ events: await repo.talk(cardId) })
      })
    }
    if (path === '/session') return conversation(hostId, sessionInput(body))
    if (path === '/card') {
      const { title, spec, acceptance, priority, afterId } = cardInput(body), folder = string(body.path, 'Pasta', 4096)
      if (!title) throw new HttpError(400, 'Informe o título.')
      if (!folder.startsWith('/')) throw new HttpError(400, 'Pasta inválida.')
      // Asked for by the person in a private conversation: an idea like any other, tied to the project and not to the conversation.
      return once('host:' + hostId, request, async repo => {
        const project = await repo.projectOf(hostId, folder, defaults)
        // A machine only knows the cards of its own projects.
        if (afterId && (await repo.card(afterId)).project.host !== hostId) throw new HttpError(404, 'Card não encontrado.')
        const card = await repo.create({ title: mask(title), spec: mask(spec ?? ''), projectId: project.id, column: 'ideas', ...(acceptance ? { acceptance } : {}), ...(priority ? { priority } : {}) })
        repo.record(card.id, [{ author: 'user', kind: 'state', text: body.from === 'review' ? 'Card criado a partir de um achado de revisão.' : body.from === 'answer' ? 'Card criado a partir da resposta de uma conversa.' : body.from === 'ai' ? 'Card criado pela IA, a pedido, em uma conversa.' : 'Card criado a partir de uma conversa geral.' }])
        if (afterId) {
          repo.record(card.id, await ordered(repo, card, afterId))
          await repo.save(card, { ...card, afterId })
        }
        // "after" in the answer is how the machine knows that this panel keeps the order.
        return reply({ card: { id: card.id, number: card.number, title: card.title, ...(afterId ? { after: afterId } : {}) } }, 201)
      })
    }
    if (path === '/messages') {
      const done = doneOf(body.done)
      if (body.failed !== undefined && (!Array.isArray(body.failed) || body.failed.length > 200)) throw new HttpError(400, 'Lista de mensagens inválida.')
      const failed = (body.failed ?? []).map((item: Data) => ({ id: uuid(object(item).id, 'Mensagem'), reason: clip(mask(string(item.reason, 'Motivo', 1000)), 300) })) as { id: string; reason: string }[]
      return transaction(async repo => {
        for (const { id: message, reason } of failed) {
          const card = await repo.messageCard(hostId, message)
          if (card) repo.record(card, [{ key: 'message:' + message, author: 'system', kind: 'blocker', important: true, text: 'Sua mensagem não chegou à conversa: ' + reason }])
        }
        await repo.finishCommands(hostId, [...done, ...failed.map(item => item.id)])
        return reply({ messages: await repo.messages(hostId), concluded: await repo.concluded(hostId) })
      })
    }
    if (path === '/evidence') {
      const cardId = uuid(body.card, 'Card')
      const picture = decodePicture(body.data)
      const thumb = body.thumb ? decodePicture(body.thumb, MAX_THUMB) : null
      return transaction(async repo => {
        const row = await repo.card(cardId, true)
        const { card } = row
        if ((card.origin === 'session' ? card.sessionHost : row.project.host) !== hostId) throw new HttpError(404, 'Card não encontrado.')
        if (card.origin === 'board' && (card.fence !== fenceOf(body.fence) || card.leaseUntil === null)) throw new Conflict('Esta execução perdeu a reserva do card.', { stale: true })
        return reply(await attach(repo, row, picture, thumb, { author: body.author === 'reviewer' ? 'reviewer' : 'coder', text: captionOf(body) }))
      })
    }
    if (path === '/image') {
      return transaction(async repo => {
        const found = await repo.evidence(uuid(body.id, 'Imagem'), false)
        if (found.host !== hostId) throw new HttpError(404, 'Imagem não encontrada.')
        return reply({ data: found.data, mime: found.mime })
      })
    }
    throw new HttpError(404, 'Operação inexistente.')
  }

  /** What the owner wrote in the conversation of a card, to be kept in the card too. */
  function saidInput(value: unknown): (Entry & { key: string })[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > 50) throw new HttpError(400, 'Lista de mensagens inválida.')
    return value.map(item => ({ key: 'said:' + string(object(item).key, 'Chave', 150), author: 'user', kind: 'comment', text: clip(mask(string(object(item).text, 'Texto', 40_000)), 16_000) }))
  }

  function doneOf(value: unknown): string[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > 200) throw new HttpError(400, 'Lista de comandos inválida.')
    return value.map(item => uuid(item, 'Comando'))
  }

  /** Creates or updates the card of a conversation. Repeating the same call changes nothing. */
  function conversation(hostId: string, input: ReturnType<typeof sessionInput>): Promise<Reply> {
    return transaction(async repo => {
      let row = await repo.bySession(hostId, input.session)
      if (!row && input.card) {
        // A conversation of the terminal that went on in the OTG has a new name there and keeps its card.
        const old = await repo.card(input.card, true).catch(() => undefined)
        if (old?.card.origin === 'session' && old.card.sessionHost === hostId) row = { ...old, card: await repo.save(old.card, { ...old.card, sessionId: input.session }) }
      }
      const ref = ({ id, number, title, titleBy }: Card) => ({ id, number, title, titleBy })
      const active = ['working', 'question', 'permission'].includes(input.situation)
      if (row?.card.archivedAt && (row.card.archivedBy === 'user' || !active)) return reply({ card: ref(row.card), archived: true })
      if (!row) {
        await repo.lockSession(hostId, input.session)
        row = await repo.bySession(hostId, input.session)
      }
      if (!row) {
        if (input.situation === 'idle') throw new HttpError(409, 'A conversa ainda não trabalhou.')
        const project = await repo.projectOf(hostId, input.path, defaults)
        const card = await repo.create({ title: input.title, titleBy: input.titleBy, spec: input.spec, projectId: project.id, column: 'coding', stage: 'coding', round: 1,
          coder: input.agent, origin: 'session', sessionHost: hostId, sessionId: input.session })
        repo.record(card.id, [{ author: 'system', kind: 'state', text: 'Card criado da conversa.' }])
        row = { card, project, before: null }
      }
      if (row.card.archivedAt) {
        row = { ...row, card: await repo.save(row.card, { ...row.card, archivedAt: null, archivedBy: null, version: row.card.version + 1 }) }
        repo.record(row.card.id, [{ author: 'system', kind: 'state', text: 'A conversa continuou e o card voltou ao Kanban.' }])
      }
      const change = follow(row.card, input)
      const after = await apply(repo, row, { card: change.card, events: [...input.events, ...change.events] })
      return reply({ card: ref(after.card), archived: false })
    })
  }

  /** Persisted history after a sequence, for the first part of a stream. "reset" means: load the board again. */
  async function events(from: { after?: number; epoch?: string; limit?: number } = {}): Promise<{ epoch: string; seq: number; reset: boolean; events: KanbanEvent[] }> {
    const after = Number.isSafeInteger(from.after) && from.after! >= 0 ? from.after! : 0
    return transaction(async repo => {
      const { seq } = await repo.controls()
      const oldest = await repo.oldest()
      const reset = (from.epoch !== undefined && from.epoch !== epoch) || after > seq || (after < seq && (oldest === null || after < oldest - 1))
      return { epoch, seq, reset, events: reset ? [] : await repo.feed(after, from.limit ?? 500) as KanbanEvent[] }
    })
  }

  return {
    epoch,
    events,
    async handleClient(request: Request): Promise<Reply> {
      try { return await client(request) } catch (error) { return failure(error) }
    },
    /** What is moving now, for the start of a stream. */
    live: () => liveCards(),
    /** What keeps a machine busy or may: the cards it holds and the ones it may take, also while it is off. A pause of everything lets it take none. */
    cardsOf: (hostId: string) => transaction(async repo => {
      const { paused } = await repo.controls(), limits = await repo.limits(hostId)
      return (await repo.ofHost(hostId)).flatMap(({ card, project, before }) => {
        const held = live(card, repo.now), free = !held && !paused && claimable(card, project, repo.now, false, before) && !limited(card, project, limits)
        return held || free ? [{ id: card.id, title: card.title, project: project.path, stage: free && card.column === 'todo' ? 'queued' : card.stage, claimable: free }] : []
      })
    }),
    /** The ones that are in no hands and still go on in this machine: when the limit of the AI ends, or when a person answers. */
    waitingOf: (hostId: string) => transaction(async repo => {
      const limits = await repo.limits(hostId)
      return (await repo.ofHost(hostId)).flatMap(({ card, project, before }): { id: string; title: string; project: string; waits: 'limit' | 'person'; at: number }[] => {
        if (live(card, repo.now) || !project.enabled) return []
        const base = { id: card.id, title: card.title, project: project.path }
        if (claimable(card, project, repo.now, false, before)) { const until = limited(card, project, limits); return until ? [{ ...base, waits: 'limit', at: until }] : [] }
        if (card.hold === 'quota' && card.retryAt !== null && card.retryAt > repo.now) return [{ ...base, waits: 'limit', at: card.retryAt }]
        return card.flag === 'needs_you' && card.hold !== 'quota' ? [{ ...base, waits: 'person', at: card.updatedAt }] : []
      })
    }),
    sweep, watchSites: watch,
    /** For what the relay keeps beside the cards, like GitHub: everything in "work" is one transaction, by the same rules and with the same news. */
    together: <T>(work: (tools: { repo: Repository; apply: (before: Row, change: Change) => Promise<Row> }) => Promise<T>): Promise<T> => transaction(repo => work({ repo, apply: (before, change) => apply(repo, before, change) })),
    async handleHost(hostId: string, request: Request): Promise<Reply> {
      try {
        const back = !seen(id(hostId, 'Máquina'))
        calls.set(hostId, now())
        if (back) await sweep()
        return await host(hostId, request)
      } catch (error) { return failure(error) }
    },
    subscribe(listener: (event: KanbanEvent) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** May be called more than once. */
    close(): Promise<void> {
      listeners.clear()
      clearInterval(sweeper)
      clearInterval(watcher)
      sites?.close()
      clearTimeout(retry)
      return closing ??= (async () => { await sweeping; await watching; await publishing; await pool.end() })()
    },
  }
}

const operationKey = (scope: string, request: Request) => digest(scope + ':' + id(request.requestId, 'ID da operação'))

/** Accepts /v1/kanban/..., /host/<pc>/kanban/... or just the part after "kanban". */
function route(path: string): string {
  const clean = path.split('?', 1)[0]
  const at = clean.lastIndexOf('/kanban/')
  return (at < 0 ? clean : clean.slice(at + 7)).replace(/\/$/, '') || '/'
}
