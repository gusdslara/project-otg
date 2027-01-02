import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, ownDevices, queryClient } from '@/features/auth/access'
import { drafts, holdStorage, saved } from '@/lib/store'
import type { Device } from '@/lib/types'
import { setDetour, wire } from '@/lib/wire'
import { answer, exampleDevices, refused } from './answer'
import { enterExample, leaveExample } from './mode'
import { EXAMPLE_TOKEN, example } from './state'

const as = (token: string, more: RequestInit = {}): RequestInit => ({ ...more, headers: { Authorization: 'Bearer ' + token, ...more.headers as Record<string, string> } })
const real = { me: undefined, may: () => true, token: 'credencial-de-verdade' }
const network = vi.fn<typeof fetch>()

beforeEach(() => { network.mockReset(); network.mockImplementation(() => Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }))); vi.stubGlobal('fetch', network); refused.length = 0 })
afterEach(() => { leaveExample(); holdStorage(false); access.set(current => ({ ...current, devices: [] })); vi.unstubAllGlobals(); localStorage.clear() })

describe('o servidor de exemplo', () => {
  it('responde o que a tela lê sem ir à rede, com nomes que dizem que é exemplo', async () => {
    const off = setDetour(answer(real)), [dev] = exampleDevices()
    const machines = await (await wire('/v1/machines', as(EXAMPLE_TOKEN))).json() as { items: { name: string }[] }
    expect(machines.items.map(item => item.name)).toEqual(['Servidor de exemplo', 'Produção de exemplo'])
    const board = await (await wire('/v1/kanban/board', as(EXAMPLE_TOKEN))).json() as { cards: { title: string; column: string }[] }
    expect(new Set(board.cards.map(card => card.column)).size).toBeGreaterThanOrEqual(5)
    const projects = await (await wire(dev!.prefix + '/v1/projects', as(EXAMPLE_TOKEN))).json() as { items: { name: string }[] }
    expect(projects.items.every(item => /exemplo/.test(item.name))).toBe(true)
    const inventory = await (await wire(dev!.prefix + '/v1/inventory', as(EXAMPLE_TOKEN))).json() as { sessions: unknown[] }
    expect(inventory.sessions.length).toBeGreaterThan(0)
    expect((await wire(dev!.prefix + '/v1/machine', as(EXAMPLE_TOKEN))).status).toBe(200)
    expect(network).not.toHaveBeenCalled()
    off()
  })
  it('recusa tudo o que mudaria alguma coisa, sem sair da página', async () => {
    const off = setDetour(answer(real)), [dev] = exampleDevices()
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const path of ['/v1/kanban/cards', dev!.prefix + '/v1/sessions', dev!.prefix + '/v1/machine/power', '/v1/session']) {
      const reply = await wire(path, as(EXAMPLE_TOKEN, { method, body: '{}' }))
      expect([reply.status, (await reply.json() as { example: boolean }).example], method + ' ' + path).toEqual([403, true])
    }
    expect(refused).toHaveLength(16)
    expect(network).not.toHaveBeenCalled()
    off()
  })
  it('só o progresso do tutorial segue para o servidor, com a credencial da pessoa', async () => {
    const off = setDetour(answer(real))
    await wire('/v1/guide', as(EXAMPLE_TOKEN, { method: 'PATCH', body: '{"tutorial":{"see":["painel.home"]}}' }))
    expect(network).toHaveBeenCalledTimes(1)
    const [url, init] = network.mock.calls[0]!
    expect([url, init?.method, new Headers(init?.headers).get('Authorization')]).toEqual(['/v1/guide', 'PATCH', 'Bearer credencial-de-verdade'])
    off()
  })
  it('um pedido de uma máquina de verdade não é tocado, e desligado o desvio tudo vai à rede', async () => {
    const off = setDetour(answer(real))
    await wire('/v1/machines', as('credencial-de-verdade'))
    expect(network).toHaveBeenCalledTimes(1)
    off()
    await wire('/v1/machines', as(EXAMPLE_TOKEN))
    expect(network).toHaveBeenCalledTimes(2)
  })
  it('o canal de eventos abre calado: nenhum evento, nenhum aviso', async () => {
    const off = setDetour(answer(real)), stop = new AbortController()
    const reply = await wire('/v1/kanban/events', as(EXAMPLE_TOKEN, { signal: stop.signal })), reader = reply.body!.getReader()
    expect(reply.headers.get('Content-Type')).toBe('text/event-stream')
    expect(JSON.parse(new TextDecoder().decode((await reader.read()).value).replace(/^data: /, ''))).toMatchObject({ type: 'hello' })
    stop.abort()
    expect((await reader.read()).done).toBe(true)
    off()
  })
})

describe('o modo de exemplo', () => {
  const mine: Device[] = [{ id: 'meu-pc', name: 'Meu computador', prefix: '/pc/meu-pc', token: 'credencial-de-verdade', online: true }]
  it('nada é gravado no navegador enquanto ele vale', () => {
    saved.set('otg-antes', '1'); holdStorage(true)
    saved.set('otg-durante', '1'); saved.remove('otg-antes'); drafts.set('otg-draft/exemplo/s', 'rascunho')
    expect([localStorage.getItem('otg-durante'), localStorage.getItem('otg-antes'), drafts.get('otg-draft/exemplo/s')]).toEqual([null, '1', ''])
    holdStorage(false); saved.set('otg-depois', '1')
    expect(localStorage.getItem('otg-depois')).toBe('1')
  })
  it('as máquinas de exemplo entram no lugar das de verdade com uma memória só delas, e ao sair não sobra nada', async () => {
    access.set(current => ({ ...current, devices: mine }))
    const own = queryClient
    own.setQueryData(['meu', 'dado'], 'de verdade')
    await enterExample()
    expect(example.get()).toBe(true)
    expect(access.get().devices.map(device => device.name)).toEqual(['Servidor de exemplo', 'Produção de exemplo'])
    expect(ownDevices()).toEqual(mine)
    expect(queryClient).not.toBe(own)
    expect(queryClient.getQueryData(['meu', 'dado'])).toBeUndefined()
    const during = queryClient
    during.setQueryData(['de', 'exemplo'], 'inventado')
    await vi.waitFor(() => expect(during.getQueryCache().getAll().length).toBeGreaterThan(0))
    // Nenhum pedido das máquinas de exemplo chegou à rede.
    expect(network.mock.calls.filter(([, init]) => new Headers(init?.headers).get('Authorization') === 'Bearer ' + EXAMPLE_TOKEN)).toEqual([])
    leaveExample()
    expect(example.get()).toBe(false)
    expect(queryClient).toBe(own)
    expect(access.get().devices).toEqual(mine)
    expect([own.getQueryData(['meu', 'dado']), own.getQueryData(['de', 'exemplo']), during.getQueryCache().getAll().length]).toEqual(['de verdade', undefined, 0])
  })
  it('cair a conexão tira do exemplo', async () => {
    access.set(current => ({ ...current, devices: mine }))
    await enterExample()
    expect(example.get()).toBe(true)
    dispatchEvent(new Event('offline'))
    expect(example.get()).toBe(false)
    expect(access.get().devices).toEqual(mine)
  })
})
