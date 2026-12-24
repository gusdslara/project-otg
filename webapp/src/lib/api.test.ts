import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { json, settle } from '@/test/helpers'
import { ApiError, onUnauthorized, request } from './api'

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
it('401 encerra a sessão, menos quando é só a senha de confirmação', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockImplementation(() => Promise.resolve(json({ error: 'Senha inválida.' }, 401)))
  await request(device, 'elevate', { password: 'x' }, { keepSession: true }).catch(() => {})
  expect(expired).not.toHaveBeenCalled()
  await request(device, 'inventory').catch(() => {})
  expect(expired).toHaveBeenCalledTimes(1)
})
