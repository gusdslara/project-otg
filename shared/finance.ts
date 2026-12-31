/**
 * What the machines cost: the contract of the finance routes and the arithmetic behind every number of the screen. Pure and with no
 * dependency, so the relay, the console and the tests use the same one. Money is always a whole number of cents.
 */
import type { CloudProvider } from './cloud.ts'
import type { Role, Rule } from './contract.ts'

export const FINANCE_CAPABILITIES = ['finance.view', 'finance.manage'] as const
export type FinanceCapability = (typeof FINANCE_CAPABILITIES)[number]
export type FinanceLevel = 'none' | 'view' | 'manage'

/** 'YYYY-MM-DD' and 'YYYY-MM', of the calendar of whoever looks, with no time and no zone. */
export type Day = string
export type Month = string

/** Only currencies with two decimal places, so that a cent is always a hundredth. */
export const CURRENCIES = ['BRL', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'ARS', 'MXN', 'PEN', 'UYU'] as const
export type Currency = (typeof CURRENCIES)[number]
export const CATEGORIES = ['server', 'domain', 'ai', 'internet', 'software', 'backup', 'maintenance', 'other'] as const
export type Category = (typeof CATEGORIES)[number]
export const RECURRENCES = ['once', 'monthly', 'yearly'] as const
export type Recurrence = (typeof RECURRENCES)[number]
export const MAX_CENTS = 99_999_999_999

export interface Price { from: Day; cents: number }
/** Why the machine of an entry is not in the list of who looks. Told by the relay, since an absent machine may be either. */
export type Away = 'removed' | 'other'
/** The machine of everything out of the reach of who looks: its value counts, and nothing says what it is. Never the id of a machine. */
export const ELSEWHERE = '*', OTHERS = 'Outros'
export interface CostItem {
  id: string; name: string; away?: Away
  /** Null for what is of no machine: a domain, a subscription, the internet. */
  machine: string | null
  /** As it was called when this was written, since the machine may be removed later. */
  machineName: string | null
  category: Category; currency: Currency; recurrence: Recurrence
  start: Day
  /** No new charge after this day. A year already paid keeps being divided until its twelfth month. */
  end: Day | null
  /** Day of the month, or the last one when the month is shorter. Without it, the day of the start. */
  dueDay: number | null
  /** The day of the months up to "until", from before it changed. The oldest first. */
  dueBefore?: { until: Month; day: number | null }[]
  supplier: string | null; note: string | null
  /** The oldest first. There is always one. */
  prices: Price[]
}
export type Origin = 'free' | 'bought' | 'built'
export interface Part { name: string; cents: number }
export interface Device {
  id: string; name: string; away?: Away; machine: string | null; machineName: string | null
  /** "planned" is not here yet and is not counted as invested. */
  state: 'owned' | 'planned'
  origin: Origin
  date: Day | null
  /** Null while nobody said it. When there are parts, it is their sum. */
  cents: number | null
  currency: Currency; supplier: string | null; note: string | null; parts: Part[]
}
/** A period, until its end or the next one. After an end nothing counts until another begins. tariff: ten-thousandths of the currency per kWh, so 0.9234 is 9234. hours: per day. */
export interface EnergyRate { from: Day; end: Day | null; currency: Currency; watts: number; hours: number; tariff: number }
export interface Energy { machine: string; machineName: string | null; away?: Away; rates: EnergyRate[] }
/** How much one unit of the currency is worth in the base one, in millionths, as the owner informed on that day. */
export interface Quote { currency: Currency; micros: number; date: Day }
export interface FinanceSettings { base: Currency; quotes: Quote[] }
export interface Book {
  items: CostItem[]; devices: Device[]; energy: Energy[]; settings: FinanceSettings
  /** The four below only exist with an account of a provider connected, or a source chosen once. */
  measured?: Measured[]; sources?: SourceChoice[]; suggestions?: Suggestion[]; clouds?: CloudCosts[]
  /** The ones above that are a single physical machine, with more than one OTG in it. The cost of one of them is the cost of all. */
  same?: string[][]
}

/** Which of the hidden machines this is, by a number of this answer alone. It is there only so that the two sources of one are never added up. */
type Twin = { twin?: number }
export type CostSource = 'magalu-consumption' | 'aws-cost-explorer' | 'lightsail-estimate' | 'azure-cost-management'
/** What a provider says a month cost. machine null is what is of the account and of no machine: credits, taxes and other services. It may be negative. */
export interface Measured extends Twin {
  month: Month; machine: string | null; machineName: string | null; away?: Away
  /** Null in what is out of reach, like the source. */
  provider: CloudProvider | null; source: CostSource | null
  currency: Currency; cents: number
  /** The last day it covers, and when the provider was asked. */
  until: Day; at: number
  /** The month is over and was not read for the last time yet. */
  partial?: true
  /** Only in what is of the account: its machines. */
  of?: string[]
}
/** Which of the two counts from a month on, until the next choice. */
export type Counted = 'informed' | 'measured'
export interface SourceChoice extends Twin { machine: string; from: Month; source: Counted }
/** What the provider would charge for a whole month. It never counts: a person copies it to a cost, or not. */
export interface Suggestion { machine: string; machineName: string | null; provider: CloudProvider; kind: 'plan' | 'list'; currency: Currency; cents: number; renewal?: number; renews?: Day; at: number }
/**
 * How the measuring of an account goes. id, name and the paid question only for administrators. untold: this provider does not say it. off: Amazon
 * charges for each question, and nobody turned it on. suggested: it only tells the price of the plan.
 */
export interface CloudCosts {
  id?: string; name?: string; provider: CloudProvider; machines: { id: string; name: string | null }[]
  state: 'measured' | 'suggested' | 'waiting' | 'off' | 'denied' | 'failed' | 'untold'
  explorer?: boolean; at?: number
}

export interface FinanceAccess {
  view: boolean; manage: boolean
  /** False without a Postgres: there is nowhere to keep it. */
  ready: boolean
  /** Only for administrators: everybody else who may enter, and what each one opens here. */
  people?: { id: string; name: string; role: Role; level: FinanceLevel }[]
}

export type ItemInput = Omit<CostItem, 'id' | 'machineName' | 'prices' | 'away' | 'dueBefore'> & { cents: number }
export type DeviceInput = Omit<Device, 'id' | 'machineName' | 'away'>
/** The same day again corrects that period. */
export type EnergyInput = Pick<Energy, 'machine'> & EnergyRate
/** What may change a month that is over: the day where the person is, and whether they said yes to it. Without the yes, the answer is 409. */
export interface Consent { today?: Day; past?: boolean }
export interface FinanceInput {
  'PATCH finance/access/:id': { level: FinanceLevel }
  'POST finance/items': ItemInput
  'PATCH finance/items/:id': Partial<Omit<ItemInput, 'cents'>> & Consent
  /** The same day again corrects that price. */
  'POST finance/items/:id/prices': Price
  'POST finance/devices': DeviceInput
  'PATCH finance/devices/:id': Partial<DeviceInput>
  'POST finance/energy': EnergyInput
  'PATCH finance/settings': Partial<FinanceSettings>
  /** From this month or a later one: what already passed is never rewritten. */
  'POST finance/sources': SourceChoice & Consent
  'PATCH finance/clouds/:id': { explorer: boolean }
}

const own: Rule = { can: null, account: true }
/**
 * After /v1/, like RELAY_ROUTES. The capability is not in the frozen list of the contract, so the module checks it before anything else,
 * and it writes the log itself: with the name of the item and never the amount, since the log is read by who may not see money.
 */
export const FINANCE_ROUTES = {
  'GET finance': own,
  'GET finance/access': own,
  'PATCH finance/access/:id': { ...own, elevate: 'hour' },
  'POST finance/items': own,
  'PATCH finance/items/:id': own,
  'DELETE finance/items/:id': own,
  'POST finance/items/:id/prices': own,
  'DELETE finance/items/:id/prices/:from': own,
  'POST finance/devices': own,
  'PATCH finance/devices/:id': own,
  'DELETE finance/devices/:id': own,
  'POST finance/energy': own,
  'DELETE finance/energy/:machine': own,
  'PATCH finance/settings': own,
  'POST finance/sources': own,
  'PATCH finance/clouds/:id': { ...own, elevate: 'hour' },
} satisfies Record<string, Rule>
export type FinanceRoute = keyof typeof FINANCE_ROUTES

// ---------- calendar ----------

const two = (value: number) => String(value).padStart(2, '0')
/** A month has no day, and whoever passes one does not read it. */
const split = (value: string) => value.split('-').map(Number) as [number, number, number]
export const daysIn = (year: number, month: number) => month === 2 ? (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28 : [4, 6, 9, 11].includes(month) ? 30 : 31
/** The day in that month, or its last one: the 31st of April is the 30th. */
const dayIn = (year: number, month: number, day: number): Day => String(year).padStart(4, '0') + '-' + two(month) + '-' + two(Math.min(day, daysIn(year, month)))
export function validDay(value: unknown): value is Day {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = split(value)
  return year >= 1970 && year <= 2199 && month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month)
}
export const monthOf = (day: Day): Month => day.slice(0, 7)
const indexOf = (value: Month | Day) => { const [year, month] = split(value); return year * 12 + month - 1 }
const monthAt = (index: number): Month => String(Math.floor(index / 12)).padStart(4, '0') + '-' + two(index % 12 + 1)
export const addMonths = (month: Month, count: number) => monthAt(indexOf(month) + count)
export const monthsOfYear = (year: number): Month[] => Array.from({ length: 12 }, (_, index) => monthAt(year * 12 + index))
export function addDays(day: Day, count: number): Day {
  const [year, month, date] = split(day)
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10)
}

// ---------- money ----------

/** a * b / c, half away from zero, without passing through a floating point number. */
export const ratio = (a: number, b: number, c: number): number => a < 0 ? 0 - ratio(-a, b, c) : Number((BigInt(a) * BigInt(b) * 2n + BigInt(c)) / (BigInt(c) * 2n))
/** The part of one of the twelve months of a year. The twelve together are exactly the value. */
export const twelfth = (cents: number, index: number) => ratioDown(cents, index + 1) - ratioDown(cents, index)
const ratioDown = (cents: number, parts: number) => Number(BigInt(cents) * BigInt(parts) / 12n)

/** The price in force on a day. Before the first one, the first one. */
export const priceOn = (prices: Price[], day: Day) => (prices.findLast(price => price.from <= day) ?? prices[0]!).cents
/** The price to show today. A single purchase has the one of its day for ever. */
export const priceNow = (item: CostItem, today: Day) => priceOn(item.prices, item.recurrence === 'once' ? item.start : today)

/** The due day in the month with this index, as it was in force there. */
function dueIn(item: CostItem, at: number): Day {
  const month = monthAt(at), before = item.dueBefore?.find(each => month <= each.until)
  return dayIn(Math.floor(at / 12), at % 12 + 1, (before ? before.day : item.dueDay) ?? split(item.start)[2])
}
/** The first due day from the start on. A contract that ends before it is charged on its end. */
function firstCharge(item: CostItem): Day {
  if (item.recurrence === 'once') return item.start
  const at = indexOf(item.start), due = dueIn(item, at), first = due < item.start ? dueIn(item, at + 1) : due
  return item.end && first > item.end ? item.end : first
}
/** The day of the charge number `index`, or nothing when the contract had already ended. */
function chargeDay(item: CostItem, index: number): Day | undefined {
  const first = firstCharge(item)
  if (index <= 0 || item.recurrence === 'once') return index === 0 ? first : undefined
  const due = dueIn(item, indexOf(first) + index * (item.recurrence === 'yearly' ? 12 : 1))
  return item.end && due > item.end ? undefined : due
}

export interface Charge { item: CostItem; day: Day; cents: number }
/** What is charged between two days, both included. */
export function charges(item: CostItem, from: Day, until: Day): Charge[] {
  const step = item.recurrence === 'yearly' ? 12 : 1, found: Charge[] = []
  for (let index = Math.max(0, Math.floor((indexOf(from) - indexOf(firstCharge(item))) / step)); ; index++) {
    const day = chargeDay(item, index)
    if (!day || day > until) return found
    if (day >= from) found.push({ item, day, cents: priceOn(item.prices, day) })
  }
}

/** What an item weighs on a month, or nothing when it is not of it. A yearly one is divided by the twelve months it covers. */
function costIn(item: CostItem, month: Month): number | undefined {
  const passed = indexOf(month) - indexOf(firstCharge(item))
  if (passed < 0) return undefined
  const day = chargeDay(item, item.recurrence === 'yearly' ? Math.floor(passed / 12) : passed)
  if (!day) return undefined
  const cents = priceOn(item.prices, day)
  return item.recurrence === 'yearly' ? twelfth(cents, passed % 12) : cents
}
export const monthCost = (item: CostItem, month: Month): number => costIn(item, month) ?? 0

/** Another due day from now on. What was already due, also in this month, keeps the day it had. */
export function withDueDay(item: CostItem, dueDay: number | null, today: Day): CostItem {
  if (dueDay === item.dueDay) return item
  const now = indexOf(today), until = monthAt(dueIn(item, now) < today ? now : now - 1), before = item.dueBefore ?? []
  // Of two changes in the same month, the first one is what was in force before.
  const kept = until < monthOf(item.start) || (before.length && before.at(-1)!.until >= until) ? before : [...before, { until, day: item.dueDay }]
  return { ...item, dueDay, ...(kept.length ? { dueBefore: kept } : {}) }
}
/** The months already over whose cost a change would rewrite. An earlier end is not one of them: it is a date the person wrote. */
export function rewritten(before: CostItem, after: CostItem, today: Day): Month[] {
  const was = after.end && (!before.end || after.end < before.end) ? { ...before, end: after.end } : before, found: Month[] = []
  for (let at = Math.min(indexOf(was.start), indexOf(after.start)); at < indexOf(today); at++) {
    const month = monthAt(at), old = monthCost(was, month), next = monthCost(after, month)
    if (old !== next || (old && was.currency !== after.currency)) found.push(month)
  }
  return found
}

/** An estimate, always shown as one: power, hours a day and the days of that month, in the currency each period had. */
export function energyCost(energy: Energy, month: Month): Totals {
  const [year, number] = split(month), sums = new Map<Currency, bigint>(), totals: Totals = {}
  for (let date = 1; date <= daysIn(year, number); date++) {
    const day = dayIn(year, number, date), rate = energy.rates.findLast(item => item.from <= day)
    if (rate && !(rate.end && day > rate.end)) sums.set(rate.currency, (sums.get(rate.currency) ?? 0n) + BigInt(rate.watts) * BigInt(rate.hours) * BigInt(rate.tariff))
  }
  // Watt-hours to kWh, and ten-thousandths of the currency to cents.
  for (const [currency, sum] of sums) add(totals, currency, 0, Number((sum + 50_000n) / 100_000n))
  return totals
}

export const deviceCents = (device: Pick<Device, 'origin' | 'parts' | 'cents'>): number | null =>
  device.origin === 'free' ? 0 : device.origin === 'built' && device.parts.length ? device.parts.reduce((sum, part) => sum + part.cents, 0) : device.cents

/** By currency, never mixed. The estimate of energy stays apart from what is charged. */
export type Totals = Partial<Record<Currency, { cents: number; estimated: number }>>
function add(totals: Totals, currency: Currency, cents: number, estimated = 0) {
  if (!cents && !estimated) return
  const before = totals[currency] ?? { cents: 0, estimated: 0 }
  totals[currency] = { cents: before.cents + cents, estimated: before.estimated + estimated }
}

/** What a person informs for a machine that no provider has in its bill. It counts beside either source. */
const BESIDE: readonly Category[] = ['domain', 'ai', 'software', 'maintenance']
type Ledger = Pick<Book, 'items' | 'energy' | 'measured' | 'sources' | 'same'>
const keyOf = ({ machine, twin }: { machine: string | null } & Twin) => twin === undefined ? machine : ELSEWHERE + twin
/** What a person wrote for each machine in that month, as long as it is charged every month or year: a purchase does not go down with it off. */
export const informedIn = ({ items }: Pick<Book, 'items'>, month: Month): { machine: string; currency: Currency; cents: number }[] => items.flatMap(item => {
  const cents = item.machine === null || item.recurrence === 'once' || BESIDE.includes(item.category) ? 0 : monthCost(item, month)
  return cents ? [{ machine: item.machine!, currency: item.currency, cents }] : []
})
/** One name for every OTG of the same physical machine, whichever of them the value was written in. */
export function physical({ same }: Pick<Book, 'same'>): (machine: string) => string {
  const first = new Map((same ?? []).flatMap(group => group.map(id => [id, group[0]!] as const)))
  return machine => first.get(machine) ?? machine
}
/** The two sources of one machine in one month, side by side. Only one of them counts. */
export interface Compared {
  month: Month; machine: string; machineName: string | null; away?: Away; provider: CloudProvider | null
  /** Empty when nobody informed it, which is not the same as zero. */
  informed: { currency: Currency; cents: number }[]; measured: { currency: Currency; cents: number }[]
  counts: Counted; until: Day; at: number; partial?: true
  /** Measured less informed, only when both are in the same currency. */
  difference?: { currency: Currency; cents: number }
}
/** Each machine with something measured in that month. The one chosen counts; without that one, the other. Nobody chose: the informed. */
export function compareMonth(book: Ledger, month: Month): (Compared & { key: string })[] {
  const groups = new Map<string, Measured[]>(), one = physical(book), at = (row: Parameters<typeof keyOf>[0]) => one(keyOf(row)!)
  for (const row of book.measured ?? []) if (row.month === month && row.machine !== null) groups.set(at(row), [...groups.get(at(row)) ?? [], row])
  return [...groups].map(([key, rows]) => {
    const [first] = rows as [Measured], informed = new Map<Currency, number>()
    for (const item of book.items) {
      const cents = item.machine !== null && at(item) === key && !BESIDE.includes(item.category) ? costIn(item, month) : undefined
      if (cents !== undefined) informed.set(item.currency, (informed.get(item.currency) ?? 0) + cents)
    }
    const chosen = book.sources?.findLast(choice => at(choice) === key && choice.from <= month)?.source ?? 'informed', own = [...informed].map(([currency, cents]) => ({ currency, cents })), sums = new Map<Currency, number>()
    // Two OTGs of the same machine may have been linked one after the other.
    for (const { currency, cents } of rows) sums.set(currency, (sums.get(currency) ?? 0) + cents)
    const theirs = [...sums].map(([currency, cents]) => ({ currency, cents }))
    const [mine] = own, [their] = theirs
    return { key, month, machine: first.machine!, machineName: first.machineName, ...(first.away ? { away: first.away } : {}), provider: first.provider, informed: own, measured: theirs, counts: own.length ? chosen : 'measured', until: first.until, at: Math.max(...rows.map(row => row.at)), ...(rows.some(row => row.partial) ? { partial: true as const } : {}),
      ...(own.length === 1 && theirs.length === 1 && mine!.currency === their!.currency ? { difference: { currency: mine!.currency, cents: their!.cents - mine!.cents } } : {}) }
  })
}
export type Line = Pick<CostItem, 'machine' | 'machineName' | 'away'> & Twin & { category: Category | 'account'; currency: Currency; cents: number; measured?: Measured }
/** Everything that counts in a month, except the energy. This is the only place that decides it, so no screen can add the two sources. */
export function monthLines(book: Ledger, month: Month): Line[] {
  const compared = compareMonth(book, month), replaced = new Set(compared.filter(row => row.counts === 'measured').map(row => row.key)), one = physical(book), at = (row: Parameters<typeof keyOf>[0]) => one(keyOf(row)!)
  // The value a person informed may already have the rest of the account in it. With one of its machines informed, the rest stays out.
  const covered = new Set<string>()
  for (const item of book.items) if (item.machine !== null && !BESIDE.includes(item.category) && !replaced.has(at(item)) && costIn(item, month) !== undefined) covered.add(at(item))
  const lines: Line[] = book.items.filter(item => item.machine === null || BESIDE.includes(item.category) || !replaced.has(at(item))).map(item => ({ ...placeOf(item), category: item.category, currency: item.currency, cents: monthCost(item, month) }))
  for (const row of book.measured ?? []) if (row.month === month && (row.machine === null ? !row.of?.some(key => covered.has(one(key))) : replaced.has(at(row)))) lines.push({ ...placeOf(row), category: row.machine === null ? 'account' : 'server', currency: row.currency, cents: row.cents, measured: row })
  return lines
}
const placeOf = ({ machine, machineName, away, twin }: Pick<CostItem, 'machine' | 'machineName' | 'away'> & Twin) => ({ machine, machineName, ...(away ? { away } : {}), ...(twin === undefined ? {} : { twin }) })
/** What is of the accounts and of no machine in that month, and whether it is in the total. */
export function accountRows(book: Ledger, month: Month): (Measured & { counts: boolean })[] {
  const counted = new Set(monthLines(book, month).map(line => line.measured))
  return (book.measured ?? []).filter(row => row.month === month && row.machine === null).map(row => ({ ...row, counts: counted.has(row) }))
}

export function monthTotals(book: Ledger, month: Month): Totals {
  const totals: Totals = {}
  for (const line of monthLines(book, month)) add(totals, line.currency, line.cents)
  for (const energy of book.energy) for (const [currency, { estimated }] of entries(energyCost(energy, month))) add(totals, currency, 0, estimated)
  return totals
}

/** The book as somebody sees it. What is of a machine out of their reach keeps its value and loses everything that tells what it is. */
export function bookFor(book: Book, away: (machine: string) => Away | undefined): Book {
  const other = { name: OTHERS, machine: ELSEWHERE, machineName: OTHERS, supplier: null, note: null, away: 'other' as const }
  const told = <T extends { machine: string | null }>(entry: T, hide: (entry: T) => T): T => {
    const state = entry.machine === null ? undefined : away(entry.machine)
    return state === 'other' ? hide(entry) : state ? { ...entry, away: state } : entry
  }
  // Only the ones that have two sources need to be told apart.
  const twins = new Map<string, number>()
  for (const id of [...(book.measured ?? []).flatMap(({ machine, of }) => [machine, ...of ?? []]), ...(book.same ?? []).flat()]) if (id !== null && !twins.has(id) && away(id) === 'other') twins.set(id, twins.size)
  const twinOf = (machine: string | null) => machine !== null && twins.has(machine) ? { twin: twins.get(machine)! } : {}
  const known = (id: string) => twins.has(id) ? ELSEWHERE + twins.get(id) : id
  const extra: Pick<Book, 'measured' | 'sources' | 'suggestions' | 'clouds' | 'same'> = {
    ...(book.same ? { same: book.same.map(group => group.map(known)) } : {}),
    ...(book.measured ? { measured: book.measured.map(row => ({ ...told(row, () => ({ ...row, machine: ELSEWHERE, machineName: OTHERS, away: 'other' as const, provider: null, source: null, ...twinOf(row.machine) })), ...(row.of?.length && row.of.every(id => away(id) === 'other') ? { provider: null, source: null } : {}), ...(row.of ? { of: row.of.map(known) } : {}) })) } : {}),
    ...(book.sources ? { sources: book.sources.flatMap(choice => away(choice.machine) !== 'other' ? [choice] : twins.has(choice.machine) ? [{ ...choice, machine: ELSEWHERE, ...twinOf(choice.machine) }] : []) } : {}),
    ...(book.suggestions ? { suggestions: book.suggestions.filter(item => away(item.machine) !== 'other') } : {}),
    ...(book.clouds ? { clouds: book.clouds.map(cloud => ({ ...cloud, machines: cloud.machines.filter(({ id }) => away(id) !== 'other') })).filter(cloud => cloud.machines.length) } : {}),
  }
  return { ...book, ...extra, items: book.items.map(item => told(item, () => ({ ...item, ...other, ...twinOf(item.machine) }))),
    devices: book.devices.map(device => told(device, () => ({ ...device, ...other, cents: device.origin === 'free' ? null : deviceCents(device), parts: [] }))),
    energy: book.energy.map(energy => told(energy, () => ({ machine: ELSEWHERE, machineName: OTHERS, away: 'other', rates: energy.rates }))) }
}

export interface Summary {
  month: Totals
  /** January to December, with what already passed and what is still expected. */
  year: Totals
  invested: Totals; planned: Totals
  byMachine: { /** The rest of the accounts of the providers. */ account?: true; machine: string | null; machineName: string | null; away?: Away; totals: Totals }[]
  /** account: what a provider measured and is of no machine. */
  byCategory: { category: Category | 'energy' | 'account'; totals: Totals }[]
  upcoming: Charge[]
}
export const UPCOMING_DAYS = 45

export function summarize(book: Book, today: Day): Summary {
  const month = monthOf(today), year: Totals = {}, invested: Totals = {}, planned: Totals = {}
  const machines = new Map<string | null | undefined, Summary['byMachine'][number]>(), categories = new Map<string, Summary['byCategory'][number]>()
  const put = ({ machine, machineName, away }: Pick<CostItem, 'machine' | 'machineName' | 'away'>, category: Category | 'energy' | 'account', currency: Currency, cents: number, estimated = 0) => {
    if (!cents && !estimated) return
    const own = category === 'account' ? undefined : machine, place = machines.get(own) ?? { ...(own === undefined ? { account: true as const } : {}), machine, machineName, ...(away ? { away } : {}), totals: {} }, kind = categories.get(category) ?? { category, totals: {} }
    add(place.totals, currency, cents, estimated); add(kind.totals, currency, cents, estimated)
    machines.set(own, place); categories.set(category, kind)
  }
  for (const line of monthLines(book, month)) put(line, line.category, line.currency, line.cents)
  for (const energy of book.energy) for (const [currency, { estimated }] of entries(energyCost(energy, month))) put(energy, 'energy', currency, 0, estimated)
  for (const each of monthsOfYear(split(today)[0])) for (const [currency, value] of entries(monthTotals(book, each))) add(year, currency, value.cents, value.estimated)
  for (const device of book.devices) add(device.state === 'owned' ? invested : planned, device.currency, deviceCents(device) ?? 0)
  return {
    month: monthTotals(book, month), year, invested, planned, byMachine: [...machines.values()], byCategory: [...categories.values()],
    upcoming: book.items.flatMap(item => charges(item, today, addDays(today, UPCOMING_DAYS))).sort((a, b) => a.day.localeCompare(b.day) || a.item.name.localeCompare(b.item.name)),
  }
}
export const entries = (totals: Totals) => Object.entries(totals) as [Currency, { cents: number; estimated: number }][]

/** Everything in the base currency, only with the quotes the owner informed. What has no quote is told, never guessed. */
export function inBase(totals: Totals, { base, quotes }: FinanceSettings): { cents: number; estimated: number; missing: Currency[]; oldest: Day | null } {
  const sum = { cents: 0, estimated: 0, missing: [] as Currency[], oldest: null as Day | null }
  for (const [currency, value] of entries(totals)) {
    const quote = quotes.find(item => item.currency === currency)
    if (currency !== base && !quote) { sum.missing.push(currency); continue }
    const micros = currency === base ? 1_000_000 : quote!.micros
    sum.cents += ratio(value.cents, micros, 1_000_000); sum.estimated += ratio(value.estimated, micros, 1_000_000)
    if (currency !== base && (!sum.oldest || quote!.date < sum.oldest)) sum.oldest = quote!.date
  }
  return sum
}

export interface MachineCost {
  device?: Device
  /** Only what repeats; a single purchase is not a monthly cost. */
  monthly: Totals
  items: CostItem[]; energy?: Energy
  /** This month at the provider, when it is connected. compared.counts says which one is in monthly. */
  compared?: Compared; suggestion?: Suggestion; cloud?: CloudCosts
  /** Whether anything was ever informed. Free is informed; empty is not. */
  informed: boolean
}
export function machineCost(book: Book, machine: string, today: Day): MachineCost {
  const one = physical(book), key = one(machine), here = (row: { machine: string | null } & Twin) => row.machine !== null && one(keyOf(row)!) === key
  const items = book.items.filter(item => item.machine === machine), all = book.items.filter(here), energy = book.energy.find(item => item.machine === machine), device = book.devices.find(item => item.machine === machine), month = monthOf(today)
  const measured = book.measured?.filter(here), compared = compareMonth(book, month).find(row => row.key === key), suggestion = book.suggestions?.find(here), cloud = book.clouds?.find(item => item.machines.some(({ id }) => one(id) === key))
  return { ...(device ? { device } : {}), ...(energy ? { energy } : {}), ...(compared ? { compared } : {}), ...(suggestion ? { suggestion } : {}), ...(cloud ? { cloud } : {}), items, informed: Boolean(device || energy || all.length || measured?.length),
    monthly: monthTotals({ items: all.filter(item => item.recurrence !== 'once'), energy: energy ? [energy] : [], measured, sources: book.sources, same: book.same }, month) }
}
