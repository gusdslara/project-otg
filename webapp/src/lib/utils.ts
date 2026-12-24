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

export function fileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB'
  return (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',') + ' MB'
}
export const compact = (value: number) =>
  value < 1000 ? String(value) : value < 1_000_000 ? (value / 1000).toFixed(value < 10_000 ? 1 : 0).replace('.', ',') + ' mil' : (value / 1_000_000).toFixed(1).replace('.', ',') + ' mi'
export const money = (value: number) => 'US$ ' + value.toFixed(2).replace('.', ',')

export const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many)

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}
