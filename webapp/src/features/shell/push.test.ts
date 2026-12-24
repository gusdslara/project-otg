import { afterEach, expect, it, vi } from 'vitest'
import { json } from '@/test/helpers'
import { pushOn, subscribePush, unsubscribePush } from './push'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'serviceWorker'); pushOn.set(false) })
function browser() {
  const subscription = { endpoint: 'https://fcm.googleapis.com/x', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: vi.fn(() => Promise.resolve(true)) }
  const pushManager = { subscribe: vi.fn(() => Promise.resolve(subscription)), getSubscription: vi.fn(() => Promise.resolve(subscription)) }
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: () => Promise.resolve({ pushManager }) } })
  return { subscription, pushManager }
}
it('inscreve com a chave do relay, na raiz, e desfaz ao desligar', async () => {
  const { subscription, pushManager } = browser()
  const fetcher = vi.fn((_url: string, init: RequestInit) => Promise.resolve(json(init.method === 'POST' ? { ok: true } : { publicKey: 'BK' })))
  vi.stubGlobal('fetch', fetcher)
  await expect(subscribePush(device)).resolves.toBe(true)
  expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'BK' })
  expect(fetcher.mock.calls.map(c => c[0])).toEqual(['/v1/push', '/v1/push'])
  expect(JSON.parse(String(fetcher.mock.calls[1]![1].body))).toMatchObject({ action: 'subscribe', subscription: { endpoint: subscription.endpoint } })
  await unsubscribePush(device)
  expect(JSON.parse(String(fetcher.mock.calls[2]![1].body))).toEqual({ action: 'unsubscribe', endpoint: subscription.endpoint })
  expect(subscription.unsubscribe).toHaveBeenCalled()
  expect(pushOn.get()).toBe(false)
})
it('sem push no relay continua com os avisos da página aberta', async () => {
  browser()
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ error: 'Avisos no navegador não estão configurados.' }, 503))))
  await expect(subscribePush(device)).resolves.toBe(false)
  expect(pushOn.get()).toBe(false)
})
