import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { CardForm } from './CardForm'

const projects = [{ id: 'k1', name: 'Project OTG' }]
const form = (onSubmit = vi.fn(async () => {}), onCancel = vi.fn()) => mount(<CardForm projects={projects} submitLabel="Criar card" onSubmit={onSubmit} onCancel={onCancel} />)
const title = () => screen.getByRole('textbox', { name: 'Título' })
const spec = () => screen.getByRole('textbox', { name: 'Descrição' })
afterEach(leave)

it('novo card e edição levam a prioridade, a descrição e os critérios escolhidos', async () => {
  const onSubmit = vi.fn(async () => {})
  const created = form(onSubmit)
  await userEvent.type(title(), 'Exportar a conversa')
  await userEvent.type(spec(), 'Em PDF.')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Prioridade' }), 'Alta')
  await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Exportar a conversa', spec: 'Em PDF.', priority: 'high', project: 'k1', column: 'ideas' }))
  created.unmount()
  mount(<CardForm card={card({ id: 'c7', title: 'Tema escuro', priority: 'high', project: projects[0]! })} projects={projects} submitLabel="Salvar" onSubmit={onSubmit} onCancel={vi.fn()} />)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Prioridade' }), 'Baixa')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Tema escuro', priority: 'low' }))
})
it('quem programa e quem revisa podem ser Claude Code, Antigravity ou Codex', async () => {
  enter(pc()); online()
  const capabilities = { ready: true, modes: ['default'], attachments: [], questions: true, plan: true, cards: { coder: true, reviewer: true } }
  const onSubmit = vi.fn(async () => {})
  mount(<CardForm projects={[{ ...projects[0]!, host: 'casa' }]} submitLabel="Criar card" onSubmit={onSubmit} onCancel={vi.fn()} />, '/', queries => {
    queries.setQueryData(keys.inventory('casa'), inventory({ agents: { claude: { capabilities }, antigravity: { capabilities }, codex: { capabilities } } }))
  })
  await userEvent.type(title(), 'Exportar a conversa')
  const choose = async (role: string, agent: string) => {
    await userEvent.click(within(screen.getByRole('group', { name: role })).getByRole('button', { name: /^Agente: / }))
    await userEvent.click(screen.getByRole('tab', { name: agent }))
    await userEvent.keyboard('{Escape}')
  }
  for (const [coder, coderId, reviewer, reviewerId] of [['Claude Code', 'claude', 'Antigravity', 'antigravity'], ['Antigravity', 'antigravity', 'Codex', 'codex'], ['Codex', 'codex', 'Claude Code', 'claude']] as const) {
    await choose('Quem programa', coder)
    await choose('Quem revisa', reviewer)
    await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ coder: expect.objectContaining({ agent: coderId }), reviewer: expect.objectContaining({ agent: reviewerId }) }))
  }
})