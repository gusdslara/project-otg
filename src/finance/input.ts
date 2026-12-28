import {
  addDays, addMonths, monthOf, CATEGORIES, CURRENCIES, MAX_CENTS, RECURRENCES, validDay, type Consent, type Currency, type Day, type DeviceInput, type EnergyInput, type FinanceLevel, type FinanceSettings, type ItemInput, type Part, type Price, type SourceChoice,
} from '../../shared/finance.ts'
import { HttpError, id, string, type Data } from '../common.ts'

/** Every value of a request, checked before it reaches the store. Nothing out of these lists is read. */
const bad = (message: string) => new HttpError(400, message)
const text = (value: unknown, label: string, max = 120) => string(value, label, max).trim()
/** Empty and null are the same: not informed. */
const maybe = <T>(value: unknown, read: (value: unknown) => T): T | null => value === null || value === '' || value === undefined ? null : read(value)
const whole = (value: unknown, min: number, max: number, message: string): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw bad(message)
  return value
}
const cents = (value: unknown) => whole(value, 0, MAX_CENTS, 'O valor precisa ser um número inteiro de centavos.')
export function day(value: unknown, message = 'Data inválida.'): Day { if (!validDay(value)) throw bad(message); return value }
const one = <T extends string>(list: readonly T[], message: string) => (value: unknown): T => { if (!list.includes(value as T)) throw bad(message); return value as T }
const currency = one(CURRENCIES, 'Moeda inválida.')
const machine = (value: unknown) => maybe(value, given => id(given, 'Máquina'))
const supplier = (value: unknown) => maybe(value, given => text(given, 'Fornecedor')), note = (value: unknown) => maybe(value, given => text(given, 'Observação', 1000))

const item: { [K in keyof Omit<ItemInput, 'cents'>]: (value: unknown) => ItemInput[K] } = {
  name: value => text(value, 'Nome'), machine, supplier, note, currency,
  category: one(CATEGORIES, 'Categoria inválida.'), recurrence: one(RECURRENCES, 'Recorrência inválida.'),
  start: value => day(value, 'Data de início inválida.'), end: value => maybe(value, given => day(given, 'Data de fim inválida.')),
  dueDay: value => maybe(value, given => whole(given, 1, 31, 'O dia de vencimento vai de 1 a 31.')),
}
const partsOf = (value: unknown): Part[] => {
  if (!Array.isArray(value) || value.length > 60) throw bad('Lista de peças inválida.')
  return value.map((part: Data) => ({ name: text(part?.name, 'Nome da peça'), cents: cents(part?.cents) }))
}
const device: { [K in keyof DeviceInput]: (value: unknown) => DeviceInput[K] } = {
  name: value => text(value, 'Nome'), machine, supplier, note, currency, parts: partsOf,
  state: one(['owned', 'planned'], 'Situação inválida.'), origin: one(['free', 'bought', 'built'], 'Diga se foi grátis, comprado ou montado.'),
  date: value => maybe(value, given => day(given)), cents: value => maybe(value, cents),
}
/** With `all`, a missing field is read as empty, and the required ones refuse that. Without it, only what came. */
const read = <T extends object>(fields: { [K in keyof T]: (value: unknown) => T[K] }, body: Data, all: boolean) =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => all || body[key] !== undefined).map(([key, check]) => [key, (check as (value: unknown) => unknown)(body[key])])) as T

export const itemInput = (body: Data): ItemInput => ordered({ ...read(item, body, true), cents: cents(body.cents) })
export const itemPatch = (body: Data) => read(item, body, false) as Partial<Omit<ItemInput, 'cents'>>
export function ordered<T extends { start: Day; end: Day | null }>(value: T): T {
  if (value.end && value.end < value.start) throw bad('O fim não pode ser antes do início.')
  return value
}
const period = (from: Day, end: Day | null) => { ordered({ start: from, end }); return { from, end } }
export const priceInput = (body: Data): Price => ({ from: day(body.from), cents: cents(body.cents) })
/** Free has no value nor parts, and only what was built has parts. So changing the origin never leaves a hidden amount behind. */
export const settle = <T extends Pick<DeviceInput, 'origin' | 'cents' | 'parts' | 'state' | 'machine'>>(value: T): T => {
  if (value.state === 'planned' && value.machine) throw bad('Um aparelho planejado ainda não é uma máquina. Marque que ele chegou para ligar os dois.')
  const parts = value.origin === 'built' ? value.parts : []
  return { ...value, parts, cents: value.origin === 'free' || parts.length ? null : value.cents }
}
export const deviceInput = (body: Data): DeviceInput => settle(read(device, { parts: [], ...body }, true))
export const devicePatch = (body: Data) => read(device, body, false) as Partial<DeviceInput>
/** The day of the person, when it can be today somewhere on Earth; otherwise the one of the relay. */
export function consent({ today, past }: { today?: unknown; past?: unknown }): Required<Consent> {
  const here = new Date().toISOString().slice(0, 10)
  return { today: validDay(today) && today >= addDays(here, -1) && today <= addDays(here, 1) ? today : here, past: past === true || past === '1' }
}
export const energyInput = (body: Data): EnergyInput => ({
  machine: id(body.machine, 'Máquina'), currency: currency(body.currency), ...period(day(body.from), item.end(body.end)),
  watts: whole(body.watts, 1, 100_000, 'A potência vai de 1 a 100.000 watts.'), hours: whole(body.hours, 1, 24, 'As horas por dia vão de 1 a 24.'),
  tariff: whole(body.tariff, 1, 100_000_000, 'Tarifa inválida.'),
})
export function settingsInput(body: Data): Partial<FinanceSettings> {
  const quotes = body.quotes
  if (quotes !== undefined && (!Array.isArray(quotes) || quotes.length > CURRENCIES.length)) throw bad('Cotação inválida.')
  const found = quotes?.map((quote: Data) => ({ currency: currency(quote?.currency), micros: whole(quote?.micros, 1, 1_000_000_000_000, 'Cotação inválida.'), date: day(quote?.date) }))
  if (found && new Set(found.map((quote: { currency: Currency }) => quote.currency)).size < found.length) throw bad('Só uma cotação por moeda.')
  return { ...(body.base === undefined ? {} : { base: currency(body.base) }), ...(found ? { quotes: found } : {}) }
}
/** From the month of now to the end of next year. What already passed was closed with the source it had. */
export function sourceInput(body: Data): SourceChoice {
  const from = typeof body.from === 'string' && validDay(body.from + '-01') ? body.from : undefined, now = monthOf(consent(body).today)
  if (!from || from < now || from > addMonths(now, 24)) throw bad('A troca vale deste mês em diante: os meses que já passaram não mudam.')
  return { machine: id(body.machine, 'Máquina'), from, source: one(['informed', 'measured'] as const, 'Diga se conta o informado ou o medido.')(body.source) }
}
export const levelInput = (body: Data): FinanceLevel => one(['none', 'view', 'manage'] as const, 'Acesso inválido.')(body.level)
