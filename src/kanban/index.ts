import { digest, HttpError, id, object, reply, string, type Data, type Reply, type Request } from '../common.ts'
import { act, advance, cardInput, cardView, claim, claimable, Conflict, edit, live, move, projectAfter, projectInput, projectView, reportInput,
  uuid, webUrl, type Agent, type Card, type Change, type Project } from './domain.ts'
import { APP_ROLE, bypasses, migrate } from './migrate.ts'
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
  names?: NamesPort
  defaults?: { coder: Agent; reviewer: Agent }
  onError?: (error: unknown) => void
}
export type KanbanEvent = Data & { seq: number; type: string }
export type Kanban = Awaited<ReturnType<typeof createKanban>>

const DEFAULT_TENANT = '00000000-0000-4000-8000-000000000001'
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
  const defaults = options.defaults ?? DEFAULTS

  const owner = new pg.Client({ connectionString: options.migrationUrl ?? options.databaseUrl, connectionTimeoutMillis: 10_000 })
  await owner.connect()
  try { await migrate(owner) } finally { await owner.end() }

  const pool = new pg.Pool({ connectionString: options.databaseUrl, max: 8, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 20_000 })
  pool.on('error', (error: unknown) => options.onError?.(error))
  const listeners = new Set<(event: KanbanEvent) => void>()
  let closing: Promise<void> | undefined
  let demote = false
  let published = 0
  let epoch = ''

  async function transaction<T>(work: (repo: Repository) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const client = await pool.connect()
      let broken: Error | undefined
      try {
        await client.query('begin')
        if (demote) await client.query('set local role ' + APP_ROLE)
        await client.query("select set_config('app.tenant_id', $1, true)", [tenant])
        const repo = new Repository(client, tenant, now())
        const result = await work(repo)
        const news = await repo.flush()
        await client.query('commit')
        if (news) void publish()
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
  function publish(): Promise<void> {
    again = true
    publishing ??= (async () => {
      while (again) {
        again = false
        for (;;) {
          const batch = await transaction(repo => repo.feed(published))
          for (const event of batch) {
            published = event.seq
            for (const listener of listeners) try { listener(event as KanbanEvent) } catch (error) { options.onError?.(error) }
          }
          if (batch.length < 500) break
        }
      }
    })().catch(error => { options.onError?.(error) }).finally(() => { publishing = undefined })
    return publishing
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

  const failure = (error: unknown): Reply => {
    if (error instanceof Conflict) return reply({ error: error.message, ...error.extra }, 409)
    if (error instanceof HttpError) return reply({ error: error.message }, error.status)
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

  const view = ({ card, project }: Row, full = true) => cardView(card, project, full)

  async function apply(repo: Repository, before: Row, change: Change, placed = false): Promise<Row> {
    const card = await repo.save(before.card, change.card, placed)
    repo.record(card.id, change.events)
    if (change.command) await repo.command(before.project.host, card.id, change.command)
    return { card, project: before.project }
  }

  async function locked(repo: Repository, cardId: string, version?: unknown): Promise<Row> {
    const row = await repo.card(uuid(cardId, 'Card'), true)
    if (row.card.archivedAt) throw new HttpError(404, 'Card arquivado.')
    if (version !== undefined && version !== row.card.version) throw new Conflict('O card mudou enquanto você editava.', { card: view(row) })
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
          const [cards, projects, controls, running] = [await repo.board(), await repo.projects(), await repo.controls(), await repo.running()]
          return reply({ cards: cards.map(row => view(row, false)), projects: projects.map(projectView), seq: controls.seq, epoch,
            controls: { paused: controls.paused, reason: controls.reason, running, perHost: controls.perHost } })
        })
      }
      if (path === '/projects') return transaction(async repo => reply({ projects: (await repo.projects()).map(projectView) }))
      if (path === '/events') {
        const query = new URL(request.path, 'http://otg.invalid').searchParams
        return reply(await events({ after: Number(query.get('after') ?? 0), epoch: query.get('epoch') ?? undefined }))
      }
      const detail = /^\/cards\/([^/]+)$/.exec(path)
      if (detail) {
        return transaction(async repo => {
          const row = await repo.card(uuid(detail[1], 'Card'))
          return reply({ card: view(row), events: await repo.history(row.card.id) })
        })
      }
      throw new HttpError(404, 'Operação inexistente.')
    }
    const body = object(request.body ?? {})
    const patch = /^\/(cards|projects)\/([^/]+)$/.exec(path)
    if (method === 'PATCH' && patch?.[1] === 'cards') {
      return once('client', request, async repo => {
        const row = await locked(repo, patch[2], versionOf(body))
        const input = cardInput(body)
        if (input.projectId) row.project = await repo.project(row.card.projectId)
        const change = edit(row.card, input)
        const project = change.card.projectId === row.project.id ? row.project : await repo.project(change.card.projectId)
        return reply({ card: view(await apply(repo, { ...row, project }, change)) })
      }, false)
    }
    if (method === 'PATCH' && patch) {
      return once('client', request, async repo => {
        const project = await repo.project(uuid(patch[2], 'Projeto'), true)
        await repo.saveProject(project.id, projectInput(body))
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
        const card = await repo.create({ ...input, column })
        repo.record(card.id, [{ author: 'user', kind: 'state', text: 'Card criado.' }])
        return reply({ card: view({ card, project }) }, 201)
      })
    }
    if (path === '/controls') {
      return once('client', request, async repo => {
        if (typeof body.paused !== 'boolean') throw new HttpError(400, 'Informe paused.')
        await repo.setControls(body.paused, body.paused && body.reason ? clip(mask(string(body.reason, 'Motivo', 500)), 500) : null)
        const controls = await repo.controls()
        return reply({ controls: { paused: controls.paused, reason: controls.reason, running: await repo.running(), perHost: controls.perHost } })
      })
    }
    const domain = /^\/projects\/([^/]+)\/domain$/.exec(path)
    if (domain) return address(uuid(domain[1], 'Projeto'), body, request)
    const action = /^\/cards\/([^/]+)\/(move|comment|action)$/.exec(path)
    if (!action) throw new HttpError(404, 'Operação inexistente.')
    return once('client', request, async repo => {
      const row = await locked(repo, action[1], action[2] === 'move' ? versionOf(body) : undefined)
      if (action[2] === 'action') return reply({ card: view(await apply(repo, row, act(row.card, body.action, row.project, repo.now))) })
      if (action[2] === 'move') {
        const change = move(row.card, body.column, repo.now)
        if (change.card.column !== row.card.column || body.before !== undefined) {
          change.card.position = await repo.place(change.card, body.before === undefined || body.before === null ? undefined : uuid(body.before, 'Card de referência'))
        }
        return reply({ card: view(await apply(repo, row, change, true)) })
      }
      const text = string(body.text, 'Comentário', 16_000)
      const change: Change = { card: row.card, events: [{ author: 'user', kind: 'comment', text, url: body.url ? webUrl(body.url) : null }] }
      if (body.toSession === true) {
        await repo.command(row.project.host, row.card.id, 'comment', text)
        // Answering is what the session was waiting for.
        if (row.card.flag === 'needs_you' && row.card.hold === 'question' && !live(row.card, repo.now)) {
          change.card = { ...row.card, flag: null, flagReason: null, hold: null, holdKey: null, version: row.card.version + 1 }
        }
      }
      return reply({ card: view(await apply(repo, row, change)) }, 201)
    })
  }

  /** The provider is slow and outside the database, so it is called between transactions. Repeating is safe by itself. */
  async function address(projectId: string, body: Data, request: Request): Promise<Reply> {
    if (!options.names) throw new HttpError(503, 'O DNS de projetos novos não está configurado.')
    const save = (result?: Awaited<ReturnType<typeof provision>>) => once('client', request, async repo => {
      if (!result) throw new HttpError(409, 'Resultado anterior incerto.')
      const url = 'https://' + result.fqdn + '/'
      await repo.saveProject(projectId, { url })
      return reply({ ok: true, ...result, url, project: projectView(await repo.project(projectId)) }, result.created ? 201 : 200)
    })
    const key = operationKey('client', request)
    const repeated = await transaction(async repo => { await repo.project(projectId); return repo.operation(key) })
    return save(repeated ? undefined : await provision(options.names, body))
  }

  // ---- PC side. The relay already proved which machine is calling; it can only touch its own projects.

  const job = ({ card, project }: Row, comments: Data[]) => ({
    card: { ...cardView(card, project, false), snapshot: card.snapshot, round: card.round, cycle: card.cycle, approvals: card.approvals, released: undefined },
    project: { ...project, failedCards: undefined }, fence: card.fence, leaseUntil: card.leaseUntil,
    comments: comments.filter(item => item.card === card.id && item.kind === 'comment'),
  })
  const pairs = (value: unknown) => {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > 50) throw new HttpError(400, 'Lista de cards inválida.')
    return value.map(item => ({ card: uuid(object(item).card, 'Card'), fence: fenceOf(object(item).fence) }))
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
        if (item.repo && !/^[\w.-]+\/[\w.-]+$/.test(item.repo)) throw new HttpError(400, 'Repositório inválido.')
        return { path: folder, name: string(item.name, 'Nome', 240), repo: item.repo || null, url: item.url ? webUrl(item.url) : null,
          testCommand: item.testCommand ? string(item.testCommand, 'Comando de teste', 2000) : null,
          targetBranch: projectInput({ targetBranch: item.targetBranch ?? 'main' }).targetBranch }
      })
      return transaction(async repo => {
        await repo.discover(hostId, found, defaults)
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
        const comments = candidates.length ? await repo.commands(hostId) : []
        const mine = new Set(candidates.filter(({ card }) => held.some(item => item.card === card.id && item.fence === card.fence)).map(({ card }) => card.id))
        const busy = await repo.busy(hostId, [...mine])
        const jobs = []
        for (const row of candidates) {
          const repository = row.project.repo?.toLowerCase() ?? row.project.id
          if (jobs.length >= capacity || busy.here + jobs.length >= controls.perHost) break
          if (busy.repos.has(repository) || !claimable(row.card, row.project, repo.now, mine.has(row.card.id))) continue
          busy.repos.add(repository)
          jobs.push(job(await apply(repo, row, claim(row.card, row.project, repo.now + leaseMs)), comments))
        }
        return reply({ jobs, paused: false })
      })
    }
    if (path === '/lease') {
      const held = pairs(body.cards)
      return transaction(async repo => {
        const controls = await repo.controls()
        const cards = []
        for (const { card: cardId, fence } of held.sort((a, b) => a.card < b.card ? -1 : 1)) {
          const row = await repo.card(cardId, true).catch(() => undefined)
          if (!row || row.project.host !== hostId || row.card.fence !== fence || row.card.leaseUntil === null) {
            cards.push({ card: cardId, ok: false })
            continue
          }
          const leaseUntil = repo.now + leaseMs
          await repo.save(row.card, { ...row.card, leaseUntil })
          cards.push({ card: cardId, ok: true, leaseUntil, paused: controls.paused || !row.project.enabled })
        }
        return reply({ cards, paused: controls.paused, commands: await repo.commands(hostId) })
      })
    }
    if (path === '/commands') {
      const done = body.done ?? []
      if (!Array.isArray(done) || done.length > 200) throw new HttpError(400, 'Lista de comandos inválida.')
      return transaction(async repo => {
        if (done.length) await repo.finishCommands(hostId, done.map((item: unknown) => uuid(item, 'Comando')))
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
        const result = advance(row.card, report, row.project, { leaseUntil: repo.now + leaseMs, stopped: controls.paused || !row.project.enabled })
        const after = await apply(repo, row, result)
        const project = await repo.project(row.project.id, true)
        const change = projectAfter(project, row.card, after.card)
        if (change) {
          await repo.saveProject(project.id, change)
          if (change.pausedReason) repo.record(cardId, [{ author: 'system', kind: 'blocker', text: change.pausedReason, important: true }])
        }
        return reply({ card: job(after, []).card, leaseUntil: after.card.leaseUntil, stopped: result.stopped })
      })
    }
    throw new HttpError(404, 'Operação inexistente.')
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
    async handleHost(hostId: string, request: Request): Promise<Reply> {
      try { return await host(id(hostId, 'Máquina'), request) } catch (error) { return failure(error) }
    },
    subscribe(listener: (event: KanbanEvent) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    /** May be called more than once. */
    close(): Promise<void> {
      listeners.clear()
      return closing ??= (async () => { await publishing; await pool.end() })()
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
