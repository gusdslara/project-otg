import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data, Reply, Request } from '../../src/common.ts'
import type { Card, Project } from '../../src/kanban/domain.ts'
import { createKanban, type KanbanOptions } from '../../src/kanban/index.ts'
import { agentEnv } from '../../src/engine/guard.ts'
import type { Forge, PullRequest, SessionInput, Sessions, Turn } from '../../src/engine/ports.ts'
import { temporaryFolder } from '../temporary.ts'
import { freePort } from '../ports.ts'

const agent = { agent: 'claude', model: null, effort: null }
export const projectOf = (patch: Partial<Project> = {}): Project => ({
  id: 'p', host: 'casa', path: '/app', name: 'app', repo: 'dono/app', available: true, enabled: true, pausedReason: null, targetBranch: 'main', testCommand: 'true', deployCommand: null,
  url: null, detectedUrl: null, detectedTest: null, autoStart: false, autoReview: false, autoPublish: false, coder: agent, reviewer: agent, maxAttempts: 3, maxMinutes: 60, budgetUsd: null, failedCards: [],
  devEnabled: false, devBranch: 'dev', devDeployCommand: null, devUrl: null, agents: {}, docs: 'off', ...patch,
})
export const cardOf = (patch: Partial<Card> = {}): Card => ({
  id: 'c', number: 1, version: 1, title: 't', spec: 's', acceptance: [], priority: 'normal', column: 'ideas', stage: 'idle', flag: null, flagReason: null, position: 1, projectId: 'p',
  coder: null, reviewer: null, autoReview: null, autoPublish: null, attempt: 0, sessionHost: null, sessionId: null, reviewSession: null, branch: null, worktree: null, pr: null, tests: null,
  review: null, deployment: null, docs: null, url: null, costUsd: null, createdAt: 0, updatedAt: 0, archivedAt: null, snapshot: null, contentVersion: 1, runVersion: 1, hold: null, holdKey: null, approvals: [],
  round: 1, cycle: 1, released: false, queued: false, afterId: null, publishRequested: false, fence: 5, leaseUntil: null, origin: 'board', titleBy: 'user', environment: 'main', tasks: null, percent: null, doing: null, signal: null,
  retryAt: null, archivedBy: null, situation: null, situationText: null, situationAt: null, source: null, ...patch,
})

export const temporary = (name: string) => temporaryFolder('otg-kanban-' + name + '-')

type Cluster = { url: (database: string) => string; admin: (sql: string) => Promise<void>; stop: () => Promise<void> }

async function connect(url: string) {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  return client
}

/** A real Postgres: the one in KANBAN_TEST_DATABASE_URL (superuser, disposable) or embedded-postgres when it is installed. */
async function startCluster(): Promise<Cluster | string> {
  const external = process.env.KANBAN_TEST_DATABASE_URL
  const cluster = (base: string, stop: () => Promise<void>): Cluster => ({
    url: database => { const url = new URL(base); url.pathname = '/' + database; return url.href },
    async admin(sql) { const client = await connect(base); try { await client.query(sql) } finally { await client.end() } }, stop,
  })
  try { await import('pg') } catch { return 'pacote pg não instalado' }
  if (external) return cluster(external, async () => {})
  let Embedded: any
  try { Embedded = (await import('embedded-postgres' as string)).default } catch { return 'sem Postgres: defina KANBAN_TEST_DATABASE_URL ou instale embedded-postgres' }
  const folder = temporary('pg')
  const port = await freePort()
  const server = new Embedded({ databaseDir: join(folder, 'data'), port, user: 'postgres', password: 'teste', persistent: false, onLog() {}, onError() {},
    postgresFlags: ['-c', 'fsync=off', '-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories=', '-c', 'max_wal_size=64MB', '-c', 'min_wal_size=32MB', '-c', 'max_connections=200'] })
  try {
    await server.initialise()
    await server.start()
  } catch (error) { rmSync(folder, { recursive: true, force: true }); return 'o Postgres embutido não iniciou: ' + (error instanceof Error ? error.message : error) }
  return cluster('postgres://postgres:teste@127.0.0.1:' + port + '/postgres', async () => { await server.stop(); rmSync(folder, { recursive: true, force: true }) })
}

export let skip: string | false = 'Postgres não iniciado'
export let cluster: Cluster
/** Called by each test file; importing this module alone starts nothing. */
export async function startPostgres() {
  const started = await startCluster()
  if (typeof started === 'string') { skip = started; return }
  cluster = started
  skip = false
}
const closers: (() => Promise<unknown>)[] = []
/** Runs before the server stops, the newest first, also when the test that opened the resource failed. */
export const closeLater = (close: () => Promise<unknown>) => { closers.push(close) }
export async function stopCluster() {
  for (const close of closers.splice(0).reverse()) await close()
  if (!skip) await cluster.stop()
}

export async function database() {
  const name = 'k' + randomUUID().replaceAll('-', '')
  await cluster.admin('create database ' + name)
  return cluster.url(name)
}

export const errors: unknown[] = []
export async function kanban(options: Partial<KanbanOptions> = {}) {
  const databaseUrl = options.databaseUrl ?? await database()
  const created = await createKanban({ databaseUrl, onError: error => { errors.push(error) }, ...options })
  // Many small worlds would otherwise fill the disk.
  const service = { ...created, async close() {
    await created.close()
    if (!options.databaseUrl) await cluster.admin('drop database if exists ' + new URL(databaseUrl).pathname.slice(1))
  } }
  closeLater(service.close)
  const client = (method: string, path: string, body?: Data, requestId: string = randomUUID()): Promise<Reply> =>
    service.handleClient({ method, path: '/v1/kanban' + path, token: '', body, requestId })
  const host = (action: string, body: Data = {}, id = 'casa', requestId?: string): Promise<Reply> =>
    service.handleHost(id, { method: 'POST', path: '/host/' + id + '/kanban/' + action, token: '', body, requestId } as Request)
  const card = async (id: string): Promise<Data> => (await client('GET', '/cards/' + id)).body.card
  const events = async (id: string): Promise<Data[]> => (await client('GET', '/cards/' + id)).body.events
  const project = async (settings: Data = {}, path = '/repos/app', hostId = 'casa', repo: string | null = 'dono/app'): Promise<Data> => {
    const known = (await client('GET', '/projects')).body.projects.filter((item: Data) => item.host === hostId)
    const { projects } = (await host('register', { projects: [...known.map((item: Data) => ({ path: item.path, name: item.name, repo: item.repo })), { path, name: path.split('/').at(-1), repo }] }, hostId)).body
    const found = projects.find((item: Data) => item.path === path)
    return (await client('PATCH', '/projects/' + found.id, { enabled: true, testCommand: 'true', ...settings })).body.project
  }
  const create = async (projectId: string, body: Data = {}): Promise<Data> =>
    (await client('POST', '/cards', { title: 'Somar números', spec: 'Crie a soma.', acceptance: ['soma funciona'], project: projectId, column: 'todo', ...body })).body.card
  const act = (id: string, action: string) => client('POST', '/cards/' + id + '/action', { action })
  const move = async (id: string, column: string, body: Data = {}) => client('POST', '/cards/' + id + '/move', { column, version: (await card(id)).version, ...body })
  /** Straight to the database, as its owner. */
  const query = async (sql: string, values: unknown[] = []) => {
    const db = await connect(databaseUrl)
    try { return await db.query(sql, values) } finally { await db.end() }
  }
  return { service, client, host, card, events, project, create, act, move, query }
}
export type World = Awaited<ReturnType<typeof kanban>>

/** The limit only ends what will never come. It measures nothing: a full machine takes many times what an idle one does. */
export async function until<T>(check: () => Promise<T | false | null | undefined> | T | false | null | undefined, label = 'condição', timeout = 60_000): Promise<T> {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error('Tempo esgotado: ' + label)
    await wait(4)
  }
}

const identity = { GIT_AUTHOR_NAME: 'Teste', GIT_AUTHOR_EMAIL: 'teste@example.invalid', GIT_COMMITTER_NAME: 'Teste', GIT_COMMITTER_EMAIL: 'teste@example.invalid', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
export const localEnv = { ...agentEnv(), ...identity }
export const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: { ...process.env, ...identity }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
export const remoteEnv = { ...process.env, ...identity }

/** A checkout with a local bare "GitHub" behind it. The test command passes when "teste.sh" exits with zero. */
export function repository() {
  const folder = temporary('git')
  const bare = join(folder, 'origin.git')
  const checkout = join(folder, 'app')
  mkdirSync(checkout)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  sh(checkout, 'init', '-q', '-b', 'main')
  writeFileSync(join(checkout, 'README.md'), 'app\n')
  writeFileSync(join(checkout, 'teste.sh'), 'exit 0\n')
  sh(checkout, 'add', '-A')
  sh(checkout, 'commit', '-qm', 'inicio')
  sh(checkout, 'remote', 'add', 'origin', bare)
  sh(checkout, 'push', '-q', 'origin', 'main')
  let clones = 0
  /** Somebody else commits straight to a branch on the server. */
  const commit = (branch: string, file: string, content: string) => {
    const clone = join(folder, 'outro' + ++clones)
    execFileSync('git', ['clone', '-q', '-b', branch, bare, clone], { env: remoteEnv, stdio: 'ignore' })
    writeFileSync(join(clone, file), content)
    sh(clone, 'add', '-A')
    sh(clone, 'commit', '-qm', 'outro ' + file)
    sh(clone, 'push', '-q', 'origin', branch)
    return sh(clone, 'rev-parse', 'HEAD')
  }
  return { folder, bare, checkout, commit, remove: () => rmSync(folder, { recursive: true, force: true }) }
}
export type Repo = ReturnType<typeof repository>

export function fakeGithub(repo: Repo) {
  const prs: { number: number; branch: string; base: string; state: PullRequest['state']; mergeSha: string | null }[] = []
  const comments: { marker: string; body: string }[] = []
  const state = { checks: 'none' as PullRequest['checks']['state'], merges: 0, beforeMerge: undefined as undefined | (() => void) }
  const view = (pr: typeof prs[number]): PullRequest => ({
    number: pr.number, url: 'https://github.com/dono/app/pull/' + pr.number, state: pr.state, headSha: sh(repo.bare, 'rev-parse', pr.branch), mergeable: 'yes', mergeSha: pr.mergeSha,
    checks: { state: state.checks, failed: state.checks === 'failed' ? ['ci'] : [] },
  })
  const find = (number: number) => prs.find(pr => pr.number === number)!
  const github: Forge = {
    async find(_repo, branch) { const pr = prs.find(item => item.branch === branch && item.state === 'open'); return pr ? view(pr) : null },
    async create(_repo, { branch, base }) { prs.push({ number: prs.length + 1, branch, base, state: 'open', mergeSha: null }); return view(prs.at(-1)!) },
    async get(_repo, number) { return view(find(number)) },
    async merge(_repo, number, sha) {
      state.beforeMerge?.()
      const pr = find(number)
      if (pr.state !== 'open' || view(pr).headSha !== sha) throw new Error('GitHub: head mudou')
      const clone = join(repo.folder, 'merge' + ++state.merges)
      execFileSync('git', ['clone', '-q', '-b', pr.base, repo.bare, clone], { env: remoteEnv, stdio: 'ignore' })
      sh(clone, 'merge', '-q', '--no-ff', '-m', 'merge', sha)
      sh(clone, 'push', '-q', 'origin', pr.base)
      Object.assign(pr, { state: 'merged', mergeSha: sh(clone, 'rev-parse', 'HEAD') })
    },
    async comment(_repo, _number, marker, body) { if (!comments.some(item => item.marker === marker)) comments.push({ marker, body }) },
    async homepage() { return 'app.example.com' },
  }
  return { github, prs, comments, state }
}

type Message = { session: string; role: 'coder' | 'reviewer'; cwd: string; text: string; n: number; mcp?: SessionInput['mcp']; env: Record<string, string> }
/** Agents that act at once. "behave" edits files like an agent would and may return a different end for the turn. */
export function fakeSessions(behave: (message: Message) => Partial<Turn> | void | Promise<Partial<Turn> | void>) {
  const list = new Map<string, { input: SessionInput; turn: Turn; n: number }>()
  const keys = new Map<string, string>()
  const messages: Message[] = []
  const interrupted: string[] = []
  const released: string[] = []
  const deliver = async (id: string, text: string, mcp: SessionInput['mcp']) => {
    const session = list.get(id)!
    const message = { session: id, role: session.input.role, cwd: session.input.cwd, text, n: ++session.n, mcp, env: session.input.env }
    messages.push(message)
    session.turn = { state: 'idle', text: 'feito', costUsd: session.n * 0.5, ...await behave(message) }
  }
  const sessions: Sessions = {
    async start(input) {
      const known = keys.get(input.key)
      if (known) return { id: known }
      const id = 's' + (list.size + 1)
      keys.set(input.key, id)
      list.set(id, { input, turn: { state: 'running' }, n: 0 })
      await deliver(id, input.text, input.mcp)
      return { id }
    },
    async send(id, input) {
      if (keys.has(input.key)) return
      keys.set(input.key, id)
      await deliver(id, input.text, input.mcp)
    },
    async interrupt(id) { interrupted.push(id); const session = list.get(id); if (session && ['running', 'waiting'].includes(session.turn.state)) session.turn = { state: 'interrupted' } },
    release(id) { released.push(id) },
    async status(id) { return list.get(id)?.turn ?? { state: 'missing' } },
  }
  return { sessions, list, messages, interrupted, released }
}

/** Default reviewer: approves the commit named in the prompt. */
export const verdict = (text: string, value = 'approved', findings: string[] = []) => ({
  text: '```json\n' + JSON.stringify({ verdict: value, head_sha: /commit ([0-9a-f]{40})/.exec(text)![1], summary: 'Revisado.', findings }) + '\n```',
})
