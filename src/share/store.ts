import type { Pool } from 'pg'
import { TENANT } from '../cloud/store.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'

export const SHARE: Target = { schema: 'share', role: 'otg_share_app', lock: 7_061_202_630, name: 'dos links' }

/** token: closed with the key of the panel. */
export interface KeptLink { id: string; machine: string; session: string; token: string; user: string; name: string; at: number }

const linkOf = (row: Data): KeptLink => ({ id: row.id, machine: row.machine, session: row.session, token: row.token, user: row.user_id, name: row.user_name, at: new Date(row.at).getTime() })
const COLUMNS = 'id, machine, session, token, user_id, user_name, at'

/** The public links of the conversations, in the same Postgres of the accounts. A link is one line: turning it off removes it. */
export function createShareStore(pool: Pool, tenantId = TENANT) {
  let demote = false, ready = false

  /** Every query already carries the tenant as $1. */
  async function run(text: string, values: unknown[] = []): Promise<Data[]> {
    let client
    try { client = await pool.connect() } catch { throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.') }
    let broken: Error | undefined
    try {
      await client.query('begin')
      if (demote) await client.query('set local role ' + SHARE.role)
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId])
      const { rows } = await client.query(text, [tenantId, ...values])
      await client.query('commit')
      return rows
    } catch (error) {
      await client.query('rollback').catch((failure: Error) => { broken = failure })
      throw error
    } finally { client.release(broken) }
  }

  return {
    ready: () => ready,
    /** Applies the migrations. It throws while the database is out, and may be called again. */
    async open() {
      const client = await pool.connect()
      try { await migrate(client, migrationFiles(new URL('./migrations/', import.meta.url)), SHARE); demote = await bypasses(client) } finally { client.release() }
      ready = true
    },
    async of(machine: string, session: string): Promise<KeptLink | undefined> {
      const [row] = await run('select ' + COLUMNS + ' from share.links where tenant_id = $1 and machine = $2 and session = $3', [machine, session])
      return row && linkOf(row)
    },
    async byHash(hash: string): Promise<KeptLink | undefined> {
      const [row] = await run('select ' + COLUMNS + ' from share.links where tenant_id = $1 and token_hash = $2', [hash])
      return row && linkOf(row)
    },
    /** Two people at once: the first one makes it, and both get the same link. */
    async add(link: KeptLink, hash: string): Promise<KeptLink> {
      const [row] = await run(`insert into share.links (tenant_id, id, machine, session, token_hash, token, user_id, user_name, at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        on conflict (tenant_id, machine, session) do nothing returning ` + COLUMNS, [link.id, link.machine, link.session, hash, link.token, link.user, link.name, new Date(link.at)])
      return row ? linkOf(row) : (await this.of(link.machine, link.session))!
    },
    async remove(machine: string, session: string): Promise<boolean> {
      return (await run('delete from share.links where tenant_id = $1 and machine = $2 and session = $3 returning id', [machine, session])).length > 0
    },
  }
}
export type ShareStore = ReturnType<typeof createShareStore>
