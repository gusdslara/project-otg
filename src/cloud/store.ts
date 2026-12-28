import type { Pool } from 'pg'
import type { CloudAbility, CloudProvider } from '../../shared/cloud.ts'
import type { Text } from '../../shared/contract.ts'
import type { PowerAction, PowerEntry } from '../../shared/power.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'

/** Single-tenant installation: the same one of the board and of the accounts, never taken from a request. */
export const TENANT = '00000000-0000-4000-8000-000000000001'
export const CLOUD: Target = { schema: 'cloud', role: 'otg_cloud_app', lock: 7_061_202_616, name: 'da nuvem' }

export type Can = Record<CloudAbility, boolean | 'unknown'>
/** secret is sealed. It is only opened inside a connector, at the moment of the call. */
export interface Account { id: string; provider: CloudProvider; name: string; secret: string; tail: string; can: Can; savedAt: number; expiresAt: number | null; refusedAt: number | null; warned: number | null }
export interface Link { machine: string; account: string; provider: CloudProvider; ref: string; uid: string; region: string | null; name: string; ips: string[]; byIp: boolean; startedAt: number | null }
export type MarkKind = 'relay' | 'needed' | 'production'
export type ActionState = 'waiting' | 'preparing' | 'asked' | 'machine' | 'otg' | 'done' | 'failed' | 'late'
export interface Action {
  id: string; machine: string; subject: string; action: PowerAction; via: 'system' | 'provider'; state: ActionState
  by: PowerEntry['by'] & { id: string | null; credential: string | null }
  at: number; calledAt: number | null; endedAt: number | null; until: number | null; boot: string | null; follow: string | null; why: Text | null
  /** What the action needs to go on after a fall, such as the machines prepared with it. Never a secret. */
  details: Data
}
export const OPEN: readonly ActionState[] = ['waiting', 'preparing', 'asked', 'machine', 'otg']

/** Every query already carries the tenant as $1. */
type Query = (text: string, values?: unknown[]) => Promise<Data[]>
const ms = (value: unknown) => value === null || value === undefined ? null : new Date(value as string).getTime()
const date = (value: number | null) => value === null ? null : new Date(value)
const json = (value: unknown) => value === null ? null : JSON.stringify(value)

const accountOf = (row: Data): Account => ({ id: row.id, provider: row.provider, name: row.name, secret: row.secret, tail: row.tail, can: row.can, savedAt: ms(row.saved_at)!, expiresAt: ms(row.expires_at), refusedAt: ms(row.refused_at), warned: row.warned })
const linkOf = (row: Data): Link => ({ machine: row.machine, account: row.account_id, provider: row.provider, ref: row.ref, uid: row.uid, region: row.region, name: row.name, ips: row.ips, byIp: row.by_ip, startedAt: ms(row.started_at) })
const actionOf = (row: Data): Action => ({
  id: row.id, machine: row.machine, subject: row.subject, action: row.action, via: row.via, state: row.state, by: { kind: row.by_kind, id: row.by_id, credential: row.credential, ...(row.by_name ? { name: row.by_name } : {}) },
  at: ms(row.at)!, calledAt: ms(row.called_at), endedAt: ms(row.ended_at), until: ms(row.until), boot: row.boot, follow: row.follow, why: row.why, details: row.details,
})

/**
 * What the relay keeps about the providers, in the same Postgres of the accounts. What the screens ask at each reading stays in memory, written
 * there only after the database took it.
 */
export function createCloudStore(pool: Pool, tenantId = TENANT) {
  let demote = false, ready = false
  const accounts = new Map<string, Account>(), links = new Map<string, Link>(), marks = new Map<string, { why: string | null; at: number }>(), settings = new Map<string, any>()

  async function transaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
    let client
    try { client = await pool.connect() } catch { throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.') }
    let broken: Error | undefined
    try {
      await client.query('begin')
      if (demote) await client.query('set local role ' + CLOUD.role)
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId])
      const result = await work(async (text, values = []) => (await client.query(text, [tenantId, ...values])).rows)
      await client.query('commit')
      return result
    } catch (error) {
      await client.query('rollback').catch((failure: Error) => { broken = failure })
      throw error
    } finally { client.release(broken) }
  }
  const run = (text: string, values?: unknown[]) => transaction(query => query(text, values))
  const markKey = (subject: string, kind: MarkKind) => kind + ' ' + subject

  return {
    ready: () => ready, transaction,
    /** Applies the migrations and reads what stays in memory. It throws while the database is out, and may be called again. */
    async open() {
      const client = await pool.connect()
      try { await migrate(client, migrationFiles(new URL('./migrations/', import.meta.url)), CLOUD); demote = await bypasses(client) } finally { client.release() }
      await transaction(async query => {
        for (const row of await query('select * from cloud.accounts where tenant_id = $1')) accounts.set(row.id, accountOf(row))
        for (const row of await query('select * from cloud.links where tenant_id = $1')) links.set(row.machine, linkOf(row))
        for (const row of await query('select * from cloud.marks where tenant_id = $1')) marks.set(markKey(row.subject, row.kind), { why: row.why, at: ms(row.at)! })
        for (const row of await query('select * from cloud.settings where tenant_id = $1')) settings.set(row.name, row.value)
      })
      ready = true
    },

    accounts: () => [...accounts.values()].sort((a, b) => a.savedAt - b.savedAt),
    account: (id: string) => accounts.get(id),
    /** forget: with another key, that the machines of this account were turned on by the OTG once is not proved any more. */
    async saveAccount(account: Account, forget = false) {
      const { id, provider, name, secret, tail, can, savedAt, expiresAt, refusedAt, warned } = account
      await transaction(async query => {
        await query(`insert into cloud.accounts (tenant_id, id, provider, name, secret, tail, can, saved_at, expires_at, refused_at, warned) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          on conflict (tenant_id, id) do update set name = $4, secret = $5, tail = $6, can = $7, saved_at = $8, expires_at = $9, refused_at = $10, warned = $11`, [id, provider, name, secret, tail, JSON.stringify(can), date(savedAt), date(expiresAt), date(refusedAt), warned])
        if (forget) await query('update cloud.links set started_at = null where tenant_id = $1 and account_id = $2', [id])
      })
      accounts.set(id, account)
      if (forget) for (const [machine, link] of links) if (link.account === id) links.set(machine, { ...link, startedAt: null })
    },
    async removeAccount(id: string) {
      await run('delete from cloud.accounts where tenant_id = $1 and id = $2', [id])
      accounts.delete(id)
      for (const [machine, link] of links) if (link.account === id) links.delete(machine)
    },

    links: () => [...links.values()],
    link: (machine: string) => links.get(machine),
    async saveLink(link: Link, by?: string | null) {
      const { machine, account, provider, ref, uid, region, name, ips, byIp, startedAt } = link
      await run(`insert into cloud.links (tenant_id, machine, account_id, provider, ref, uid, region, name, ips, by_ip, started_at, linked_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        on conflict (tenant_id, machine) do update set account_id = $3, provider = $4, ref = $5, uid = $6, region = $7, name = $8, ips = $9, by_ip = $10, started_at = $11, linked_by = coalesce($12, cloud.links.linked_by),
          linked_at = case when cloud.links.provider = $4 and cloud.links.uid = $6 then cloud.links.linked_at else now() end`,
      [machine, account, provider, ref, uid, region, name, ips, byIp, date(startedAt), by ?? null])
      links.set(machine, link)
    },
    async removeLink(machine: string) {
      await run('delete from cloud.links where tenant_id = $1 and machine = $2', [machine])
      links.delete(machine)
    },

    mark: (subject: string, kind: MarkKind) => marks.get(markKey(subject, kind)),
    marked: (kind: MarkKind) => [...marks].filter(([key]) => key.startsWith(kind + ' ')).map(([key]) => key.slice(kind.length + 1)),
    async setMark(subject: string, kind: MarkKind, on: boolean, why: string | null = null) {
      if (Boolean(marks.get(markKey(subject, kind))) === on) return
      if (on) await run('insert into cloud.marks (tenant_id, subject, kind, why) values ($1, $2, $3, $4) on conflict do nothing', [subject, kind, why])
      else await run('delete from cloud.marks where tenant_id = $1 and subject = $2 and kind = $3', [subject, kind])
      if (on) marks.set(markKey(subject, kind), { why, at: Date.now() }); else marks.delete(markKey(subject, kind))
    },

    setting: <T>(name: string): T | undefined => settings.get(name),
    /** The one of the database, which another relay may have changed. With `change`, it is written over what is there now, and not over what this one remembered. */
    async fresh<T>(name: string, change?: (value: T | undefined) => T): Promise<T | undefined> {
      const value = await transaction(async query => {
        if (change) await query("insert into cloud.settings (tenant_id, name, value) values ($1, $2, 'null') on conflict do nothing", [name])
        const [row] = await query('select value from cloud.settings where tenant_id = $1 and name = $2' + (change ? ' for update' : ''), [name]), kept = (row?.value ?? undefined) as T | undefined
        if (!change) return kept
        const next = change(kept)
        await query('update cloud.settings set value = $3, updated_at = now() where tenant_id = $1 and name = $2', [name, JSON.stringify(next)])
        return next
      })
      settings.set(name, value)
      return value
    },
    async set(name: string, value: unknown) {
      await run('insert into cloud.settings (tenant_id, name, value) values ($1, $2, $3) on conflict (tenant_id, name) do update set value = $3, updated_at = now()', [name, JSON.stringify(value)])
      settings.set(name, value)
    },

    /** Only one is open for each machine of the provider, whichever OTG of it was used. False: there is another. */
    async addAction(action: Action): Promise<boolean> {
      const { id, machine, subject, action: what, via, state, by, at, until, boot, details, why } = action
      const rows = await run(`insert into cloud.actions (tenant_id, id, machine, subject, action, via, state, by_kind, by_id, by_name, credential, at, until, boot, details, why)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) on conflict do nothing returning id`,
      [id, machine, subject, what, via, state, by.kind, by.id, by.name ?? null, by.credential, date(at), date(until), boot, JSON.stringify(details), json(why)])
      return rows.length > 0
    },
    async saveAction({ id, state, calledAt, endedAt, until, boot, follow, why, details }: Action) {
      await run('update cloud.actions set state = $3, called_at = $4, ended_at = $5, until = $6, boot = $7, follow = $8, why = $9, details = $10 where tenant_id = $1 and id = $2', [id, state, date(calledAt), date(endedAt), date(until), boot, follow, json(why), JSON.stringify(details)])
    },
    /** What was in course when the relay stopped, and what the provider had not confirmed yet. */
    async openActions(lateSince: number): Promise<Action[]> {
      return (await run("select * from cloud.actions where tenant_id = $1 and (state = any($2) or (state = 'late' and at > $3)) order by at", [OPEN, date(lateSince)])).map(actionOf)
    },
    async actions(subjects: string[], limit = 20): Promise<Action[]> {
      return (await run('select * from cloud.actions where tenant_id = $1 and subject = any($2) order by at desc limit $3', [subjects, limit])).map(actionOf)
    },

    async keepConsole(subject: string, { text, at, cut }: { text: string; at: number; cut: boolean }) {
      await run('insert into cloud.consoles (tenant_id, subject, at, body, cut) values ($1, $2, $3, $4, $5) on conflict (tenant_id, subject) do update set at = $3, body = $4, cut = $5', [subject, date(at), text, cut])
    },
    async console(subject: string): Promise<{ text: string; at: number; cut: boolean } | undefined> {
      const [row] = await run("select * from cloud.consoles where tenant_id = $1 and subject = $2 and at > now() - interval '7 days'", [subject])
      return row && { text: row.body, at: ms(row.at)!, cut: row.cut }
    },
    async sweep() {
      await transaction(async query => {
        await query("delete from cloud.consoles where tenant_id = $1 and at < now() - interval '7 days'")
        await query("delete from cloud.actions where tenant_id = $1 and at < now() - interval '1 year'")
      })
    },
  }
}
export type CloudStore = ReturnType<typeof createCloudStore>
