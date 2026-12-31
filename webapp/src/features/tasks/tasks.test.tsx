import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import * as run from '@/features/ops/run'
import { remember } from '@/features/ops/started'
import * as sessions from '@/features/sessions/NewSession'
import { Dialogs } from '@/features/shell/feedback'
import { sheetIn } from '@/features/shell/sheets'
import type { TaskDetail } from '@/lib/contract'
import { returned } from '@/lib/native'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { plain } from './Output'
import { RunningTasks } from './TaskList'
import TaskSheet from './TaskSheet'

const task = (change: Partial<TaskDetail> = {}): TaskDetail => ({ id: 't-1', op: 'tool.install', machine: 'vps', owner: null, title: { text: 'Instalar {{name}}', params: { name: 'Codex' } }, state: 'running', steps: [{ what: { text: 'Baixar' }, state: 'done' }, { what: { text: 'Conferir' }, state: 'running' }], startedAt: Date.now() - 40_000, output: '> Baixar\n', ...change })
let answer: TaskDetail
const posted: unknown[] = []
beforeEach(() => {
  answer = task(); posted.length = 0; sessionStorage.clear(); enter(pc('casa'), pc('vps')); online()
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (init?.body) { posted.push(JSON.parse(String(init.body))); return Promise.resolve(json(answer)) }
    return Promise.resolve(url.startsWith('/pc/vps/v1/tasks/t-1') ? json(answer) : json({ error: 'Tarefa não encontrada.' }, 404))
  }))
})
afterEach(() => { vi.useRealTimers(); leave(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const machines = [machine({ id: 'casa', name: 'Casa' }), machine({ id: 'vps', name: 'vps-dev', address: '203.0.113.10' })]
const open = (list = machines, item = 't-1') => mount(<><TaskSheet pc="" item={item} onClose={() => {}} /><Dialogs /></>, '/', queries => { listMachines(queries, list); for (const item of list) queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3 } as never, item)) })

it('acha a máquina da tarefa e mostra de onde ela é, os passos, o tempo e a saída', async () => {
  open()
  expect(await screen.findByRole('heading', { name: 'Instalar Codex' })).toBeTruthy()
  expect(screen.getByText('vps-dev')).toBeTruthy()
  const steps = within(screen.getByRole('list')).getAllByRole('listitem')
  expect(within(steps[0]!).getByRole('img', { name: 'Feito' })).toBeTruthy()
  expect(within(steps[1]!).getByRole('img', { name: 'Em andamento' })).toBeTruthy()
  expect(screen.getByLabelText('Saída').textContent).toContain('> Baixar')
  expect(screen.getByText('Pode fechar: ela continua na máquina e avisa quando terminar.')).toBeTruthy()
})
it('o endereço que diz a máquina pergunta só a ela; o de antes, só com o id, ainda acha a tarefa', async () => {
  const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.includes('/tasks/t-1'))
  const first = open(machines, 'vps/t-1')
  expect(await screen.findByRole('heading', { name: 'Instalar Codex' })).toBeTruthy()
  expect(asked().every(url => url.startsWith('/pc/vps/'))).toBe(true)
  first.unmount(); vi.mocked(fetch).mockClear()
  open()
  expect(await screen.findByRole('heading', { name: 'Instalar Codex' })).toBeTruthy()
  expect(asked().some(url => url.startsWith('/pc/casa/'))).toBe(true)
})
it('parar uma tarefa pergunta antes: qual, em que máquina e o que fica feito; o primeiro toque não para nada', async () => {
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Parar a tarefa' }))
  const ask = await screen.findByRole('dialog', { name: 'Parar "Instalar Codex"?' })
  await waitFor(() => expect(document.activeElement).toBe(within(ask).getByRole('button', { name: 'Cancelar' })))
  expect(within(ask).getByText('vps-dev')).toBeTruthy()
  expect(within(ask).getByText('Para no meio: Conferir')).toBeTruthy()
  expect(within(ask).getByText('Já feito, e continua na máquina: Baixar')).toBeTruthy()
  await userEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }))
  expect(posted).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Parar a tarefa' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Parar "Instalar Codex"?' })).getByRole('button', { name: 'Parar a tarefa' }))
  await waitFor(() => expect(posted).toEqual([{ action: 'cancel' }]))
})
it('o fim que o evento não contou (o OTG reiniciou no meio) aparece mesmo assim, no painel e na lista da máquina', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const usual = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation((url, init) => (url as string).startsWith('/pc/vps/v1/tasks') && !(url as string).includes('t-1') ? Promise.resolve(json({ items: [answer] })) : usual(url, init))
  const first = open()
  expect(await screen.findByText('Em andamento', { selector: 'p *' })).toBeTruthy()
  answer = task({ state: 'done', endedAt: Date.now(), output: '> Baixar\npronto\n' })
  await act(() => vi.advanceTimersByTimeAsync(11_000))
  expect(await screen.findByText('Pronta')).toBeTruthy()
  first.unmount()
  answer = task()
  mount(<RunningTasks pc="vps" />, '/', cache => { listMachines(cache, machines); for (const item of machines) cache.setQueryData(keys.inventory(item.id), inventory({ protocol: 3 } as never, item)) })
  expect(await screen.findByRole('link')).toBeTruthy()
  answer = task({ state: 'done' })
  await act(() => vi.advanceTimersByTimeAsync(16_000))
  await waitFor(() => expect(screen.queryByRole('link')).toBeNull())
})
it('o evento que chegou antes de abrir não esconde a saída: ela é lida de qualquer jeito', async () => {
  mount(<TaskSheet pc="" item="t-1" onClose={() => {}} />, '/', queries => { listMachines(queries, machines); for (const item of machines) queries.setQueryData(keys.inventory(item.id), inventory({ protocol: 3 } as never, item)); queries.setQueryData(keys.task('vps', 't-1'), task({ output: '' })) })
  await waitFor(() => expect(screen.getByLabelText('Saída').textContent).toContain('> Baixar'))
})
it('com a contagem na tela não diz que dá para fechar: fechar desfaz a mudança', async () => {
  answer = task({ op: 'firewall.enable', state: 'waiting', asks: { kind: 'keep', until: Date.now() + 50_000 } })
  open()
  expect(await screen.findByText('Se ninguém responder, ou se você fechar a tela, a mudança é desfeita.')).toBeTruthy()
  expect(screen.queryByText(/^Pode fechar/)).toBeNull()
  // Desfazer já está na pergunta: outro botão para o mesmo confundiria.
  expect(screen.queryByRole('button', { name: 'Parar a tarefa' })).toBeNull()
})
it('a pergunta que já passou sai da tela, mesmo que o evento do fim não a tenha tirado do cache', async () => {
  answer = task({ op: 'firewall.enable', state: 'failed', endedAt: Date.now(), error: { text: 'Ninguém confirmou em 60 s. A máquina voltou como estava.' }, asks: { kind: 'keep', until: Date.now() - 1000 } })
  open()
  expect((await screen.findByRole('alert')).textContent).toBe('Ninguém confirmou em 60 s. A máquina voltou como estava.')
  expect(screen.queryByRole('timer')).toBeNull()
})
it('entrar em um agente: código para copiar e endereço para abrir', async () => {
  answer = task({ state: 'waiting', asks: { kind: 'link', url: 'https://exemplo.com/entrar', code: 'ABCD-1234' } })
  open()
  const box = await screen.findByRole('region', { name: 'Falta você entrar' })
  expect(within(box).getByRole('button', { name: 'Copiar ABCD-1234' })).toBeTruthy()
  expect(within(box).getByRole('link', { name: 'Abrir link' }).getAttribute('href')).toBe('https://exemplo.com/entrar')
})
it('entrar no Claude ou no Antigravity: o link é um botão, e o campo diz o que colar', async () => {
  const label = { text: 'Abra {{url}} em qualquer aparelho, entre na conta e cole aqui o código que aparecer.', params: { url: 'https://exemplo.com/entrar?code=true' } }
  answer = task({ state: 'waiting', asks: { kind: 'input', label } })
  open()
  const box = within(await screen.findByRole('region', { name: 'Falta você entrar' }))
  expect(box.getByRole('link', { name: 'Abrir link' })).toHaveAttribute('href', 'https://exemplo.com/entrar?code=true')
  expect(screen.queryByText(/exemplo\.com/)).toBeNull()
  await userEvent.type(box.getByLabelText(/Copie e cole aqui/), ' abc#123 ')
  await userEvent.click(box.getByRole('button', { name: 'Enviar' }))
  await waitFor(() => expect(posted).toEqual([{ action: 'answer', text: 'abc#123' }]))
})
const BACK = 'http://127.0.0.1:1455/auth/callback', codex = { text: 'Abra {{url}}, entre na conta e cole aqui o endereço da página que não abriu no fim.', params: { url: 'https://exemplo.com/oauth?redirect_uri=' + encodeURIComponent(BACK) + '&state=e1' } }
it('entrar no Codex pelo app: a volta do site responde sozinha, e só a desta tentativa', async () => {
  window.OtgNative = { signIn: vi.fn() } as unknown as Window['OtgNative']
  onTestFinished(() => { delete window.OtgNative })
  answer = task({ state: 'waiting', asks: { kind: 'input', label: codex } })
  // Chegou antes de a tela abrir: fica guardada até ela abrir.
  returned(BACK + '?code=c1&state=e1')
  open()
  const box = within(await screen.findByRole('region', { name: 'Falta você entrar' }))
  expect(box.getByText('No fim você volta para cá e a conta entra sozinha.')).toBeVisible()
  expect(box.getByLabelText('Endereço da página que não abriu')).not.toBeVisible()
  await waitFor(() => expect(posted).toEqual([{ action: 'answer', text: BACK + '?code=c1&state=e1' }]))
  act(() => returned(BACK + '?code=c2&state=outra'))
  act(() => returned(BACK + '?code=c3&state=e1'))
  await waitFor(() => expect(posted.slice(1)).toEqual([{ action: 'answer', text: BACK + '?code=c3&state=e1' }]))
})
it('entrar no Codex pelo computador: diz que a página não abre e recebe o endereço dela', async () => {
  answer = task({ state: 'waiting', asks: { kind: 'input', label: codex } })
  open()
  const box = within(await screen.findByRole('region', { name: 'Falta você entrar' }))
  expect(box.getByText(/uma página que não abre\. É assim mesmo/)).toBeVisible()
  await userEvent.click(box.getByLabelText('Endereço da página que não abriu'))
  await userEvent.paste(BACK + '?code=c1&state=e1')
  await userEvent.click(box.getByRole('button', { name: 'Enviar' }))
  await waitFor(() => expect(posted).toEqual([{ action: 'answer', text: BACK + '?code=c1&state=e1' }]))
})
it('endereço que não é http não vira botão', async () => {
  answer = task({ state: 'waiting', asks: { kind: 'link', url: 'javascript:alert(1)' } })
  open()
  expect(await screen.findByText('A máquina mandou um endereço que não dá para abrir com segurança.')).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
})
it('responde o que o programa pergunta', async () => {
  answer = task({ state: 'waiting', asks: { kind: 'input', label: { text: 'Código' } } })
  open()
  await userEvent.type(await screen.findByLabelText('Código'), '  4711 ')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  await waitFor(() => expect(posted).toEqual([{ action: 'answer', text: '4711' }]))
})
it('falhou: diz o motivo, repete com os mesmos parâmetros e leva a saída a uma IA daquela máquina', async () => {
  answer = task({ state: 'failed', endedAt: Date.now(), output: '> Baixar\nerro: sem espaço no disco\n' })
  remember('t-1', { pc: 'vps', op: 'tool.install', params: { tool: 'codex' } })
  const again = vi.spyOn(run, 'runOp').mockResolvedValue(undefined), ask = vi.spyOn(sessions, 'newSession').mockImplementation(() => {})
  open()
  expect((await screen.findByRole('alert')).textContent).toBe('erro: sem espaço no disco')
  await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
  expect(again).toHaveBeenCalledWith({ id: 'vps' }, 'tool.install', { tool: 'codex' })
  await userEvent.click(screen.getByRole('button', { name: 'Pedir a uma IA' }))
  expect(ask.mock.calls[0]?.[0]).toMatchObject({ pc: 'vps', general: true })
  expect(ask.mock.calls[0]?.[0]?.text).toContain('sem espaço no disco')
})
it('começada em outro aparelho não oferece repetir: aqui não se sabe o que foi pedido', async () => {
  answer = task({ state: 'failed', endedAt: Date.now() })
  open()
  await screen.findByRole('heading', { name: 'Instalar Codex' })
  expect(screen.queryByRole('button', { name: 'Tentar de novo' })).toBeNull()
})
it('sem conversa geral naquela máquina, não oferece pedir a uma IA', async () => {
  answer = task({ state: 'failed', endedAt: Date.now() })
  open([machines[0]!, { ...machines[1]!, can: machines[1]!.can.filter(item => item !== 'sessions.general') }])
  await screen.findByRole('heading', { name: 'Instalar Codex' })
  expect(screen.queryByRole('button', { name: 'Pedir a uma IA' })).toBeNull()
})
it('nenhuma máquina conhece a tarefa: diz isso e deixa tentar de novo', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ error: 'Tarefa não encontrada.' }, 404))))
  open()
  expect(await screen.findByText('Tarefa não encontrada.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeTruthy()
})
it('o que está em andamento na máquina vira uma linha que abre a tarefa; terminada, sai', () => {
  const { queries } = mount(<RunningTasks pc="vps" />, '/?x=1', cache => { listMachines(cache, machines); cache.setQueryData(keys.tasks('vps'), { items: [task(), task({ id: 't-2', state: 'done' }), task({ id: 't-3', state: 'waiting', title: { text: 'Conectar' } })] }) })
  const links = screen.getAllByRole('link')
  expect(links).toHaveLength(2)
  expect(sheetIn(links[0]!.getAttribute('href')!.split('?')[1]!)).toMatchObject({ kind: 'tarefa', item: 'vps/t-1' })
  expect(links[1]!.textContent).toContain('Espera você')
  expect(queries).toBeTruthy()
})
it('a saída perde as cores e os movimentos de cursor do terminal', () => {
  expect(plain('\x1b[32mpronto\x1b[0m\r\n\x1b]0;título\x07fim')).toBe('pronto\nfim')
})
