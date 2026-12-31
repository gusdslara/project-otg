import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import type { AddressByAi, NameRecord } from '../../shared/dev.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'

/** Single-tenant installation: the same one of the board and of the accounts, never taken from a request. */
const TENANT = '00000000-0000-4000-8000-000000000001'
export const NAMES: Target = { schema: 'names', role: 'otg_names_app', lock: 7_061_202_617, name: 'dos nomes' }

export interface Owner { machine?: string | null; project?: string | null; card?: string | null; by: { kind: 'person' | 'ai' | 'otg'; id?: string | null; name?: string | null } }
export interface Note { id: string; zone: string; name: string; type: NameRecord['type']; value: string; machine: string | null; project: string | null; card: string | null; by: string | null; at: number }
export interface Asked { id: string; card: string; project: string; machine: string; zone: string; name: string; type: 'A' | 'AAAA'; value: string; reason: string; fence: number; state: 'waiting' | 'done' | 'denied' | 'failed'; at: number
  /** Of one that failed: what the provider said, and from when it may be tried again. */
  why?: string; retryAt?: number }
/** What a person confirmed about a machine. */
export interface Spot { machine: string; address: string | null; devZone: string | null; devPrefix: string | null; wildcard: boolean; auto: boolean }

type Query = (text: string, values?: unknown[]) => Promise<Data[]>
const noteOf = (row: Data): Note => ({ id: row.id, zone: row.zone, name: row.name, type: row.type, value: row.value, machine: row.machine, project: row.project, card: row.card, by: row.by_kind === 'ai' ? 'IA' : row.by_name, at: row.at.getTime() })
const askedOf = (row: Data): Asked => ({ id: row.id, card: row.card, project: row.project, machine: row.machine, zone: row.zone, name: row.name, type: row.type, value: row.value, reason: row.reason, fence: Number(row.fence), state: row.state, at: row.at.getTime(), ...(row.why ? { why: row.why } : {}), ...(row.retry_at ? { retryAt: row.retry_at.getTime() } : {}) })

/** The book of names, in the same Postgres of the accounts. Without it nothing is written in the DNS: nobody could tell later what was ours. */
export function createNamesStore(pool: Pool, tenantId = TENANT) {
  let demote = false, ready = false
  const settings = new Map<string, unknown>()

  async function transaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
    let client
    try { client = await pool.connect() } catch { throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.') }
    let broken: Error | undefined
    try {
      await client.query('begin')
      if (demote) await client.query('set local role ' + NAMES.role)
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

  return {
    ready: () => ready,
    async open() {
      const client = await pool.connect()
      try { await migrate(client, migrationFiles(new URL('./migrations/', import.meta.url)), NAMES); demote = await bypasses(client) } finally { client.release() }
      for (const row of await run('select name, value from names.settings where tenant_id = $1')) settings.set(row.name, row.value)
      ready = true
    },

    notes: async (machine?: string): Promise<Note[]> => (await run('select * from names.records where tenant_id = $1 and ($2::text is null or machine = $2) order by zone, name, type', [machine ?? null])).map(noteOf),
    note: async (id: string): Promise<Note | undefined> => (await run('select * from names.records where tenant_id = $1 and id = $2', [id])).map(noteOf)[0],
    /** Before the provider is called: a record without a note would never be ours again. */
    async add({ zone, name, type, value }: Pick<Note, 'zone' | 'name' | 'type' | 'value'>, { machine, project, card, by }: Owner): Promise<string> {
      const [row] = await run(`insert into names.records (tenant_id, id, zone, name, type, value, machine, project, card, by_kind, by_id, by_name) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        on conflict (tenant_id, zone, name, type, value) do update set machine = $7, project = $8, card = $9, by_kind = $10, by_id = $11, by_name = $12, at = now() returning id`,
      [randomUUID(), zone, name, type, value, machine ?? null, project ?? null, card ?? null, by.kind, by.id ?? null, by.name ?? null])
      return row.id
    },
    /** What the AIs of the conversations created in the last day. The ones of the cards have a limit of their own. */
    madeToday: async (): Promise<number> => Number((await run("select count(*) as many from names.records where tenant_id = $1 and by_kind = 'ai' and card is null and at > now() - interval '24 hours'"))[0].many),
    async changed(id: string, value: string) { await run('update names.records set value = $3, at = now() where tenant_id = $1 and id = $2', [id, value]) },
    async forget(id: string) { await run('delete from names.records where tenant_id = $1 and id = $2', [id]) },

    waiting: async (): Promise<Asked[]> => (await run("select * from names.requests where tenant_id = $1 and state = 'waiting' order by at")).map(askedOf),
    asked: async (id: string): Promise<Asked | undefined> => (await run('select * from names.requests where tenant_id = $1 and id = $2', [id])).map(askedOf)[0],
    ofCard: async (card: string): Promise<Asked[]> => (await run('select * from names.requests where tenant_id = $1 and card = $2 order by at desc', [card])).map(askedOf),
    today: async (project: string): Promise<number> => Number((await run("select count(*) as many from names.requests where tenant_id = $1 and project = $2 and at > now() - interval '24 hours'", [project]))[0].many),
    /** again: one that failed is asked once more in its own line, and does not count twice. */
    async ask({ card, project, machine, zone, name, type, value, reason, fence }: Omit<Asked, 'id' | 'state' | 'at' | 'why' | 'retryAt'>, again?: string): Promise<string> {
      if (again) { await run("update names.requests set machine = $3, type = $4, value = $5, reason = $6, fence = $7, state = 'waiting', why = null, retry_at = null, ended_at = null, ended_by = null where tenant_id = $1 and id = $2", [again, machine, type, value, reason, fence]); return again }
      const id = randomUUID()
      await run("insert into names.requests (tenant_id, id, card, project, machine, zone, name, type, value, reason, fence, state) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'waiting')", [id, card, project, machine, zone, name, type, value, reason, fence])
      return id
    },
    async end(id: string, state: 'done' | 'denied', by?: string | null) { await run('update names.requests set state = $3, ended_at = now(), ended_by = $4 where tenant_id = $1 and id = $2', [id, state, by ?? null]) },

    async failed(id: string, why: string, retryAt: number) { await run("update names.requests set state = 'failed', ended_at = now(), why = $3, retry_at = $4 where tenant_id = $1 and id = $2", [id, why.slice(0, 500), new Date(retryAt)]) },

    spots: async (machine?: string): Promise<Spot[]> => (await run('select * from names.places where tenant_id = $1 and ($2::text is null or machine = $2) order by machine', [machine ?? null]))
      .map(row => ({ machine: row.machine, address: row.address, devZone: row.dev_zone, devPrefix: row.dev_prefix, wildcard: row.wildcard, auto: row.auto })),
    async keepAuto(machine: string, on: boolean) { await run('insert into names.places (tenant_id, machine, auto) values ($1, $2, $3) on conflict (tenant_id, machine) do update set auto = $3, at = now()', [machine, on]) },
    async keepAddress(machine: string, address: string) { await run('insert into names.places (tenant_id, machine, address) values ($1, $2, $3) on conflict (tenant_id, machine) do update set address = $3, at = now()', [machine, address]) },
    async keepDev(machine: string, { zone, prefix, wildcard }: { zone: string; prefix: string; wildcard: boolean }) {
      await run('insert into names.places (tenant_id, machine, dev_zone, dev_prefix, wildcard) values ($1, $2, $3, $4, $5) on conflict (tenant_id, machine) do update set dev_zone = $3, dev_prefix = $4, wildcard = $5, at = now()', [machine, zone, prefix, wildcard])
    },

    /** The record for all of them is gone: the names below it answer no more. */
    async dropDev(zone: string, prefix: string) { await run('update names.places set dev_zone = null, dev_prefix = null, wildcard = false, at = now() where tenant_id = $1 and dev_zone = $2 and dev_prefix = $3 and wildcard', [zone, prefix]) },

    projects: async (): Promise<{ project: string; zone: string | null; byAi: AddressByAi }[]> => (await run('select project, zone, by_ai as "byAi" from names.projects where tenant_id = $1 order by project')) as { project: string; zone: string | null; byAi: AddressByAi }[],
    domain: async (project: string): Promise<string | undefined> => (await run('select zone from names.projects where tenant_id = $1 and project = $2', [project]))[0]?.zone ?? undefined,
    byAi: async (project: string): Promise<AddressByAi> => (await run('select by_ai from names.projects where tenant_id = $1 and project = $2', [project]))[0]?.by_ai ?? 'ask',
    /** The name of the project when a person confirmed something of it. The machine is who says the name, so another one asks for a person again. */
    label: async (project: string): Promise<string | undefined> => (await run('select label from names.projects where tenant_id = $1 and project = $2', [project]))[0]?.label ?? undefined,
    async keepLabel(project: string, label: string) { await run('insert into names.projects (tenant_id, project, label) values ($1, $2, $3) on conflict (tenant_id, project) do update set label = $3, at = now()', [project, label]) },
    async keepByAi(project: string, mode: AddressByAi) { await run('insert into names.projects (tenant_id, project, by_ai) values ($1, $2, $3) on conflict (tenant_id, project) do update set by_ai = $3, at = now()', [project, mode]) },
    async keepDomain(project: string, zone: string) { await run('insert into names.projects (tenant_id, project, zone) values ($1, $2, $3) on conflict (tenant_id, project) do update set zone = $3, at = now()', [project, zone]) },

    setting: <T>(name: string): T | undefined => settings.get(name) as T | undefined,
    async set(name: string, value: unknown) {
      if (value === undefined) await run('delete from names.settings where tenant_id = $1 and name = $2', [name])
      else await run('insert into names.settings (tenant_id, name, value) values ($1, $2, $3) on conflict (tenant_id, name) do update set value = $3, updated_at = now()', [name, JSON.stringify(value)])
      if (value === undefined) settings.delete(name); else settings.set(name, value)
    },
  }
}
export type NamesStore = ReturnType<typeof createNamesStore>
