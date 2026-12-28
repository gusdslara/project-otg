import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { ROLES, type Grant, type Group, type Machine, type User } from '@/lib/contract'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { actionLabel } from './labels'
import UserSheet from './UserSheet'

const casa = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const grant = (change: Partial<Grant> = {}): Grant => ({ machine: 'casa', projects: '*', folders: [], extras: [], ...change })
const user = (change: Partial<User> = {}): User => ({ id: 'u-caio', name: 'Caio Reis', email: 'caio', role: 'dev', language: 'pt-BR', groups: [], grants: [grant({ extras: ['terminal.open'] })], state: 'active', secondFactor: false, ...change })
const ana = user({ id: 'u-ana', name: 'Ana Souza', role: 'admin', grants: [] })
const send = vi.fn()
function open(person: User, groups: Group[] = [], features?: Machine['features']) {
  mount(<><UserSheet pc="" item={person.id} onClose={() => {}} /><Dialogs /></>, '/', queries => {
    queries.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } })
    queries.setQueryData(['me', 'casa'], { user: ana, machines: [{ id: 'casa', can: ROLES.admin.can }], can: ROLES.admin.can })
    queries.setQueryData(['users'], { items: [ana, person] })
    queries.setQueryData(['groups'], { items: groups })
    listMachines(queries, [machine({ features })])
  })
}
beforeEach(() => { access.set({ ready: true, passwordLogin: true, devices: [casa], adding: false, locked: false }); send.mockReset().mockImplementation((_device: unknown, path: string) => Promise.resolve(path === 'users' ? { items: [ana, user()] } : path === 'groups' || path === 'machines' ? { items: [] } : {})); vi.spyOn(api, 'rootRequest').mockImplementation(send as never) })
afterEach(() => { vi.restoreAllMocks(); access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) })

it('um papel menor tira os extras que ele não aceita, e só o que mudou vai ao servidor', async () => {
  open(user())
  expect(screen.getByRole('checkbox', { name: /^Terminal/ })).toBeChecked()
  expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Papel/ }), 'qa')
  expect(screen.queryByRole('checkbox', { name: /^Terminal/ })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 'casa' }), 'users/u-caio', { role: 'qa', grants: [grant()] }, { method: 'PATCH' }))
})
it('tirar alguém da administração avisa antes de salvar', async () => {
  open(user({ role: 'admin', grants: [] }))
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Papel/ }), 'dev')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  const ask = screen.getByRole('dialog', { name: 'Tirar Caio Reis da administração?' })
  await userEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }))
  expect(send).not.toHaveBeenCalled()
})
it('ninguém muda o próprio papel nem remove a própria conta', () => {
  open(ana)
  expect(screen.getByRole('combobox', { name: /^Papel/ })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Remover' })).toBeDisabled()
})
it('mostra o que vem do grupo, e o aviso de que papel não separa arquivos fica à vista', () => {
  open(user({ groups: ['g1'] }), [{ id: 'g1', name: 'Time loja', members: ['u-caio'], grants: [grant({ projects: [{ id: 'p', path: '/srv/loja' }], folders: ['/srv/a', '/srv/b'] })] }])
  expect(screen.getByRole('region', { name: 'O que vem dos grupos' })).toHaveTextContent('De onde vem: Time lojaNotebook de casa: 1 projeto, 2 pastas')
  expect(screen.getByRole('note')).toHaveTextContent('Papel não separa arquivos.')
})
it('leitura de projetos que falhou não vira "nenhum projeto"', async () => {
  vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError('Esta parte do OTG não está ativa nesta máquina.', 501))
  open(user({ grants: [grant({ projects: [] })] }))
  const list = screen.getByRole('group', { name: /^Projetos em/ })
  await waitFor(() => expect(list).toHaveTextContent('Não deu para ler os projetos desta máquina. Dá para liberar uma pasta.'))
  expect(list).not.toHaveTextContent('Nenhum projeto')
})
it('remover só segue com o nome escrito', async () => {
  open(user())
  await userEvent.click(screen.getByRole('button', { name: 'Remover' }))
  const ask = screen.getByRole('dialog', { name: 'Remover Caio Reis?' })
  await userEvent.type(within(ask).getByRole('textbox'), 'Caio')
  await userEvent.click(within(ask).getByRole('button', { name: 'Remover' }))
  expect(send).not.toHaveBeenCalled()
  await userEvent.type(within(screen.getByRole('dialog', { name: 'Remover Caio Reis?' })).getByRole('textbox'), 'Caio Reis')
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Remover Caio Reis?' })).getByRole('button', { name: 'Remover' }))
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.anything(), 'users/u-caio', undefined, { method: 'DELETE' }))
})
it('numa máquina com o ajudante completo, quem roda programas nela é avisado como quem muda o sistema', async () => {
  const rooted = { admin: { ready: true } } as Machine['features'], said = /O ajudante com root desta máquina atende qualquer programa/
  open(user({ grants: [grant()] }), [], rooted)
  expect(screen.getByText(said)).toBeVisible()
  // Quem já pode mudar o sistema não ganha nada a mais, e quem só lê não roda nada.
  await userEvent.click(screen.getByRole('checkbox', { name: /^Mudar o sistema/ }))
  expect(screen.queryByText(said)).toBeNull()
  await userEvent.click(screen.getByRole('checkbox', { name: /^Mudar o sistema/ }))
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /^Papel/ }), 'qa')
  expect(screen.queryByText(said)).toBeNull()
  cleanup()
  open(user({ grants: [grant()] }), [], { admin: { ready: false } } as Machine['features'])
  expect(screen.queryByText(said)).toBeNull()
})
it('o login sugerido e o aceito seguem a regra da máquina: até 28 letras, começando por letra', async () => {
  open(user({ email: '_9caio-de-nome-muito-comprido-mesmo' }))
  await userEvent.click(screen.getByRole('button', { name: /^Criar usuário em / }))
  const field = within(screen.getByRole('dialog', { name: /^Criar usuário em / })).getByRole('textbox'), next = screen.getByRole('button', { name: 'Ver o que será feito' })
  expect(field).toHaveValue('caio-de-nome-muito-comprido-')
  expect(next).toBeEnabled()
  await userEvent.clear(field)
  await userEvent.type(field, '_caio')
  expect(next).toBeDisabled()
})
it('o registro diz o que foi feito como o servidor escreve, sem o POST', () => {
  expect([actionLabel('users'), actionLabel('PATCH users/:id'), actionLabel('ops run unit.restart'), actionLabel('devices approve'), actionLabel('files write')]).toEqual(['Convidou uma pessoa', 'Mudou uma pessoa', 'Reiniciar', 'Aprovou um aparelho', undefined])
})
