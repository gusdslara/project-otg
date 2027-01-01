import type { Pool } from 'pg'
import { TENANT } from '../cloud/store.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'

export const TEAM: Target = { schema: 'team', role: 'otg_team_app', lock: 7_061_202_701, name: 'das frentes' }
/** user: the account, for reading what goes on after the login of that day ended. */
export interface Who { credential: string; user: string }
export interface Place { target: string; session: string | null }
/** What the panel keeps of the fronts. Without a Postgres it is only in memory, and a restart asks the person to speak again. */
export interface TeamBook {
  open(): Promise<void>
  spoke(machine: string, session: string, who: Who): Promise<void>
  speaker(machine: string, session: string): Promise<Who | undefined>
  hold(machine: string, team: string, session: string, who: Who): Promise<void>
  /** Who changes a work on the screen answers for it from there on. */
  retake(machine: string, session: string, who: Who): Promise<void>
  holder(machine: string, team: string): Promise<Who | undefined>
  place(machine: string, team: string, run: string): Promise<Place | undefined>
  /** The first one stands: two requests at once go to the same machine. */
  send(machine: string, team: string, run: string, target: string): Promise<Place>
  began(machine: string, team: string, run: string, session: string): Promise<void>
  drop(machine: string, team: string, run: string): Promise<void>
}

export function memoryBook(): TeamBook {
  const speakers = new Map<string, Who>(), teams = new Map<string, Who & { session: string }>(), places = new Map<string, Place>(), key = (...parts: string[]) => JSON.stringify(parts)
  const trim = (map: Map<string, unknown>) => { if (map.size > 5000) map.delete(map.keys().next().value!) }
  return {
    async open() {},
    async spoke(machine, session, who) { speakers.delete(key(machine, session)); speakers.set(key(machine, session), who); trim(speakers) },
    async speaker(machine, session) { return speakers.get(key(machine, session)) },
    async hold(machine, team, session, who) { teams.set(key(machine, team), { ...who, session }); trim(teams) },
    async retake(machine, session, who) { for (const [id, team] of teams) if (team.session === session && JSON.parse(id)[0] === machine) teams.set(id, { ...who, session }) },
    async holder(machine, team) { return teams.get(key(machine, team)) },
    async place(machine, team, run) { return places.get(key(machine, team, run)) },
    async send(machine, team, run, target) { const id = key(machine, team, run), place = places.get(id) ?? { target, session: null }; places.set(id, place); trim(places); return place },
    async began(machine, team, run, session) { const place = places.get(key(machine, team, run)); if (place) place.session = session },
    async drop(machine, team, run) { places.delete(key(machine, team, run)) },
  }
}

export function postgresBook(pool: Pool, tenantId = TENANT): TeamBook {
  let demote = false, ready = false
  /** Every query already carries the tenant as $1. */
  async function run(text: string, values: unknown[] = []): Promise<Data[]> {
    if (!ready) throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.')
    let client
    try { client = await pool.connect() } catch { throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.') }
    let broken: Error | undefined
    try {
      await client.query('begin')
      if (demote) await client.query('set local role ' + TEAM.role)
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId])
      const { rows } = await client.query(text, [tenantId, ...values])
      await client.query('commit')
      return rows
    } catch (error) {
      await client.query('rollback').catch((failure: Error) => { broken = failure })
      throw error
    } finally { client.release(broken) }
  }
  const who = ([row]: Data[]): Who | undefined => row && { credential: row.credential, user: row.user_id }
  const place = ([row]: Data[]): Place | undefined => row && { target: row.target, session: row.session }
  return {
    async open() {
      const client = await pool.connect()
      try { await migrate(client, migrationFiles(new URL('./migrations/', import.meta.url)), TEAM); demote = await bypasses(client) } finally { client.release() }
      ready = true
      // A conversation that nobody spoke to for months asks for the person again.
      await run("delete from team.speakers where tenant_id = $1 and at < now() - interval '90 days'")
      await run("delete from team.teams where tenant_id = $1 and at < now() - interval '180 days'")
    },
    async spoke(machine, session, { credential, user }) {
      await run(`insert into team.speakers (tenant_id, machine, session, credential, user_id) values ($1, $2, $3, $4, $5)
        on conflict (tenant_id, machine, session) do update set credential = excluded.credential, user_id = excluded.user_id, at = now()`, [machine, session, credential, user])
    },
    speaker: async (machine, session) => who(await run('select credential, user_id from team.speakers where tenant_id = $1 and machine = $2 and session = $3', [machine, session])),
    async hold(machine, team, session, { credential, user }) {
      await run(`insert into team.teams (tenant_id, machine, id, session, credential, user_id) values ($1, $2, $3, $4, $5, $6)
        on conflict (tenant_id, machine, id) do update set credential = excluded.credential, user_id = excluded.user_id, at = now()`, [machine, team, session, credential, user])
    },
    async retake(machine, session, { credential, user }) { await run('update team.teams set credential = $4, user_id = $5, at = now() where tenant_id = $1 and machine = $2 and session = $3', [machine, session, credential, user]) },
    holder: async (machine, team) => who(await run('select credential, user_id from team.teams where tenant_id = $1 and machine = $2 and id = $3', [machine, team])),
    place: async (machine, team, run_) => place(await run('select target, session from team.places where tenant_id = $1 and machine = $2 and team = $3 and run = $4', [machine, team, run_])),
    async send(machine, team, run_, target) {
      return place(await run(`insert into team.places (tenant_id, machine, team, run, target) values ($1, $2, $3, $4, $5)
        on conflict (tenant_id, machine, run) do update set at = team.places.at returning target, session`, [machine, team, run_, target]))!
    },
    async began(machine, team, run_, session) { await run('update team.places set session = $5 where tenant_id = $1 and machine = $2 and team = $3 and run = $4', [machine, team, run_, session]) },
    async drop(machine, team, run_) { await run('delete from team.places where tenant_id = $1 and machine = $2 and team = $3 and run = $4', [machine, team, run_]) },
  }
}
