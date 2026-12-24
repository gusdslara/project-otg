import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, queryClient } from '@/features/auth/access'
import * as kanbanApi from '@/features/kanban/api'
import * as api from '@/lib/api'
import type { Board, Inventory } from '@/lib/types'
import { card } from '@/test/helpers'
import { keys } from '@/live/live'
import { interpret } from './command'

const ready = { ready: true }
const inventory = (change: Partial<Inventory> = {}): Inventory => ({
  machine: { id: 'casa', name: 'Casa' }, projects: [{ id: 'p-otg', name: 'Project OTG' }], sessions: [], pending: [], settings: { autoCards: 'all' },
  capabilities: { command: ready, transcription: ready, terminal: ready, images: ready }, ...change,
})
const answer = (intent: object) => vi.spyOn(api, 'request').mockImplementation(async (_device, path) => (path === 'command' ? intent : { session: { id: 's-nova' } }) as never)
const go = vi.fn()

beforeEach(() => {
  access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] }))
  queryClient.setQueryData(keys.inventory('casa'), inventory())
})
afterEach(() => { queryClient.clear(); access.set(current => ({ ...current, devices: [] })); go.mockClear() })

describe('comando rápido', () => {
  it('iniciar conversa volta como proposta: nada começa antes de confirmar', async () => {
    const request = answer({ action: 'start', project: 'otg', agent: 'claude', text: 'corrigir o menu' })
    const proposal = await interpret('iniciar claude no otg com: corrigir o menu', go)
    expect(proposal).toMatchObject({ title: 'Iniciar uma conversa', confirm: 'Iniciar conversa', facts: [['Projeto', 'Project OTG'], ['Agente', 'Claude Code'], ['Pedido', 'corrigir o menu']] })
    expect(proposal?.note).toContain('card no Kanban')
    expect(request).toHaveBeenCalledTimes(1)
    expect(go).not.toHaveBeenCalled()
    await proposal!.run()
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'casa' }), 'start', { project: 'p-otg', agent: 'claude', text: 'corrigir o menu' })
    expect(go).toHaveBeenCalledWith('/s/casa/s-nova')
  })
  it('com os cards automáticos desligados no PC, a proposta não promete card', async () => {
    queryClient.setQueryData(keys.inventory('casa'), inventory({ settings: { autoCards: 'off' } }))
    answer({ action: 'start', project: 'otg', text: 'corrigir o menu' })
    expect((await interpret('x', go))?.note).toBeUndefined()
  })
  it('criar card volta como proposta e só cria no Kanban depois de confirmado', async () => {
    queryClient.setQueryData<Board>(keys.board, { cards: [], projects: [{ id: 'k1', name: 'Project OTG', host: 'casa' }], controls: { paused: false } } as unknown as Board)
    answer({ action: 'card_create', project: 'otg', text: 'Exportar conversa' })
    const create = vi.spyOn(kanbanApi, 'kanban').mockResolvedValue({ card: card({ id: 'c-novo' }) })
    const proposal = await interpret('criar card no otg: exportar conversa', go)
    expect(proposal).toMatchObject({ title: 'Criar um card', confirm: 'Criar card', facts: [['Projeto', 'Project OTG'], ['Título', 'Exportar conversa'], ['Coluna', 'Ideias']] })
    expect(create).not.toHaveBeenCalled()
    await proposal!.run()
    expect(create).toHaveBeenCalledWith('cards', { project: 'k1', title: 'Exportar conversa', column: 'ideas' })
    expect(go).toHaveBeenCalledWith('/kanban/c-novo')
  })
  it('abrir uma tela acontece na hora, sem proposta', async () => {
    answer({ action: 'list_pending' })
    expect(await interpret('o que precisa de mim?', go)).toBeNull()
    expect(go).toHaveBeenCalledWith('/')
  })
  it('diz por que não dá quando o PC não tem a IA de comandos configurada, sem chamar o PC', async () => {
    queryClient.setQueryData(keys.inventory('casa'), inventory({ capabilities: { command: { ready: false, reason: 'Configure um provedor de voz em Ajustes.' }, transcription: ready, terminal: ready, images: ready } }))
    const request = answer({ action: 'unknown' })
    await expect(interpret('x', go)).rejects.toThrow('Configure um provedor de voz em Ajustes.')
    expect(request).not.toHaveBeenCalled()
  })
  it('comando que a IA não entendeu vira um erro claro', async () => {
    answer({ action: 'unknown' })
    await expect(interpret('blá', go)).rejects.toThrow('Não entendi o comando')
  })
})
