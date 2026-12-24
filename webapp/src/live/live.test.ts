import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { onUnauthorized } from '@/lib/api'
import { feed, settle } from '@/test/helpers'
import { HostLive, KanbanLive } from './live'

const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'tk' }
beforeEach(() => { vi.useFakeTimers(); fetcher.mockReset(); vi.stubGlobal('fetch', fetcher) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); onUnauthorized(() => {}) })

it('401 no fluxo de eventos do PC avisa que a credencial venceu (o app Android mostra "entrar de novo")', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockResolvedValue(new Response(null, { status: 401 }))
  const live = new HostLive(device, new QueryClient())
  await settle()
  expect(live.status.get().link).toBe('unauthorized')
  expect(expired).toHaveBeenCalledTimes(1)
  expect(expired).toHaveBeenCalledWith(device)
  live.close()
})
it('401 no fluxo do Kanban avisa do mesmo jeito', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockResolvedValue(new Response(null, { status: 401 }))
  const live = new KanbanLive(device, new QueryClient())
  await settle()
  expect(expired).toHaveBeenCalledWith({ prefix: '', token: 'tk' })
  live.close()
})
it('PC desligado (503) ou queda não contam como credencial vencida', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValue(feed().response)
  const live = new HostLive(device, new QueryClient())
  await settle(20_000)
  expect(live.status.get().link).toBe('live')
  expect(expired).not.toHaveBeenCalled()
  live.close()
})
