import { useSyncExternalStore } from 'react'
import { number } from './format'
import { language, tr } from './i18n'

const pad = (value: number) => String(value).padStart(2, '0')
export const clock = (at: number) => { const d = new Date(at); return pad(d.getHours()) + ':' + pad(d.getMinutes()) }
export const dayKey = (at: number) => { const d = new Date(at); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
export const isToday = (at: number) => dayKey(at) === dayKey(Date.now())
const days = new Map<string, Intl.DateTimeFormat>()
/** Dia e mês com dois algarismos, na ordem do idioma: 16/11, ou 11/16 em inglês. */
function date(at: number, year: boolean): string {
  const key = language() + year
  let format = days.get(key)
  if (!format) days.set(key, format = new Intl.DateTimeFormat(language(), { day: '2-digit', month: '2-digit', ...(year ? { year: 'numeric' } : {}) }))
  return format.format(at)
}
export function dayName(at: number): string {
  const key = dayKey(at)
  if (isToday(at)) return tr('hoje')
  if (key === dayKey(Date.now() - 86_400_000)) return tr('ontem')
  return date(at, new Date(at).getFullYear() !== new Date().getFullYear())
}
export const when = (at: number) => tr('{{day}} às {{time}}', { day: dayName(at), time: clock(at) })
export function ago(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 45) return tr('agora')
  if (seconds < 3600) return tr('há {{time}}', { time: Math.max(1, Math.round(seconds / 60)) + ' min' })
  if (seconds < 6 * 3600) return tr('há {{time}}', { time: Math.round(seconds / 3600) + ' h' })
  return when(at)
}
export function elapsed(since: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  if (seconds < 60) return seconds + ' s'
  if (seconds < 3600) return Math.floor(seconds / 60) + ' min ' + pad(seconds % 60) + ' s'
  return Math.floor(seconds / 3600) + ' h ' + pad(Math.floor(seconds / 60) % 60) + ' min'
}
export function duration(ms: number): string {
  if (ms < 1000) return Math.max(0, Math.round(ms)) + ' ms'
  if (ms < 10_000) return number(ms / 1000, 1) + ' s'
  return elapsed(0, ms)
}
export function remaining(until: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((until - now) / 1000))
  if (seconds >= 3600) return Math.floor(seconds / 3600) + ' h ' + pad(Math.floor(seconds / 60) % 60) + ' min'
  return Math.floor(seconds / 60) + ':' + pad(seconds % 60)
}

// Um só relógio para todos os cronômetros da tela.
let tick = Math.floor(Date.now() / 1000)
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  timer ??= setInterval(() => { tick = Math.floor(Date.now() / 1000); for (const l of listeners) l() }, 1000)
  return () => { listeners.delete(listener); if (!listeners.size) { clearInterval(timer); timer = undefined } }
}
/** Hora atual em ms, arredondada ao segundo; com um passo maior a tela redesenha menos. */
export const useNow = (stepSeconds = 1) => useSyncExternalStore(subscribe, () => Math.floor((listeners.size ? tick : Math.floor(Date.now() / 1000)) / stepSeconds) * stepSeconds * 1000)
