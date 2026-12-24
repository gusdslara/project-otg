import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { json, settle } from '@/test/helpers'
import { ApiError, deadline, onUnauthorized, request } from './api'

const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const device = { prefix: '/pc/casa', token: 'tk' }
beforeEach(() => { vi.useFakeTimers(); fetcher.mockReset(); vi.stubGlobal('fetch', fetcher) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); onUnauthorized(() => {}) })
const key = (call: number) => (fetcher.mock.calls[call]![1].headers as Record<string, string>)['Idempotency-Key']

it('repete com a mesma chave quando a resposta se perde', async () => {
  fetcher.mockRejectedValueOnce(new TypeError('rede')).mockResolvedValueOnce(json({ ok: true }))
  const result = request(device, 'message', { text: 'oi' })
  await settle(900)
  await expect(result).resolves.toEqual({ ok: true })
  expect(key(0)).toBeTruthy()
  expect(key(1)).toBe(key(0))
})
it('uma leitura não é repetida e o erro do servidor chega inteiro', async () => {
  fetcher.mockResolvedValueOnce(json({ error: 'O card mudou.', card: { id: 1 } }, 409))
  const error = await request(device, 'x').catch((e: unknown) => e) as ApiError
  expect(error).toMatchObject({ status: 409, message: 'O card mudou.', body: { card: { id: 1 } } })
  expect(fetcher).toHaveBeenCalledTimes(1)
})
describe('WebView antiga, sem AbortSignal.any', () => {
  const real = { any: AbortSignal.any, timeout: AbortSignal.timeout }
  beforeEach(() => { Object.assign(AbortSignal, { any: undefined }) })
  afterEach(() => { Object.assign(AbortSignal, real) })

  it('a chamada funciona e ainda dá para desistir dela', async () => {
    fetcher.mockResolvedValueOnce(json({ ok: true }))
    await expect(request(device, 'inventory', undefined, { signal: new AbortController().signal })).resolves.toEqual({ ok: true })
    const stop = new AbortController()
    fetcher.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('parou', 'AbortError')))))
    const pending = request(device, 'inventory', undefined, { signal: stop.signal }).catch((error: unknown) => error)
    stop.abort()
    expect(await pending).toMatchObject({ name: 'AbortError' })
  })
  it('o prazo ainda vale: sem resposta, a chamada termina em "Sem conexão"', async () => {
    fetcher.mockImplementation((_url, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))))
    const pending = request(device, 'inventory', undefined, { signal: new AbortController().signal, timeout: 5000 }).catch((error: unknown) => error)
    await settle(5001)
    expect(await pending).toMatchObject({ status: 0, message: 'Sem conexão com o OTG.' })
  })
  it('sem AbortSignal.timeout também: prazo, desistência e temporizador solto no fim', () => {
    Object.assign(AbortSignal, { timeout: undefined })
    const outer = new AbortController()
    const first = deadline(1000, outer.signal)
    outer.abort()
    expect(first.signal.aborted).toBe(true)
    const second = deadline(1000)
    second.release()
    vi.advanceTimersByTime(2000)
    expect(second.signal.aborted).toBe(false)
    const third = deadline(1000)
    vi.advanceTimersByTime(1001)
    expect(third.signal.aborted).toBe(true)
    expect(deadline(1000, outer.signal).signal.aborted).toBe(true)
  })
})
it('401 encerra a sessão, menos quando é só a senha de confirmação', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockImplementation(() => Promise.resolve(json({ error: 'Senha inválida.' }, 401)))
  await request(device, 'elevate', { password: 'x' }, { keepSession: true }).catch(() => {})
  expect(expired).not.toHaveBeenCalled()
  await request(device, 'inventory').catch(() => {})
  expect(expired).toHaveBeenCalledTimes(1)
})
