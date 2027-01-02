import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import { keys } from '@/live/live'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { CardForm } from './CardForm'

class FakeRecognition {
  static last: FakeRecognition
  lang = ''; continuous = false; interimResults = false
  onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onerror: ((event: { error: string }) => void) | null = null; onend: (() => void) | null = null
  start = vi.fn(() => this.onstart?.()); abort = vi.fn(); stop = vi.fn(() => this.onend?.())
  constructor() { FakeRecognition.last = this }
  say(text: string) { act(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] })) }
}
const projects = [{ id: 'k1', name: 'Project OTG' }]
const form = (onSubmit = vi.fn(async () => {}), onCancel = vi.fn()) => mount(<CardForm projects={projects} submitLabel="Criar card" onSubmit={onSubmit} onCancel={onCancel} />)
const title = () => screen.getByRole('textbox', { name: 'Título' })
const spec = () => screen.getByRole('textbox', { name: 'Descrição' })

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
it('o nome e os detalhes do card podem ser ditados, cada um no seu campo', async () => {
  Object.assign(window, { webkitSpeechRecognition: FakeRecognition })
  try {
    form()
    await userEvent.click(within(screen.getByRole('group', { name: 'Falar o nome do card' })).getByRole('button', { name: /^Dita/ }))
    FakeRecognition.last.say('exportar a conversa')
    expect(title()).toHaveValue('exportar a conversa')
    await userEvent.click(within(screen.getByRole('group', { name: 'Falar os detalhes do card' })).getByRole('button', { name: /^Dita/ }))
    FakeRecognition.last.say('gerar um arquivo por conversa')
    expect(spec()).toHaveValue('gerar um arquivo por conversa')
    expect(title()).toHaveValue('exportar a conversa')
  } finally { Reflect.deleteProperty(window, 'webkitSpeechRecognition') }
})
it('a prioridade escolhida vai com o card, ao criar e ao editar', async () => {
  const onSubmit = vi.fn(async () => {})
  form(onSubmit).unmount()
  const created = form(onSubmit)
  await userEvent.type(title(), 'Exportar a conversa')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Prioridade' }), 'Alta')
  await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'high', project: 'k1' }))
  created.unmount()
  mount(<CardForm card={card({ id: 'c7', title: 'Tema escuro', priority: 'high' })} projects={projects} submitLabel="Salvar" onSubmit={onSubmit} onCancel={vi.fn()} />)
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Prioridade' }), 'Baixa')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'low' }))
})
it('programador e revisor podem ser Claude Code, Antigravity ou Codex, e a escolha vai com o card', async () => {
  access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] }))
  const capabilities = { ready: true, reason: null, modes: [], attachments: [], questions: true, plan: true, cards: { coder: true, reviewer: true, reason: null } }
  const inventory = { machine: { id: 'casa', name: 'Casa' }, projects: [], sessions: [], pending: [], agents: ['claude', 'antigravity', 'codex'].map(id => ({ id, available: true, capabilities })) }
  try {
    const onSubmit = vi.fn(async () => {})
    mount(<CardForm projects={[{ id: 'k1', name: 'Project OTG', host: 'casa' }]} submitLabel="Criar card" onSubmit={onSubmit} onCancel={vi.fn()} />, '/', queries => { queries.setQueryData(keys.inventory('casa'), inventory) })
    const open = async (role: string) => { await userEvent.click(within(screen.getByRole('group', { name: role })).getByRole('button', { name: /^Agente: / })); return screen.getAllByRole('tab').map(tab => tab.getAttribute('aria-label')) }
    const choose = async (role: string, agent: string) => { await open(role); await userEvent.click(screen.getByRole('tab', { name: agent })); await userEvent.keyboard('{Escape}') }
    for (const role of ['Quem programa', 'Quem revisa']) { expect(await open(role)).toEqual(['Padrão do projeto', 'Claude Code', 'Antigravity', 'Codex']); await userEvent.keyboard('{Escape}') }
    await userEvent.type(title(), 'Exportar a conversa')
    await choose('Quem programa', 'Codex')
    await choose('Quem revisa', 'Antigravity')
    await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ coder: expect.objectContaining({ agent: 'codex' }), reviewer: expect.objectContaining({ agent: 'antigravity' }) }))
  } finally { access.set(current => ({ ...current, devices: [] })) }
})
it('quem não pode programar ou revisar aparece desligado na escolha, com o motivo que o PC deu', async () => {
  access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] }))
  const ready = { ready: true, reason: null, modes: [], attachments: [], questions: true, plan: true, cards: { coder: true, reviewer: true, reason: null } }
  const inventory = { machine: { id: 'casa', name: 'Casa' }, projects: [], sessions: [], pending: [], agents: [
    { id: 'claude', available: true, capabilities: ready },
    { id: 'antigravity', available: true, capabilities: { ...ready, ready: false, reason: 'Faça login no Antigravity nesta máquina.' } },
    { id: 'codex', available: true, capabilities: { ...ready, cards: { coder: false, reviewer: true, reason: 'O sandbox do Codex não funciona nesta máquina.' } } },
  ] }
  try {
    mount(<CardForm projects={[{ id: 'k1', name: 'Project OTG', host: 'casa' }]} submitLabel="Criar card" onSubmit={vi.fn(async () => {})} onCancel={vi.fn()} />, '/', queries => { queries.setQueryData(keys.inventory('casa'), inventory) })
    const tabs = async (role: string) => { await userEvent.click(within(screen.getByRole('group', { name: role })).getByRole('button', { name: /^Agente: / })); return screen.getAllByRole('tab').map(tab => tab.getAttribute('aria-label')) }
    const why = async (tab: string) => { await userEvent.click(screen.getByRole('tab', { name: tab })); return screen.getByRole('tabpanel').textContent }
    expect(await tabs('Quem programa')).toEqual(['Padrão do projeto', 'Claude Code', 'Antigravity (indisponível)', 'Codex (indisponível)'])
    expect(await why('Antigravity (indisponível)')).toContain('Faça login no Antigravity nesta máquina.')
    expect(await why('Codex (indisponível)')).toContain('O sandbox do Codex não funciona nesta máquina.')
    await userEvent.keyboard('{Escape}')
    // Ver o motivo não escolhe nada.
    expect(within(screen.getByRole('group', { name: 'Quem programa' })).getByRole('button', { name: 'Agente: Padrão do projeto' })).toBeVisible()
    // Revisar o Codex pode: ali ele aparece ligado, e só o agente sem login fica de fora.
    expect(await tabs('Quem revisa')).toEqual(['Padrão do projeto', 'Claude Code', 'Antigravity (indisponível)', 'Codex'])
  } finally { access.set(current => ({ ...current, devices: [] })) }
})
it('um card novo pode nascer depois de outro; sem escolher, o pedido vai como antes, e um relay antigo não oferece', async () => {
  const onSubmit = vi.fn(async (_body: unknown) => {}), before = card({ id: 'c82', number: 82, title: 'Login', column: 'todo', after: null })
  const open = (cards: ReturnType<typeof card>[]) => mount(<CardForm projects={[{ id: 'k1', name: 'Project OTG', enabled: false }]} cards={cards} submitLabel="Criar card" onSubmit={onSubmit} onCancel={vi.fn()} />)
  const first = open([before])
  await userEvent.type(title(), 'Cadastro')
  await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
  expect(onSubmit.mock.lastCall![0]).not.toHaveProperty('after')
  first.unmount()
  const second = open([before])
  await userEvent.type(title(), 'Cadastro')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Vem depois de' }), 'c82')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /Começa em/ }), 'todo')
  expect(screen.getByText('A automação deste projeto está desligada: o card espera em A fazer até você ligar.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Criar card' }))
  expect(onSubmit.mock.lastCall![0]).toMatchObject({ after: 'c82', column: 'todo' })
  second.unmount()
  open([{ ...before, after: undefined }])
  expect(screen.queryByRole('combobox', { name: 'Vem depois de' })).toBeNull()
})
