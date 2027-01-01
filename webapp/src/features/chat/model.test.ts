import { expect, it } from 'vitest'
import { resolveAgents } from '@/lib/agents'
import type { AgentInfo, Session } from '@/lib/types'
import { session } from '@/test/helpers'
import { afterQueue, agentIn, agentInCards, changeNotices, effortsOf, findModel, fitEffort, nameOf, newRun, outgoing, queuedRun, savedRun, sessionRun, strayed } from './model'

const agents = resolveAgents({ agents: [
  { id: 'claude', name: 'Claude Code', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], models: [
    { id: 'default', label: 'Padrão', resolved: 'claude-opus-5-6', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }, { id: 'opus', label: 'Opus 5.6', resolved: 'claude-opus-5-6', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], contextWindow: 1_000_000 },
    { id: 'old', label: 'Opus 4.6', efforts: ['low', 'medium', 'high'], contextWindow: 200_000 }, { id: 'haiku', label: 'Haiku 4.5', efforts: [], contextWindow: 200_000 }] },
  { id: 'antigravity', name: 'Antigravity', efforts: ['low', 'high'], models: [{ id: 'default', label: 'Padrão' }, { id: 'gemini-helium', label: 'Gemini Helium', efforts: ['low', 'high'] }] },
  { id: 'codex', name: 'Codex', efforts: ['low', 'medium', 'high'], models: [{ id: 'default', label: 'Padrão' }, { id: 'gpt-a', label: 'GPT A', efforts: ['low', 'medium'], defaultEffort: 'medium' }, { id: 'gpt-b', label: 'GPT B', efforts: ['high'] }] },
] })
const of = (id: string) => agents.find(agent => agent.id === id)!
const claude = of('claude')
const used = (model: string, effort: string | null = 'high', label: string | null = null) => ({ model, label, effort, at: 1000 })
const talk = (change: Partial<Session>) => session({ model: null, effort: null, ...change })
const chosen = (agent: AgentInfo, row: Session, choice = {}, running = false) => { const run = sessionRun(agent, row, choice, running); return [run.model?.label, run.effort] }

it.each([['claude', 'haiku', []], ['antigravity', 'gemini-helium', ['low', 'high']], ['codex', 'gpt-a', ['low', 'medium']]])('%s: cada modelo oferece só os esforços que aceita', (agent, model, efforts) => {
  expect(effortsOf(of(agent), findModel(of(agent), model)).map(item => item.id)).toEqual(efforts)
})
it('sem lista do agente vêm os modelos conhecidos, e a tela sabe que não foi ele quem disse', () => {
  for (const agent of resolveAgents(undefined)) { expect(agent.models.length).toBeGreaterThan(1); expect(agent.listing.from).toBe('known'); expect(agent.noModels).toBe(true) }
  expect(claude.noModels).toBeUndefined()
})
it('esforço que o modelo não aceita cai para o mais perto, sem subir', () => {
  expect(fitEffort(claude, findModel(claude, 'old'), 'max')).toBe('high')
  expect(fitEffort(claude, findModel(claude, 'haiku'), 'max')).toBe('')
  expect(newRun(of('codex'), { model: 'gpt-a' }).effort).toBe('medium')
  expect(newRun(of('codex'), { model: 'sumiu', effort: 'high' })).toMatchObject({ model: { id: 'default' }, effort: 'high', gone: 'Sumiu' })
  // Sem a lista do agente não há como saber que o modelo saiu: o lembrado continua valendo.
  expect(newRun(resolveAgents(undefined)[1]!, { model: 'gemini-x', effort: 'high' })).toMatchObject({ model: { id: 'gemini-x', unlisted: true }, effort: 'high' })
})
it.each([['claude', used('claude-opus-5-6'), 'Opus 5.6'], ['antigravity', used('gemini-4-helium', 'high', 'Gemini Helium'), 'Gemini Helium'], ['codex', used('gpt-b'), 'GPT B']])('%s: a conversa abre com o modelo e o esforço da última resposta, em primeiro', (agent, last, label) => {
  const run = sessionRun(of(agent), talk({ external: true, used: last }), {}, false)
  expect([run.model?.label, run.effort, run.models[0]?.label]).toEqual([label, 'high', label])
})
it('o último turno vence o que foi pedido antes; durante a resposta vale o que foi pedido para ela', () => {
  const row = talk({ model: 'old', effort: 'low', used: used('claude-opus-5-6', 'max') })
  expect(chosen(claude, row)).toEqual(['Opus 5.6', 'max'])
  expect(chosen(claude, row, {}, true)).toEqual(['Opus 4.6', 'low'])
  expect(chosen(claude, row, { model: 'haiku', effort: '' })).toEqual(['Haiku 4.5', ''])
})
it('o que o histórico não diz fica como não informado, e não como o padrão', () => {
  expect(chosen(claude, talk({ external: true, used: null }))).toEqual([undefined, ''])
  expect(chosen(claude, talk({ external: true, used: used('claude-opus-5-6', null) }))).toEqual(['Opus 5.6', ''])
  // Um modelo que saiu da lista continua com o nome dele.
  expect(chosen(claude, talk({ used: used('claude-opus-4-1') }))[0]).toMatch(/opus 4/i)
})
const said = (agent: AgentInfo, row: Session, choice: object, options: object = {}) => changeNotices(agent, sessionRun(agent, row, choice, false), { running: false, usage: { contextTokens: 420_000 }, ...options }).map(item => item.text).join(' ')
it('avisos da troca: só o que é verdade para o agente', () => {
  const row = talk({ used: used('claude-opus-5-6', 'max') })
  expect(said(claude, row, {})).toBe('')
  const small = said(claude, row, { model: 'old', effort: 'high' })
  expect(small).toContain('Vale a partir da próxima mensagem.')
  expect(small).toContain('A conversa tem 420 mil de contexto, e Opus 4.6 aceita 200 mil.')
  expect(small).toContain('lido de novo sem cache')
  expect(small).toContain('Opus 4.6 não aceita o esforço Max: ficou em High.')
  expect(said(claude, row, { model: 'haiku', effort: '' })).toContain('Haiku 4.5 não tem ajuste de esforço.')
  expect(said(claude, row, { model: 'opus', effort: 'low' })).toBe('Vale a partir da próxima mensagem. Parte do contexto pode ser lida de novo sem cache.')
  expect(said(claude, row, { model: 'opus', effort: 'low' }, { running: true })).toContain('A resposta em andamento segue como está.')
  for (const [id, from, to] of [['codex', 'gpt-a', 'gpt-b'], ['antigravity', 'default', 'gemini-helium']] as const) expect(said(of(id), talk({ used: used(from, 'high') }), { model: to, effort: 'high' })).toBe('Vale a partir da próxima mensagem.')
  expect(said({ ...of('codex'), switching: 'none' }, talk({ used: used('gpt-a', 'low') }), { model: 'gpt-b', effort: 'high' })).toBe('Codex não troca o modelo de uma conversa em andamento. Comece uma nova com GPT B.')
})
it('diz quando a última resposta usou outro modelo que não o pedido', () => {
  expect(strayed(claude, talk({ model: 'old', used: used('claude-opus-5-6') }))).toEqual({ asked: 'Opus 4.6', used: 'Opus 5.6' })
  // "opus" era outra versão quando a conversa foi feita, e continuar no terminal com outro modelo foi escolha da pessoa.
  expect(strayed(claude, talk({ model: 'opus', used: used('claude-opus-5-5') }))).toBeUndefined()
  expect(strayed(claude, talk({ model: 'old', finished: 1, used: { ...used('claude-opus-5-6'), at: 999_999 } }))).toBeUndefined()
  // O padrão pedido também é um modelo, quando o agente diz qual.
  expect(strayed(claude, talk({ model: 'default', used: used('claude-opus-4-6') }))).toEqual({ asked: 'Padrão (Opus 5.6)', used: 'Opus 4 6' })
  expect(strayed(of('codex'), talk({ model: 'default', used: used('gpt-a') }))).toBeUndefined()
  expect(nameOf(claude.models[0]!)).toBe('Padrão (Opus 5.6)')
})

const sent = (agent: AgentInfo, row: Session, choice: { model?: string; effort?: string } = {}, running = false) => outgoing(agent, row, sessionRun(agent, row, choice, running), Boolean(choice.model))
it('o envio leva o modelo que a tela mostra quando a máquina tem outro guardado', () => {
  // A troca para "old" falhou antes de responder: a tela mostra o da última resposta.
  const failed = talk({ model: 'old', effort: 'low', used: used('claude-opus-5-6') })
  expect(chosen(claude, failed)).toEqual(['Opus 5.6', 'high'])
  expect(sent(claude, failed)).toEqual({ model: 'claude-opus-5-6', effort: 'high' })
  expect(sent(claude, failed, { model: 'old', effort: 'low' })).toEqual({})
  expect(sent(of('codex'), talk({ model: 'gpt-b', effort: 'high', used: used('gpt-a', 'low') }))).toEqual({ model: 'gpt-a', effort: 'low' })
  expect(sent(of('antigravity'), talk({ model: 'outro', used: used('gemini-4-helium', 'high', 'Gemini Helium') }))).toEqual({ model: 'gemini-helium', effort: 'high' })
  // Igual ao guardado, nada precisa ir; o que não se sabe, ou o agente não tem mais, não é pedido.
  expect(sent(claude, talk({ model: 'opus', effort: 'high', used: used('claude-opus-5-6') }))).toEqual({})
  expect(sent(claude, talk({ effort: 'high', used: used('claude-opus-5-6') }))).toEqual({})
  expect(sent(claude, talk({ external: true, used: null }))).toBeUndefined()
  expect(sent(of('antigravity'), talk({ used: used('saiu-da-lista') }))).toBeUndefined()
})
it('modelo sem ajuste de esforço apaga o esforço guardado', () => expect(sent(claude, talk({ model: 'opus', effort: 'high', used: used('claude-opus-5-6') }), { model: 'haiku', effort: '' })).toEqual({ model: 'haiku', effort: null }))
it('Padrão só é oferecido em uma conversa que já existe quando se sabe qual é, e aí é uma troca de verdade', () => {
  const ids = (agent: AgentInfo, row: Session) => sessionRun(agent, row, {}, false).models.map(item => item.id)
  expect(ids(claude, talk({ used: used('claude-sonnet-5-6') }))).toContain('default')
  expect(ids(of('codex'), talk({ used: used('gpt-a') }))).toEqual(['gpt-a', 'gpt-b'])
  // Sem nada respondido ainda, o padrão é o que ela tem.
  expect(ids(of('codex'), talk({}))).toEqual(['default', 'gpt-a', 'gpt-b'])
  expect(sent(claude, talk({ effort: 'high', used: used('claude-sonnet-5-6') }), { model: 'default', effort: 'high' })).toEqual({ model: 'default', effort: 'high' })
})
it('com a IA ocupada, a próxima mensagem segue a última da fila, e a fila diz o modelo que não é o de agora', () => {
  const row = talk({ model: 'opus', effort: 'high', used: used('claude-opus-5-6') }), item = (model: string | null, effort: string | null) => ({ id: 'q', text: 'x', run: { model, effort } })
  const next = afterQueue(row, [item('old', 'low'), { id: 'q2', text: 'de uma máquina antiga' }], true)
  expect(chosen(claude, next, {}, true)).toEqual(['Opus 4.6', 'low'])
  expect(sent(claude, next, {}, true)).toEqual({})
  expect(afterQueue(row, [item('old', 'low')], false)).toBe(row)
  expect([item('opus', 'high'), item('haiku', null), item(null, 'low')].map(entry => queuedRun(claude, row, entry))).toEqual([undefined, 'Haiku 4.5', 'Padrão (Opus 5.6) · Low'])
})
it('salvo em projeto ou card: aparece como está, mesmo fora da lista, sem esforço ou antes de a lista chegar', () => {
  const shown = (agent: AgentInfo, model: string | null, effort: string | null) => { const run = savedRun(agent, { agent: agent.id, model, effort }); return [nameOf(run.model!), run.effort, run.model!.unlisted ?? false, run.models[0] === run.model || run.models.includes(run.model!)] }
  expect(shown(claude, 'opus', null)).toEqual(['Opus 5.6', '', false, true])
  expect(shown(claude, 'claude-sonnet-4-5', 'high')).toEqual(['Sonnet 4 5', 'high', true, true])
  expect(shown(of('antigravity'), 'neon', 'high')).toEqual(['Neon', 'high', true, true])
  expect(shown(resolveAgents(undefined)[0]!, 'claude-haiku-5-5', 'high')).toEqual(['Haiku 5.5', 'high', true, true])
  expect(shown(claude, null, null)).toEqual(['Padrão (Opus 5.6)', '', false, true])
})
it('o nome do padrão é o que vale ali: a configuração da pessoa não entra em card, e o projeto que escolhe o próprio não tem nome', () => {
  const [own] = resolveAgents({ agents: [{ id: 'claude', models: [{ id: 'default', label: 'Padrão', resolved: 'claude-haiku-5-5', cards: 'claude-opus-5-6' }, { id: 'opus', label: 'Opus 5.6', resolved: 'claude-opus-5-6', efforts: ['max'] }] }] })
  const project = { id: 'p1', name: 'Loja', ownDefault: ['claude'] }, name = (agent: AgentInfo) => nameOf(agent.models[0]!)
  expect([name(own!), name(agentInCards(own!, undefined)), name(agentIn(own!, project)), name(agentInCards(own!, project)), name(agentIn(of('codex'), project))]).toEqual(['Padrão (Haiku 5.5)', 'Padrão (Opus 5.6)', 'Padrão', 'Padrão', 'Padrão'])
  expect(agentInCards(own!, undefined).models[0]!.efforts).toEqual(['max'])
})
