import type { Text } from '../../shared/contract.ts'
import type { PowerRule, PowerRuleInput } from '../../shared/power.ts'
import { HttpError, type Data } from '../common.ts'
import type { KeptRule } from './store.ts'

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
export const say = (text: string, params?: Text['params']): Text => params ? { text, params } : { text }
/** How long a rule only writes down before the list is worth reading. */
export const WATCH_MS = 3 * DAY

// ---------- hours of the wall ----------

const formats = new Map<string, Intl.DateTimeFormat>()
function formatOf(zone: string): Intl.DateTimeFormat {
  let found = formats.get(zone)
  if (!found) formats.set(zone, found = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }))
  return found
}
function validZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !/^[\w+/-]{2,64}$/.test(zone)) return false
  try { formatOf(zone); return true } catch { return false }
}
/** The day, the week day from 0 (Sunday) and the minute of the day in that place. */
export function wall(at: number, zone: string): { date: string; day: number; minute: number } {
  const parts = Object.fromEntries(formatOf(zone).formatToParts(at).map(({ type, value }) => [type, value])), date = parts.year + '-' + parts.month + '-' + parts.day
  return { date, day: new Date(date + 'T00:00:00Z').getUTCDay(), minute: Number(parts.hour) * 60 + Number(parts.minute) }
}
/** When it is that minute of that day there. An hour that the clock of the place skips becomes the next one. */
export function instant(date: string, minute: number, zone: string): number {
  const wanted = Date.parse(date + 'T00:00:00Z') + minute * MINUTE
  let at = wanted
  for (let turn = 0; turn < 3; turn++) { const seen = wall(at, zone), off = Date.parse(seen.date + 'T00:00:00Z') + seen.minute * MINUTE - wanted; if (!off) break; at -= off }
  return Math.floor(at / MINUTE) * MINUTE
}
const plus = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10)
export const midnight = (at: number, zone: string) => instant(plus(wall(at, zone).date, 1), 0, zone)
const minuteOf = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3))

/** Whether it may stop at this moment. A stretch that goes past midnight is of the day it begins in. */
export function mayStopAt({ hours, zone }: Pick<PowerRule, 'hours' | 'zone'>, at: number): boolean {
  if (!hours) return true
  const { day, minute } = wall(at, zone)
  return hours.some(({ days, from, to }) => {
    const start = minuteOf(from), end = minuteOf(to)
    return start < end ? days.includes(day) && minute >= start && minute < end : (days.includes(day) && minute >= start) || (days.includes((day + 6) % 7) && minute < end)
  })
}
/** Whether anything of the rule stops the machine: the lack of use, the hour, or both. */
export const acts = ({ mode, sleep }: Pick<PowerRule, 'mode' | 'sleep'>) => mode === 'idle' || sleep?.on === true
/** The stretch in which it stays off: the one of now, or the next one. It is of the day it begins in. */
export function nightOf({ sleep, zone }: Pick<PowerRule, 'sleep' | 'zone'>, at: number): { from: number; to: number } | undefined {
  if (!sleep?.on) return undefined
  const start = minuteOf(sleep.from), end = minuteOf(sleep.to), today = wall(at, zone).date
  for (let day = -1; day <= 7; day++) {
    const date = plus(today, day)
    if (!sleep.days.includes(new Date(date + 'T00:00:00Z').getUTCDay())) continue
    const from = instant(date, start, zone), to = instant(end > start ? date : plus(date, 1), end, zone)
    if (to > at) return { from, to }
  }
  return undefined
}
export const asleepAt = (rule: Pick<PowerRule, 'sleep' | 'zone'>, at: number): boolean => { const night = nightOf(rule, at); return night !== undefined && night.from <= at }
/** The last hour to turn on in (from, to], if any. */
export function dueStart({ startAt = [], zone }: Pick<PowerRule, 'startAt' | 'zone'>, from: number, to: number): number | undefined {
  let found: number | undefined
  for (const { days, at } of startAt) for (let date = wall(Math.max(from, to - 7 * DAY), zone).date, last = wall(to, zone).date; date <= last; date = plus(date, 1)) {
    if (!days.includes(new Date(date + 'T00:00:00Z').getUTCDay())) continue
    const when = instant(date, minuteOf(at), zone)
    if (when > from && when <= to && when > (found ?? 0)) found = when
  }
  return found
}

// ---------- the rule ----------

const LIMITS = {
  dev: { afterMin: [15, 1440], warnMin: [5, 60], graceMin: [5, 240] }, production: { afterMin: [60, 1440], warnMin: [30, 60], graceMin: [30, 240] },
} as const
const WORDS = { afterMin: 'O tempo sem trabalho vai de {{min}} min a 24 h.', warnMin: 'O aviso vai de {{min}} a {{max}} min.', graceMin: 'A espera depois de ligar vai de {{min}} a {{max}} min.' }
export function defaults(production: boolean): PowerRule {
  return { mode: 'never', afterMin: 60, warnMin: production ? 30 : 10, graceMin: production ? 30 : 15, zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', startsPerDay: 6, cards: 'ask', backForLimit: false, personHours: 12 }
}
const refuse = (text: string, params?: Text['params']) => { let shown = text; for (const [name, value] of Object.entries(params ?? {})) shown = shown.replace('{{' + name + '}}', () => String(value)); return new HttpError(400, shown, params ? { template: text, params } : {}) }
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

function daysOf(value: unknown): number[] {
  if (!Array.isArray(value) || !value.length || value.some(day => !Number.isInteger(day) || day < 0 || day > 6)) throw refuse('Escolha pelo menos um dia da semana.')
  return [...new Set(value as number[])].sort()
}
const listOf = (value: unknown): Data[] => { if (!Array.isArray(value) || value.length > 14 || value.some(item => !item || typeof item !== 'object')) throw refuse('Horário inválido.'); return value }

/** What a person asked over what there was. Whether it may be so in production is of who calls: it needs the name typed. */
export function changed(before: KeptRule | undefined, input: Data, production: boolean, now: number): KeptRule {
  const base = before ?? defaults(production), rule: KeptRule = { ...base }, limits = LIMITS[production ? 'production' : 'dev']
  if (input.mode !== undefined) { if (input.mode !== 'never' && input.mode !== 'idle') throw refuse('Escolha entre nunca parar e parar depois de um tempo sem trabalho.'); rule.mode = input.mode }
  for (const name of ['afterMin', 'warnMin', 'graceMin'] as const) {
    const [min, max] = limits[name]
    if (input[name] !== undefined) rule[name] = input[name]
    // The ones of a machine that was not of production before are raised, and only what was typed now is refused.
    else rule[name] = Math.min(max, Math.max(min, rule[name]))
    if (!Number.isInteger(rule[name]) || rule[name] < min || rule[name] > max) throw refuse(WORDS[name], { min, max })
  }
  if (input.zone !== undefined) { if (!validZone(input.zone)) throw refuse('Este fuso horário não existe.'); rule.zone = input.zone }
  if (input.hours === null) delete rule.hours
  else if (input.hours !== undefined) {
    const hours = listOf(input.hours).map(({ days, from, to }) => { if (!TIME.test(from) || !(TIME.test(to) || to === '24:00') || from === to) throw refuse('Horário inválido.'); return { days: daysOf(days), from, to } })
    if (hours.length) rule.hours = hours; else delete rule.hours
  }
  if (input.startAt === null) delete rule.startAt
  else if (input.startAt !== undefined) {
    const startAt = listOf(input.startAt).map(({ days, at }) => { if (!TIME.test(at)) throw refuse('Horário inválido.'); return { days: daysOf(days), at } })
    if (startAt.length) rule.startAt = startAt; else delete rule.startAt
  }
  if (input.startsPerDay !== undefined) { if (!Number.isInteger(input.startsPerDay) || input.startsPerDay < 1 || input.startsPerDay > 24) throw refuse('Escolha de 1 a 24 partidas por dia.'); rule.startsPerDay = input.startsPerDay }
  if (input.cards !== undefined) { if (!['never', 'ask', 'schedule'].includes(input.cards)) throw refuse('Escolha o que fazer com um card solto para a máquina parada.'); rule.cards = input.cards }
  if (input.personHours !== undefined) { if (!Number.isInteger(input.personHours) || input.personHours < 1 || input.personHours > 12) throw refuse('Um card à espera de alguém segura a máquina de 1 a 12 horas.'); rule.personHours = input.personHours }
  if (input.backForLimit !== undefined) { if (typeof input.backForLimit !== 'boolean') throw refuse('Diga sim ou não para parar com um card à espera do limite da IA.'); rule.backForLimit = input.backForLimit }
  if (input.sleep === null) delete rule.sleep
  else if (input.sleep !== undefined) {
    const { on, days, from, to, busy } = (input.sleep && typeof input.sleep === 'object' ? input.sleep : {}) as Data
    if (typeof on !== 'boolean' || !TIME.test(from) || !TIME.test(to) || from === to) throw refuse('Horário inválido.')
    if (busy !== 'wait' && busy !== 'force') throw refuse('Escolha entre esperar terminar e parar tudo na hora.')
    rule.sleep = { on, days: daysOf(days), from, to, busy }
  }
  if (input.observe !== undefined && typeof input.observe !== 'boolean') throw refuse('Diga sim ou não para só observar.')
  // It stops from now on only when somebody says so, turning it on or later. Without a word about it, a new one only writes down.
  if (!acts(rule) || input.observe === false) delete rule.observing
  else if (!acts(base) || input.observe === true) rule.observing = { until: now + WATCH_MS }
  if (production && acts(rule)) rule.production = true; else delete rule.production
  return rule
}
/** What the screens get of it. */
export const shownRule = ({ production: _, ...rule }: KeptRule): PowerRule => rule
export type RuleInput = PowerRuleInput
