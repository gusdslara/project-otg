import type { Device } from './types'
import { uuid } from './utils'

export class ApiError extends Error {
  status: number
  body: Record<string, unknown>
  constructor(message: string, status: number, body: Record<string, unknown> = {}) { super(message); this.status = status; this.body = body }
}
export interface RequestOptions { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; signal?: AbortSignal; timeout?: number
  /** O PC pode levar mais que o prazo do relay (504): repete o mesmo pedido, que espera o trabalho em andamento, por até estes ms. */
  patience?: number
  /** 401 aqui é senha errada, não sessão vencida. */
  keepSession?: boolean }

let expired: (device: Pick<Device, 'prefix' | 'token'>) => void = () => {}
export const onUnauthorized = (handler: typeof expired) => { expired = handler }
/** A credencial deste PC foi recusada (401): a tela de login volta, ou o app Android é avisado. */
export const sessionExpired = (device: Pick<Device, 'prefix' | 'token'>) => expired(device)

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Sinal que encerra no prazo ou quando quem chamou desiste. AbortSignal.any só existe do Chrome 116 em diante;
 * numa WebView mais antiga do Android a reserva faz o mesmo com um AbortController. release() solta o temporizador dela.
 */
export function deadline(ms: number, outer?: AbortSignal): { signal: AbortSignal; release(): void } {
  if (typeof AbortSignal.timeout === 'function' && (!outer || typeof AbortSignal.any === 'function')) {
    const limit = AbortSignal.timeout(ms)
    return { signal: outer ? AbortSignal.any([outer, limit]) : limit, release() {} }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('Tempo esgotado.', 'TimeoutError')), ms)
  const stop = () => controller.abort(outer?.reason)
  if (outer?.aborted) stop(); else outer?.addEventListener('abort', stop, { once: true })
  return { signal: controller.signal, release() { clearTimeout(timer); outer?.removeEventListener('abort', stop) } }
}

/**
 * Chamada ao host ou ao relay. A mesma Idempotency-Key é reenviada quando a resposta se perdeu,
 * então o PC nunca executa a mesma ação duas vezes.
 */
export async function request<T = Record<string, unknown>>(device: Pick<Device, 'prefix' | 'token'>, path: string, body?: object, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? (body ? 'POST' : 'GET')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (device.token) headers.Authorization = 'Bearer ' + device.token
  if (body) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') headers['Idempotency-Key'] = uuid()
  const send = async () => {
    const limit = deadline(options.timeout ?? 26_000, options.signal)
    try {
      return await fetch(device.prefix + '/v1/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: limit.signal })
    } catch (error) {
      if (options.signal?.aborted) throw error
      return undefined
    } finally { limit.release() }
  }
  const until = Date.now() + (options.patience ?? 0)
  let response = await send()
  if (method !== 'GET' && (!response || response.status === 504)) do {
    await wait(800)
    response = await send() ?? response
  } while (response?.status === 504 && Date.now() < until)
  if (!response) throw new ApiError('Sem conexão com o OTG.', 0)
  const json = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    if (response.status === 401 && !options.keepSession) expired(device)
    throw new ApiError(typeof json.error === 'string' ? json.error : 'PC indisponível.', response.status, json)
  }
  return json as T
}

/** O Kanban e a ativação de PCs são respondidos pelo relay, sem PC no caminho. */
export const rootRequest = <T = Record<string, unknown>>(device: Device, path: string, body?: object, options?: RequestOptions) =>
  request<T>({ prefix: '', token: device.token }, path, body, options)

export const errorText = (error: unknown) => error instanceof Error && error.message ? error.message : 'Falha inesperada.'
