import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { KanbanProject } from '@/lib/types'
import { mount } from '@/test/render'
import { boardPlace, ProjectFields } from './ProjectFields'

vi.mock('@/live/machines', async actual => ({ ...await actual<object>(), useMachines: () => ({ machines: [{ id: 'casa', name: 'Casa', state: 'online', role: 'dev' }, { id: 'vps', name: 'VPS', state: 'online', role: 'deploy' }], loading: false }) }))
const projects = [{ id: 'k1', name: 'Project OTG', repo: 'dono/project-otg', host: 'vps' }, { id: 'k2', name: 'dev/project-otg', repo: 'dono/project-otg', host: 'casa' }, { id: 'k3', name: 'site', repo: 'dono/site', host: 'vps' }] as KanbanProject[]
const options = (name: string) => within(screen.getByRole('combobox', { name })).getAllByRole('option').map(item => item.textContent)

it('o projeto aparece uma vez, com o nome do repositório, e a máquina só é pedida quando há mais de uma', async () => {
  const change = vi.fn(), { rerender } = mount(<ProjectFields projects={projects} value="k3" onChange={change} />)
  expect(options('Projeto')).toEqual(['project-otg', 'site'])
  expect(screen.queryByRole('combobox', { name: 'Máquina' })).toBeNull()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Projeto' }), 'project-otg')
  expect(change).toHaveBeenLastCalledWith('k2')
  rerender(<ProjectFields projects={projects} value="k2" onChange={change} />)
  expect(options('Máquina').sort()).toEqual(['Casa', 'VPS'])
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Máquina' }), 'VPS')
  expect(change).toHaveBeenLastCalledWith('k1')
})
it('o card começa onde a automação está ligada e, sem isso, numa máquina que responda', () => {
  const machines = [{ id: 'casa', state: 'offline' as const, role: 'dev' as const }, { id: 'vps', state: 'online' as const, role: 'deploy' as const }]
  expect(boardPlace([{ ...projects[1]!, enabled: true }, projects[0]!], machines).id).toBe('k2')
  expect(boardPlace([projects[1]!, projects[0]!], machines).id).toBe('k1')
})
