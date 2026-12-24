import { useSyncExternalStore } from 'react'

const pad = (value: number) => String(value).padStart(2, '0')
export const clock = (at: number) => { const d = new Date(at); return pad(d.getHours()) + ':' + pad(d.getMinutes()) }
export const dayKey = (at: number) => { const d = new Date(at); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
export function dayName(at: number): string {
  const key = dayKey(at)
  if (key === dayKey(Date.now())) return 'hoje'
  if (key === dayKey(Date.now() - 86_400_000)) return 'ontem'
  const d = new Date(at)
  return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + (d.getFullYear() === new Date().getFullYear() ? '' : '/' + d.getFullYear())
}
export const when = (at: number) => dayName(at) + ' às ' + clock(at)
export function ago(at: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 45) return 'agora'
  if (seconds < 3600) return 'há ' + Math.max(1, Math.round(seconds / 60)) + ' min'
  if (seconds < 6 * 3600) return 'há ' + Math.round(seconds / 3600) + ' h'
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
  if (ms < 10_000) return (ms / 1000).toFixed(1).replace('.', ',') + ' s'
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
