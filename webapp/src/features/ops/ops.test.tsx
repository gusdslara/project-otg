import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog as Radix } from 'radix-ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import { OPERATIONS, type OpId, type Plan } from '@/lib/contract'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { keys } from '@/live/live'
import { confirmLight } from './confirm'
import { KeepAsk } from './KeepAsk'
import { runOp } from './run'
import { startedHere } from './started'
import { opVerb } from './verbs'

const text = (value: string) => ({ text: value })
const plan = (op: OpId, change: Partial<Plan> = {}): Plan => ({ id: 'pl-1', op, params: {} as never, machine: 'casa', expiresAt: Date.now() + 300_000, title: text('Reiniciar o banco'), steps: [text('Parar'), text('Subir de novo')], commands: ['docker restart banco'], effects: { down: [], sessions: [], total: { projects: 0, sessions: 0 }, notes: [] }, ...change })
const sent: { action: string; params?: Record<string, unknown>; [key: string]: unknown }[] = []
let answer: (body: (typeof sent)[number]) => Response
beforeEach(() => {
  sent.length = 0; sessionStorage.clear(); enter(pc()); online()
  answer = body => body.action === 'plan' ? json(plan('unit.restart')) : json({ id: 't-1', op: 'unit.restart', machine: 'casa', owner: null, title: text('Reiniciar o banco'), state: 'running', steps: [], startedAt: 1 }, 202)
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => { const body = JSON.parse(String(init?.body)) as (typeof sent)[number]; sent.push(body); return Promise.resolve(answer(body)) }))
})
afterEach(async () => {
  // Os diálogos moram fora do componente: o que um teste deixou aberto apareceria no seguinte.
  for (const name of ['Cancelar', 'Fechar']) for (const button of screen.queryAllByRole('button', { name })) await userEvent.click(button)
  leave(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const start = (op: OpId, params: Record<string, unknown> = {}) => {
  mount(<Dialogs />, '/', queries => { listMachines(queries, [machine()]); queries.setQueryData(keys.inventory('casa'), inventory()) })
  let done!: ReturnType<typeof runOp>
  act(() => { done = runOp({ id: 'casa' }, op, params) })
  return done
}

it('toda operação do catálogo tem um verbo próprio para o botão', () => {
  expect(Object.keys(opVerb).sort()).toEqual(Object.keys(OPERATIONS).sort())
  for (const verb of Object.values(opVerb)) expect(verb).not.toMatch(/^(ok|sim|confirmar)$/i)
})
it('nível 2: mostra a prévia com a origem, e só roda no botão com o verbo', async () => {
  const done = start('unit.restart', { unit: 'docker:banco' })
  const dialog = await screen.findByRole('dialog', { name: 'Reiniciar o banco?' })
  expect(within(dialog).getByText('devops')).toBeTruthy()
  expect(within(dialog).getByText('Nada sai do ar e nenhuma sessão para.')).toBeTruthy()
  expect(sent).toEqual([{ action: 'plan', op: 'unit.restart', params: { unit: 'docker:banco' } }])
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reiniciar' }))
  expect((await done)?.id).toBe('t-1')
  expect(sent[1]).toEqual({ action: 'run', plan: 'pl-1' })
  expect(startedHere('t-1')).toEqual({ pc: 'casa', op: 'unit.restart', params: { unit: 'docker:banco' } })
})
it('nível 3: o foco vai para o campo e o botão só liga com o nome exato', async () => {
  answer = () => json(plan('machine.reboot', { title: text('Reiniciar a máquina'), confirm: 'vps-deploy', effects: { down: ['LojaModelo', '~'], sessions: [], total: { projects: 4, sessions: 0 }, notes: [] } }))
  void start('machine.reboot', { when: 'now' })
  const field = await screen.findByLabelText('Digite vps-deploy para confirmar')
  const go = screen.getByRole('button', { name: 'Reiniciar' })
  expect(document.activeElement).toBe(field)
  expect(screen.getByText('4 projetos ficam fora do ar até ela voltar.')).toBeTruthy()
  expect(screen.getByText('LojaModelo, Outros')).toBeTruthy()
  for (const wrong of ['vps', 'VPS-deploy', 'vps-deploy1']) { fireEvent.change(field, { target: { value: wrong } }); expect((go as HTMLButtonElement).disabled, wrong).toBe(true) }
  fireEvent.change(field, { target: { value: 'vps-deploy' } })
  expect((go as HTMLButtonElement).disabled).toBe(false)
})
it('com sessão rodando, dá para esperar: pede outra prévia para quando ela ficar parada', async () => {
  answer = body => json(plan('machine.reboot', { effects: { down: [], sessions: body.params?.when === 'idle' ? [] : [{ id: 's1', title: 'Migrar o cadastro' }], total: { projects: 0, sessions: body.params?.when === 'idle' ? 0 : 1 }, notes: [] } }))
  void start('machine.reboot', { when: 'now' })
  expect(await screen.findByText('1 sessão está rodando e vai parar:')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Esperar terminarem' }))
  await waitFor(() => expect(screen.queryByText('Migrar o cadastro')).toBeNull())
  expect(sent.at(-1)?.params).toEqual({ when: 'idle' })
  expect(screen.queryByRole('button', { name: 'Esperar terminarem' })).toBeNull()
})
it('firewall: avisa dos 60 s, trava a porta do ssh, separa as do Docker e refaz a prévia a cada escolha', async () => {
  answer = body => json(plan('firewall.enable', { confirm: 'casa', effects: { down: [], sessions: [], total: { projects: 0, sessions: 0 }, notes: [], ports: [{ port: '22/tcp', process: 'sshd', allowed: true }, { port: '3389/tcp', process: 'xrdp', allowed: (body.params?.ports as string[]).includes('3389/tcp') }, { port: '5432/tcp', process: 'postgres', docker: true, allowed: false }] } }))
  void start('firewall.enable', { ports: [] })
  const ssh = await screen.findByRole('switch', { name: '22/tcp · sshd' })
  expect((ssh as HTMLButtonElement).disabled).toBe(true)
  expect(ssh.getAttribute('aria-checked')).toBe('true')
  expect(screen.getByText(/60 s para confirmar.*se você fechar a tela, a mudança é desfeita/)).toBeTruthy()
  const docker = screen.getByRole('region', { name: 'Portas do Docker' })
  expect(docker.textContent).toContain('5432/tcp · postgres')
  expect(docker.textContent).toContain('Elas continuam abertas.')
  expect(within(docker).queryByRole('switch')).toBeNull()
  await userEvent.click(screen.getByRole('switch', { name: '3389/tcp · xrdp' }))
  await waitFor(() => expect(sent.at(-1)?.params).toEqual({ ports: ['22/tcp', '3389/tcp'] }))
  expect(screen.getByRole('switch', { name: '3389/tcp · xrdp' }).getAttribute('aria-checked')).toBe('true')
})
it('máquina travada: mostra o motivo e os comandos, sem botão de rodar', async () => {
  answer = () => json(plan('swap.create', { blocked: text('Travado no host.json desta máquina.') }))
  void start('swap.create', { sizeMb: 4096 })
  expect((await screen.findByRole('alert')).textContent).toBe('Travado no host.json desta máquina.')
  expect(screen.getByText('docker restart banco')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Criar swap' })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Fechar' }).length).toBeGreaterThan(0)
})
it('a prévia que venceu é refeita, e a pessoa confere de novo', async () => {
  let runs = 0
  answer = body => body.action === 'run' ? json({ error: 'Esta prévia venceu.' }, 409) : json(plan('unit.restart', { id: 'pl-' + ++runs }))
  void start('unit.restart', { unit: 'docker:banco' })
  await userEvent.click(await screen.findByRole('button', { name: 'Reiniciar' }))
  expect((await screen.findByText('A situação da máquina mudou ou a prévia venceu. Confira de novo.'))).toBeTruthy()
  expect(sent.map(body => body.action)).toEqual(['plan', 'run', 'plan'])
})
it('nível 3: a prévia refeita apaga o nome digitado; quem confirma viu os efeitos novos', async () => {
  let plans = 0
  answer = body => {
    if (body.action === 'run') return json({ error: 'Esta prévia venceu.' }, 409)
    const down = ++plans === 1 ? ['LojaModelo'] : ['LojaModelo', 'Agenda', 'Blog']
    return json(plan('machine.reboot', { id: 'pl-' + plans, confirm: 'vps-deploy', effects: { down, sessions: [], total: { projects: down.length, sessions: 0 }, notes: [] } }))
  }
  void start('machine.reboot', { when: 'now' })
  const field = await screen.findByLabelText<HTMLInputElement>('Digite vps-deploy para confirmar'), go = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Reiniciar' })
  fireEvent.change(field, { target: { value: 'vps-deploy' } })
  await userEvent.click(go())
  expect(await screen.findByText('LojaModelo, Agenda, Blog')).toBeTruthy()
  await screen.findByText(/Confira de novo\.$/)
  expect(field.value).toBe('')
  expect(go().disabled).toBe(true)
  await waitFor(() => expect(document.activeElement).toBe(field))
  await userEvent.click(go())
  expect(sent.map(body => body.action)).toEqual(['plan', 'run', 'plan'])
})
it('quem fechou o painel na contagem é avisado de que a mudança foi desfeita', async () => {
  const listeners: ((event: object) => void)[] = [], usual = vi.mocked(access.liveFor).getMockImplementation()!
  vi.mocked(access.liveFor).mockImplementation(id => ({ ...usual(id), on: (listener: (event: object) => void) => { listeners.push(listener); return () => {} } }) as never)
  mount(<Toasts />)
  const done = start('unit.restart', { unit: 'docker:banco' })
  await userEvent.click(await screen.findByRole('button', { name: 'Reiniciar' }))
  const task = await done
  act(() => { for (const listener of listeners) listener({ type: 'task', task: { ...task, title: text('Ligar o firewall'), state: 'failed', error: text('Ninguém confirmou em 60 s. A máquina voltou como estava.') } }) })
  expect((await screen.findByText('Falhou: Ligar o firewall')).textContent).toBeTruthy()
})
it('a chave não entra na prévia nem fica guardada: vai só no pedido que executa', async () => {
  const done = start('agent.connect', { agent: 'codex', method: 'key', key: 'segredo' })
  await userEvent.click(await screen.findByRole('button', { name: 'Conectar' }))
  await done
  expect(sent[0]).toEqual({ action: 'plan', op: 'agent.connect', params: { agent: 'codex', method: 'key' } })
  expect(sent[1]?.key).toBe('segredo')
  expect(startedHere('t-1')).toBeUndefined()
  expect(JSON.stringify({ ...sessionStorage })).not.toContain('segredo')
})
it('nível 1: o foco começa em Cancelar, com a origem à vista', async () => {
  mount(<Dialogs />, '/', queries => listMachines(queries, [machine()]))
  let answered!: Promise<boolean>
  act(() => { answered = confirmLight({ title: 'Parar Migrar o cadastro?', verb: 'Parar', pc: 'casa' }) })
  const dialog = await screen.findByRole('dialog', { name: 'Parar Migrar o cadastro?' })
  await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancelar' })))
  expect(within(dialog).getByText('Notebook de casa')).toBeTruthy()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Parar' }))
  expect(await answered).toBe(true)
})
it('por cima de um painel de tela cheia, que prende o foco, a pergunta e a prévia também começam em Cancelar', async () => {
  mount(<><Radix.Root open><Radix.Portal><Radix.Content aria-describedby={undefined} onOpenAutoFocus={event => event.preventDefault()}><Radix.Title>Painel</Radix.Title><button>Dentro</button></Radix.Content></Radix.Portal></Radix.Root><Dialogs /></>, '/', queries => listMachines(queries, [machine()]))
  screen.getByRole('button', { name: 'Dentro' }).focus()
  act(() => { void confirmLight({ title: 'Parar Migrar o cadastro?', verb: 'Parar', pc: 'casa' }) })
  const cancel = async (name: string) => within(await screen.findByRole('dialog', { name })).getByRole('button', { name: 'Cancelar' })
  const light = await cancel('Parar Migrar o cadastro?')
  await waitFor(() => expect(document.activeElement).toBe(light))
  await userEvent.click(light)
  act(() => { void runOp({ id: 'casa' }, 'unit.restart', { unit: 'docker:banco' }) })
  const preview = await cancel('Reiniciar o banco?')
  await waitFor(() => expect(document.activeElement).toBe(preview))
})
it('os 60 s: conta o tempo, avisa que fechar desfaz, e com a máquina calada não oferece um botão que não chega', async () => {
  const send = vi.fn(() => Promise.resolve())
  const { unmount } = mount(<KeepAsk until={Date.now() + 58_000} act={send} />)
  expect(screen.getByRole('timer').textContent).toMatch(/^Desfazendo em 5\d s$/)
  expect(screen.getByText('Se ninguém responder, ou se você fechar a tela, a mudança é desfeita.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Manter' }))
  expect(send).toHaveBeenCalledWith({ action: 'keep' })
  unmount()
  // Fechar não manda nada: quem desfaz é a máquina, no fim do prazo.
  expect(send).toHaveBeenCalledTimes(1)
  mount(<KeepAsk until={Date.now() + 58_000} act={send} lost />)
  expect(screen.getByText('A máquina parou de responder')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Manter' })).toBeNull()
})
