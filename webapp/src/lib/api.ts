import type { Device } from './types'
import { uuid } from './utils'

export class ApiError extends Error {
  status: number
  body: Record<string, unknown>
  constructor(message: string, status: number, body: Record<string, unknown> = {}) { super(message); this.status = status; this.body = body }
}
export interface RequestOptions { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; signal?: AbortSignal; timeout?: number
  /** 401 aqui é senha errada, não sessão vencida. */
  keepSession?: boolean }

let expired: (device: Pick<Device, 'prefix' | 'token'>) => void = () => {}
export const onUnauthorized = (handler: typeof expired) => { expired = handler }

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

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
    const limit = AbortSignal.timeout(options.timeout ?? 26_000)
    try {
      return await fetch(device.prefix + '/v1/' + path, {
        method, headers, body: body ? JSON.stringify(body) : undefined,
        signal: options.signal ? AbortSignal.any([options.signal, limit]) : limit,
      })
    } catch (error) {
      if (options.signal?.aborted) throw error
      return undefined
    }
  }
  let response = await send()
  if (method !== 'GET' && (!response || response.status === 504)) {
    await wait(800)
    response = await send() ?? response
  }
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
