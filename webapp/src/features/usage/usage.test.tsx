import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PlanLimit, UsageReport, UsageRow } from '../../../../shared/usage'
import * as api from '@/lib/api'
import { keys } from '@/live/live'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { mount } from '@/test/render'
import { byAgent, connected, limitsOf, quotas, sum, tightest, totals, type MachineReport } from './totals'
import { UsageBox } from './UsagePanel'
import { UsageMini } from './UsageStrip'

const tokens = (output: number) => ({ input: 0, cacheRead: 0, cacheWrite: 0, output, calls: output ? 1 : 0 })
const row = (agent: string, model: string | null, project: string, month: number, today = 0): UsageRow => ({ agent, model, label: null, project, today: tokens(today), week: tokens(month), month: tokens(month) })
const soon = Date.now() + 3_600_000
const week = (used: number | null, resetsAt = soon, scope?: string): PlanLimit => ({ id: 'week' + (scope ?? ''), window: 'week', used, resetsAt, ...(scope ? { scope } : {}) })
const report = (rows: UsageRow[], limits: PlanLimit[] | null, change: Partial<UsageReport> = {}): UsageReport => ({ at: 1, reading: null, whole: true, rows, projects: [{ id: 'p1', name: 'Loja' }, { id: 'p2', name: 'Relay' }], agents: [{ agent: 'claude', limits, limitsAt: 1, ...(limits ? {} : { limitsWhy: { text: 'O Claude Code não informou os limites agora.' } }) }], ...change })
const machine = (name: string, body: UsageReport): MachineReport => ({ pc: name.toLowerCase(), name, report: body })

it('soma por modelo, máquina e projeto, do maior para o menor, e só o período pedido', () => {
  const all = [machine('Casa', report([row('claude', 'claude-opus-5-6', 'p1', 10, 1), row('claude', 'claude-opus-5-6', 'p2', 5), row('codex', null, 'p2', 100)], null)), machine('VPS', report([row('claude', 'claude-opus-5-6', 'p1', 7)], null))]
  expect(totals(all, 'month', 'model').map(item => [item.agent, item.tokens.output])).toEqual([['codex', 100], ['claude', 22]])
  expect(totals(all, 'month', 'model')[0]!.name).toBe('Modelo não informado')
  expect(totals(all, 'month', 'project').map(item => [item.name, item.tokens.output])).toEqual([['Relay', 105], ['Loja', 17]])
  expect(totals(all, 'month', 'machine').map(item => [item.name, item.tokens.output])).toEqual([['Casa', 115], ['VPS', 7]])
  expect(sum(totals(all, 'today', 'model')).output).toBe(1)
  expect(sum(totals(all, 'month', 'model', 'p1')).output).toBe(17)
})
it('a mesma conta em duas máquinas aparece uma vez, com a leitura mais nova; contas diferentes dizem de onde são', () => {
  const later = report([], [week(60, soon + 1000)]); later.agents[0]!.limitsAt = 2
  expect(limitsOf([machine('Casa', report([], [week(50)])), machine('VPS', later)]).map(item => [item.limits[0]!.used, item.where])).toEqual([[60, undefined]])
  expect(limitsOf([machine('Casa', report([], [week(50)])), machine('VPS', report([], [week(9, soon + 9e7)]))]).map(item => item.where)).toEqual(['Casa', 'VPS'])
  expect(limitsOf([machine('Casa', report([], null)), machine('VPS', report([], [week(9)]))])).toHaveLength(1)
  expect(tightest([week(10), week(80, soon, 'Fable'), week(null, soon, 'x')]).map(item => item.used)).toEqual([80])
})
it('as contas do mesmo agente ficam juntas, e o resumo mostra a mais apertada delas', async () => {
  const agy = (used: number, at: number) => [{ agent: 'antigravity', limitsAt: 1, limits: [week(used, at)] }], both = [machine('Casa', report([], null, { agents: [{ agent: 'claude', limitsAt: 1, limits: [week(5)] }, ...agy(10, soon)] })), machine('VPS', report([], null, { agents: agy(80, soon + 9e7) }))]
  expect(byAgent(limitsOf(both)).map(list => list.map(item => [item.agent, item.where]))).toEqual([[['claude', undefined]], [['antigravity', 'Casa'], ['antigravity', 'VPS']]])
  mount(<UsageMini reports={both} />)
  expect(screen.getByText('Antigravity: 80%, Semana')).toBeInTheDocument()
  expect(screen.queryByText('Antigravity: 10%, Semana')).toBeNull()
})
it('o Codex só aparece com a conta conectada', () => {
  const codex = (text: string | null) => connected(limitsOf([machine('Casa', report([], null, { agents: [{ agent: 'codex', limits: text === null ? [week(7)] : null, ...(text ? { limitsWhy: { text } } : {}) }] }))])).length
  expect([null, 'O Codex não informou os limites desta conta.', 'Conecte o Codex desta máquina em Ajustes, Contas e Drive.', 'O agente não está instalado nesta máquina.', 'Perguntando ao agente…'].map(codex)).toEqual([1, 1, 0, 0, 0])
})

beforeEach(() => { localStorage.clear(); enter(pc()); online() })
afterEach(leave)
const box = (body: unknown) => {
  const request = vi.spyOn(api, 'request')
  if (body instanceof Error) request.mockRejectedValue(body); else request.mockResolvedValue(body as never)
  mount(<UsageBox />, '/', queries => { queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })) })
  return request
}
it('mostra o limite com a hora de renovar e abre o total no mesmo lugar', async () => {
  box(report([row('claude', 'claude-opus-5-6', 'p1', 3000, 1200)], [week(81)]))
  expect(await screen.findByText('hoje: 1,2 mil tokens')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: /^Uso dos agentes/ }))
  const limits = screen.getByRole('list', { name: 'Limites dos agentes' })
  expect(within(limits).getByRole('meter', { name: 'Semana' })).toHaveAttribute('aria-valuenow', '81')
  expect(limits).toHaveTextContent(/renova/)
  await userEvent.click(screen.getByRole('tab', { name: '30 dias' }))
  expect(screen.getByText('3 mil tokens')).toBeVisible()
  expect(screen.getByText('O custo por período não é informado pelos agentes.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: /^Uso dos agentes/ }))
  expect(screen.queryByRole('tab')).toBeNull()
  expect(screen.queryByRole('list', { name: 'Limites dos agentes' })).toBeNull()
})
it('sem limite informado diz o motivo, e não zero', async () => {
  box(report([], null, { whole: false }))
  await userEvent.click(await screen.findByRole('button', { name: /limite não informado/ }))
  const limits = screen.getByRole('list', { name: 'Limites dos agentes' })
  expect(limits).toHaveTextContent('O Claude Code não informou os limites agora.')
  expect(limits).not.toHaveTextContent('%')
  await userEvent.click(screen.getByRole('button', { name: /limite não informado/ }))
})
it('máquina que ainda não conta o uso não mostra nada', async () => {
  const request = box(new api.ApiError('Sessão não encontrada.', 404))
  await vi.waitFor(() => expect(request).toHaveBeenCalled())
  expect(screen.queryByText('Uso dos agentes')).toBeNull()
})
it('começa recolhido, só com o resumo por cota; aberto, o Antigravity mostra a cota do Gemini e a do Claude, cada uma com as janelas dela', async () => {
  const five = (used: number, scope: string): PlanLimit => ({ id: '5h' + scope, window: '5h', used, scope, resetsAt: soon })
  box(report([], null, { agents: [{ agent: 'antigravity', limitsAt: 1, limits: [five(12, 'Gemini Models'), week(24, soon, 'Gemini Models'), five(61, 'Claude and GPT models'), { id: '3p-weekly', window: 'week', used: 8, scope: 'Claude and GPT models' }] }] }))
  const button = await screen.findByRole('button', { name: /^Uso dos agentes/ })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByText('Antigravity Gemini: 24%, Semana')).toBeInTheDocument()
  expect(screen.getByText('Antigravity Claude/GPT: 61%, 5 horas')).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Limites dos agentes' })).toBeNull()
  await userEvent.click(button)
  const limits = screen.getByRole('list', { name: 'Limites dos agentes' })
  const gemini = within(limits).getByRole('group', { name: 'Gemini Models' }), claude = within(limits).getByRole('group', { name: 'Claude and GPT models' })
  expect(within(gemini).getAllByRole('meter').map(item => item.getAttribute('aria-valuenow'))).toEqual(['12', '24'])
  expect(within(claude).getAllByRole('meter').map(item => item.getAttribute('aria-valuenow'))).toEqual(['61', '8'])
  // Um plano com uma cota só continua com o mais apertado de cada janela.
  expect(quotas([week(10), week(80, soon, 'Fable')])).toBeNull()
})
