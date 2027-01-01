import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { conversationTools } from '../../src/card-drafts.ts'
import type { Data } from '../../src/common.ts'
import { localApi } from '../../src/engine/api.ts'
import { createCardMcp } from '../../src/engine/mcp.ts'
import type { Api } from '../../src/engine/ports.ts'
import type { ConversationTools } from '../../src/host.ts'
import { startSessionCards } from '../../src/session-cards.ts'
import { hostApp } from '../host-app.ts'
import { errors, kanban, skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { person } from '../people.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

const FINDINGS = [{ title: 'Divide por zero', file: 'src/a.ts', line: 7, severity: 'important' }, { title: 'Nome trocado', file: 'src/b.ts' }]
async function world() {
  const w = await kanban(), app = hostApp({ config: { relay: { url: 'https://otg.exemplo.com' } } }), line = { lose: 0, old: false }, local = localApi('casa', w.service.handleHost), mcp = createCardMcp('segredo')
  const api: Api = { async call(action, ...rest) {
    // A panel of before the sequence does not know the field: it ignores it, and says nothing about it.
    if (line.old && action === 'card') rest[0] = { ...rest[0], after: undefined }
    const answer = await local.call(action, ...rest)
    if (action === 'card' && line.lose-- > 0) throw new Error('a resposta se perdeu')
    return answer
  } }
  const tokens: string[] = [], tools: ConversationTools = (...args) => { const made = conversationTools(mcp, 'http://127.0.0.1:1/mcp')(...args); tokens.push(made.mcp.token); return made }
  const cards = startSessionCards({ host: app.host, store: app.store, api, title: async () => null, delayMs: 5, pollMs: 20, retryMs: 5, tools })
  return { app, line, tokens, client: w.client, events: w.events, ideas: async (): Promise<Data[]> => (await w.client('GET', '/board')).body.cards.filter((card: Data) => card.origin === 'board'),
    make: (session: string, body: Data, extra = {}) => app.call('POST', 'session', { session, action: 'make-cards', ...body }, extra),
    rpc: (token: string, method: string, params: Data = {}) => mcp.handle({ method: 'POST', authorization: 'Bearer ' + token, body: { jsonrpc: '2.0', id: 1, method, params } }),
    async close() { await cards.stop(); app.close(); await w.service.close() } }
}

test('achados viram cards em Ideias, cada um uma vez só, e o achado guarda o card dele', { skip }, async () => {
  const s = await world()
  try {
    const session = await s.app.start('procure problemas')
    await s.app.line(session.id, 'done')
    const message = s.app.store.append(session.id, 'tool', 'ReportFindings', Date.now(), { tool: { id: 'r', name: 'ReportFindings', kind: 'other', title: 'Revisão', state: 'done', startedAt: 1, review: { findings: FINDINGS } } })!
    const cards = FINDINGS.map((item, finding) => ({ title: item.title, spec: 'Em ' + item.file + ', senha=supersecreta123', acceptance: ['Tem teste'], priority: finding ? 'low' : 'high', finding }))
    // The answer of the first card is lost: asking again does not make it twice.
    s.line.lose = 1
    assert.equal((await s.make(session.id, { message, cards })).status, 503)
    const made = await s.make(session.id, { message, cards })
    assert.deepEqual([made.status, made.body.cards.map((card: Data) => card.title)], [201, ['Divide por zero', 'Nome trocado']], made.body.error)
    assert.deepEqual((await s.ideas()).map(card => [card.title, card.column, card.priority]).sort(), [['Divide por zero', 'ideas', 'high'], ['Nome trocado', 'ideas', 'low']])
    assert.deepEqual(s.app.store.message(session.id, message)!.tool.review.findings.map((item: Data) => item.card.number), made.body.cards.map((card: Data) => card.number))
    const again = await s.make(session.id, { message, cards })
    assert.deepEqual([again.status, again.body.cards, (await s.ideas()).length], [200, [], 2])
    const { card } = (await s.client('GET', '/cards/' + made.body.cards[0].id)).body
    assert.deepEqual([card.acceptance.map((item: Data) => item.text), card.spec.includes('#/s/casa/' + session.id), card.spec.includes('supersecreta123')], [['Tem teste'], true, false])
    assert.match(JSON.stringify(await s.events(card.id)), /a partir de um achado de revisão/)
    const note = s.app.store.page(session.id).findLast(row => row.role === 'system')!
    assert.deepEqual([note.text, note.cards.length], ['2 cards criados em Ideias.', 2])
    assert.equal((await s.make(session.id, { message, cards: [{ title: 'x', finding: 9 }] })).status, 404)
  } finally { await s.close() }
})

test('a IA cria cards pela ferramenta da conversa, que fecha com o turno', { skip }, async () => {
  const s = await world()
  try {
    const session = await s.app.start('procure bugs e crie um card para cada, espera')
    const token = await until(() => s.tokens[0])
    assert.deepEqual((await s.rpc(token, 'tools/list')).body!.result.tools.map((tool: Data) => tool.name), ['create_cards', 'work_status', 'set_priority', 'pause_work', 'continue_work', 'split_work', 'open_subsession', 'team_status', 'decide_front', 'read_subsession'])
    const call = await s.rpc(token, 'tools/call', { name: 'create_cards', arguments: { cards: [{ title: 'Login aceita senha vazia', spec: 'src/login.ts:12' }] } })
    assert.match(call.body!.result.content[0].text, /^Criados em Ideias: #\d+ Login aceita senha vazia$/)
    assert.equal((await s.rpc(token, 'tools/call', { name: 'create_cards', arguments: { cards: [] } })).body!.result.isError, true)
    assert.deepEqual((await s.ideas()).map(card => card.title), ['Login aceita senha vazia'])
    await s.app.call('POST', 'interrupt', { session: session.id })
    await until(async () => (await s.rpc(token, 'tools/list')).status === 401)
  } finally { await s.close() }
})

test('a ferramenta de cards não aparece em conversa geral nem para quem não cria cards', { skip }, async () => {
  const s = await world()
  try {
    const general = (await s.app.call('POST', 'start', { kind: 'general', agent: 'antigravity', text: 'oi, espera' })).body.session
    assert.equal((await s.app.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'oi, espera' }, { principal: person('dev', { can: ['sessions.view', 'sessions.write'] }) })).status, 201)
    await until(() => s.tokens.length === 2)
    for (const token of s.tokens) {
      const names = (await s.rpc(token, 'tools/list')).body!.result.tools.map((tool: Data) => tool.name)
      assert.deepEqual([names.includes('work_status'), names.includes('create_cards')], [true, false])
    }
    // From a general conversation the person says which project.
    assert.equal((await s.make(general.id, { cards: [{ title: 'Trocar o disco' }] })).status, 400)
    assert.equal((await s.make(general.id, { project: 'otg', cards: [{ title: 'Trocar o disco' }] })).status, 201)
  } finally { await s.close() }
})

test('create_cards: em sequência, cada card vem depois do de antes, também quando a resposta de um se perde; sem o campo nada muda', { skip }, async () => {
  const s = await world()
  try {
    await s.app.start('crie a série, espera')
    const token = await until(() => s.tokens[0]), titles = ['Banco', 'Rota', 'Tela'], cards = titles.map(title => ({ title, spec: 'x' }))
    const ask = async (input: Data) => (await s.rpc(token, 'tools/call', { name: 'create_cards', arguments: input })).body!.result
    const order = async () => Object.fromEntries((await s.ideas()).map(card => [card.title, [card.column, card.after?.title ?? null]]))
    assert.match((await ask({ cards: [{ title: 'Solto', spec: 'x' }, { title: 'Outro', spec: 'x' }] })).content[0].text, /^Criados em Ideias: #/)
    assert.deepEqual(await order(), { Solto: ['ideas', null], Outro: ['ideas', null] })
    // The first answer is lost: asked again, the series goes on from the same card.
    s.line.lose = 1
    assert.equal((await ask({ cards, in_sequence: true })).isError, true)
    assert.match((await ask({ cards, in_sequence: true })).content[0].text, /^Criados em Ideias, em sequência \(.*\): #\d+ Banco; #\d+ Rota; #\d+ Tela$/)
    assert.deepEqual(await order(), { Solto: ['ideas', null], Outro: ['ideas', null], Banco: ['ideas', null], Rota: ['ideas', 'Banco'], Tela: ['ideas', 'Rota'] })
    s.line.old = true
    assert.match((await ask({ cards: [{ title: 'A', spec: 'x' }, { title: 'B', spec: 'x' }], in_sequence: true })).content[0].text, /A sequência não foi guardada/)
  } finally { await s.close() }
})
