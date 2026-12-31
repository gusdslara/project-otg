import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as auth from '@/features/auth/access'
import * as api from '@/lib/api'
import { setLanguage } from '@/lib/i18n'
import { createStore } from '@/lib/store'
import type { Board, Inventory, Session, SessionDetail } from '@/lib/types'
import { GONE, keys, type PcStatus } from '@/live/live'
import { card, detail, session } from '@/test/helpers'
import { listMachines, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import { ChatView } from './ChatView'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
beforeEach(() => {
  // O jsdom não mede nada: basta existir.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  auth.access.set(current => ({ ...current, devices: [device] }))
  vi.spyOn(auth, 'liveFor').mockReturnValue({ device, skew: 0, status: createStore<PcStatus>({ link: 'live', lastSync: 1 }) } as never)
})
afterEach(() => { vi.unstubAllGlobals(); auth.access.set(current => ({ ...current, devices: [] })) })

function open(change: Partial<SessionDetail>, agents?: unknown) {
  const data = detail(change)
  const request = vi.spyOn(api, 'request').mockResolvedValue({} as never)
  mount(<ChatView pc="casa" id="s1" several={false} onClose={() => {}} onReplaced={() => {}} />, '/s/casa/s1', queries => {
    queries.setQueryData<Inventory>(keys.inventory('casa'), { machine: { id: 'casa', name: 'Desktop de casa' }, agents, projects: [{ id: 'p1', name: 'Loja' }], pending: [], sessions: [data.session] })
    queries.setQueryData<Board>(keys.board, { cards: [card({ id: 'c7', number: 7, title: 'Fila editável', origin: 'session', column: 'coding', session: { host: 'casa', id: 's1' } })], projects: [], controls: { paused: false } })
    queries.setQueryData(keys.session('casa', 's1'), data)
  })
  return { request }
}

it('a conversa traz o que o dono e a IA escreveram e o texto que ainda está chegando', () => {
  open({ messages: [{ sequence: 1, role: 'user', text: 'Corrija a fila', at: 1 }, { sequence: 2, role: 'assistant', text: 'Achei o limite errado.', at: 2 }], draft: 'Agora vou rodar os tes' })
  const log = screen.getByRole('log', { name: 'Conversa' })
  for (const text of ['Corrija a fila', 'Achei o limite errado.', 'Agora vou rodar os tes']) expect(within(log).getByText(text)).toBeVisible()
})
const AGENTS = [{ id: 'claude', name: 'Claude Code', available: true, efforts: ['low', 'high'], models: [{ id: 'default', label: 'Padrão' }, { id: 'opus', label: 'Opus 5.6', resolved: 'claude-opus-5-6', efforts: ['low', 'high'] }, { id: 'sonnet', label: 'Sonnet 5.6', resolved: 'claude-sonnet-5-6', efforts: ['low', 'high'] }] }]
const FAILED: Partial<SessionDetail> = { running: false, session: session({ status: 'pronta', situation: 'blocked', finished: 2000, model: 'sonnet', effort: 'low', used: { model: 'claude-opus-5-6', label: null, effort: 'high', at: 1000 } }) }
const send = async (text: string) => { await userEvent.type(screen.getByRole('textbox', { name: 'Mensagem' }), text); await userEvent.click(screen.getByRole('button', { name: 'Enviar' })) }
it('troca que falhou antes de responder: a tela diz com qual a próxima vai, e é com esse que ela vai', async () => {
  const { request } = open(FAILED, AGENTS)
  expect(screen.getByText('Você pediu Sonnet 5.6, mas a última resposta usou Opus 5.6. A próxima vai com Opus 5.6.')).toBeVisible()
  await send('Siga')
  expect(request).toHaveBeenLastCalledWith(device, 'message', { session: 's1', text: 'Siga', model: 'claude-opus-5-6', effort: 'high' })
})
it('escolher de novo o modelo mostrado, depois de uma troca que falhou, manda esse modelo', async () => {
  const { request } = open(FAILED, AGENTS)
  await userEvent.click(screen.getByRole('button', { name: /^Modelo: Opus 5\.6, esforço High/ }))
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /^Sonnet 5\.6/ }))
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /^Opus 5\.6/ }))
  await userEvent.keyboard('{Escape}')
  await send('De novo')
  expect(request).toHaveBeenLastCalledWith(device, 'message', { session: 's1', text: 'De novo', model: 'claude-opus-5-6', effort: 'high' })
})
it('a fila diz o modelo da mensagem que não vai com o de agora', () => {
  open({ running: true, session: session({ model: 'opus', effort: 'high' }), queue: [{ id: 'a', text: 'Primeira', run: { model: 'opus', effort: 'high' } }, { id: 'b', text: 'Segunda', run: { model: 'sonnet', effort: 'low' } }] }, AGENTS)
  const items = within(screen.getByRole('region', { name: 'Fila de mensagens' })).getAllByRole('listitem')
  expect(items.map(item => item.textContent)).toEqual(['PrimeiraEnviar agora', 'SegundaSonnet 5.6 · LowEnviar agora'])
  expect(screen.getByRole('button', { name: /^Modelo: Sonnet 5\.6, esforço Low/ })).toBeVisible()
})
it('as ações da IA aparecem na conversa, entre as mensagens, e abrem com a saída', async () => {
  open({ messages: [{ sequence: 1, role: 'user', text: 'Rode os testes', at: 1 }, { sequence: 2, role: 'tool', text: 'bun test', at: 2, tool: { id: 't2', name: 'Bash', kind: 'command', title: 'bun test', state: 'done', input: { command: 'bun test' }, output: '12 passaram' } }, { sequence: 3, role: 'assistant', text: 'Passou tudo.', at: 3 }] })
  const log = within(screen.getByRole('log', { name: 'Conversa' }))
  for (const text of ['Rode os testes', 'Passou tudo.']) expect(log.getByText(text)).toBeVisible()
  await userEvent.click(log.getByRole('button', { name: /bun test/ }))
  expect(log.getByText('12 passaram')).toBeVisible()
})
it('conversa interrompida: o aviso diz o motivo e Continuar manda a IA seguir de onde parou', async () => {
  const { request } = open({ running: false, session: session({ status: 'interrompida', situation: 'interrupted', stoppedBy: 'user' }), messages: [{ sequence: 1, role: 'user', text: 'Corrija a fila', at: 1 }] })
  expect(screen.getByRole('region', { name: 'Interrompida' })).toHaveTextContent('Você interrompeu a IA.')
  await userEvent.click(screen.getByRole('button', { name: 'Continuar' }))
  expect(request).toHaveBeenCalledWith(device, 'message', { session: 's1', text: 'Continue de onde parou.' })
})
it('a IA que terminou não falhou: a conversa oferece concluir e, com algo em aberto, terminar o que falta', async () => {
  const ended = (check: Session['check']): Partial<SessionDetail> => ({ running: false, session: session({ status: 'pronta', situation: 'done', check }) })
  const names = () => within(screen.getByRole('region', { name: /Falta terminar|Depende de você|Confira antes de concluir/ })).getAllByRole('button').map(item => item.textContent)
  const { request } = open(ended({ state: 'pending', items: ['Falta o push.'], at: 1 }))
  expect(names()).toEqual(['Terminar o que falta', 'Concluir'])
  await userEvent.click(screen.getByRole('button', { name: 'Terminar o que falta' }))
  expect(request).toHaveBeenCalledWith(device, 'message', { session: 's1', text: expect.stringContaining('Falta o push.') })
  for (const check of [{ state: 'pending', items: ['Falta a senha.'], at: 1, owner: true }, { state: 'unsure', items: [], at: 1 }] as const) {
    cleanup()
    open(ended({ ...check, items: [...check.items] }))
    expect(names()).toEqual(['Concluir'])
  }
})
it('o andamento da conversa traz o progresso com a tarefa atual, os testes e o card', () => {
  open({ session: session({ situation: 'working', progress: { percent: 50, done: 2, total: 4, label: 'Conferindo a fila' }, cardRef: { id: 'c7', number: 7, title: 'Fila editável' },
    tests: { state: 'failed', total: 12, passed: 11, failed: 1, skipped: 0, failures: ['fila > ordem'], summary: '1 de 12 falhou', command: 'bun test', startedAt: null, at: 1, durationMs: 900, source: 'agent' } }) })
  const region = screen.getByRole('region', { name: 'Andamento' })
  expect(within(region).getByRole('progressbar', { name: 'Progresso da conversa' })).toHaveAttribute('aria-valuenow', '50')
  expect(region).toHaveTextContent('Conferindo a fila')
  expect(region).toHaveTextContent('1 de 12 falhou')
  expect(within(region).getAllByRole('link', { name: 'Abrir o card 7: Fila editável' })[0]).toHaveAttribute('href', '/kanban/c7')
})
it('com a máquina parada pelo provedor, a conversa oferece ligar em vez de dizer que ficou sem conexão', async () => {
  vi.mocked(auth.liveFor).mockReturnValue({ device, skew: 0, status: createStore<PcStatus>({ link: 'offline', lastSync: 1, error: GONE }) } as never)
  const data = detail({ running: false, session: session({ status: 'pronta' }) }), view = <ChatView pc="casa" id="s1" several={false} onClose={() => {}} onReplaced={() => {}} />
  const open = mount(view, '/s/casa/s1', queries => { listMachines(queries, [stopped()]); queries.setQueryData(keys.session('casa', 's1'), data) })
  expect(screen.getByRole('button', { name: 'Ligar a máquina' })).toBeVisible()
  // O campo continua valendo, e o botão diz o que vai acontecer.
  await userEvent.type(screen.getByRole('textbox', { name: 'Mensagem' }), 'Confira a fila')
  expect(screen.getByRole('button', { name: 'Ligar e começar' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Enviar mensagem' })).toBeNull()
  expect(screen.queryByText(/está sem conexão|Máquina sem conexão/)).toBeNull()
  open.unmount()
  // Quem chega com ela já parada não tem nem a conversa no cache.
  vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError('Esta máquina está fora do ar.', 503))
  mount(view, '/s/casa/s1', queries => listMachines(queries, [stopped()]))
  expect(await screen.findByText('A conversa abre quando a máquina ligar')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Ligar a máquina' })).toBeVisible()
  expect(screen.queryByText('Esta máquina está fora do ar.')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Tentar de novo' })).toBeNull()
})
it('em inglês, a conversa que não abre diz o motivo do servidor traduzido', async () => {
  const no = 'Não foi possível ler esta conversa na máquina.'
  await setLanguage('en', false)
  try {
    vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError(no, 500, { error: no }))
    const { liveFor } = auth
    vi.mocked(liveFor).mockReturnValue({ device, skew: 0, status: createStore<PcStatus>({ link: 'live', lastSync: 1 }), fetchSession: () => Promise.reject(new api.ApiError(no, 500, { error: no })) } as never)
    mount(<ChatView pc="casa" id="s1" several={false} onClose={() => {}} onReplaced={() => {}} />, '/s/casa/s1')
    expect(await screen.findByText('Could not open the conversation')).toBeVisible()
    expect(screen.queryByText(no)).toBeNull()
    expect(screen.getByText("Couldn't read this conversation on the machine.")).toBeVisible()
  } finally { await setLanguage('pt-BR', false) }
})
