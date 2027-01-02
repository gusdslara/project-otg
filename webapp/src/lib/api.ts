import type { ErrorBody } from './contract'
import { heard, said } from './heard'
import { tr } from './i18n'
import type { Device } from './types'
import { uuid } from './utils'
import { wire } from './wire'

export class ApiError extends Error {
  status: number
  body: Partial<ErrorBody> & Record<string, unknown>
  /** De qual máquina veio a recusa; vazio quando quem respondeu foi o relay. */
  machine: string
  constructor(message: string, status: number, body: Partial<ErrorBody> & Record<string, unknown> = {}, machine = '') { super(message); this.status = status; this.body = body; this.machine = machine }
}
export interface RequestOptions { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; signal?: AbortSignal; timeout?: number
  /** A máquina pode levar mais que o prazo do relay (504): repete o mesmo pedido, que espera o trabalho em andamento, por até estes ms. */
  patience?: number
  /** 401 aqui é senha errada, não sessão vencida. */
  keepSession?: boolean
  /**
   * O que fazer quando o servidor pede a senha de novo (403 com elevate). Sem dizer nada, o que muda alguma coisa pergunta
   * uma vez e repete o pedido; leitura não abre janela sozinha. false: nunca pergunta. Um texto: pergunta e explica o motivo.
   */
  password?: boolean | string }

let expired: (device: Pick<Device, 'prefix' | 'token'>) => void = () => {}
export const onUnauthorized = (handler: typeof expired) => { expired = handler }
/** A credencial desta máquina foi recusada (401): a tela de login volta, ou o app Android é avisado. */
export const sessionExpired = (device: Pick<Device, 'prefix' | 'token'>) => expired(device)

/** Quem abre a janela da senha (F/auth/elevate). Vale para a credencial de device; fresh: serve só uma senha dos últimos 5 min. */
export interface Confirmation { device: Pick<Device, 'prefix' | 'token'>; why?: string; fresh: boolean }
let confirm: ((ask: Confirmation) => Promise<boolean>) | undefined
export const onElevation = (handler: typeof confirm) => { confirm = handler }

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
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), ms)
  const stop = () => controller.abort(outer?.reason)
  if (outer?.aborted) stop(); else outer?.addEventListener('abort', stop, { once: true })
  return { signal: controller.signal, release() { clearTimeout(timer); outer?.removeEventListener('abort', stop) } }
}

/**
 * Chamada ao host ou ao relay. A mesma Idempotency-Key é reenviada quando a resposta se perdeu,
 * então a máquina nunca executa a mesma ação duas vezes.
 */
export async function request<T = Record<string, unknown>>(device: Pick<Device, 'prefix' | 'token'>, path: string, body?: object, options: RequestOptions = {}): Promise<T> {
  const asks = options.password ?? (options.method ?? (body ? 'POST' : 'GET')) !== 'GET'
  try { return await once<T>(device, path, body, options) }
  catch (error) {
    if (!asks || !confirm || !needsPassword(error)) throw error
    const sure = await confirm({ device, fresh: (error as ApiError).body.fresh === true, ...(typeof options.password === 'string' ? { why: options.password } : {}) })
    if (!sure) throw new ApiError(tr('Sem a senha não dá para continuar.'), 403, { cancelled: true })
    return once<T>(device, path, body, options)
  }
}
async function once<T>(device: Pick<Device, 'prefix' | 'token'>, path: string, body: object | undefined, options: RequestOptions): Promise<T> {
  const method = options.method ?? (body ? 'POST' : 'GET')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (device.token) headers.Authorization = 'Bearer ' + device.token
  if (body) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') headers['Idempotency-Key'] = uuid()
  const send = async () => {
    const limit = deadline(options.timeout ?? 26_000, options.signal)
    try {
      return await wire(device.prefix + '/v1/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: limit.signal })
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
  // Sem resposta ou 504 não dizem se a máquina fez: a mesma chave é repetida, e ela devolve a primeira resposta sem fazer de novo.
  } while ((!response || response.status === 504) && Date.now() < until)
  if (!response) throw new ApiError(tr('Sem conexão com o OTG.'), 0)
  const json = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    if (response.status === 401 && !options.keepSession) expired(device)
    // Um host 0.3.1 recusa o terminal e a lista de aparelhos sem dizer que falta a senha.
    if (response.status === 403 && !json.elevate && !json.capability && !json.lock && /^(terminal|devices)\b/.test(path)) json.elevate = true
    throw new ApiError(typeof json.error === 'string' ? json.error : tr('Máquina indisponível.'), response.status, json, decodeURIComponent(/^\/pc\/([^/]+)/.exec(device.prefix)?.[1] ?? ''))
  }
  return json as T
}

/** O quadro, as contas e o cadastro de máquinas são respondidos pelo relay, sem máquina no caminho. */
export const rootRequest = <T = Record<string, unknown>>(device: Device, path: string, body?: object, options?: RequestOptions) =>
  request<T>({ prefix: '', token: device.token }, path, body, options)

/**
 * O que uma recusa quer dizer, num lugar só, para a tela saber o que oferecer:
 * password: falta confirmar a senha · capability: o papel não alcança ("Pedir acesso") · lock: travado no host.json da máquina ·
 * outdated: o OTG de lá é antigo ("Atualizar") · offline: a máquina está sem conexão.
 */
export type Problem = 'password' | 'capability' | 'lock' | 'outdated' | 'offline' | 'missing' | 'other'
export function problemOf(error: unknown): Problem {
  if (!(error instanceof ApiError)) return 'other'
  const { status, body } = error
  if (status === 403) return body.lock ? 'lock' : body.capability ? 'capability' : body.elevate ? 'password' : 'other'
  // Um 501 sem isto é do que esta versão ainda não tem: não há o que atualizar, e vale a frase do servidor.
  if (body.outdated) return 'outdated'
  if (status === 503 && body.offline !== false) return 'offline'
  return status === 404 ? 'missing' : 'other'
}
export const needsPassword = (error: unknown) => problemOf(error) === 'password'

/** Um texto do servidor no idioma da tela. */
export { said }
export function errorText(error: unknown): string {
  if (!(error instanceof Error) || !error.message) return tr('Falha inesperada.')
  if (!(error instanceof ApiError)) return error.message
  switch (problemOf(error)) {
    case 'lock': return tr('Travado nesta máquina. Só se libera no terminal dela.')
    case 'outdated': return tr('O OTG desta máquina ainda não faz isto. Atualize o OTG dela.')
    default: return error.body.template ? said({ text: error.body.template, params: error.body.params }) : heard(error.message)
  }
}
