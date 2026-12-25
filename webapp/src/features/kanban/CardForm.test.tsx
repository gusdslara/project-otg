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

it('fechar o Novo card sem salvar (Esc, toque fora) não perde o texto: ele volta ao abrir de novo, e dá para descartar', async () => {
  const first = form()
  await userEvent.type(title(), 'Exportar a conversa')
  await userEvent.type(spec(), 'Ditado longo que não pode se perder.')
  await userEvent.click(screen.getByRole('button', { name: 'Adicionar critério' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Critério 1' }), 'Gera um PDF')
  // O diálogo fecha por fora do formulário: ele só desmonta.
  first.unmount()
  form()
  expect(title()).toHaveValue('Exportar a conversa')
  expect(spec()).toHaveValue('Ditado longo que não pode se perder.')
  expect(screen.getByRole('textbox', { name: 'Critério 1' })).toHaveValue('Gera um PDF')
  expect(screen.getByText('Recuperamos o que você tinha escrito e não salvou.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Descartar rascunho' }))
  expect(title()).toHaveValue('')
  expect(spec()).toHaveValue('')
  expect(screen.queryByRole('textbox', { name: 'Critério 1' })).toBeNull()
  expect(sessionStorage.getItem('otg-card-form/novo')).toBeNull()
})
it('criar o card ou cancelar de propósito limpa o rascunho', async () => {
  const onSubmit = vi.fn(async () => {})
  const created = form(onSubmit)
  await userEvent.type(title(), 'Exportar a conversa')
  expect(sessionStorage.getItem('otg-card-form/novo')).toContain('Exportar a conversa')
  await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ title: 'Exportar a conversa' }))
  expect(sessionStorage.getItem('otg-card-form/novo')).toBeNull()
  created.unmount()
  const cancelled = form()
  expect(title()).toHaveValue('')
  await userEvent.type(title(), 'Outra ideia')
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  cancelled.unmount()
  form()
  expect(title()).toHaveValue('')
})
it('editar um card: o rascunho é daquela versão do card, e sem mudança nada fica guardado', async () => {
  const existing = card({ id: 'c7', version: 3, title: 'Tema escuro', spec: 'Gráficos no tema escuro.' })
  const edit = () => mount(<CardForm card={existing} projects={projects} submitLabel="Salvar" onSubmit={vi.fn(async () => {})} onCancel={vi.fn()} />)
  const first = edit()
  expect(sessionStorage.getItem('otg-card-form/c7/3')).toBeNull()
  await userEvent.type(spec(), ' E nas tabelas.')
  first.unmount()
  edit()
  expect(spec()).toHaveValue('Gráficos no tema escuro. E nas tabelas.')
  expect(title()).toHaveValue('Tema escuro')
})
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
  const agentOf = (role: string) => within(screen.getByRole('group', { name: role })).getByRole('combobox', { name: 'Agente' })
  for (const [coder, coderId, reviewer, reviewerId] of [['Claude Code', 'claude', 'Antigravity', 'antigravity'], ['Antigravity', 'antigravity', 'Codex', 'codex'], ['Codex', 'codex', 'Claude Code', 'claude']] as const) {
    await userEvent.selectOptions(agentOf('Quem programa'), coder)
    await userEvent.selectOptions(agentOf('Quem revisa'), reviewer)
    await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ coder: expect.objectContaining({ agent: coderId }), reviewer: expect.objectContaining({ agent: reviewerId }) }))
  }
})
