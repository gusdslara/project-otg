import type { Data } from '../../src/common.ts'
import type { MachineCard, WaitingCard } from '../../src/relay-modules.ts'
import { ruleClock, ruleTiming } from '../../src/power/cycle.ts'
import { wakeTiming } from '../../src/power/wake.ts'
import type { FakeCloud } from '../cloud/fake.ts'
import { fleet, type Fleet } from '../cloud/support.ts'
import { until } from '../kanban/support.ts'

export const MIN = 60_000

/** The clock of the rules is of the test; the rounds are of the real one, and quick. */
export function ruleTime() {
  const before = { ...ruleClock }, timing = { ...ruleTiming }, wake = { ...wakeTiming }, state = { passed: 0, jumped: 0 }
  ruleClock.now = () => Date.now() + state.passed + state.jumped
  ruleClock.steady = () => performance.now() + state.passed
  Object.assign(ruleTiming, { tickMs: 25, watchMs: 10 })
  Object.assign(wakeTiming, { tickMs: 25 })
  return { state, restore: () => { Object.assign(ruleClock, before); Object.assign(ruleTiming, timing); Object.assign(wakeTiming, wake) } }
}
export type RuleTime = ReturnType<typeof ruleTime>

/** The board, as far as this module sees it. */
export function fakeBoard() {
  const state = { cards: [] as (MachineCard & { machine?: string })[], waiting: [] as (WaitingCard & { machine?: string })[], out: false }
  const of = <T extends { machine?: string }>(list: T[], machine: string) => { if (state.out) throw new Error('banco fora'); return list.filter(item => (item.machine ?? 'casa') === machine) }
  return { state, cardsOf: async (machine: string) => of(state.cards, machine), waitingOf: async (machine: string) => of(state.waiting, machine) }
}

/** The machines of the cloud tests, with a board, and with the first stop and start already done: the key is proved. */
export async function smart(cloud: FakeCloud, time: RuleTime, { proved = true, ...options }: Parameters<typeof fleet>[1] & { proved?: boolean } = {}) {
  const board = fakeBoard(), f: Fleet = await fleet(cloud, { ...options, options: { ...options.options, options: { kanban: board as never, ...options.options?.options } } })
  const pg = (await import('pg')).default, db = new pg.Client({ connectionString: f.url })
  await db.connect()
  const cycle = async (machine = 'casa'): Promise<Data | undefined> => (await db.query('select * from power.cycles where machine = $1', [machine])).rows[0]
  /** Waits for a look that began after now, by the clock of the rules. */
  async function seen(machine = 'casa') {
    const now = ruleClock.now()
    await until(async () => { const row = await cycle(machine); return row && new Date(row.beat).getTime() > now }, 'a regra olhar a máquina', 15_000)
  }
  const all = Object.assign(f, {
    db, board: board.state, cycle, seen,
    /** Some looks with the machine as it is. */
    async pass(minutes: number, machine = 'casa') { for (let left = minutes * MIN; left > 0; left -= 45_000) { time.state.passed += Math.min(left, 45_000); await seen(machine) } },
    idle: async (id = 'casa', token?: string) => (await f.see(id, token))?.power?.idle as Data | undefined,
    async phase(phase: string, id = 'casa'): Promise<Data> {
      let last: unknown
      try { return await until(async () => { const { idle, holding, state } = (await f.see(id))?.power ?? {}; last = { idle, holding, state }; return idle?.phase === phase && idle }, 'a fase ' + phase, 15_000) as Data } catch (error) { throw new Error((error as Error).message + ', ' + JSON.stringify([last, await cycle(id)])) }
    },
    rule: (body: Data, id = 'casa', token?: string) => f.send('PATCH', 'machines/' + id + '/power', body, token),
    /** A rule that already stops, for a machine of development. */
    async stops(body: Data = {}) { for (const input of [{ mode: 'idle', zone: 'UTC', ...body }, { observe: false }]) { const answer = await f.send('PATCH', 'machines/casa/power', input); if (answer.status !== 200) throw new Error(JSON.stringify(answer.body)) } },
    hold: (body: Data, token?: string, id = 'casa') => f.send('POST', 'machines/' + id + '/power/hold', body, token),
    wake: (body: Data, token?: string, id = 'casa') => f.send('POST', 'machines/' + id + '/wake', body, token),
    jobs: async (token?: string, id = 'casa') => (await f.must('GET', 'machines/' + id + '/wake', undefined, token)).items as Data[],
    row: async (text: string, values: unknown[] = []) => (await db.query(text, values)).rows as Data[],
  }), close = all.close
  all.close = async () => { await close(); await db.end() }
  try {
    if (proved) {
      await f.run(await f.plan())
      await until(() => f.vm.state === 'stopped', 'a máquina parar', 30_000)
      await f.ended()
      await f.start()
      await f.ended()
      await until(async () => (await f.see('casa'))?.state === 'online', 'a máquina voltar')
    }
  } catch (error) { await all.close(); throw error }
  return all
}
export type Smart = Awaited<ReturnType<typeof smart>>
