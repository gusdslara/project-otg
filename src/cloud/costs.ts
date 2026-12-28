import type { CloudProvider } from '../../shared/cloud.ts'
import { addDays, addMonths, daysIn, monthOf, type CloudCosts, type CostSource, type Currency, type Measured, type Suggestion } from '../../shared/finance.ts'
import { HttpError, type Data } from '../common.ts'
import type { Accounts } from './accounts.ts'
import { centsOf, currencyOf, exact, written } from './amount.ts'
import { CloudFailure, type CostPeriod, type CostPrice, type CostRow } from './driver.ts'
import type { Account, CloudStore } from './store.ts'

/** The tests move this one. */
export const costClock = { now: () => Date.now() }
/** Some days after the month ends the providers still add to it. From this day on it is read a last time. */
const CLOSES = 5
/** How far back a month is still asked for. After that the providers do not have it any more. */
const OPEN_MONTHS = 12
/** The accounts that may ask Cost Explorer, which charges for each page. */
const EXPLORER = 'costs.explorer', LIGHTSAIL = 'Amazon Lightsail'

// ---------- what is asked, and when ----------

const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10)
/** Until yesterday, since today is never whole. On the first day there is only today. */
export function periodOf(month: string, today: string): CostPeriod {
  const from = month + '-01', last = month + '-' + String(daysIn(Number(month.slice(0, 4)), Number(month.slice(5)))).padStart(2, '0'), before = addDays(today, -1)
  return { month, from, to: before > last ? last : before < from ? from : before }
}
type Read = { month: string; day: string; closed: boolean }
/** What did not work at the last try of each month, by the day of it, and the last month that was tried. */
export interface Tries { last?: string; failed?: Record<string, string> }
/**
 * One month a day, so that one question a day is enough: the current one, except for the times a month that ended has to be read again. The oldest
 * of these goes first, however long nobody asked. One that cannot be read gives the next day to the current one, and then its place to the others.
 * An account that was never read begins by the month people are looking at.
 */
export function nextMonth(reads: Read[], today: string, { last, failed = {} }: Tries = {}): { month: string; closed: boolean } {
  const month = monthOf(today), now = { month, closed: false }, due: { month: string; closed: boolean }[] = []
  if (!reads.length || (last && last < month && failed[last])) return now
  const first = reads.reduce((least, read) => read.month < least ? read.month : least, addMonths(month, -1)), oldest = addMonths(month, -OPEN_MONTHS)
  for (let each = first < oldest ? oldest : first; each < month; each = addMonths(each, 1)) {
    const read = reads.find(item => item.month === each), after = addMonths(each, 1) + '-', closed = today >= after + String(CLOSES).padStart(2, '0')
    if (!read || (!read.closed && (closed || read.day < after + '01'))) due.push({ month: each, closed })
  }
  return due.sort((a, b) => (failed[a.month] ?? '').localeCompare(failed[b.month] ?? ''))[0] ?? now
}

const SOURCES: Partial<Record<CloudProvider, CostSource>> = { magalu: 'magalu-consumption', 'aws-ec2': 'aws-cost-explorer', 'aws-lightsail': 'lightsail-estimate', azure: 'azure-cost-management' }

/** What the providers say was spent. It asks at most once a day for each account, whoever opens whatever screen, and never adds anything to what a person informed. */
export function createCosts({ store, accounts, same }: { store: CloudStore; accounts: Accounts; /** Every OTG of the same physical machine. */ same(machine: string): string[] }) {
  const explored = () => store.setting<string[]>(EXPLORER) ?? [], linksOf = (id: string) => store.links().filter(link => link.account === id)
  const asks = ({ id, provider }: Account) => provider !== 'google' && (provider !== 'aws-ec2' || explored().includes(id))
  const drivers = (account: Account) => accounts.driver(account.id)

  /** Its turn of today, given once by the database. */
  const claim = (account: Account, today: string) => store.transaction(async query => {
    // Another relay may have turned the paid one off, and this one does not know it.
    if (account.provider === 'aws-ec2' && !(await query('select 1 from cloud.settings where tenant_id = $1 and name = $2 and value @> to_jsonb($3::text)', [EXPLORER, account.id])).length) return undefined
    const [mine] = await query(`insert into cloud.cost_turns (tenant_id, account_id, day) values ($1, $2, $3) on conflict (tenant_id, account_id)
      do update set day = excluded.day, at = now(), problem = null where cloud.cost_turns.day < excluded.day returning to_char(month, 'YYYY-MM') as last, failed`, [account.id, today])
    if (!mine) return undefined
    const reads = await query("select to_char(month, 'YYYY-MM') as month, to_char(at at time zone 'UTC', 'YYYY-MM-DD') as day, closed from cloud.costs where tenant_id = $1 and account_id = $2", [account.id])
    const next = nextMonth(reads as Read[], today, { last: mine.last ?? undefined, failed: mine.failed })
    await query('update cloud.cost_turns set month = $3 where tenant_id = $1 and account_id = $2', [account.id, next.month + '-01'])
    return next
  })
  /** Which bills the account reads, also when it may not see what they cost: what is informed of its machines may be in one that another account reads. */
  async function learn(account: Account, today: string) {
    const { bills } = drivers(account)
    if (!bills || !(await store.transaction(query => query(`insert into cloud.cost_bills (tenant_id, account_id, day) values ($1, $2, $3) on conflict (tenant_id, account_id) do update set day = excluded.day, at = now()
      where cloud.cost_bills.day < excluded.day or (cloud.cost_bills.whose = '{}' and cloud.cost_bills.at < now() - interval '1 hour') returning account_id`, [account.id, today]))).length) return
    const whose = await bills().catch(error => { if (!(error instanceof HttpError)) console.error('Gasto medido:', error instanceof Error ? error.name : 'erro desconhecido'); return undefined })
    if (whose) await store.transaction(query => query('update cloud.cost_bills set whose = $3 where tenant_id = $1 and account_id = $2', [account.id, whose]))
  }
  async function save(account: Account, { month, to }: CostPeriod, closed: boolean, source: CostSource, rows: CostRow[]) {
    // Two accounts may show the same machine, and it is linked by one of them.
    const machines = linksOf(account.id), linked = store.links().filter(link => link.provider === account.provider), sums = new Map<string, { row: CostRow; currency: Currency; sum: bigint }>()
    for (const row of rows) {
      const currency = currencyOf(row.currency), key = [row.whose, row.uid ?? '', row.tag ?? '', row.service ?? '', currency].join('\n'), before = sums.get(key)
      sums.set(key, { row, currency, sum: (before?.sum ?? 0n) + exact(row.amount) })
    }
    await store.transaction(async query => {
      // Lightsail tells one machine at a time. What one of them cost until it was deleted there, or unlinked here, was spent all the same.
      const gone = source !== 'lightsail-estimate' ? [] : (await query('select whose, uid, machine, currency, amount::text as amount from cloud.cost_rows where tenant_id = $1 and account_id = $2 and month = $3 order by position', [account.id, month + '-01']))
        .filter(row => !rows.some(({ uid }) => uid === row.uid) && !linked.some(link => link.uid === row.uid && link.account !== account.id))
      await query('delete from cloud.costs where tenant_id = $1 and account_id = $2 and month = $3', [account.id, month + '-01'])
      await query('insert into cloud.costs (tenant_id, account_id, month, provider, source, through, closed, machines, at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [account.id, month + '-01', account.provider, source, to, closed, machines.map(link => link.machine), new Date(costClock.now())])
      const kept = [...[...sums.values()].map(({ row, currency, sum }) => ({ ...row, machine: linked.find(link => link.uid === row.uid)?.machine, currency, amount: written(sum) })), ...gone] as Data[]
      for (const [position, row] of kept.entries()) await query('insert into cloud.cost_rows (tenant_id, account_id, month, position, whose, uid, machine, service, currency, amount, tag) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [account.id, month + '-01', position, row.whose, row.uid ?? null, row.machine ?? null, row.service ?? null, row.currency, row.amount, row.tag ?? null])
      await query("update cloud.cost_turns set failed = failed - $3::text where tenant_id = $1 and account_id = $2", [account.id, month])
    })
  }
  const savePrices = (account: Account, prices: CostPrice[]) => store.transaction(async query => {
    await query('delete from cloud.cost_prices where tenant_id = $1 and account_id = $2', [account.id])
    for (const { uid, kind, currency, cents, renewal, renews } of prices) await query('insert into cloud.cost_prices (tenant_id, account_id, uid, kind, currency, cents, renewal, renews_on, at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict do nothing',
      [account.id, uid, kind, currencyOf(currency), cents, renewal ?? null, renews ?? null, new Date(costClock.now())])
  })

  async function read(account: Account) {
    const today = dayOf(costClock.now()), turn = await claim(account, today)
    if (!turn) return
    const { costs, prices } = drivers(account), period = periodOf(turn.month, today)
    // Nothing is written before the last page: half a month would look like a cheap one. What was there stays.
    const answers = await Promise.allSettled([costs?.(period, linksOf(account.id).map(link => link.ref)).then(({ source, rows }) => save(account, period, turn.closed, source, rows)), prices?.().then(list => savePrices(account, list))])
    const wrong = answers.flatMap(answer => answer.status === 'rejected' ? [answer.reason as unknown] : [])
    if (!wrong.length) return
    const [error] = wrong
    if (!(error instanceof HttpError)) console.error('Gasto medido:', (error as Data)?.code ?? (error instanceof Error ? error.name : 'erro desconhecido'))
    // Only a month that ended waits for another day. The current one is asked again anyway.
    const failed = answers[0].status === 'rejected' && turn.month < monthOf(today) ? { [turn.month]: today } : {}
    await store.transaction(query => query('update cloud.cost_turns set problem = $3, failed = failed || $4::jsonb where tenant_id = $1 and account_id = $2', [account.id, error instanceof CloudFailure ? error.problem : 'unreachable', JSON.stringify(failed)]))
  }
  let going: Promise<void> | undefined, closed = false
  /** Each account whose turn of today was not taken yet. */
  const turn = (): Promise<void> => going ??= (async () => {
    await store.fresh(EXPLORER)
    const all = store.accounts().filter(account => linksOf(account.id).length && !['unreadable', 'expired'].includes(accounts.stateOf(account)))
    for (const account of all) if (!closed) await learn(account, dayOf(costClock.now()))
    for (const account of all) if (!closed && asks(account)) await read(account)
  })().finally(() => { going = undefined })

  // ---------- what is told ----------

  type Kept = Data & { month: string }
  /** Of the OTG that is linked, where there is more than one in the same machine. Finance knows which ones are the same. */
  const machineOf = ({ provider, uid, machine }: Data): string | null => store.links().find(link => link.provider === provider && link.uid === uid)?.machine ?? machine
  /** One bill, by its newest reading. accounts and whose: everybody that read it, or reads it today. */
  interface Bill { rows: Kept[]; accounts: Set<string>; whose: Set<string> }
  /** Each account there counts once, by its newest reading, whoever connected it again. */
  function unique(rows: Kept[]): Bill[] {
    const taken = new Map<string, Bill>(), found: Bill[] = [], groups = new Map<string, Kept[]>(), one = (row: Kept) => [row.month, row.provider, row.uid].join('\n')
    // Lightsail is read machine by machine, so there a reading is of a machine, and never of the whole account.
    for (const row of rows) { const key = [row.month, row.account_id, row.source === 'lightsail-estimate' ? row.uid : '', row.whose].join('\n'); groups.set(key, [...groups.get(key) ?? [], row]) }
    for (const group of [...groups.values()].sort((a, b) => b[0]!.at - a[0]!.at)) {
      const [{ month, source, whose, account_id }] = group as [Kept], keys = [...(source === 'lightsail-estimate' ? [] : [[month, source, whose].join('\n')]), ...group.filter(row => row.uid).map(one)], known = keys.map(key => taken.get(key)).find(Boolean)
      const bill = known ?? { rows: group, accounts: new Set(), whose: new Set() }
      bill.accounts.add(account_id); bill.whose.add(whose)
      for (const key of keys) if (!taken.has(key)) taken.set(key, bill)
      if (known) name(bill, group); else found.push(bill)
    }
    for (const bill of found) rest(bill, found)
    return found
  }
  /** Each connection only looks for the machines in its own regions. What this one could not name, another one of the same bill may. With the same name in two machines, it is of none. */
  function name(bill: Bill, others: Kept[]) {
    const owners = new Map(others.flatMap(row => row.tag && row.uid ? [[row.tag as string, row] as const] : []))
    bill.rows = bill.rows.map(row => {
      const owner = row.tag ? owners.get(row.tag) : undefined
      return !owner || owner.uid === row.uid ? row : row.uid ? { ...row, uid: null, machine: null, tag: null } : { ...row, uid: owner.uid, machine: owner.machine }
    })
  }
  /** The bill of Amazon has Lightsail in it too. What its machines are estimated at is told by them, and here stays the rest: other machines, disks, databases and addresses. */
  function rest(bill: Bill, all: Bill[]) {
    const [{ month, source }] = bill.rows as [Kept], lights = source === 'aws-cost-explorer' ? all.flatMap(({ rows }) => rows).filter(row => row.source === 'lightsail-estimate' && row.month === month && bill.whose.has(row.whose)) : []
    if (!lights.length) return
    const left = new Map<string, bigint>()
    for (const row of bill.rows) if (row.service === LIGHTSAIL) left.set(row.currency, (left.get(row.currency) ?? 0n) + exact(row.amount))
    const model = bill.rows.find(row => row.service === LIGHTSAIL), rows = bill.rows.filter(row => row.service !== LIGHTSAIL)
    for (const [currency, sum] of left) {
      const own = lights.filter(row => row.currency === currency), size = sum - own.reduce((total, row) => total + exact(row.amount), 0n)
      // Below zero is a credit, except when the estimate already has days the bill does not.
      if (size > 0n || (size && own.every(row => row.until === model!.until))) rows.push({ ...model!, uid: null, machine: null, tag: null, currency, amount: written(size) })
    }
    bill.rows = rows
  }
  async function measured(month?: string): Promise<Measured[]> {
    const [rows, known] = await store.transaction(async query => [await query(`select to_char(c.month, 'YYYY-MM') as month, c.account_id, c.provider, c.source, c.machines, c.through::text as until, c.at, c.closed, r.whose, r.uid, r.machine, r.service, r.tag, r.currency, r.amount::text as amount
      from cloud.cost_rows r join cloud.costs c using (tenant_id, account_id, month) where r.tenant_id = $1 and ($2::date is null or c.month = $2::date) order by c.month, r.position`, [month ? month + '-01' : null]) as Kept[],
      await query('select account_id, whose from cloud.cost_bills where tenant_id = $1') as { account_id: string; whose: string[] }[]] as const)
    const sums = new Map<string, Measured & { sum: bigint; of: string[] }>(), current = monthOf(dayOf(costClock.now()))
    for (const bill of unique(rows)) {
      // Who reads the same bill, also without having read it this month, and the machines of all of them: when it was read, and now.
      for (const { account_id, whose } of known) if (whose.some(item => bill.whose.has(item))) bill.accounts.add(account_id)
      const of = [...new Set([...rows.filter(row => row.month === bill.rows[0]?.month && (bill.accounts.has(row.account_id) || bill.whose.has(row.whose))).flatMap(row => row.machines as string[]), ...store.links().filter(link => bill.accounts.has(link.account)).map(link => link.machine)])]
      for (const row of bill.rows) {
        const machine = row.uid ? machineOf(row) : null, key = [row.month, row.provider, machine ?? '', row.currency].join('\n')
        const next: Measured & { sum: bigint; of: string[] } = sums.get(key) ?? { month: row.month, machine, machineName: null, provider: row.provider, source: row.source, currency: row.currency, cents: 0, until: row.until, at: row.at.getTime(), sum: 0n, of: [] }
        next.sum += exact(row.amount)
        if (machine === null) next.of = [...new Set([...next.of, ...of])]
        if (!row.closed && row.month < current) next.partial = true
        sums.set(key, next)
      }
    }
    return [...sums.values()].map(({ sum, of, ...row }) => ({ ...row, cents: centsOf(sum), ...(row.machine === null ? { of } : {}) }))
  }
  /** The machines with more than one OTG, among the ones a provider says something of. */
  const together = (machines: (string | null)[]): string[][] => {
    const found: string[][] = []
    for (const machine of machines) if (machine !== null && !found.some(group => group.includes(machine))) { const group = [...new Set([machine, ...same(machine)])].sort(); if (group.length > 1) found.push(group) }
    return found
  }
  async function suggestions(): Promise<Suggestion[]> {
    const rows = await store.transaction(query => query('select p.*, p.renews_on::text as renews, a.provider from cloud.cost_prices p join cloud.accounts a on a.tenant_id = p.tenant_id and a.id = p.account_id where p.tenant_id = $1 order by p.at desc'))
    const found = new Map<string, Suggestion>()
    for (const row of rows) {
      const machine = machineOf({ ...row, machine: null })
      if (machine && !found.has(machine)) found.set(machine, { machine, machineName: null, provider: row.provider, kind: row.kind, currency: row.currency, cents: Number(row.cents), ...(row.renewal === null ? {} : { renewal: Number(row.renewal) }), ...(row.renews ? { renews: row.renews } : {}), at: row.at.getTime() })
    }
    return [...found.values()]
  }
  async function clouds(): Promise<CloudCosts[]> {
    const [turns, read] = await store.transaction(async query => [new Map((await query('select account_id, at, problem from cloud.cost_turns where tenant_id = $1')).map(row => [row.account_id as string, row])), new Set((await query('select distinct account_id from cloud.costs where tenant_id = $1')).map(row => row.account_id as string))] as const)
    return store.accounts().flatMap(account => {
      const { id, name, provider } = account, machines = linksOf(id).map(link => link.machine), last = turns.get(id), problem = last?.problem as string | null | undefined
      if (!machines.length) return []
      const state = provider === 'google' ? 'untold' : provider === 'aws-ec2' && !asks(account) ? 'off' : problem === 'denied' || problem === 'credential' ? 'denied' : problem ? 'failed' : !last || (SOURCES[provider] && !read.has(id)) ? 'waiting' : SOURCES[provider] ? 'measured' : 'suggested'
      return [{ id, name, provider, machines: machines.map(machine => ({ id: machine, name: null })), state, ...(provider === 'aws-ec2' ? { explorer: asks(account) } : {}), ...(last ? { at: (last.at as Date).getTime() } : {}) } satisfies CloudCosts]
    })
  }

  return {
    turn, close() { closed = true },
    async measured(month: string) { return (await measured(month)).flatMap(({ machine, provider, currency, cents, at }) => machine === null || !provider ? [] : [{ machine, provider, currency, cents, at }]) },
    async report() {
      // Who looks never waits for a provider. What is missing today is asked behind, and is there at the next look.
      void turn().catch(error => { console.error('Gasto medido:', (error as Data)?.code ?? 'erro desconhecido') })
      await store.fresh(EXPLORER)
      const [kept, prices, all] = await Promise.all([measured(), suggestions(), clouds()])
      return { measured: kept, suggestions: prices, clouds: all, same: together([...kept.flatMap(row => [row.machine, ...row.of ?? []]), ...prices.map(row => row.machine), ...store.links().map(link => link.machine)]) }
    },
    /** With another key, what the one before could not read is asked again today. */
    again: (id: string) => store.transaction(async query => {
      await query('delete from cloud.cost_turns where tenant_id = $1 and account_id = $2 and problem is not null', [id])
      await query('delete from cloud.cost_bills where tenant_id = $1 and account_id = $2', [id])
    }),
    /** Amazon charges for each page of this one, so it only begins when somebody says yes. */
    async explorer(id: string, on: boolean) {
      if (accounts.known(id).provider !== 'aws-ec2') throw new HttpError(409, 'Só a consulta de custo da Amazon é cobrada, e só ela se liga aqui.')
      await store.fresh<string[]>(EXPLORER, before => [...(before ?? []).filter(item => item !== id), ...(on ? [id] : [])])
    },
  }
}
export type Costs = ReturnType<typeof createCosts>
