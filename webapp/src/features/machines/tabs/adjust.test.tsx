import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runOp } from '@/features/ops/run'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { Machine } from '@/lib/contract'
import { keys } from '@/live/live'
import { useMachine, type MachineView } from '@/live/machines'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { lookDialog } from '../look'
import AdjustTab from './Adjust'
import { limitProblem } from './AdjustForms'

vi.mock('@/features/ops/run', () => ({ runOp: vi.fn(() => Promise.resolve(undefined)) }))
vi.mock('@/features/settings/DevicesSection', () => ({ DevicesSection: () => <p>aparelhos</p> }))
vi.mock('@/features/settings/PcSettings', () => ({ PcSettings: () => <p>integrações</p> }))
const Tab = () => <><AdjustTab machine={useMachine('casa')} /><Dialogs /></>
const ready = { ready: true }
const features = { ...Object.fromEntries(['metrics', 'docker', 'services', 'caddy', 'updates', 'ops', 'inspect', 'terminal', 'dependencies'].map(id => [id, ready])), admin: { ready: false, reason: 'O ajudante com root desta máquina só pode ler.' }, desktop: { ready: false, reason: 'Travado no host.json desta máquina.' } } as Machine['features']
const show = (change: Partial<Machine> = {}) => mount(<Tab />, '/', queries => { queries.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } }); listMachines(queries, [machine({ features, ...change })]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })) })
/** Só as mudanças respondem; as leituras ficam no ar, e a tela segue com o que já sabe. */
const writes = () => vi.spyOn(api, 'request').mockImplementation(((_pc: unknown, _path: string, body?: unknown) => body ? Promise.resolve({}) : new Promise(() => {})) as never)
beforeEach(() => { enter(pc()); online(); vi.mocked(runOp).mockClear(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { leave(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('nome e papel vão para o cadastro; o endereço, para a máquina; só o que mudou é enviado', async () => {
  const root = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never), own = writes()
  show()
  const save = screen.getByRole('button', { name: 'Salvar' })
  expect(save).toBeDisabled()
  await userEvent.clear(screen.getByLabelText(/^Nome/)); await userEvent.type(screen.getByLabelText(/^Nome/), 'Bancada')
  await userEvent.clear(screen.getByLabelText(/^Endereço/)); await userEvent.type(screen.getByLabelText(/^Endereço/), 'pc.exemplo.com')
  await userEvent.click(save)
  await waitFor(() => expect(own).toHaveBeenCalledWith(expect.anything(), 'machine', { action: 'configure', address: 'pc.exemplo.com' }))
  expect(root).toHaveBeenCalledWith(expect.anything(), 'machines/casa', { name: 'Bancada' }, { method: 'PATCH' })
})
it('sair do papel Deploy é um ato à parte: diz o que deixa de valer, pede o nome, e o servidor recebe os dois', async () => {
  const root = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  writes()
  show({ role: 'deploy' })
  await userEvent.selectOptions(screen.getByLabelText(/^Papel/), 'dev')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  const ask = await screen.findByRole('dialog', { name: 'Tirar Notebook de casa do papel Deploy?' })
  expect(ask).toHaveTextContent('As proteções de produção, como nunca parar sozinha, deixam de valer para ela.')
  const go = within(ask).getByRole('button', { name: 'Tirar do Deploy' })
  expect(go).toBeDisabled()
  await userEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }))
  expect(root).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await userEvent.type(await screen.findByLabelText('Digite Notebook de casa para confirmar'), 'Notebook de casa{Enter}')
  await waitFor(() => expect(root).toHaveBeenCalledWith(expect.anything(), 'machines/casa', { role: 'dev', confirm: 'Notebook de casa' }, { method: 'PATCH' }))
})
it('limites: o par errado diz o que falta e não salva; o certo vai só com o que mudou', async () => {
  const own = writes()
  show()
  const warn = screen.getByLabelText('RAM, atenção'), save = screen.getByRole('button', { name: 'Salvar limites' })
  await userEvent.clear(warn); await userEvent.type(warn, '95')
  expect(screen.getByRole('alert')).toHaveTextContent('O crítico não pode ser menor que o de atenção.')
  expect(save).toBeDisabled()
  await userEvent.clear(warn); await userEvent.type(warn, '70')
  await userEvent.click(save)
  await waitFor(() => expect(own).toHaveBeenCalledWith(expect.anything(), 'machine', { action: 'configure', limits: { ram: [70, 92] } }))
  expect([limitProblem('load', ['0,5', '1.5']), limitProblem('load', ['0', '1']), limitProblem('disk', ['', '90'])]).toEqual([undefined, 'De 0,1 a 100.', 'De 1 a 100.'])
})
it('o que está liberado é só para ver, com o motivo do que está fechado e o aviso sobre os agentes', () => {
  show()
  const region = within(screen.getByRole('region', { name: 'O que está liberado' }))
  expect(region.queryAllByRole('button')).toEqual([]); expect(region.queryAllByRole('switch')).toEqual([])
  expect(region.getByText('O ajudante com root desta máquina só pode ler.')).toBeInTheDocument()
  expect(region.getAllByText('fechado')).toHaveLength(2)
  expect(region.getByRole('note')).toHaveTextContent('uma sessão roda como o mesmo usuário e pode fazer na máquina o que esse usuário faz.')
})
it('atualizar o OTG passa pela prévia, na versão que a máquina anunciou', async () => {
  show({ otg: { version: '1.0.0', protocol: 3, latest: '1.1.0' } })
  await userEvent.click(screen.getByRole('button', { name: 'Atualizar para 1.1.0' }))
  expect(runOp).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'otg.update', { version: '1.1.0' })
})
it('só a versão maior que a instalada é oferecida: a 0.10 vem depois da 0.9, e a publicada mais velha não volta atrás', () => {
  show({ otg: { version: '0.9.0', protocol: 3, latest: '0.10.0' } })
  expect(screen.getByRole('button', { name: 'Atualizar para 0.10.0' })).toBeEnabled()
  cleanup()
  show({ otg: { version: '1.0.0', protocol: 3, latest: '0.3.1' } })
  expect(screen.queryByRole('button', { name: /^Atualizar para/ })).toBeNull()
  expect(screen.getByText('é a mais nova')).toBeInTheDocument()
})
it('quem não administra vê os dados, sem formulário nem remover', () => {
  show({ can: ['machines.view'] })
  expect(screen.getByRole('region', { name: 'Esta máquina' })).toHaveTextContent('Notebook de casa')
  for (const name of ['Salvar', 'Salvar limites', 'Remover do painel']) expect(screen.queryByRole('button', { name })).toBeNull()
})
it('remover pede confirmação e diz que nada é apagado na máquina', async () => {
  const root = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  show()
  await userEvent.click(screen.getByRole('button', { name: 'Remover do painel' }))
  const ask = await screen.findByRole('dialog', { name: 'Remover Notebook de casa?' })
  expect(root).not.toHaveBeenCalled()
  // Nível 3: só com o nome dela escrito.
  const go = within(ask).getByRole('button', { name: 'Remover' }), field = within(ask).getByLabelText('Digite Notebook de casa para confirmar')
  expect(go).toBeDisabled()
  await userEvent.type(field, 'Notebook{Enter}')
  expect([go.hasAttribute('disabled'), root.mock.calls.length]).toEqual([true, 0])
  await userEvent.type(field, ' de casa')
  await userEvent.click(go)
  await waitFor(() => expect(root).toHaveBeenCalledWith(expect.anything(), 'machines/casa', undefined, { method: 'DELETE' }))
})
it('operações travadas com o ajudante completo: a tela diz que a trava só fecha o painel e como fechar o resto', () => {
  const locked = { ready: false, reason: 'Travado no host.json desta máquina.' }, said = /o ajudante com root continua completo.*--helper read/
  show({ features: { ...features!, ops: locked, admin: ready } })
  expect(screen.getByText(said)).toBeInTheDocument()
  cleanup()
  show({ features: { ...features!, ops: locked } })
  expect(screen.queryByText(said)).toBeNull()
  cleanup()
  show({ features: { ...features!, admin: ready } })
  expect(screen.queryByText(said)).toBeNull()
})

it('nome e ícone mudam pelo menu da máquina, e voltar ao ícone do papel apaga o escolhido', async () => {
  const root = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  writes()
  show({ icon: 'star' })
  act(() => { void lookDialog(machine({ features, icon: 'star' }) as MachineView) })
  const dialog = within(await screen.findByRole('dialog', { name: 'Nome e ícone' }))
  expect(dialog.getByRole('radio', { name: 'Estrela' })).toBeChecked()
  expect(dialog.getByRole('button', { name: 'Salvar' })).toBeDisabled()
  await userEvent.clear(dialog.getByLabelText(/Nome/))
  await userEvent.type(dialog.getByLabelText(/Nome/), 'Minha VPS')
  await userEvent.click(dialog.getByRole('radio', { name: 'O do papel' }))
  await userEvent.click(dialog.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(root).toHaveBeenCalledWith(expect.anything(), 'machines/casa', { name: 'Minha VPS', icon: null }, { method: 'PATCH' }))
})
