import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { localApi } from '../../src/engine/api.ts'
import type { Api } from '../../src/engine/ports.ts'
import { startSessionCards } from '../../src/session-cards.ts'
import { hostApp } from '../host-app.ts'
import { errors, kanban, skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { person } from '../people.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

async function world() {
  const w = await kanban(), app = hostApp({ config: { relay: { url: 'https://otg.exemplo.com' } } })
  const line = { lose: 0, old: false }, local = localApi('casa', w.service.handleHost)
  const api: Api = { async call(action, ...rest) {
    if (action === 'card' && line.old) return { status: 404, body: { error: 'Operação inexistente.' } }
    const answer = await local.call(action, ...rest)
    if (action === 'card' && line.lose-- > 0) throw new Error('a resposta se perdeu')
    return answer
  } }
  const cards = startSessionCards({ host: app.host, store: app.store, api, title: async () => null, delayMs: 5, pollMs: 20, retryMs: 5 })
  return { app, line, cards, board: async (): Promise<Data[]> => (await w.client('GET', '/board')).body.cards, client: w.client, events: w.events,
    general: async (text: string) => { const { session } = (await app.call('POST', 'start', { kind: 'general', agent: 'antigravity', text })).body; await app.line(session.id, 'done'); return session as Data },
    toCard: (session: string, extra = {}, body: Data = {}) => app.call('POST', 'session', { session, action: 'to-card', project: 'otg', ...body }, extra),
    async close() { await cards.stop(); app.close(); await w.service.close() } }
}

test('dez mensagens em uma conversa geral não criam card; "transformar em card" cria um só', { skip }, async () => {
  const s = await world()
  try {
    const session = await s.general('mensagem 1: ver o disco com a senha=supersecreta123')
    for (let index = 2; index <= 10; index++) {
      assert.equal((await s.app.call('POST', 'message', { session: session.id, text: 'mensagem ' + index })).status, 202)
      await until(async () => s.app.prompts().length === index && s.app.store.get(session.id).status === 'pronta')
    }
    await wait(150)
    assert.deepEqual([await s.board(), s.app.store.messages(session.id).filter(row => row.role === 'user').length], [[], 10])
    // Uma sessão de projeto, no mesmo lugar, ganha o dela: a ponte está ligada.
    await s.app.start('com projeto')
    await until(async () => (await s.board()).length === 1)

    const requestId = randomUUID(), [first, twin] = await Promise.all([s.toCard(session.id, { requestId }), s.toCard(session.id)])
    assert.deepEqual([first.status, twin.status], [200, 200], first.body.error)
    const { card } = first.body
    for (const again of [twin, await s.toCard(session.id, { requestId }), await s.toCard(session.id)]) assert.deepEqual(again.body.card, card)
    const made = (await s.board()).filter(item => item.origin === 'board')
    assert.deepEqual(made.map(item => [item.id, item.column, item.session]), [[card.id, 'ideas', null]])
    const full = (await s.client('GET', '/cards/' + card.id)).body.card
    assert.match(full.spec, /mensagem 1: ver o disco/)
    assert.match(full.spec, /Feito: mensagem 10/)
    assert.ok(full.spec.includes('https://otg.exemplo.com/#/s/casa/' + session.id))
    assert.ok(!JSON.stringify([full, await s.events(card.id)]).includes('supersecreta123'))
    assert.equal((await s.app.line(session.id)).cardRef.id, card.id)
    // A conversa continua geral, e o que se fala nela depois não vai para o card.
    await s.app.call('POST', 'message', { session: session.id, text: 'assunto particular' })
    await until(() => s.app.prompts().includes('assunto particular') && s.app.store.get(session.id).status === 'pronta')
    await wait(100)
    assert.ok(!JSON.stringify([(await s.client('GET', '/cards/' + card.id)).body, await s.events(card.id)]).includes('assunto particular'))
  } finally { await s.close() }
})

test('resposta perdida: repetir o pedido encontra o mesmo card, mesmo com a conversa mudada', { skip }, async () => {
  const s = await world()
  try {
    const session = await s.general('instalar o Java')
    s.line.lose = 1
    const lost = await s.toCard(session.id)
    assert.deepEqual([lost.status, /não respondeu/.test(lost.body.error)], [503, true])
    await s.app.call('POST', 'session', { session: session.id, action: 'rename', title: 'Outro título' })
    assert.equal((await s.toCard(session.id)).status, 200)
    assert.equal((await s.board()).length, 1)
  } finally { await s.close() }
})

test('só conversa geral, só de quem abriu, só com permissão e com o Kanban ligado', { skip }, async () => {
  const s = await world()
  try {
    const session = await s.general('oi'), project = await s.app.start('com projeto')
    assert.equal((await s.toCard(project.id)).status, 409)
    assert.equal((await s.toCard(session.id, {}, { project: 'nada' })).status, 404)
    const { can, ...qa } = person('qa', { id: 'qa', projects: '*' })
    const mine = s.app.store.create('geral', 'antigravity', 'Da Quel', null, null, { owner: 'qa', kind: 'general' })
    const denied = await s.toCard(mine.id, { principal: { ...qa, can: [...can.filter(item => item !== 'cards.create'), 'sessions.write'] } })
    assert.deepEqual([denied.status, denied.body.capability], [403, 'cards.create'])
    assert.equal((await s.toCard(mine.id, { principal: person('admin', { id: 'ana' }) })).status, 404)
    s.line.old = true
    assert.match((await s.toCard(session.id)).body.error, /servidor do console/)
    await s.cards.stop()
    const off = await s.toCard(session.id)
    assert.deepEqual([off.status, off.body.error], [409, 'O Kanban não está ligado nesta máquina.'])
  } finally { await s.close() }
})
