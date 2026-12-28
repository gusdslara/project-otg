import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runOp } from '@/features/ops/run'
import type { Machine, SecurityCheck } from '@/lib/contract'
import { keys } from '@/live/live'
import { useMachine } from '@/live/machines'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import SecurityTab from './Security'

vi.mock('@/features/ops/run', () => ({ runOp: vi.fn(() => Promise.resolve(undefined)) }))
const text = (value: string) => ({ text: value })
const checks: SecurityCheck[] = [
  { id: 'updates', state: 'warn', what: text('Há 7 atualizações.'), fix: { op: 'updates.install', params: { only: 'security' } } },
  { id: 'ssh-password', state: 'danger', what: text('O ssh aceita senha.'), fix: { op: 'ssh.harden', params: { passwords: false, root: false } } },
  { id: 'firewall', state: 'ok', what: text('Firewall ligado.') }, { id: 'backup', state: 'unknown', what: text('Não achei cópia.') },
  { id: 'ports', state: 'ok', what: text('5 portas respondem de fora.'), details: [1, 2, 3, 4, 5].map(n => text('porta ' + n)) },
]
const Tab = () => <SecurityTab machine={useMachine('casa')} />
const show = (list = checks, change: Partial<Machine> = {}) => mount(<Tab />, '/', queries => { listMachines(queries, [machine(change)]); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })); queries.setQueryData(keys.machine('casa', 'security'), { checkedAt: Date.now(), checks: list, ports: [] }) })
beforeEach(() => { enter(pc()); online(); vi.mocked(runOp).mockClear(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))) })
afterEach(() => { leave(); vi.unstubAllGlobals() })
const row = (id: string) => within(document.querySelector<HTMLElement>('[data-check="' + id + '"]')!)

it('conta o que pede atenção e, à parte, o que não deu para conferir; cada conserto diz o que faz', async () => {
  show()
  expect(screen.getByText('2 de 5 itens pedem atenção.').parentElement).toHaveTextContent('1 não deu para conferir.')
  expect(row('backup').getByRole('img', { name: 'Não conferido' })).toBeInTheDocument()
  await userEvent.click(row('ssh-password').getByRole('button', { name: 'Aceitar só chave' }))
  expect(runOp).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'casa' }), 'ssh.harden', { passwords: false, root: false })
  expect(row('ports').getByText('porta 4')).not.toBeVisible()
  expect(row('ports').getByRole('link', { name: 'Ver em Rede' })).toHaveAttribute('href', '/maquinas/casa?aba=rede')
})
it('nunca diz "tudo certo" quando algo não pôde ser conferido', () => {
  show([{ id: 'swap', state: 'ok', what: text('A máquina tem swap.') }, { id: 'firewall', state: 'unknown', what: text('Sem ler as regras.') }])
  expect(screen.queryByText('Tudo certo por aqui.')).toBeNull()
  expect(screen.getByText('Nada pede atenção no que deu para conferir.')).toBeInTheDocument()
})
it('sem o ajudante, os botões continuam e a tela avisa que eles mostram o comando para copiar', () => {
  const ready = { ready: true }, features = Object.fromEntries(['metrics', 'docker', 'services', 'caddy', 'updates', 'ops', 'inspect', 'terminal', 'desktop', 'dependencies'].map(id => [id, ready]))
  show(checks, { features: { ...features, admin: { ready: false, reason: 'O ajudante com root não está instalado.' } } as Machine['features'] })
  expect(screen.getByRole('note')).toHaveTextContent('O ajudante com root não está instalado. Os botões mostram o comando')
  expect(row('updates').getByRole('button', { name: 'Instalar' })).toBeEnabled()
})
it('quem não cuida do sistema vê a lista sem os botões, e pode pedir acesso', () => {
  show(checks, { can: ['machines.view'] })
  expect(screen.queryByRole('button', { name: 'Aceitar só chave' })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Ações de/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'Pedir acesso' })).toBeInTheDocument()
})
it('remover o swap só aparece quando a máquina diz que ele é do OTG, e nunca como o conserto de algo errado', async () => {
  const swap: SecurityCheck = { id: 'swap', state: 'ok', what: text('A máquina tem swap.') }
  const { unmount } = show([swap])
  expect(row('swap').queryByRole('button')).toBeNull()
  unmount()
  show([{ ...swap, fix: { op: 'swap.remove', params: {} } }])
  expect(row('swap').getAllByRole('button')).toHaveLength(1)
  await userEvent.click(row('swap').getByRole('button', { name: 'Ações de A máquina tem swap.' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Remover swap' }))
  expect(vi.mocked(runOp).mock.lastCall![1]).toBe('swap.remove')
})
