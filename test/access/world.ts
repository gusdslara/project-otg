import { randomUUID, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Grant, Role } from '../../shared/contract.ts'
import { createAudit } from '../../src/access/audit.ts'
import { createDirectory, type Directory } from '../../src/access/directory.ts'
import { createMachines } from '../../src/access/machines.ts'
import { digest, errorReply, serve, type Data, type Reply, type Request } from '../../src/common.ts'
import { trText } from '../../src/i18n.ts'
import type { Notice, Push, Router } from '../../src/push.ts'
import { connectRelay, createRelay, type AccessRecord } from '../../src/relay.ts'
import type { hostApp } from '../host-app.ts'
import { database } from '../kanban/support.ts'
import { PASSWORD, webPassword } from '../people.ts'

export const TIMING = { poll: 60, job: 3000, online: 5000 }
type Options = NonNullable<Parameters<typeof createRelay>[5]>
type Kept = { access?: AccessRecord; devices?: Record<string, string[]>; records?: Data }
const copy = <T>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value))

/** Puts somebody in the database the way the screens will: everything goes through `change`. */
export async function addUser(directory: Directory, role: Role, { name = role, grants = [], password = PASSWORD, group }: { name?: string; grants?: Partial<Grant>[]; password?: string; group?: string } = {}) {
  const saved = { salt: 'outro', hash: scryptSync(password, 'outro', 32).toString('hex') }
  return directory.change(async query => {
    const [{ id }] = await query("insert into access.users (tenant_id, name, email, role, state, password) values ($1, $2, $3, $4, 'active', $5) returning id", [name, name.toLowerCase() + '@exemplo.com', role, JSON.stringify(saved)])
    if (group) {
      const [{ id: team }] = await query('insert into access.groups (tenant_id, name) values ($1, $2) returning id', [group])
      await query('insert into access.group_members (tenant_id, group_id, user_id) values ($1, $2, $3)', [team, id])
      for (const grant of grants) await addGrant(query, { group: team }, grant)
    } else for (const grant of grants) await addGrant(query, { user: id }, grant)
    return id as string
  })
}
const addGrant = (query: (text: string, values?: unknown[]) => Promise<Data[]>, { user = null, group = null }: { user?: string | null; group?: string | null }, { machine = 'casa', projects = '*', folders = [], extras = [] }: Partial<Grant>) =>
  query('insert into access.grants (tenant_id, user_id, group_id, machine, projects, folders, extras) values ($1, $2, $3, $4, $5, $6, $7)', [user, group, machine, JSON.stringify(projects), folders, extras])

/** A relay with real accounts in a real Postgres, started again as many times as wanted over what it kept. */
export async function world({ kept = {}, hosts = { casa: digest('pc-casa'), outro: digest('pc-outro') }, accounts = true, databaseUrl, file, options = {}, password = webPassword, registry, timing = TIMING }: {
  kept?: Kept; hosts?: Record<string, string>; accounts?: boolean; databaseUrl?: string; file?: string; options?: Options; password?: typeof webPassword | null
  /** hosts.json, for the tests that add machines. */
  registry?: string
  timing?: Parameters<typeof createRelay>[1]
} = {}) {
  const url = accounts ? databaseUrl ?? await database() : undefined, told: Data[] = [], errors: unknown[] = []
  const directory = url ? createDirectory({ databaseUrl: url, file, password: password ?? undefined, onError: error => errors.push(error) }) : undefined
  await directory?.open()
  const audit = directory && createAudit(directory)
  let router: Router = () => undefined
  const say = (text: Notice['title']) => trText('pt-BR', text)
  const push = { notify: (notice: Notice) => { told.push({ ...notice, title: say(notice.title), body: say(notice.body) }) }, route: (next: Router) => { router = next }, forget() {}, last: () => undefined, seen() {}, cancel() {}, handle: () => ({ status: 200, body: {} }) } as unknown as Push
  const machines = createMachines(hosts, { file: registry })
  const relay = createRelay(machines, timing, password ?? undefined, undefined, undefined, {
    push, directory, audit, access: copy(kept.access), devices: copy(kept.devices), records: copy(kept.records) as Options['records'],
    onAccess: value => { kept.access = copy(value) }, onDevices: value => { kept.devices = copy(value) }, onRecords: value => { kept.records = copy(value) }, ...options,
  })
  const call = async (method: string, path: string, body?: Data, token = '', more: Partial<Request> = {}): Promise<Reply> => {
    try { return await relay({ method, path, token, body, requestId: randomUUID(), ip: '203.0.113.7', ...more }) } catch (error) { return errorReply(error) }
  }
  const login = async (body: Data = { password: PASSWORD }): Promise<string> => {
    const answer = await call('POST', '/v1/login', body)
    if (answer.status !== 200) throw new Error('login: ' + JSON.stringify(answer.body))
    return answer.body.token
  }
  const servers: (() => Promise<void>)[] = []
  return {
    relay, directory, audit, machines, kept, told, call, login, url: url!,
    /** Who gets a notice, by name. */
    gets: (notice: Data) => directory!.users().filter(user => router(user.id, notice.to ?? { admins: true })).map(user => user.name).sort(),
    enter: (name: string) => login({ email: name + '@exemplo.com', password: PASSWORD }),
    elevate: (token: string) => call('POST', '/v1/elevate', { password: PASSWORD }, token),
    /** One answer of a host that is not here, for the requests that only need to arrive. */
    poll: (pc: string, more: Data = {}) => call('POST', '/host/' + pc + '/poll', { devices: [], instance: 'a', received: [], ...more }, 'pc-' + pc),
    /** The real host, with its own connection to this relay. */
    async connect(app: ReturnType<typeof hostApp>, id = 'casa') {
      const server = serve({ bind: '127.0.0.1', port: 0, web: false }, relay, relay.bodyLimit)
      await once(server, 'listening')
      const link = join1('http://127.0.0.1:' + (server.address() as AddressInfo).port, id, app)
      servers.push(async () => { await link.stop(); server.closeAllConnections(); await new Promise(done => server.close(done)) })
      for (let tries = 0; tries < 200; tries++) {
        if ((await call('GET', '/v1/machines', undefined, await owner())).body.items?.some((item: Data) => item.id === id && item.state === 'online' && item.otg)) return
        await new Promise(done => setTimeout(done, 20))
      }
      throw new Error('o host não conectou')
    },
    async lines(): Promise<Data[]> { await audit!.settled(); return directory!.transaction(query => query('select * from access.audit where tenant_id = $1 order by id')) },
    async close() { for (const stop of servers.splice(0).reverse()) await stop(); await relay.close(); await audit?.close(); await directory?.close(); if (errors.length) throw errors[0] },
  }
  async function owner() { return ownerToken ??= await login() }
  var ownerToken: string | undefined
}
export type World = Awaited<ReturnType<typeof world>>

/** The connection the service makes, with the same functions main.ts gives it. */
export function join1(base: string, id: string, app: ReturnType<typeof hostApp>) {
  const stop = new AbortController(), { host } = app
  const link = connectRelay(base, id, 'pc-' + id, request => host.handle(request, request.webLogin === true), () => app.store.deviceHashes(), stop.signal,
    { hub: host.hub, watch: host.setRemoteWatch, terminals: () => app.store.terminalHashes(), name: 'Casa', resync: host.resync, info: host.pollInfo, answered: host.relayAnswered })
  return { async stop() { stop.abort(); await link } }
}

/** Everything a stream tells, until `stop`. `ended` is true when it was the server that closed it. */
export async function listen(open: () => Promise<Reply>) {
  const stop = new AbortController(), items: Data[] = [], state = { ended: false }
  const answer = await open()
  const running = answer.stream?.(text => { for (const line of text.split('\n')) if (line.startsWith('data: ')) items.push(JSON.parse(line.slice(6))); return true }, stop.signal).then(() => { if (!stop.signal.aborted) state.ended = true })
  return { answer, items, state, async stop() { stop.abort(); await running } }
}

export function folder() {
  const path = mkdtempSync(join(tmpdir(), 'otg-acesso-'))
  return { path, file: (name: string) => join(path, name), json: (name: string) => JSON.parse(readFileSync(join(path, name), 'utf8')) as Data, remove: () => rmSync(path, { recursive: true, force: true }) }
}
