import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { access, queryClient } from '@/features/auth/access'
import * as kanbanApi from '@/features/kanban/api'
import * as newSessions from '@/features/sessions/NewSession'
import * as api from '@/lib/api'
import type { Board, Device, Inventory } from '@/lib/types'
import { card, session } from '@/test/helpers'
import { keys } from '@/live/live'
import { forgetSpoken, rememberSpoken } from '@/lib/spokenText'
import { sharedToChat } from './share'
import { cardText, interpret } from './command'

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
    expect(proposal).toMatchObject({ title: 'Iniciar uma conversa', confirm: 'Iniciar conversa', facts: [['Projeto', 'Project OTG'], ['Agente', 'Claude Code'], ['Modelo', 'Padrão'], ['Esforço', 'High'], ['Pedido', 'corrigir o menu']] })
    expect(proposal?.note).toContain('card no Kanban')
    expect(request).toHaveBeenCalledTimes(1)
    expect(go).not.toHaveBeenCalled()
    await proposal!.run()
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'casa' }), 'start', { project: 'p-otg', agent: 'claude', text: 'corrigir o menu', model: 'default', effort: 'high' })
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
    expect(proposal).toMatchObject({ title: 'Criar um card', confirm: 'Criar card', facts: [['Projeto', 'Project OTG'], ['Coluna', 'Ideias']], fields: [{ id: 'title', label: 'Título', value: 'Exportar conversa', maxLength: 200 }, { id: 'spec', label: 'Descrição', value: '', multiline: true }] })
    expect(create).not.toHaveBeenCalled()
    await proposal!.run()
    expect(create).toHaveBeenCalledWith('cards', { project: 'k1', title: 'Exportar conversa', column: 'ideas' })
    expect(go).toHaveBeenCalledWith('/kanban/c-novo')
  })
  it('mudar a prioridade e pausar voltam como proposta, para um projeto, uma conversa ou todas as que trabalham', async () => {
    queryClient.setQueryData(keys.inventory('casa'), inventory({ sessions: [session({ id: 's1', title: 'Fila', project: 'p-otg', situation: 'working' })] }))
    answer({ action: 'prioritize', project: 'otg', text: 'now' })
    await expect(interpret('x', go)).rejects.toThrow('Atualize o OTG')
    queryClient.setQueryData(keys.inventory('casa'), inventory({ resources: { level: 'ok', why: [], held: 0 }, sessions: [session({ id: 's1', title: 'Fila', project: 'p-otg', situation: 'working' })] }))
    const say = async (intent: object) => { const request = answer(intent); request.mockClear(); const proposal = await interpret('x', go); expect(request).toHaveBeenCalledTimes(1); await proposal!.run(); const sent = request.mock.lastCall!; return [proposal!.facts, sent[1], sent[2]] }
    expect(await say({ action: 'prioritize', project: 'otg', text: 'now' })).toEqual([[['Prioridade', 'Agora'], ['Projeto', 'Project OTG'], ['Máquina', 'Casa']], 'resources', { action: 'priority', priority: 'now', projects: ['p-otg'] }])
    expect((await say({ action: 'prioritize', session: 'fila', text: 'night' }))[2]).toEqual({ action: 'priority', priority: 'night', sessions: ['s1'] })
    expect((await say({ action: 'prioritize', text: 'now' }))[2]).toEqual({ action: 'priority', priority: 'now', working: true })
    expect((await say({ action: 'pause', session: 'fila' }))[2]).toEqual({ action: 'pause', sessions: ['s1'] })
    answer({ action: 'prioritize', text: 'urgentíssimo' })
    await expect(interpret('x', go)).rejects.toThrow('Diga a prioridade')
  })
  it('o pedido dentro de um comando ditado vai marcado como falado', async () => {
    rememberSpoken('inicia o cloud no otg e corrige o menu')
    const request = answer({ action: 'start', project: 'otg', agent: 'claude', text: 'corrige o menu' })
    await (await interpret('inicia o cloud no otg e corrige o menu', go))!.run()
    expect(request).toHaveBeenLastCalledWith(expect.anything(), 'start', expect.objectContaining({ voice: true }))
    forgetSpoken()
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
  it('a conversa iniciada por comando usa o modelo e o esforço escolhidos por último para o agente, e a proposta os mostra', async () => {
    localStorage.setItem('otg-model/claude', 'opus'); localStorage.setItem('otg-effort/claude', 'max')
    queryClient.setQueryData(keys.inventory('casa'), inventory({ agents: { claude: { models: [{ id: 'default', label: 'Padrão' }, { id: 'opus', label: 'Opus 5.6' }] } } }))
    const request = answer({ action: 'start', project: 'otg', agent: 'claude', text: 'corrigir o menu' })
    const proposal = await interpret('iniciar claude no otg com: corrigir o menu', go)
    expect(proposal!.facts).toEqual(expect.arrayContaining([['Modelo', 'Opus 5.6'], ['Esforço', 'Max']]))
    await proposal!.run()
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'casa' }), 'start', expect.objectContaining({ model: 'opus', effort: 'max' }))
  })
  it('card ditado: a fala longa vira título curto e descrição inteira, os dois corrigíveis na proposta', async () => {
    const spoken = 'Quero exportar a conversa inteira em PDF. Precisa ter as imagens, os blocos de código com cor e a data de cada mensagem, e o botão fica no menu de ações da conversa, ao lado de arquivar, sem mexer no resto da tela.'
    expect(spoken.length).toBeGreaterThan(200)
    expect(cardText(spoken)).toEqual({ title: 'Quero exportar a conversa inteira em PDF', spec: spoken })
    expect(cardText('Exportar conversa')).toEqual({ title: 'Exportar conversa', spec: '' })
    const endless = cardText('exportar ' + 'a conversa inteira com tudo dentro '.repeat(12))
    expect(endless.title.length).toBeLessThanOrEqual(81)
    expect(endless.title.endsWith('…')).toBe(true)
    queryClient.setQueryData<Board>(keys.board, { cards: [], projects: [{ id: 'k1', name: 'Project OTG', host: 'casa' }], controls: { paused: false } } as unknown as Board)
    answer({ action: 'card_create', project: 'otg', text: spoken })
    const create = vi.spyOn(kanbanApi, 'kanban').mockResolvedValue({ card: card({ id: 'c-novo' }) })
    const proposal = await interpret('criar card', go)
    expect(proposal!.fields).toEqual([{ id: 'title', label: 'Título', value: 'Quero exportar a conversa inteira em PDF', maxLength: 200 }, { id: 'spec', label: 'Descrição', value: spoken, multiline: true }])
    await proposal!.run({ title: 'Exportar a conversa em PDF', spec: spoken })
    expect(create).toHaveBeenCalledWith('cards', { project: 'k1', title: 'Exportar a conversa em PDF', column: 'ideas', spec: spoken })
  })
  it('PC que caiu não conta como ligado; se o primeiro responde 503, o comando vai ao próximo PC pronto', async () => {
    const notebook = { id: 'notebook', name: 'Notebook', prefix: '/pc/notebook', token: 't' }
    access.set(current => ({ ...current, devices: [...current.devices, notebook] }))
    queryClient.setQueryData(keys.inventory('notebook'), inventory({ machine: { id: 'notebook', name: 'Notebook' } }))
    const calls: string[] = []
    const request = vi.spyOn(api, 'request').mockImplementation(async (device, path) => {
      const id = (device as Partial<Device>).id
      calls.push(id + ' ' + path)
      if (id === 'casa') throw new api.ApiError('Esta máquina está fora do ar.', 503)
      return { action: 'list_pending' } as never
    })
    expect(await interpret('o que precisa de mim?', go)).toBeNull()
    expect(calls).toEqual(['casa command', 'notebook command'])
    // A consulta da primeira máquina já falhou: ele nem é tentado.
    await queryClient.fetchQuery({ queryKey: keys.inventory('casa'), queryFn: () => Promise.reject(new Error('Esta máquina está fora do ar.')), retry: false, staleTime: 0 }).catch(() => {})
    expect(queryClient.getQueryState(keys.inventory('casa'))?.error).toBeTruthy()
    calls.length = 0
    expect(await interpret('o que precisa de mim?', go)).toBeNull()
    expect(calls).toEqual(['notebook command'])
    expect(request).toHaveBeenCalledTimes(3)
  })
  it('mensagem para uma conversa vira proposta com Enviar; revisar na conversa acrescenta ao rascunho em vez de trocá-lo', async () => {
    queryClient.setQueryData(keys.inventory('casa'), inventory({ sessions: [session({ id: 's1', title: 'Fila editável', status: 'pronta' })] }))
    localStorage.setItem('otg-draft/casa/s1', 'rascunho que eu já tinha')
    const request = answer({ action: 'message', session: 'fila', text: 'rode os testes de novo' })
    const proposal = await interpret('diga na fila editável: rode os testes de novo', go)
    expect(proposal).toMatchObject({ title: 'Enviar uma mensagem', confirm: 'Enviar', facts: [['Conversa', 'Fila editável']], fields: [{ id: 'text', label: 'Mensagem', value: 'rode os testes de novo', multiline: true }] })
    expect(go).not.toHaveBeenCalled()
    expect(localStorage.getItem('otg-draft/casa/s1')).toBe('rascunho que eu já tinha')
    proposal!.adjust!.run()
    expect(sharedToChat.get()).toEqual({ files: [], text: 'rode os testes de novo', pc: 'casa', session: 's1' })
    expect(localStorage.getItem('otg-draft/casa/s1')).toBe('rascunho que eu já tinha')
    sharedToChat.set(null)
    await proposal!.run({ text: 'rode os testes de novo, só os do relay' })
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'casa' }), 'message', { session: 's1', text: 'rode os testes de novo, só os do relay' })
    expect(go).toHaveBeenLastCalledWith('/s/casa/s1')
  })
  it('a IA recebe os nomes que estão no console, e a conversa citada é achada também em outro PC, com o nome inteiro na frente', async () => {
    const notebook = { id: 'notebook', name: 'Notebook', prefix: '/pc/notebook', token: 't' }
    access.set(current => ({ ...current, devices: [...current.devices, notebook] }))
    queryClient.setQueryData(keys.inventory('casa'), inventory({ sessions: [session({ id: 's1', title: 'Fila de mensagens editável', updated: 5 }), session({ id: 's0', title: 'Conversa guardada', archived: true })] }))
    queryClient.setQueryData(keys.inventory('notebook'), inventory({
      machine: { id: 'notebook', name: 'Notebook' }, projects: [{ id: 'p-loja', name: 'Loja' }], sessions: [session({ id: 's2', title: 'Fila', updated: 9 })],
    }))
    queryClient.setQueryData<Board>(keys.board, {
      cards: [card({ number: 3, title: 'Exportar conversa', column: 'todo' }), card({ number: 4, title: 'Já no ar', column: 'delivered' })], projects: [{ id: 'k1', name: 'Project OTG', host: 'casa' }], controls: { paused: false },
    } as unknown as Board)
    const request = answer({ action: 'open_session', session: 'Fila' })
    expect(await interpret('abra a fila', go)).toBeNull()
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'command', { text: 'abra a fila', names: { projects: ['Project OTG', 'Loja'], sessions: ['Fila', 'Fila de mensagens editável'], cards: ['#3 Exportar conversa'] } })
    expect(go).toHaveBeenLastCalledWith('/s/notebook/s2')
    answer({ action: 'open_project', project: 'loja' })
    await interpret('abra o projeto loja', go)
    expect(go).toHaveBeenLastCalledWith('/sessoes?busca=Loja')
  })
  it('o projeto tem o nome do repositório, uma vez só, e o card entra no quadro dele mesmo com outro nome na máquina', async () => {
    queryClient.setQueryData(keys.inventory('casa'), inventory({ projects: [{ id: 'copia', name: 'antigo', repos: ['dono/loja'] }, { id: 'p-otg', name: 'dev/ctrlb', repos: ['dono/ctrlb'] }, { id: 'p-dois', name: 'loja', repos: ['dono/loja'] }] }))
    queryClient.setQueryData<Board>(keys.board, { cards: [], projects: [{ id: 'k1', name: 'dev/ctrlb', repo: 'dono/ctrlb', host: 'outra' }], controls: { paused: false } } as unknown as Board)
    const request = answer({ action: 'card_create', project: 'ctrlb', text: 'Exportar conversa' })
    const create = vi.spyOn(kanbanApi, 'kanban').mockResolvedValue({ card: card({ id: 'c-novo' }) })
    const proposal = await interpret('x', go)
    expect(request.mock.lastCall![2]).toMatchObject({ names: { projects: ['ctrlb', 'loja'] } })
    expect(proposal!.facts[0]).toEqual(['Projeto', 'ctrlb'])
    await proposal!.run()
    expect(create).toHaveBeenCalledWith('cards', expect.objectContaining({ project: 'k1' }))
    answer({ action: 'start', project: 'loja', agent: 'claude', text: 'oi' })
    expect((await interpret('x', go))!.facts[0]).toEqual(['Projeto', 'loja'])
  })
  it('pedir um projeto numa máquina que não o tem abre a nova conversa nela, para baixar antes de começar', async () => {
    access.set(current => ({ ...current, devices: ['casa', 'vps'].map(id => ({ id, name: id, prefix: '/pc/' + id, token: 't' })) }))
    queryClient.setQueryData(keys.inventory('casa'), inventory({ projects: [{ id: 'p-otg', name: 'Project OTG', repos: ['dono/project-otg'] }] }))
    queryClient.setQueryData(keys.inventory('vps'), inventory({ machine: { id: 'vps', name: 'VPS' }, projects: [{ id: 'site', name: 'site', repos: ['dono/site'] }] }))
    const open = vi.spyOn(newSessions, 'newSession').mockImplementation(() => {})
    answer({ action: 'start', machine: 'vps', project: 'project-otg', agent: 'claude', text: 'corrigir o menu' })
    expect(await interpret('x', go)).toBeNull()
    expect(open).toHaveBeenLastCalledWith({ pc: 'casa', project: 'p-otg', on: 'vps', agent: 'claude', text: 'corrigir o menu' })
  })
  it('programar e mover um card usam o Kanban do OTG, com proposta e confirmação, e dizem por que não dá', async () => {
    const todo = card({ id: 'c3', number: 3, title: 'Exportar conversa', column: 'todo', stage: 'idle', version: 4, project: { id: 'k1', name: 'Project OTG' } })
    const idea = card({ id: 'c4', number: 4, title: 'Tema claro', column: 'ideas', project: { id: 'k1', name: 'Project OTG' } })
    queryClient.setQueryData<Board>(keys.board, { cards: [todo, idea], projects: [{ id: 'k1', name: 'Project OTG', host: 'casa', enabled: true }], controls: { paused: false } } as unknown as Board)
    const call = vi.spyOn(kanbanApi, 'kanban').mockResolvedValue({ card: todo })
    const request = answer({ action: 'card_start', session: 'exportar' })
    const start = await interpret('programar o card exportar conversa', go)
    expect(start).toMatchObject({ title: 'Programar um card', confirm: 'Programar agora', facts: [['Card', '#3 Exportar conversa'], ['Projeto', 'Project OTG'], ['Coluna', 'A fazer']] })
    expect(call).not.toHaveBeenCalled()
    await start!.run()
    expect(call).toHaveBeenCalledWith('cards/c3/action', { action: 'start' })
    expect(go).toHaveBeenLastCalledWith('/kanban/c3')
    answer({ action: 'card_move', session: '#3', text: 'ideias' })
    const move = await interpret('mover o card 3 para ideias', go)
    expect(move).toMatchObject({ title: 'Mover um card', confirm: 'Mover card', facts: [['Card', '#3 Exportar conversa'], ['Projeto', 'Project OTG'], ['De', 'A fazer'], ['Para', 'Ideias']] })
    await move!.run()
    expect(call).toHaveBeenLastCalledWith('cards/c3/move', { column: 'ideas', version: 4 })
    answer({ action: 'card_start', session: '#4' })
    await expect(interpret('programar o card 4', go)).rejects.toThrow('#4 Tema claro não pode começar agora: está em Ideias. Mova para A fazer primeiro.')
    answer({ action: 'card_move', session: '#4', text: 'concluído' })
    await expect(interpret('mover o card 4 para concluído', go)).rejects.toThrow('Concluído só recebe cards pela automação.')
    // Nada foi ao GitHub: só a máquina que interpretou foi chamado, e só para interpretar.
    expect(request.mock.calls.every(([, path]) => path === 'command')).toBe(true)
  })
})
