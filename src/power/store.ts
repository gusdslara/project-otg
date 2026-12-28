import type { Pool } from 'pg'
import type { Text } from '../../shared/contract.ts'
import type { PowerRule, WakeJob } from '../../shared/power.ts'
import { TENANT } from '../cloud/store.ts'
import { HttpError, type Data } from '../common.ts'
import { bypasses, migrate, migrationFiles, type Target } from '../kanban/migrate.ts'

export const POWER: Target = { schema: 'power', role: 'otg_power_app', lock: 7_061_202_618, name: 'da energia' }

/** production: somebody accepted it for a machine of production, with the name typed. */
export type KeptRule = PowerRule & { production?: true }
export type CycleState = 'active' | 'idle' | 'warning' | 'preparing' | 'stopping' | 'stopped' | 'starting'
export interface Cycle {
  machine: string; state: CycleState; since: number; idleSince: number | null; upSince: number | null; warnUntil: number | null; action: string | null; why: Text | null; beat: number
  /** The line of the observation that is still open. */
  observation: string | null
  /** When to turn it on again, for a card that waits for the limit of the AI. */
  back: number | null
  /** It does not turn itself on before this. */
  retry: number | null
  /** Up to which moment the hours to turn on were already looked at. */
  scheduled: number | null
  day: string | null; starts: number; stops: number
}
export interface KeptHold { id: string; machine: string; kind: 'hold' | 'today'; until: number | null; by: { id: string; name: string } | null; at: number; note: string | null }
export interface KeptJob { id: string; machine: string; user: { id: string; name: string }; credential: string; callId: string; starts: boolean; asked: boolean; kind: WakeJob['kind']; body: string | null; at: number; expiresAt: number; state: WakeJob['state']; why: Text | null; session: string | null; tries: number }
/** stopped: it did stop. Without it, it would have. */
export interface Observation { id: string; machine: string; at: number; until: number | null; why: Text; stopped: boolean }
/** Each series with the average and the highest of those minutes. */
export type Measures = Record<string, [number, number]>

/** Every query already carries the tenant as $1. */
type Query = (text: string, values?: unknown[]) => Promise<Data[]>
const ms = (value: unknown) => value === null || value === undefined ? null : new Date(value as string).getTime()
const date = (value: number | null | undefined) => value === null || value === undefined ? null : new Date(value)
const json = (value: unknown) => value === null || value === undefined ? null : JSON.stringify(value)

const cycleOf = (row: Data): Cycle => ({
  machine: row.machine, state: row.state, since: ms(row.since)!, idleSince: ms(row.idle_since), upSince: ms(row.up_since), warnUntil: ms(row.warn_until), action: row.action, why: row.why, beat: ms(row.beat)!,
  observation: row.observation, back: ms(row.back), retry: ms(row.retry), scheduled: ms(row.scheduled), day: row.day, starts: row.starts, stops: row.stops,
})
const holdOf = (row: Data): KeptHold => ({ id: row.id, machine: row.machine, kind: row.kind, until: ms(row.until), by: row.by_id === null ? null : { id: row.by_id, name: row.by_name ?? '' }, at: ms(row.at)!, note: row.note })
const jobOf = (row: Data): KeptJob => ({
  id: row.id, machine: row.machine, user: { id: row.user_id, name: row.user_name }, credential: row.credential, callId: row.call_id, starts: row.starts, asked: row.asked, kind: row.kind, body: row.body,
  at: ms(row.at)!, expiresAt: ms(row.expires_at)!, state: row.state, why: row.why, session: row.session, tries: row.tries,
})

/** What the relay keeps to stop and start by itself, in the same Postgres of the accounts. A rule is asked at each reading of a screen, so it is also in memory; the rest is read when somebody decides. */
export function createPowerStore(pool: Pool, tenantId = TENANT) {
  let demote = false, ready = false, saved = 0
  const rules = new Map<string, KeptRule>()

  async function transaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
    let client
    try { client = await pool.connect() } catch { throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.') }
    let broken: Error | undefined
    try {
      await client.query('begin')
      if (demote) await client.query('set local role ' + POWER.role)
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

  const saveCycle = (query: Query, { machine, state, since, idleSince, upSince, warnUntil, action, why, beat, observation, back, retry, scheduled, day, starts, stops }: Cycle) =>
    query(`update power.cycles set state = $3, since = $4, idle_since = $5, up_since = $6, warn_until = $7, action = $8, why = $9, beat = $10, observation = $11, back = $12, retry = $13, scheduled = $14, day = $15, starts = $16, stops = $17
      where tenant_id = $1 and machine = $2`, [machine, state, date(since), date(idleSince), date(upSince), date(warnUntil), action, json(why), date(beat), observation, date(back), date(retry), date(scheduled), day, starts, stops])

  return {
    ready: () => ready,
    /** Applies the migrations and reads the rules. It throws while the database is out, and may be called again. */
    async open() {
      const client = await pool.connect()
      try { await migrate(client, migrationFiles(new URL('./migrations/', import.meta.url)), POWER); demote = await bypasses(client) } finally { client.release() }
      await this.readRules()
      ready = true
    },

    rule: (machine: string) => rules.get(machine),
    rules: () => [...rules],
    /** Another relay over the same database may have changed them. */
    async readRules() {
      let rows: Data[], before: number
      // One saved here while the answer was on its way is newer than the answer.
      do { before = saved; rows = await run('select machine, rule from power.rules where tenant_id = $1') } while (before !== saved)
      rules.clear()
      for (const { machine, rule } of rows) rules.set(machine, rule)
    },
    async saveRule(machine: string, rule: KeptRule, by: string | null) {
      // As the database gives it back, so that it is the same text as the one read later.
      const [kept] = await run('insert into power.rules (tenant_id, machine, rule, changed_by) values ($1, $2, $3, $4) on conflict (tenant_id, machine) do update set rule = $3, changed_by = $4, changed_at = now() returning rule', [machine, JSON.stringify(rule), by])
      saved++
      rules.set(machine, kept!.rule)
    },

    /** One look of one relay at a time: whoever comes second gets nothing, and looks again in the next round. The line is kept only if `work` ends well. */
    cycle: <T>(machine: string, now: number, work: (cycle: Cycle, more: { /** As it is written now: another relay may have changed it a moment ago. */ rule?: KeptRule; observe(row: Omit<Observation, 'machine' | 'until'>): Promise<unknown>; ended(id: string, at: number): Promise<unknown> }) => Promise<{ cycle: Cycle; result: T }>): Promise<T | undefined> => transaction(async query => {
      await query("insert into power.cycles (tenant_id, machine, state, since, beat, scheduled) values ($1, $2, 'active', $3, $3, $3) on conflict do nothing", [machine, date(now)])
      const [row] = await query('select * from power.cycles where tenant_id = $1 and machine = $2 for update skip locked', [machine])
      if (!row) return undefined
      const [written] = await query('select rule from power.rules where tenant_id = $1 and machine = $2', [machine])
      const { cycle, result } = await work(cycleOf(row), {
        rule: written?.rule,
        observe: ({ id, at, why, stopped }) => query('insert into power.observations (tenant_id, id, machine, at, why, stopped) values ($1, $2, $3, $4, $5, $6)', [id, machine, date(at), json(why), stopped]),
        ended: (id, at) => query('update power.observations set until = $3 where tenant_id = $1 and id = $2 and until is null', [id, date(at)]),
      })
      await saveCycle(query, cycle)
      return result
    }),
    async cycleOf(machine: string): Promise<Cycle | undefined> { const [row] = await run('select * from power.cycles where tenant_id = $1 and machine = $2', [machine]); return row && cycleOf(row) },
    async forgetCycle(machine: string, at: number) {
      await transaction(async query => {
        await query('update power.observations set until = $3 where tenant_id = $1 and machine = $2 and until is null and not stopped', [machine, date(at)])
        // The count of the day stays: another rule does not give the machine more starts. One that is off, or on its way, goes on from there.
        await query("update power.cycles set state = 'active', since = $3, idle_since = null, warn_until = null, action = null, why = null, observation = null where tenant_id = $1 and machine = $2 and state in ('active', 'idle', 'warning')", [machine, date(at)])
      })
    },
    observations: async (machine: string, limit = 40): Promise<Observation[]> => (await run('select * from power.observations where tenant_id = $1 and machine = $2 order by at desc limit $3', [machine, limit])).map(row => ({ id: row.id, machine: row.machine, at: ms(row.at)!, until: ms(row.until), why: row.why, stopped: row.stopped })),
    clearObservations: (machine: string) => run('delete from power.observations where tenant_id = $1 and machine = $2', [machine]),

    async addHold({ id, machine, kind, until, by, at, note }: KeptHold) { await run('insert into power.holds (tenant_id, id, machine, kind, until, by_id, by_name, at, note) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [id, machine, kind, date(until), by?.id ?? null, by?.name ?? null, date(at), note]) },
    async removeHold(id: string): Promise<boolean> { return (await run('delete from power.holds where tenant_id = $1 and id = $2 returning id', [id])).length > 0 },
    /** Everything asked in the panel that keeps a machine on: what is still worth, and the requests that wait. */
    asked: (now: number): Promise<{ holds: KeptHold[]; jobs: KeptJob[] }> => transaction(async query => ({
      holds: (await query('select * from power.holds where tenant_id = $1 and (until is null or until > $2) order by at', [date(now)])).map(holdOf),
      jobs: (await query("select * from power.wake_jobs where tenant_id = $1 and state in ('waiting', 'starting', 'delivering') order by at, id")).map(jobOf),
    })),

    /** The same request again finds the one that is kept. Undefined: it was new. */
    async addJob({ id, machine, user, credential, callId, starts, asked, kind, body, at, expiresAt, state }: KeptJob): Promise<KeptJob | undefined> {
      return transaction(async query => {
        const made = await query(`insert into power.wake_jobs (tenant_id, id, machine, user_id, user_name, credential, call_id, starts, asked, kind, body, at, expires_at, state)
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) on conflict do nothing returning id`, [id, machine, user.id, user.name, credential, callId, starts, asked, kind, body, date(at), date(expiresAt), state])
        if (made.length) return undefined
        const [row] = await query('select * from power.wake_jobs where tenant_id = $1 and credential = $2 and call_id = $3', [credential, callId])
        return jobOf(row!)
      })
    },
    jobsOf: async (machine: string, user: string, since: number): Promise<KeptJob[]> => (await run("select * from power.wake_jobs where tenant_id = $1 and machine = $2 and user_id = $3 and (state in ('waiting', 'starting', 'delivering') or at > $4) order by at desc, id limit 50", [machine, user, date(since)])).map(jobOf),
    /** What did not get there, wherever it was going to. */
    jobsBy: async (user: string, since: number): Promise<KeptJob[]> => (await run("select * from power.wake_jobs where tenant_id = $1 and user_id = $2 and state in ('failed', 'expired', 'maybe', 'cancelled') and at > $3 order by at desc, id limit 50", [user, date(since)])).map(jobOf),
    async dropJob(id: string, user: string): Promise<boolean> { return (await run("delete from power.wake_jobs where tenant_id = $1 and id::text = $2 and user_id = $3 and state in ('failed', 'expired', 'maybe', 'cancelled') returning id", [id, user])).length > 0 },
    async job(id: string): Promise<KeptJob | undefined> { const [row] = await run('select * from power.wake_jobs where tenant_id = $1 and id = $2', [id]); return row && jobOf(row) },
    /** Only one relay hands a request over at a time. One that was being delivered by another that fell is free after a while, and goes again with the same id. */
    async claimJob(id: string, now: number, freeMs: number): Promise<boolean> {
      return (await run("update power.wake_jobs set state = 'delivering', claimed_at = $3, tries = tries + 1 where tenant_id = $1 and id = $2 and (state in ('waiting', 'starting') or (state = 'delivering' and claimed_at < $4)) returning id", [id, date(now), date(now - freeMs)])).length > 0
    },
    /** from: only while it is still so, or somebody else already said how it ended. */
    async moveJob(id: string, from: WakeJob['state'][], { state, why = null, session = null, ended = false, body = null, now }: { state: WakeJob['state']; why?: Text | null; session?: string | null; ended?: boolean; /** What stays in the place of the text once it was delivered. */ body?: string | null; now: number }): Promise<boolean> {
      return (await run('update power.wake_jobs set state = $4, why = $5, session = coalesce($6, session), ended_at = case when $7 then $8::timestamptz else ended_at end, body = coalesce($9, body) where tenant_id = $1 and id = $2 and state = any($3) returning id', [id, from, state, json(why), session, ended, date(now), body])).length > 0
    },

    async saveLast(machine: string, at: number, body: string) { await run('insert into power.last (tenant_id, machine, at, body) values ($1, $2, $3, $4) on conflict (tenant_id, machine) do update set at = $3, body = $4 where power.last.at <= $3', [machine, date(at), body]) },
    async last(machine: string): Promise<{ at: number; body: string } | undefined> { const [row] = await run('select at, body from power.last where tenant_id = $1 and machine = $2', [machine]); return row && { at: ms(row.at)!, body: row.body } },
    /** How many of the samples there are since then: each one is some minutes of the machine on. */
    async sampled(machine: string, since: number): Promise<number> { const [row] = await run('select count(*)::int as total from power.samples where tenant_id = $1 and machine = $2 and at >= $3', [machine, date(since)]); return row!.total },
    async addSample(machine: string, at: number, measures: Measures) { await run('insert into power.samples (tenant_id, machine, at, measures) values ($1, $2, $3, $4) on conflict do nothing', [machine, date(at), JSON.stringify(measures)]) },
    samples: async (machine: string, series: string, since: number): Promise<[number, number, number][]> => (await run('select at, measures -> $3 as value from power.samples where tenant_id = $1 and machine = $2 and at >= $4 and measures ? $3 order by at', [machine, series, date(since)])).map(row => [ms(row.at)!, row.value[0], row.value[1]]),

    async sweep(now: number, machines: string[]) {
      // An empty list is a registry that could not be read, and not a panel without machines.
      if (!machines.length) return
      const old = (days: number) => date(now - days * 86_400_000)
      await transaction(async query => {
        await query('delete from power.samples where tenant_id = $1 and at < $2', [old(30)])
        await query('delete from power.observations where tenant_id = $1 and at < $2', [old(90)])
        await query('delete from power.holds where tenant_id = $1 and until < $2', [date(now)])
        // The text of who did not get an answer stays some days, to go back to the field.
        await query("delete from power.wake_jobs where tenant_id = $1 and at < $2 and state not in ('waiting', 'starting', 'delivering')", [old(7)])
        // One that left the panel for good keeps nothing here.
        for (const table of ['last', 'samples', 'rules', 'cycles', 'holds', 'observations']) await query('delete from power.' + table + ' where tenant_id = $1 and not (machine = any($2))', [machines])
      })
      for (const machine of rules.keys()) if (!machines.includes(machine)) rules.delete(machine)
    },
  }
}
export type PowerStore = ReturnType<typeof createPowerStore>
