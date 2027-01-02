import type { Pool } from 'pg'
import type { GuideChange, GuideState } from '../../shared/guide.ts'
import { TENANT } from '../cloud/store.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'

export const GUIDE: Target = { schema: 'guide', role: 'otg_guide_app', lock: 7_061_202_640, name: 'do guia' }

const NEW: GuideState = { firstUse: { state: 'pending', step: null, skipped: [] }, tutorial: { seen: [], last: null, offered: false, finishedAt: null } }
const stateOf = (row: Data | undefined): GuideState => row ? {
  firstUse: { state: row.first_use, step: row.step, skipped: row.skipped },
  tutorial: { seen: row.seen, last: row.last, offered: row.offered, finishedAt: row.finished_at ? new Date(row.finished_at).getTime() : null },
} : structuredClone(NEW)

/** How far each person went in the guide and in the tutorial, in the same Postgres of the accounts. */
export function createGuideStore(pool: Pool, tenantId = TENANT) {
  let demote = false, ready = false

  /** Every query already carries the tenant as $1. */
  async function run(text: string, values: unknown[] = []): Promise<Data[]> {
    let client
    try { client = await pool.connect() } catch { throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.') }
    let broken: Error | undefined
    try {
      await client.query('begin')
      if (demote) await client.query('set local role ' + GUIDE.role)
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
      try { await migrate(client, migrationFiles(new URL('./migrations/', import.meta.url)), GUIDE); demote = await bypasses(client) } finally { client.release() }
      ready = true
    },
    async of(user: string): Promise<GuideState> { return stateOf((await run('select * from guide.progress where tenant_id = $1 and user_id = $2', [user]))[0]) },
    /** One statement, so that two tabs marking steps at once do not lose the one of the other. */
    async change(user: string, { firstUse = {}, tutorial = {} }: GuideChange): Promise<GuideState> {
      const { see = [], unsee = [], last = null, offered = false, finished = false, restart = false } = tutorial
      const [row] = await run(`insert into guide.progress as p (tenant_id, user_id, first_use, step, skipped, seen, last, offered, finished_at)
        values ($1, $2, coalesce($3::text, 'pending'), $4::text, coalesce($5::text[], '{}'), $6::text[], $8::text, $9::boolean, case when $10::boolean then now() end)
        on conflict (tenant_id, user_id) do update set
          first_use = coalesce($3::text, p.first_use),
          step = coalesce($4::text, p.step),
          skipped = coalesce($5::text[], p.skipped),
          seen = array(select distinct item from unnest(case when $11::boolean then '{}'::text[] else p.seen end || $6::text[]) as item where item <> all($7::text[]) order by item),
          last = case when $11::boolean then $8::text else coalesce($8::text, p.last) end,
          offered = p.offered or $9::boolean,
          finished_at = case when $11::boolean then null when $10::boolean then coalesce(p.finished_at, now()) else p.finished_at end,
          updated_at = now()
        returning *`, [user, firstUse.state ?? null, firstUse.step ?? null, firstUse.skipped ?? null, [...new Set(see)].filter(id => !unsee.includes(id)).sort(), unsee, last, offered, finished, restart])
      return stateOf(row)
    },
  }
}
