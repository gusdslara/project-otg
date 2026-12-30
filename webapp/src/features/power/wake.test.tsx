import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatView } from '@/features/chat/ChatView'
import { StartComposer } from '@/features/sessions/StartComposer'
import { Toasts } from '@/features/shell/feedback'
import { forgetUploads, UploadList } from '@/features/uploads/uploads'
import * as api from '@/lib/api'
import { ROLES } from '@/lib/contract'
import { drafts } from '@/lib/store'
import type { MachineView } from '@/live/machines'
import { enter, leave, pc, touchScreen } from '@/test/app'
import { listMachines, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import type { LastSeen, PowerView, WakeJob } from '../../../../shared/power'
import { HOUR } from './data'
import { Astray, JobCard, WakePanel } from './Jobs'
import { Portrait } from './Portrait'
import { askWake, isLost, waysOf } from './wake'

const TEXT = 'Confira a fila'
const power = stopped().power!
const refusing = (reason: string | null): PowerView => ({ ...power, can: { ...power.can, start: { ready: false, reason } } })
const view = (change: Partial<MachineView> = {}): MachineView => ({ ...stopped(), outdated: false, ...change })
const job = (change: Partial<WakeJob> = {}): WakeJob => ({ id: 'j1', at: Date.now(), expiresAt: Date.now() + HOUR / 2, by: { id: 'u1', name: 'Ana' }, kind: 'message', title: TEXT, state: 'starting', call: { route: 'POST message', body: { session: 's1', text: TEXT }, id: 'c1' }, ...change })
const last: LastSeen = { at: Date.now() - HOUR, role: 'dev', projects: [{ id: 'p1', name: 'Loja' }], agents: [{ id: 'claude', name: 'Claude Code', available: true, models: [{ id: 'default', label: 'Padrão' }], efforts: [] }], sites: ['https://app.exemplo.com'],
  sessions: [{ id: 's1', title: 'Fila editável', project: 'p1', agent: 'claude', state: 'working', updatedAt: 1 }, { id: 's2', title: 'Relatório', project: null, agent: 'claude', state: 'done', updatedAt: 1 }],
  units: [{ id: 'u1', kind: 'service', name: 'app', project: 'p1', state: 'running', urls: ['https://app.exemplo.com'] }, { id: 'u2', kind: 'service', name: 'robô', project: null, state: 'failed', urls: [] }, { id: 'u3', kind: 'service', name: 'antigo', project: null, state: 'stopped', urls: [] }] }
let sent: { path: string; body: unknown; method?: string }[], jobs: WakeJob[], astray: WakeJob[], fail: Error | undefined
beforeEach(() => {
  sent = []; jobs = []; astray = []; fail = undefined; touchScreen(); enter(pc()); localStorage.clear()
  vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError('Esta máquina está fora do ar.', 503, { offline: true }))
  vi.spyOn(api, 'rootRequest').mockImplementation(((_device: unknown, path: string, body?: { call?: WakeJob['call']; start?: boolean; ask?: boolean }, options?: { method?: string }) => {
    if (body || options?.method === 'DELETE') sent.push({ path, body, method: options?.method })
    if (path === 'machines') return Promise.resolve({ items: [stopped()] })
    if (path === 'wake') return Promise.resolve({ items: astray })
    if (path.endsWith('/last')) return Promise.resolve(last)
    if (!path.endsWith('/wake')) return Promise.resolve({ ok: true })
    if (!body) return Promise.resolve({ items: jobs })
    if (fail) return Promise.reject(fail)
    const made = job({ id: 'j-' + (body.call?.id ?? 'x'), call: body.call, state: body.start ? 'starting' : 'waiting', kind: !body.call ? 'start' : body.call.route === 'POST start' ? 'session' : 'message' })
    jobs = [made]
    return Promise.resolve({ job: made })
  }) as never)
})
afterEach(() => { leave(); forgetUploads(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const listed = (items = [stopped()]) => (queries: Parameters<typeof listMachines>[0]) => { listMachines(queries, items); queries.setQueryData(['cloud', 'last', 'casa'], last) }

it('cada pessoa e cada máquina com o seu caminho: ligar, pedir, esperar ou nada', () => {
  expect(waysOf(view())).toEqual(['start'])
  // Sem machines.power o servidor não dá motivo: quem administra é que liga.
  expect(waysOf(view({ power: refusing(null) }))).toEqual(['ask'])
  // Há um motivo para ninguém ligar agora, ou nem há provedor: o pedido pode esperar, por escolha.
  expect(waysOf(view({ power: refusing('O provedor recusou a chave.') }))).toEqual(['later'])
  expect(waysOf(view({ power: { ...refusing('Sem provedor.'), state: 'unknown', provider: undefined } }))).toEqual(['later'])
  // Ainda parando: ela termina de parar e liga.
  expect(waysOf(view({ power: { ...refusing('Outra ação em curso.'), state: 'stopping', flow: { action: 'stop', step: 'machine', since: 1 } } }))).toEqual(['start'])
  expect(waysOf(view({ state: 'online', power: { ...power, state: 'running' } }))).toEqual([])
  expect(waysOf(view({ can: ROLES.qa.can.slice() }))).toEqual([])
  expect(waysOf(view({ power: { ...power, state: 'deleted' } }))).toEqual([])
  expect(waysOf(view({ power: undefined }))).toEqual([])
  expect(waysOf(view({ role: 'phone' }))).toEqual([])
  // OTG 0.3.1: nada que ficasse guardado chegaria.
  expect(waysOf(view({ power: { ...power, old: true } }))).toEqual([])
})
it('o pedido tentado de novo sem resposta leva o mesmo id, e depois de entregue um igual é outro', async () => {
  const send = vi.fn().mockRejectedValueOnce(new api.ApiError('Sem resposta.', 0)).mockResolvedValue({ job: job() }), call = { route: 'POST start' as const, body: { project: 'p1', text: TEXT } }
  await expect(askWake(send, 'casa', 'start', call)).rejects.toThrow('Sem resposta.')
  await askWake(send, 'casa', 'start', call); await askWake(send, 'casa', 'start', call)
  const ids = send.mock.calls.map(([, body]) => (body as { call: { id: string } }).call.id)
  expect(ids[1]).toBe(ids[0]); expect(ids[2]).not.toBe(ids[0])
  await askWake(send, 'casa', 'later', call)
  expect(send.mock.calls.at(-1)![1]).toMatchObject({ start: false, untilMs: 12 * HOUR })
  expect(send.mock.calls.at(-1)![1]).not.toHaveProperty('ask')
  // Recusado na hora, o motivo aparece no campo.
  send.mockResolvedValue({ job: job({ id: 'j-recusado', state: 'failed', why: { text: 'Modelo inválido.' } }) })
  await expect(askWake(send, 'casa', 'start', call)).rejects.toThrow('Modelo inválido.')
})

it('pedido para uma máquina que saiu do acesso: a pessoa lê o motivo, copia o próprio texto e apaga', async () => {
  astray = [job({ id: 'j-fora', state: 'failed', why: { text: 'Seu acesso a esta máquina mudou antes de ela voltar.' } })]
  mount(<><Astray /><Toasts /></>, '/maquinas', listed([]))
  const region = await screen.findByRole('region', { name: 'Pedidos que não chegaram' })
  expect(region).toHaveTextContent('Um pedido seu não foi entregue')
  expect(region).toHaveTextContent('Seu acesso a esta máquina mudou antes de ela voltar.')
  const user = userEvent.setup()
  await user.click(within(region).getByRole('button', { name: 'Copiar o texto' }))
  expect(await navigator.clipboard.readText()).toBe(TEXT)
  astray = []
  await user.click(within(region).getByRole('button', { name: 'Apagar este pedido' }))
  expect(sent).toMatchObject([{ path: 'wake/j-fora', method: 'DELETE' }])
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Pedidos que não chegaram' })).toBeNull())
})

const chat = () => <><ChatView pc="casa" id="s1" several={false} onClose={() => {}} onReplaced={() => {}} /><Toasts /></>
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mensagem' })
it('na conversa de uma máquina parada: ligar e começar, as etapas, e cancelar devolve o texto', async () => {
  const { queries } = mount(chat(), '/s/casa/s1', listed())
  expect(await screen.findByRole('heading', { name: 'Fila editável' })).toBeVisible()
  await userEvent.type(box(), TEXT)
  await userEvent.click(screen.getByRole('button', { name: 'Ligar e começar' }))
  expect(sent).toMatchObject([{ path: 'machines/casa/wake', body: { start: true, call: { route: 'POST message', body: { session: 's1', text: TEXT } } } }])
  expect(box()).toHaveValue('')
  expect(await screen.findByText('Ligando a máquina para começar')).toBeVisible()
  expect(screen.getByText('Etapa 1 de 3: Ligar a máquina')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar o pedido' }))
  expect(sent.at(-1)).toMatchObject({ method: 'DELETE', path: expect.stringMatching(/^machines\/casa\/wake\/j-/) as string })
  jobs = [{ ...jobs[0]!, state: 'cancelled' }]
  await act(() => queries.invalidateQueries({ queryKey: ['cloud', 'wake'] }))
  await waitFor(() => expect(box()).toHaveValue(TEXT))
})
it('o pedido que venceu devolve o texto uma vez só, com o motivo; o que talvez tenha chegado não volta sozinho', async () => {
  jobs = [job({ id: 'j-venceu', state: 'expired', why: { text: 'A máquina não voltou em 30 minutos.' } })]
  const first = mount(chat(), '/s/casa/s1', listed())
  await waitFor(() => expect(box()).toHaveValue(TEXT))
  expect(screen.getByText('O pedido não chegou e voltou para o campo. A máquina não voltou em 30 minutos.')).toBeVisible()
  await userEvent.clear(box())
  first.unmount()
  jobs = [jobs[0]!, job({ id: 'j2', state: 'maybe', why: { text: 'A máquina não confirmou.' } })]
  mount(chat(), '/s/casa/s1', listed())
  expect(await screen.findByText('Talvez tenha chegado')).toBeVisible()
  expect(box()).toHaveValue('')
  await userEvent.click(screen.getByRole('button', { name: 'Voltar o texto para o campo' }))
  expect(box()).toHaveValue(TEXT)
  expect(isLost(job({ state: 'maybe' }))).toBe(false)
})
it('guardar para depois é sempre uma escolha: Enter não guarda nada calado', async () => {
  mount(chat(), '/s/casa/s1', listed([stopped({ power: { ...refusing('Sem provedor conectado.'), state: 'unknown', provider: undefined } })]))
  await userEvent.type(await screen.findByRole('textbox', { name: 'Mensagem' }), TEXT + '{Enter}')
  expect(sent).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Enviar quando voltar' }))
  expect(sent).toMatchObject([{ body: { start: false, untilMs: 12 * HOUR } }])
  expect(await screen.findByText('Guardado para quando ela voltar')).toBeVisible()
  expect(screen.getByText(/^Vai sozinho quando ela voltar, até /)).toBeVisible()
})
it('com anexos, primeiro a máquina: eles esperam neste navegador e nada é enviado sem eles', async () => {
  mount(chat(), '/s/casa/s1', listed())
  await userEvent.type(await screen.findByRole('textbox', { name: 'Mensagem' }), TEXT)
  await userEvent.upload(screen.getByLabelText('Escolher arquivos'), new File(['x'], 'medidas.pdf', { type: 'application/pdf' }))
  expect(await screen.findByText(/^Os anexos só sobem com a máquina ligada\./)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Ligar e começar' })).toBeNull()
  expect(api.request).not.toHaveBeenCalledWith(expect.anything(), 'uploads', expect.anything(), expect.anything())
  const buttons = screen.getAllByRole('button', { name: 'Ligar a máquina' })
  await userEvent.click(buttons.at(-1)!)
  expect(sent).toMatchObject([{ path: 'machines/casa/power/start' }])
  expect(box()).toHaveValue(TEXT)
})
it('o anexo em espera sobe sozinho quando a máquina volta', async () => {
  const request = vi.mocked(api.request).mockImplementation(((_device: unknown, path: string) => Promise.resolve(path === 'uploads' ? { id: 'u1', chunkSize: 1024, parts: 1, received: [] } : path.endsWith('/complete') ? { id: 'u1', name: 'a.txt', mime: 'text/plain', size: 1, kind: 'file' } : { received: [0] })) as never)
  const list = new UploadList(); list.hold(true); list.use(pc()); list.add([new File(['x'], 'a.txt', { type: 'text/plain' })])
  expect(list.items.map(({ state }) => state)).toEqual(['waiting'])
  expect(request).not.toHaveBeenCalled()
  list.hold(false)
  await vi.waitFor(() => expect(list.items.map(({ state }) => state)).toEqual(['ready']))
})

it('nova conversa numa máquina parada: os projetos do retrato, e a tela abre a conversa quando ela começa', async () => {
  const onStarted = vi.fn(), { queries } = mount(<StartComposer pc="casa" onStarted={onStarted} />, '/', listed())
  await userEvent.type(await screen.findByRole('textbox', { name: 'O que você quer fazer?' }), TEXT)
  expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Projeto' }).value).toContain('Loja')
  await userEvent.click(screen.getByRole('button', { name: 'Ligar e começar' }))
  expect(sent).toMatchObject([{ path: 'machines/casa/wake', body: { start: true, call: { route: 'POST start', body: { project: 'p1', agent: 'claude', text: TEXT } } } }])
  expect(await screen.findByText('Ligando a máquina para começar')).toBeVisible()
  expect(onStarted).not.toHaveBeenCalled()
  jobs = [{ ...jobs[0]!, state: 'done', session: 'nova', call: undefined }]
  await act(() => queries.invalidateQueries({ queryKey: ['cloud', 'wake'] }))
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('casa', 'nova'))
})
it('recusado, o texto fica no campo com o motivo', async () => {
  fail = new api.ApiError('Você já tem 20 pedidos guardados.', 429)
  mount(<StartComposer pc="casa" onStarted={() => {}} />, '/', listed())
  const field = await screen.findByRole('textbox', { name: 'O que você quer fazer?' })
  await userEvent.type(field, TEXT)
  await userEvent.click(screen.getByRole('button', { name: 'Ligar e começar' }))
  expect(await screen.findByText('Você já tem 20 pedidos guardados.')).toBeVisible()
  expect(field).toHaveValue(TEXT)
})

it('na página da máquina: o que espera por ela, sem repetir o pedido desta pessoa, e quem não liga pede', async () => {
  jobs = [job()]
  const held = [{ text: 'Pedido guardado de {{name}}', params: { name: 'Ana' } }, { text: 'Pedido guardado de {{name}}', params: { name: 'Bia' } }, { text: 'Card na fila' }]
  const item = view({ power: { ...refusing(null), holding: held } })
  mount(<><WakePanel machine={item} /><Toasts /></>, '/', listed())
  expect(await screen.findByText('Ligando a máquina para começar')).toBeVisible()
  // As etapas de ligar já estão na linha do provedor, logo acima.
  expect(screen.queryByText(/^Etapa/)).toBeNull()
  expect(within(screen.getByRole('region', { name: 'Esperando ela ligar' })).getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['Pedido guardado de Bia', 'Card na fila'])
  await userEvent.click(screen.getByRole('button', { name: 'Pedir para ligar' }))
  expect(sent).toMatchObject([{ path: 'machines/casa/wake', body: { start: false, ask: true } }])
  expect(await screen.findByText('Quem administra foi avisado.')).toBeVisible()
})
it('fora da conversa, o texto do pedido perdido vai para o rascunho dela sem apagar o que já havia', async () => {
  drafts.set('otg-draft/casa/s1', 'já escrito')
  mount(<JobCard machine={view()} job={job({ state: 'failed', why: { text: 'A máquina recusou o pedido.' } })} />)
  expect(screen.getByRole('status')).toHaveTextContent('O pedido não chegou“Confira a fila”A máquina recusou o pedido.')
  await userEvent.click(screen.getByRole('button', { name: 'Voltar o texto para o campo' }))
  expect(drafts.get('otg-draft/casa/s1')).toBe(TEXT + '\njá escrito')
  expect(location.hash).toBe('#/s/casa/s1')
  location.hash = ''
})

it('o retrato diz de quando é, as conversas por título e estado, e o que servia, sem oferecer o que só ela faria', () => {
  const first = mount(<Portrait machine={view({ metrics: undefined })} last={last} />)
  const area = screen.getByRole('region', { name: 'Como ela estava' })
  expect(area).toHaveTextContent(/visto hoje às \d\d:\d\d|visto ontem às \d\d:\d\d/)
  expect(within(area).getByRole('link', { name: /Fila editável/ })).toHaveAttribute('href', '/s/casa/s1')
  // O que rodava espera a máquina; o que terminou continua terminado.
  expect(within(area).getByRole('link', { name: /Fila editável/ })).toHaveTextContent('Loja')
  expect(within(area).getByRole('link', { name: /Esperando a máquina/ })).toHaveTextContent('Fila editável')
  expect(within(area).getByRole('link', { name: /Relatório/ })).toHaveTextContent('Conversa geral')
  expect(area).toHaveTextContent('app.exemplo.com')
  expect(within(area).getByText('caiu')).toBeVisible()
  expect(area).not.toHaveTextContent('antigo')
  first.unmount()
  // Sem conexão, e não parada: é essa a palavra.
  mount(<Portrait machine={view({ power: { ...power, state: 'running' } })} last={last} />)
  expect(screen.getByRole('link', { name: /Sem conexão/ })).toHaveTextContent('Fila editável')
})
