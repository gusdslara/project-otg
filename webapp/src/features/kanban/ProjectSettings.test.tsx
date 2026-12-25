import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { KanbanProject } from '@/lib/types'
import { mount } from '@/test/render'
import { ProjectSettings } from './ProjectSettings'

const site = { id: 'site', name: 'Site', prefix: '', token: 't' }
beforeEach(() => { access.set(current => ({ ...current, devices: [site] })) })
afterEach(() => { access.set(current => ({ ...current, devices: [] })) })
const project: KanbanProject = { id: 'k1', name: 'Loja', enabled: true, deployCommand: 'deployer up', url: 'https://loja.exemplo.com.br/', dev: { enabled: false, branch: 'dev' } }
function open() {
  const request = vi.spyOn(api, 'rootRequest').mockResolvedValue({ project: { url: 'https://app.exemplo.com.br/' }, created: true } as never)
  mount(<><ProjectSettings projects={[project]} initial="k1" onClose={() => {}} /><Dialogs /></>)
  return request
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }))

it('sem mexer em nada, o projeto segue com merge na main e o ambiente de dev desligado', async () => {
  const request = open()
  expect(screen.getByRole('switch', { name: 'Usar o ambiente de dev' })).toHaveAttribute('aria-checked', 'false')
  await save()
  await waitFor(() => expect(request).toHaveBeenCalledWith(site, 'kanban/projects/k1', expect.objectContaining({ targetBranch: 'main', dev: { enabled: false, branch: 'dev', deployCommand: null, url: null } }), { method: 'PATCH' }))
})
it('branch, publicação e endereço de dev são configuráveis por projeto, e o ambiente só liga com os três', async () => {
  const request = open()
  const dev = within(screen.getByRole('region', { name: 'Ambiente de dev' })), toggle = dev.getByRole('switch', { name: 'Usar o ambiente de dev' })
  expect(toggle).toBeDisabled()
  await userEvent.clear(dev.getByRole('textbox', { name: 'Branch de dev' }))
  await userEvent.type(dev.getByRole('textbox', { name: 'Branch de dev' }), 'homologacao')
  await userEvent.type(dev.getByRole('textbox', { name: 'Publicação em dev' }), 'deployer up --env dev')
  await userEvent.type(dev.getByRole('textbox', { name: 'Endereço de dev' }), 'https://dev.loja.exemplo.com.br/')
  await userEvent.click(toggle)
  await save()
  await waitFor(() => expect(request).toHaveBeenCalledWith(site, 'kanban/projects/k1', expect.objectContaining({ dev: { enabled: true, branch: 'homologacao', deployCommand: 'deployer up --env dev', url: 'https://dev.loja.exemplo.com.br/' } }), { method: 'PATCH' }))
})
it('domínio novo é pedido com TTL baixo e só depois de confirmar', async () => {
  const request = open()
  const domain = within(screen.getByRole('region', { name: 'Domínio do projeto' }))
  await userEvent.type(domain.getByRole('textbox', { name: 'Domínio' }), 'exemplo.com.br')
  await userEvent.click(domain.getByRole('button', { name: 'Criar endereço' }))
  const confirm = await screen.findByRole('dialog', { name: 'Criar loja.exemplo.com.br?' })
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(within(confirm).getByRole('button', { name: 'Criar endereço' }))
  await waitFor(() => expect(request).toHaveBeenCalledWith(site, 'kanban/projects/k1/domain', { domain: 'exemplo.com.br', name: 'loja', ttl: 300 }, {}))
  expect(await domain.findByRole('status')).toHaveTextContent('loja.exemplo.com.br criado.')
})
