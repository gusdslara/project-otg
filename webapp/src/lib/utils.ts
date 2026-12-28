import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export const cn = (...values: ClassValue[]) => twMerge(clsx(values))

export function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Só http, https e mailto viram link; qualquer outra coisa vinda de agente é descartada. */
export function safeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined
  } catch { return }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}
export const base64ToBytes = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0))

export const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many)

/** Copia pela API do navegador ou, onde ela falta (http, WebView antiga), por um campo escondido. false: quem chamou mostra o texto para copiar à mão. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* tenta do outro jeito */ }
  const before = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.style.position = 'fixed'
  area.style.opacity = '0'
  // Dentro do diálogo aberto: fora dele a Radix devolve o foco e a seleção se perde.
  ;(before?.closest('[role=dialog]') ?? document.body).append(area)
  area.select()
  let done: boolean
  try { done = document.execCommand('copy') } catch { done = false }
  area.remove()
  if (before instanceof HTMLElement) before.focus()
  return done
}
