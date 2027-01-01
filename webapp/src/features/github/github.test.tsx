import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BoardView } from '../../../../shared/github'
import { CardTile } from '@/features/kanban/CardTile'
import type { Inventory } from '@/lib/types'
import { keys } from '@/live/live'
import { enter, leave } from '@/test/app'
import { card, json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { bringItems } from './BoardPage'
import { ColumnsDialog } from './ColumnsDialog'
import IssueSheet from './IssueSheet'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const project = (id: string) => ({ id, name: id, repo: 'exemplo/app', host: 'casa', available: true, autoStart: true })
const view: BoardView = { id: 'B', number: 1, owner: 'exemplo', title: 'Roteiro', url: 'https://exemplo.com', truncated: false, canManage: true, projects: [project('p1')], items: [], field: { id: 'F', options: [{ id: 'a', name: 'Todo', color: 'GRAY', description: '' }, { id: 'b', name: 'QA', color: 'GRAY', description: '' }] }, suggestion: { a: 'todo', b: null }, settings: { mapping: {}, confirmed: false, sync: true, starts: false, syncedAt: null, problem: null } } as BoardView
const issue = { contentId: 'I_1', kind: 'issue', title: 'Quebra ao abrir', body: 'Não abre.', excerpt: '', hash: 'h', url: 'https://github.com/exemplo/app/issues/1', repo: 'exemplo/app', number: 1, author: 'ana', state: 'open', reason: null, labels: [], assignees: [], createdAt: 1, updatedAt: 1, project: 'p1', decision: null, decidedAt: null, decidedBy: null, answeredAt: null, analysis: null, comments: [], canClose: true }

beforeEach(() => enter(device))
afterEach(() => { leave(); vi.unstubAllGlobals() })

function openIssue(state: 'online' | 'offline', available: boolean) {
  vi.stubGlobal('fetch', vi.fn(async () => json({}, 500)))
  const able = { ready: available, modes: [], attachments: [], questions: true, plan: true, cards: { coder: available, reviewer: available } }
  mount(<IssueSheet pc="" item="p1/I_1" onClose={() => {}} />, '/', queries => {
    queries.setQueryData(['github', 'issue', 'I_1'], issue)
    queries.setQueryData(['github', 'inbox'], { projects: [{ ...project('p1'), path: '/x', analyze: false, agent: null, problem: null, truncated: false }], issues: [issue], canManage: true })
    if (state === 'online') queries.setQueryData<Inventory>(keys.inventory('casa'), { machine: { id: 'casa', name: 'Casa' }, agents: [{ id: 'claude', name: 'Claude Code', available, efforts: [], capabilities: able, models: [] }] as never, projects: [], pending: [], sessions: [] })
    listMachines(queries, [machine({ id: 'casa', name: 'Casa', state })])
  })
  return screen.getByRole('region', { name: 'Opinião da IA' })
}

it('sem agente conectado a tela diz isso e não deixa pedir a análise; decidir continua possível', () => {
  const opinion = openIssue('online', false)
  expect(opinion).toHaveTextContent('Nenhum agente conectado nesta máquina. A análise precisa de Claude Code, Antigravity ou Codex.')
  expect(within(opinion).getByRole('button', { name: 'Analisar com a IA' })).toBeDisabled()
  expect(within(opinion).getByRole('link', { name: 'Conectar um agente' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Virar card' })).toBeEnabled()
})
it('com um agente conectado a análise pode ser pedida', () => {
  expect(within(openIssue('online', true)).getByRole('button', { name: 'Analisar com a IA' })).toBeEnabled()
})
it('a máquina sem conexão é dita pelo nome do problema', () => {
  expect(openIssue('offline', true)).toHaveTextContent('A máquina deste projeto está sem conexão')
})
it('sem um projeto só para o repositório do item a pessoa escolhe; com um, vai direto', async () => {
  const send = vi.fn(async () => ({})) as never, board = { owner: 'exemplo', number: 1 }
  expect(await bringItems(send, board, view, [{ id: 'i1', title: 'Um', projects: ['p1'] }])).toBe(1)
  expect(send).toHaveBeenCalledWith({ route: 'POST github/items', body: { owner: 'exemplo', number: 1, action: 'import', items: [{ id: 'i1', project: 'p1' }] } })
  await expect(bringItems(send, board, { projects: [] }, [{ id: 'i2', title: 'Dois', projects: [] }])).rejects.toThrow('Nenhum projeto do OTG')
})
it('a correspondência sugerida só é gravada ao confirmar, e começar sozinho vem desligado', async () => {
  const calls: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => { if (init?.method === 'PATCH') calls.push(JSON.parse(String(init.body))); return json({}) }))
  mount(<ColumnsDialog view={view} onClose={() => {}} />)
  expect(screen.getByLabelText('Todo no Kanban')).toHaveValue('todo')
  expect(screen.getByLabelText('QA no Kanban')).toHaveValue('')
  expect(calls).toEqual([])
  await userEvent.selectOptions(screen.getByLabelText('QA no Kanban'), 'review')
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar colunas' }))
  await vi.waitFor(() => expect(calls).toEqual([expect.objectContaining({ mapping: { a: 'todo', b: 'review' }, starts: false, sync: true })]))
})
it('o card mostra de onde veio e leva à issue', () => {
  mount(<CardTile card={card({ number: 12, title: 'Fila', source: { kind: 'issue', title: 'Fila', url: 'https://github.com/exemplo/app/issues/7', repo: 'exemplo/app', number: 7, author: 'ana', board: null } })} onOpen={() => {}} onMove={() => {}} />)
  expect(screen.getByRole('link', { name: 'Abrir exemplo/app #7 no GitHub' })).toHaveAttribute('href', 'https://github.com/exemplo/app/issues/7')
})
