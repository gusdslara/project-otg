import { elevate } from '@/features/auth/elevate'
import { ApiError, needsPassword, request } from '@/lib/api'
import { msg, tr } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { bytesToBase64, uuid } from '@/lib/utils'
import { wire } from '@/lib/wire'

export const WHY = msg('O terminal dá controle total da máquina.')
const HOUR = 3_600_000, LIMIT = 8 * HOUR
/** Com quanto tempo de sobra a tela avisa que a confirmação da senha vai vencer. */
export const WARN_MS = 5 * 60_000
type Who = Pick<Device, 'prefix' | 'token'>

/** A confirmação vale 1 hora a partir do último uso, até 8 horas depois da senha. A hora da senha só é sabida quando foi digitada por aqui. */
const clocks = new Map<string, { used: number; password?: number }>()
const listeners = new Set<() => void>()
/** Avisa quando a senha foi confirmada de novo: os terminais que pararam voltam de onde estavam. */
export const onConfirmed = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function expiresAt(device: Who): number | undefined {
  const clock = clocks.get(device.token)
  return clock && Math.min(clock.used + HOUR, clock.password === undefined ? Infinity : clock.password + LIMIT)
}
export async function confirm(device: Who): Promise<boolean> {
  if (!await elevate(device, WHY)) return false
  const now = Date.now()
  clocks.set(device.token, { used: now, password: now })
  for (const listener of [...listeners]) listener()
  return true
}
/** O acesso venceu sem aviso (a senha foi confirmada em outra tela, ou o relógio daqui não sabia). */
export const expired = (device: Who) => { clocks.delete(device.token) }

/**
 * Toda chamada ao terminal passa por aqui. ask: false não abre a janela da senha (o que se digita não pode abrir uma janela a cada
 * tecla): quem chamou mostra o terminal parado e o botão de confirmar.
 */
export async function term<T = Record<string, unknown>>(device: Who, body: object, options: { ask?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const once = async () => {
    const answer = await request<T>(device, 'terminal', body, { password: false, signal: options.signal })
    clocks.set(device.token, { ...clocks.get(device.token), used: Date.now() })
    return answer
  }
  try { return await once() }
  catch (error) {
    if (!needsPassword(error)) throw error
    expired(device)
    if (options.ask === false) throw error
    if (!await confirm(device)) throw new ApiError(tr('Sem a senha não dá para continuar.'), 403, { cancelled: true })
    return once()
  }
}

/** Cada envio leva até este tanto: a colagem vai em partes. */
const PART = 32 * 1024
const boxes = new Map<string, { pending: string; sending: boolean }>()
/**
 * O que foi digitado em um terminal e ainda não chegou à máquina. Um envio por vez, em ordem: o que entra no intervalo vai junto no
 * seguinte. A caixa é do terminal, e não da tela: quem troca de terminal logo depois de digitar não perde o fim, e a tela que abre em
 * seguida não passa na frente.
 */
export function outbox(device: Who, id: string) {
  const key = device.prefix + ' ' + id, box = boxes.get(key) ?? { pending: '', sending: false }
  boxes.set(key, box)
  return {
    add(data: string) { box.pending += data },
    async flush(refused: (error: unknown) => void) {
      if (box.sending) return
      box.sending = true
      try {
        while (box.pending) {
          const bytes = new TextEncoder().encode(box.pending)
          box.pending = ''
          for (let at = 0; at < bytes.length; at += PART) await term(device, { action: 'input', id, data: bytesToBase64(bytes.subarray(at, at + PART)) }, { ask: false })
        }
      } catch (error) { box.pending = ''; refused(error) }
      finally { box.sending = false }
    },
  }
}
/** Esta tela deixa de decidir o tamanho do terminal. O navegador entrega o recado mesmo com a página fechando. */
export function letGo(device: Who, id: string, screen: string) {
  void wire(device.prefix + '/v1/terminal', { method: 'POST', keepalive: true, headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': uuid(), ...(device.token ? { Authorization: 'Bearer ' + device.token } : {}) },
    body: JSON.stringify({ action: 'resize', id, screen, leave: true }) }).catch(() => {})
}
