import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Capability, Grant, Language, ProjectRef, Role, User } from '../../shared/contract.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'
import type { Password } from './passwords.ts'

export type Account = {
  id: string; name: string; email: string | null; role: Role; language: Language; state: User['state']
  password: Password | null; totp: string | null; totpCounter: number | null
  /** The first administrator, who owns what existed before there were accounts. Older apps enter as this person, with the password alone. */
  legacy: boolean
  createdAt: number
  /** The last login that was written down; the credentials know of later use. */
  seenAt?: number
  /** Until when the last link sent to this person is worth. */
  inviteUntil?: number
}
type Members = { id: string; name: string; members: string[] }
type SavedGrant = Grant & { user: string | null; group: string | null }
type Snapshot = { users: Account[]; groups: Members[]; grants: SavedGrant[]; organization?: string | null }
/** What somebody reaches in one machine: the sum of the own grants and of the ones of the groups. */
export type Reach = { projects: '*' | ProjectRef[]; folders: string[]; extras: Capability[] }
/** Every query already carries the tenant as $1. */
export type Query = (text: string, values?: unknown[]) => Promise<Data[]>

/** Single-tenant installation: the same one of the board, never taken from a request. */
const TENANT = '00000000-0000-4000-8000-000000000001'
const ACCESS: Target = { schema: 'access', role: 'otg_access_app', lock: 7_061_202_613, name: 'de contas', appendOnly: ['audit'] }
const EMPTY: Snapshot = { users: [], groups: [], grants: [] }

/**
 * People, groups and what each one reaches. Everything is read from memory; what changes is written to Postgres first and then to
 * identity.json, so the login still works while the database is out. Until `open` finishes, only what identity.json has is known.
 */
export function createDirectory({ databaseUrl, migrationUrl, file, password, tenantId = TENANT, onError }: {
  databaseUrl: string
  /** Owner of the schema, when the service itself connects with a role that cannot run DDL. */
  migrationUrl?: string
  file?: string
  /** The password of relay.json: the first administrator starts with it, and after that it is worth nothing. */
  password?: { salt: string; hash: string }
  tenantId?: string
  onError?: (error: unknown) => void
}) {
  // Without the file nobody knows whether there were accounts before, so only the database can say.
  let snapshot = EMPTY, unread = !file
  /** Each reading made under the lock has a number: an older one never takes the place of a newer one. */
  let turns = 0, adopted = 0
  let pool: { connect: () => Promise<any>; end: () => Promise<void> } | undefined
  let demote = false
  const listeners = new Set<(users: string[]) => void>()
  if (file) try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Snapshot
    if (![saved?.users, saved?.groups, saved?.grants].every(Array.isArray)) throw new Error('Formato inesperado.')
    snapshot = saved
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { unread = true; console.error(file + ' está ilegível. As contas voltam quando o banco responder.') }
  }

  async function transaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
    if (!pool) throw new HttpError(503, 'O banco de contas está fora do ar. Entrar continua funcionando; para mudar pessoas, espere ele voltar.')
    const client = await pool.connect()
    let broken: Error | undefined
    try {
      await client.query('begin')
      if (demote) await client.query('set local role ' + ACCESS.role)
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId])
      const result = await work(async (text, values = []) => (await client.query(text, [tenantId, ...values])).rows)
      await client.query('commit')
      return result
    } catch (error) {
      await client.query('rollback').catch((failure: Error) => { broken = failure })
      throw error
    } finally { client.release(broken) }
  }

  /** One at a time, also between processes. */
  const locked = <T>(work: (query: Query) => Promise<T>): Promise<{ turn: number; result: T }> => transaction(async query => {
    await query('select pg_advisory_xact_lock(7061202614) where $1::uuid is not null')
    const turn = ++turns
    return { turn, result: await work(query) }
  })

  async function read(query: Query): Promise<Snapshot> {
    const users = await query('select u.*, (select max(i.expires_at) from access.invites i where i.tenant_id = u.tenant_id and i.user_id = u.id) as invite from access.users u where u.tenant_id = $1 order by u.created_at, u.id')
    const [organization] = await query('select name from access.organization where tenant_id = $1')
    const groups = await query('select g.id, g.name, coalesce(array_agg(m.user_id) filter (where m.user_id is not null), \'{}\') as members from access.groups g left join access.group_members m on m.tenant_id = g.tenant_id and m.group_id = g.id where g.tenant_id = $1 group by g.tenant_id, g.id order by lower(g.name)')
    const grants = await query('select * from access.grants where tenant_id = $1 order by machine, id')
    return {
      users: users.map(row => ({ id: row.id, name: row.name, email: row.email, role: row.role, language: row.language, state: row.state, password: row.password, totp: row.totp,
        totpCounter: row.totp_counter === null ? null : Number(row.totp_counter), legacy: row.legacy, createdAt: row.created_at.getTime(),
        ...(row.seen_at ? { seenAt: row.seen_at.getTime() } : {}), ...(row.invite ? { inviteUntil: row.invite.getTime() } : {}) })),
      groups: groups.map(row => ({ id: row.id, name: row.name, members: row.members })),
      grants: grants.map(row => ({ user: row.user_id, group: row.group_id, machine: row.machine, projects: row.projects, folders: row.folders, extras: row.extras })),
      organization: organization?.name ?? null,
    }
  }

  /** What decides the access of somebody, to tell whose streams must be closed. */
  const shape = (from: Snapshot, id: string) => {
    const user = from.users.find(item => item.id === id)
    return JSON.stringify([user?.role, user?.state, from.grants.filter(item => item.user === id || from.groups.some(group => group.id === item.group && group.members.includes(id)))])
  }

  function adopt(next: Snapshot, turn: number) {
    if (turn < adopted) return
    adopted = turn
    const before = snapshot
    snapshot = next
    unread = false
    if (file) try {
      const temporary = file + '.tmp.' + process.pid
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 })
      renameSync(temporary, file)
    } catch { console.error('Não foi possível guardar identity.json: com o banco fora, valem as contas de antes.') }
    const changed = [...new Set([...before.users, ...next.users].map(user => user.id))].filter(id => shape(before, id) !== shape(next, id))
    for (const listener of [...listeners]) listener(changed)
  }

  /**
   * There is always a first administrator. Whoever had the password of the console becomes that person, and nobody is asked anything. In a new
   * installation the account is pending: it has no password and opens nothing until the installer, or the code it gives out, activates it.
   */
  async function first(query: Query) {
    const [{ count, active }] = await query("select count(*) as count, count(*) filter (where state = 'active') as active from access.users where tenant_id = $1")
    if (Number(count) === 0) await query("insert into access.users (tenant_id, name, role, state, legacy) values ($1, 'Administrador', 'admin', 'invited', true)")
    if (password && Number(active) === 0) {
      await query("update access.users set state = 'active', password = $2 where tenant_id = $1 and legacy and state = 'invited' and password is null", [JSON.stringify({ salt: password.salt, hash: password.hash })])
    }
  }

  const active = () => snapshot.users.filter(user => user.state === 'active')
  /** Whoever has what existed before there were accounts: the devices and the logins without a name. */
  const owner = () => { const admins = active().filter(user => user.role === 'admin'); return admins.find(user => user.legacy) ?? admins[0] }

  return {
    /** Applies the migrations and reads everything. It throws while the database is out, and may be called again. */
    async open() {
      const { default: pg } = await import('pg')
      const master = new pg.Client({ connectionString: migrationUrl ?? databaseUrl, connectionTimeoutMillis: 10_000 })
      await master.connect()
      try { await migrate(master, migrationFiles(new URL('./migrations/', import.meta.url)), ACCESS) } finally { await master.end() }
      const opened = new pg.Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, statement_timeout: 20_000 })
      opened.on('error', (error: unknown) => onError?.(error))
      try {
        demote = await bypasses(opened)
        pool = opened
        const { turn, result } = await locked(async query => { await first(query); return read(query) })
        adopt(result, turn)
      } catch (error) { pool = undefined; await opened.end(); throw error }
    },
    /** Whether there are accounts. Without them everybody who enters is the owner, as in version 0.3.1. */
    known: () => active().length > 0,
    /** The first administrator was not activated yet, so nobody enters. */
    pending: () => snapshot.users.length > 0 && active().length === 0,
    /** There may be accounts and they could not be read: nobody may be taken as the owner because of that. */
    blocked: () => unread && !pool,
    /** Something else kept says that there were accounts: without identity.json and without the database, that is not a new installation. */
    expect() { if (snapshot === EMPTY) unread = true },
    writable: () => Boolean(pool),
    /** Reads what another process changed, such as the installer that activates the first account. */
    async refresh() { const { turn, result } = await locked(read); adopt(result, turn) },
    /** The name of whoever this installation is of, or null while nobody said it. */
    organization: () => snapshot.organization ?? null,
    transaction,
    /**
     * Changes people, groups or grants, one change at a time, and reads everything again before answering. Whose access changed is told to
     * the listeners. There is always one active administrator left.
     */
    async change<T>(work: (query: Query) => Promise<T>): Promise<T> {
      const { turn, result: [result, next] } = await locked(async query => {
        const admins = async () => Number((await query("select count(*) as count from access.users where tenant_id = $1 and role = 'admin' and state = 'active'"))[0].count)
        const before = await admins(), result = await work(query)
        if (before && !await admins()) throw new HttpError(409, 'Precisa sobrar pelo menos um administrador ativo.')
        return [result, await read(query)] as const
      })
      adopt(next, turn)
      return result
    },
    owner, active,
    user: (id: string) => snapshot.users.find(user => user.id === id),
    byEmail: (email: string) => snapshot.users.find(user => user.email?.toLowerCase() === email.trim().toLowerCase()),
    users: () => snapshot.users,
    groups: () => snapshot.groups,
    /** The own grants of a person or of a group, as the screens edit them. */
    grantsOf: (id: string): Grant[] => snapshot.grants.filter(item => item.user === id || item.group === id).map(({ machine, projects, folders, extras }) => ({ machine, projects, folders, extras })),
    /** Whether anybody has a grant in this machine. */
    granted: (machine: string) => snapshot.grants.some(item => item.machine === machine),
    reach(user: string, machine: string): Reach | undefined {
      const groups = new Set(snapshot.groups.filter(group => group.members.includes(user)).map(group => group.id))
      const found = snapshot.grants.filter(item => item.machine === machine && (item.user === user || (item.group && groups.has(item.group))))
      if (!found.length) return
      return {
        projects: found.some(item => item.projects === '*') ? '*' : found.flatMap(item => item.projects as ProjectRef[]),
        folders: [...new Set(found.flatMap(item => item.folders))], extras: [...new Set(found.flatMap(item => item.extras))],
      }
    },
    onChange(listener: (users: string[]) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    async close() { const closing = pool; pool = undefined; await closing?.end() },
  }
}
export type Directory = ReturnType<typeof createDirectory>
