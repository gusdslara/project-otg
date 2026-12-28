import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { feed, settle } from '@/test/helpers'
import type { HostEvent } from '@/lib/types'
import { EventLink, type LinkState } from './link'

const event = (seq: number) => ({ seq, type: 'session.removed', id: 'e' + seq })
function setup() {
  const received: HostEvent[] = [], states: LinkState[] = []
  const onReset = vi.fn()
  const link = new EventLink({ url: '/pc/casa/v1/events', token: 'segredo', onEvents: e => received.push(...e), onReset, onState: s => states.push(s), backoff: () => 100 })
  return { link, received, states, onReset, seqs: () => received.map(e => 'seq' in e ? e.seq : 0) }
}
describe('EventLink', () => {
  const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
  beforeEach(() => { vi.useFakeTimers(); request.mockReset(); vi.stubGlobal('fetch', request) })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('retoma do último seq, na mesma época, sem repetir', async () => {
    const first = feed(), second = feed()
    request.mockResolvedValueOnce(first.response).mockResolvedValueOnce(second.response)
    const t = setup(); t.link.start()
    await settle()
    first.send({ type: 'hello', epoch: 'E1', seq: 4 }); first.send(event(5)); first.send(event(6))
    await settle(50)
    first.close()
    await settle(150)
    expect(request.mock.calls[1]![0]).toBe('/pc/casa/v1/events?v=3&after=6&epoch=E1')
    second.send({ type: 'hello', epoch: 'E1', seq: 7 }); second.send(event(6)); second.send(event(7))
    await settle(50)
    expect(t.seqs()).toEqual([5, 6, 7])
    expect(t.onReset).not.toHaveBeenCalled()
    expect(t.states).toEqual(['connecting', 'live', 'reconnecting', 'live'])
    t.link.close()
  })
  it('o token vai no cabeçalho, nunca no endereço', async () => {
    request.mockResolvedValue(feed().response)
    const t = setup(); t.link.start(); await settle()
    expect(request.mock.calls[0]![0]).not.toContain('segredo')
    expect((request.mock.calls[0]![1].headers as Record<string, string>).Authorization).toBe('Bearer segredo')
    t.link.close()
  })
  it('época nova ou reset pedem leitura completa e recomeçam a contagem', async () => {
    const t = setup()
    t.link.receive({ type: 'hello', epoch: 'E1', seq: 90 })
    t.link.receive({ type: 'hello', epoch: 'E2', seq: 2 })
    expect(t.onReset).toHaveBeenCalledTimes(1)
    t.link.receive(event(3) as HostEvent); t.link.flush()
    expect(t.seqs()).toEqual([3])
    t.link.receive({ type: 'reset' })
    expect(t.onReset).toHaveBeenCalledTimes(2)
  })
  it('card.live chega sem seq: é entregue, não é tomado por repetido e não move o cursor', () => {
    const t = setup()
    t.link.receive({ type: 'hello', epoch: 'E1', seq: 10 })
    const live = { type: 'card.live', card: 'c1', percent: 40, now: 'Testando', situation: 'working', situationText: '', tests: null } as const
    t.link.receive(live); t.link.receive({ ...live, percent: 41 }); t.link.flush()
    expect(t.received).toEqual([live, { ...live, percent: 41 }])
    expect(t.link.seq).toBe(10)
  })
  it('refaz a conexão depois de 40 s em silêncio; um ping conta como vida', async () => {
    const first = feed()
    request.mockImplementationOnce((_url, init) => { init.signal!.addEventListener('abort', () => { try { first.close() } catch { /* já fechado */ } }); return Promise.resolve(first.response) }).mockResolvedValue(feed().response)
    const t = setup(); t.link.start(); await settle()
    await settle(30_000); first.raw(': ping\n\n'); await settle(30_000)
    expect(request).toHaveBeenCalledTimes(1)
    await settle(11_000)
    expect(request).toHaveBeenCalledTimes(2)
    t.link.close()
  })
  it('404 vira consulta periódica, 503 é PC desligado e 401 encerra', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 404 }))
    const old = setup(); old.link.start(); await settle(); expect(old.states.at(-1)).toBe('unsupported'); old.link.close()
    request.mockResolvedValueOnce(new Response(null, { status: 503 }))
    const off = setup(); off.link.start(); await settle(); expect(off.states.at(-1)).toBe('offline'); off.link.close()
    request.mockClear(); request.mockResolvedValue(new Response(null, { status: 401 }))
    const out = setup(); out.link.start(); await settle(60_000); expect(out.states.at(-1)).toBe('unauthorized'); expect(request).toHaveBeenCalledTimes(1)
  })
})
