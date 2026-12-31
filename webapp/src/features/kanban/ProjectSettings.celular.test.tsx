import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { KanbanProject } from '@/lib/types'
import { enter, leave, pc, touchScreen } from '@/test/app'
import { mount } from '@/test/render'
import { ProjectSettings } from './ProjectSettings'

// A lista de máquinas só dá nome aos lugares do projeto: aqui contam os pedidos que a tela faz.
vi.mock('@/live/machines', async actual => ({ ...await actual<object>(), useMachines: () => ({ machines: [], loading: false }) }))

beforeEach(() => { touchScreen(); enter(pc()) })
afterEach(() => { leave(); vi.unstubAllGlobals() })
const project: KanbanProject = { id: 'k1', name: 'Loja', enabled: true, deployCommand: 'deployer up', url: 'https://loja.exemplo.com.br/', dev: { enabled: false, branch: 'dev' } }

it('o merge vai para a main e o ambiente de dev vem desligado; só liga com os três campos e aí vai no pedido', async () => {
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({} as never)
  mount(<ProjectSettings projects={[project]} onClose={() => {}} />)
  await userEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }))
  expect(request).toHaveBeenLastCalledWith(pc(), 'kanban/projects/k1', expect.objectContaining({ targetBranch: 'main', dev: { enabled: false, branch: 'dev', deployCommand: null, url: null } }), expect.objectContaining({ method: 'PATCH' }))
  const dev = within(screen.getByRole('region', { name: 'Ambiente de dev' }))
  const toggle = dev.getByRole('switch', { name: 'Usar o ambiente de dev' })
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  expect(toggle).toBeDisabled()
  await userEvent.type(dev.getByLabelText('Publicação em dev'), 'deployer up --env dev')
  await userEvent.type(dev.getByLabelText('Endereço de dev'), 'https://dev.loja.exemplo.com.br')
  await userEvent.click(toggle)
  await userEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }))
  expect(request).toHaveBeenLastCalledWith(pc(), 'kanban/projects/k1', expect.objectContaining({ targetBranch: 'main', dev: { enabled: true, branch: 'dev', deployCommand: 'deployer up --env dev', url: 'https://dev.loja.exemplo.com.br' } }), expect.objectContaining({ method: 'PATCH' }))
})
it('o endereço novo do projeto é pedido com o nome, o domínio e o TTL escolhidos, só depois de confirmado', async () => {
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({ created: true, project: { ...project, url: 'https://loja.exemplo.com.br/' } } as never)
  const confirm = vi.spyOn(feedback, 'confirmDialog').mockResolvedValueOnce(false).mockResolvedValue(true)
  mount(<ProjectSettings projects={[project]} onClose={() => {}} />)
  const domain = within(screen.getByRole('region', { name: 'Domínio do projeto' }))
  await userEvent.type(domain.getByLabelText('Domínio'), 'exemplo.com.br')
  const ttl = domain.getByLabelText('TTL (s)')
  await userEvent.clear(ttl)
  await userEvent.type(ttl, '60')
  await userEvent.click(domain.getByRole('button', { name: 'Criar endereço' }))
  expect(confirm).toHaveBeenCalledWith('Criar loja.exemplo.com.br?', expect.any(String), 'Criar endereço')
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(domain.getByRole('button', { name: 'Criar endereço' }))
  expect(request).toHaveBeenCalledExactlyOnceWith(pc(), 'kanban/projects/k1/domain', { domain: 'exemplo.com.br', name: 'loja', ttl: 60 }, {})
  expect(await domain.findByRole('status')).toHaveTextContent('loja.exemplo.com.br criado.')
})