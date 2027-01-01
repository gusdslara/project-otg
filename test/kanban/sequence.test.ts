import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { scopeKanban } from '../../src/kanban-scope.ts'
import { act, claim, claimable, limited, move, order, situationOf, type Before, type Context } from '../../src/kanban/domain.ts'
import { migrationFiles, migrate } from '../../src/kanban/migrate.ts'
import { scene } from './scene.ts'
import { cardOf, database, errors, kanban, projectOf, skip, startPostgres, stopCluster, verdict, type World } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

const project = projectOf()
const beforeOf = (patch: Partial<Before> = {}): Before => ({ id: 'a', number: 82, title: 'Anterior', column: 'coding', situation: 'working', project: null, ...patch })
const around: Context = { now: 100, paused: false, reason: null, seen: () => true }
const claimed = async (w: World, id = 'casa', capacity = 5): Promise<number[]> => (await w.host('claim', { capacity }, id)).body.jobs.map((job: Data) => job.card.number)
/** What a machine, of any version, tells: only the facts of the card matter here. */
const facts = (w: World, id: string, values: string) => w.query('update kanban.cards set ' + values + ' where id = $1', [id])
const conclude = (w: World, id: string) => facts(w, id, "board_column = 'delivered', stage = 'done', flag = null, hold = null, lease_until = null")
const put = async (w: World, id: string, before: string | null) => w.client('PATCH', '/cards/' + id, { version: (await w.card(id)).version, after: before })
const series = async (w: Pick<World, 'create'>, project: string, titles: string[], column = 'todo') => {
  const made: Data[] = []
  for (const title of titles) made.push(await w.create(project, { title, column, ...(made.length ? { after: made.at(-1)!.id } : {}) }))
  return made
}

test('mover para A fazer libera; quem já estava lá continua esperando, e o limite de uso ainda segura a fila', () => {
  const moved = move(cardOf(), 'todo', 0).card, old = cardOf({ column: 'todo' })
  assert.deepEqual([claimable(moved, project, 0), claimable(old, project, 0)], [true, false])
  assert.equal(situationOf(old, project, around).text, 'Espera você liberar.')
  // Changing its place in the column is not putting it there.
  assert.equal(claimable(move(old, 'todo', 0).card, project, 0), false)
  assert.equal(claimable(act(old, 'start', project, 0).card, project, 0), true)
  const limits = [{ agent: 'claude', model: null, at: 500 }]
  assert.deepEqual([limited(moved, project, limits), limited(act(old, 'start', project, 0).card, project, limits)], [500, null])
  // The switch of the project still holds everything, and the card says so.
  const off = { ...project, enabled: false }
  assert.equal(claimable(moved, off, 0), false)
  assert.deepEqual(situationOf(moved, off, around), { situation: 'paused', text: 'A automação deste projeto está desligada.' })
  for (const card of [claim(moved, project, 10).card, move(moved, 'ideas', 0).card, act(moved, 'cancel', project, 0).card]) assert.equal(card.queued, false)
})

test('quem espera diz por qual card e por quê; só Concluído solta', () => {
  const card = cardOf({ column: 'todo', queued: true })
  const says = (patch: Partial<Before>) => { const before = beforeOf(patch); assert.equal(claimable(card, project, 0, false, before), false); return situationOf(card, project, around, before) }
  const cases: [Partial<Before>, string][] = [
    [{}, 'em andamento'], [{ situation: 'queued' }, 'na fila'], [{ situation: 'question' }, 'precisa de você'], [{ situation: 'blocked' }, 'precisa de você'], [{ situation: 'error' }, 'falhou'],
    [{ situation: 'paused' }, 'parado'], [{ situation: 'interrupted' }, 'parado'], [{ situation: 'offline' }, 'sem conexão'], [{ column: 'review', situation: 'publish' }, 'precisa de você'],
    [{ column: 'ideas', situation: 'idle' }, 'em Ideias'], [{ column: 'todo', situation: 'idle' }, 'não foi liberado'], [{ column: 'ready', situation: 'done' }, 'você concluir'],
  ]
  for (const [patch, why] of cases) {
    const { situation, text } = says(patch)
    assert.equal(situation, 'queued')
    assert.match(text, /^Espera o card #82, /)
    assert.ok(text.includes(why), text)
  }
  assert.equal(claimable(card, project, 0, false, beforeOf({ column: 'delivered', situation: 'delivered' })), true)
  // Asking for it to begin now does not jump the sequence either.
  assert.equal(claimable(act(cardOf({ column: 'todo' }), 'start', project, 0).card, project, 0, false, beforeOf()), false)
})

test('a ordem recusa o próprio card, a volta, o arquivado, o que já começou e o card de conversa', () => {
  const refuse = (words: RegExp, work: () => unknown) => assert.throws(work, (error: any) => error.status === 409 && words.test(error.message))
  const a = cardOf({ id: 'a', number: 1 }), b = cardOf({ id: 'b', number: 2, afterId: 'a' })
  refuse(/depois dele mesmo/, () => order(a, a))
  refuse(/#2 já vem depois deste/, () => order(a, b, [a]))
  refuse(/arquivado/, () => order(a, { ...b, archivedAt: 1 }))
  refuse(/antes de a IA começar/, () => order(cardOf({ column: 'coding' }), b))
  refuse(/acompanha uma conversa/, () => order(cardOf({ origin: 'session' }), b))
  assert.deepEqual(order(b, a), [], 'igual não é notícia')
  assert.deepEqual([order(cardOf({ id: 'c' }), b, [a])[0]!.text, order(b, null)[0]!.text], ['Vem depois do card #2.', 'Saiu da sequência.'])
})

test('com o motor: a série anda sozinha, um de cada vez e na ordem, sem início automático, e a conversa de cada um só nasce na vez dele', { skip }, async () => {
  const open: string[] = []
  const s = await scene(async message => {
    if (message.role === 'reviewer') return verdict(message.text)
    open.push((await Promise.all(made.map(({ id }) => s.card(id)))).map(card => card.column + (card.session ? '+' : '')).join(' '))
    writeFileSync(join(message.cwd, message.cwd.split('/').at(-1) + '.txt'), 'feito\n')
  }, { autoStart: false })
  const made = await series(s, s.project.id, ['Um', 'Dois', 'Três'], 'ideas')
  // The last ones go first to A fazer, and ahead in the column: the sequence is what counts.
  for (const { id } of made.toReversed()) assert.equal((await s.move(id, 'todo')).status, 200)
  const last = await s.drive(s.start(), made[2]!.id, s.settled)
  assert.equal(last.column, 'delivered')
  assert.deepEqual(open, ['coding todo todo', 'delivered+ coding todo', 'delivered+ delivered+ coding'])
  await s.close()
})

test('o relay segura a fila para qualquer máquina: a antiga, que não conhece a sequência, não recebe o card antes da vez', { skip }, async () => {
  const w = await kanban(), app = await w.project(), [a, b, c] = await series(w, app.id, ['82', '83', '84'])
  // This is the whole conversation of a machine of any version: it asks, and only works on what it gets.
  assert.deepEqual(await claimed(w), [a!.number])
  for (const stop of ["flag = 'needs_you', hold = 'question', flag_reason = 'Qual?'", "flag = 'paused', hold = 'paused', flag_reason = 'Pausado por você.'", "flag = 'failed', hold = 'other', flag_reason = 'Testes.'"]) {
    await facts(w, a!.id, stop + ', lease_until = null')
    await w.service.sweep()
    assert.deepEqual(await claimed(w), [], stop)
    const waiting = await w.card(b!.id)
    assert.deepEqual([waiting.after.number, waiting.after.title, waiting.situation], [a!.number, '82', 'queued'])
    assert.match(waiting.situationText, new RegExp('^Espera o card #' + a!.number + ', que (precisa de você|está parado|falhou)\\.$'))
  }
  assert.deepEqual((await w.service.cardsOf('casa')).filter(item => item.claimable), [], 'quem decide se a máquina pode parar não conta com ele')
  await conclude(w, a!.id)
  assert.deepEqual(await claimed(w), [b!.number])
  assert.equal((await w.card(c!.id)).after.number, b!.number)
  await w.service.close()
})

test('uma fila comprida que espera não esconde o card livre de outro projeto', { skip }, async () => {
  const w = await kanban(), app = await w.project(), other = await w.project({}, '/repos/site', 'casa', 'dono/site')
  const held = await w.create(app.id, { column: 'ideas' })
  for (let i = 0; i < 105; i++) await w.create(app.id, { after: held.id, priority: 'high' })
  const free = await w.create(other.id, { priority: 'low' })
  assert.deepEqual(await claimed(w), [free.number])
  await w.service.close()
})

test('anterior arquivado passa a vez para o de antes dele; apagado ou sem ninguém antes, solta', { skip }, async () => {
  const w = await kanban(), app = await w.project(), [a, b, c] = await series(w, app.id, ['82', '83', '84'])
  assert.deepEqual(await claimed(w), [a!.number])
  assert.equal((await w.act(b!.id, 'archive')).status, 200)
  assert.deepEqual([(await w.card(c!.id)).after.number, await claimed(w)], [a!.number, []], '84 não corre junto com 82')
  await facts(w, a!.id, 'lease_until = null')
  assert.equal((await w.act(a!.id, 'archive')).status, 200)
  assert.equal((await w.card(c!.id)).after, null)
  assert.deepEqual(await claimed(w), [c!.number])
  const [d, e] = await series(w, app.id, ['x', 'y'])
  await w.query('delete from kanban.events where card_id = $1', [d!.id])
  await w.query('delete from kanban.cards where id = $1', [d!.id])
  await facts(w, c!.id, 'lease_until = null, flag = \'paused\'')
  assert.deepEqual([(await w.card(e!.id)).after, await claimed(w)], [null, [e!.number]])
  await w.service.close()
})

test('a volta é recusada também por dentro de um arquivado e com dois pedidos ao mesmo tempo; desfazer solta', { skip }, async () => {
  const w = await kanban(), app = await w.project(), [a, b, c] = await series(w, app.id, ['a', 'b', 'c'], 'ideas')
  const direct = await put(w, a!.id, b!.id), around = await put(w, a!.id, c!.id)
  assert.deepEqual([direct.status, around.status, (await put(w, a!.id, a!.id)).status], [409, 409, 409])
  assert.match(around.body.error, new RegExp('#' + c!.number + ' já vem depois deste'))
  await w.act(b!.id, 'archive')
  assert.equal((await put(w, a!.id, c!.id)).status, 409, 'o arquivado pode voltar, e a volta se fecharia')
  const [x, y] = [await w.create(app.id, { column: 'ideas' }), await w.create(app.id, { column: 'ideas' })]
  assert.deepEqual((await Promise.all([put(w, x.id, y.id), put(w, y.id, x.id)])).map(item => item.status).sort(), [200, 409])
  assert.equal((await put(w, x.id, '00000000-0000-4000-8000-00000000dead')).status, 404)
  const undone = await put(w, c!.id, null)
  assert.deepEqual([undone.status, undone.body.card.after], [200, null])
  assert.deepEqual((await w.events(c!.id)).map(item => item.text).slice(-2), ['Vem depois do card #' + b!.number + '.', 'Saiu da sequência.'])
  await w.move(x.id, 'todo'); await w.move(y.id, 'todo')
  const running = (await w.host('claim', { capacity: 1 })).body.jobs[0].card
  assert.equal((await put(w, running.id, c!.id)).status, 409)
  await w.service.close()
})

test('card de conversa pode vir antes: solta ao ser concluído; depois de outro, nunca', { skip }, async () => {
  const w = await kanban(), app = await w.project()
  const talk = (await w.host('session', { session: 's1', path: '/repos/app', title: 'Conversa', agent: 'claude', situation: 'working', situationText: 'Editando' })).body.card
  const next = await w.create(app.id, { after: talk.id })
  assert.deepEqual([next.after.situation, await claimed(w)], ['working', []])
  assert.equal((await put(w, talk.id, next.id)).status, 409)
  await w.client('POST', '/cards/' + talk.id + '/action', { action: 'conclude', force: true })
  assert.deepEqual(await claimed(w), [next.number])
  await w.service.close()
})

test('entre projetos a sequência vale, e quem não alcança o outro projeto só vê o número', { skip }, async () => {
  const w = await kanban(), app = await w.project(), site = await w.project({}, '/repos/site', 'notebook', 'dono/site')
  const first = await w.create(app.id, { title: 'Segredo' }), next = await w.create(site.id, { after: first.id })
  assert.deepEqual(await claimed(w, 'notebook'), [])
  const narrow = scopeKanban(w.service, { sees: ({ host }) => host === 'notebook', commands: () => true })
  const get = async (path: string) => (await narrow.handleClient({ method: 'GET', path: '/v1/kanban' + path, token: '' })).body
  const hidden = { ...next.after, title: null, project: null }
  assert.deepEqual([(await get('/board')).cards.map((card: Data) => card.after), (await get('/cards/' + next.id)).card.after], [[hidden], hidden])
  const told = (await narrow.events()).events.filter(item => item.type === 'card')
  assert.deepEqual([JSON.stringify(told).includes('Segredo'), told.length > 0], [false, true])
  const ask = (method: string, path: string, body: Data) => narrow.handleClient({ method, path: '/v1/kanban' + path, token: '', requestId: 'r' + Math.random(), body })
  assert.equal((await ask('POST', '/cards', { title: 'x', project: site.id, after: first.id })).status, 404)
  assert.equal((await ask('PATCH', '/cards/' + next.id, { version: next.version, after: first.id })).status, 404)
  await conclude(w, first.id)
  assert.deepEqual(await claimed(w, 'notebook'), [next.number])
  await w.service.close()
})

test('quem espera é avisado quando o anterior muda de estado, de nome ou termina', { skip }, async () => {
  const w = await kanban(), app = await w.project(), [a, b] = await series(w, app.id, ['82', '83'])
  const news = async (work: () => Promise<unknown>) => {
    const { seq } = await w.service.events()
    await work()
    return (await w.service.events({ after: seq })).events.filter(item => item.type === 'card' && item.card.id === b!.id).map(item => [item.card.after?.title, item.card.after?.situation])
  }
  assert.deepEqual(await news(() => claimed(w)), [['82', 'working']])
  assert.deepEqual(await news(() => w.act(a!.id, 'pause')), [['82', 'paused']])
  assert.deepEqual(await news(async () => w.client('PATCH', '/cards/' + a!.id, { version: (await w.card(a!.id)).version, title: 'Outro nome' })), [['Outro nome', 'paused']])
  assert.deepEqual(await news(() => w.act(a!.id, 'archive')), [[undefined, undefined]])
  await w.service.close()
})

test('atualizar não dispara o que já estava em A fazer: só o que for posto lá depois começa', { skip }, async () => {
  const url = await database(), late = migrationFiles(new URL('../../src/kanban/later/', import.meta.url)), { default: pg } = await import('pg')
  const old = new pg.Client({ connectionString: url })
  await old.connect()
  const LATER = { schema: 'kanban_later', role: 'otg_kanban_app', lock: 7_061_202_612, name: 'do Kanban' }
  await migrate(old)
  await migrate(old, late.filter(file => !file.name.includes('sequencia')), LATER)
  const tenant = '00000000-0000-4000-8000-000000000001', agent = JSON.stringify({ agent: 'claude', model: null, effort: null })
  await old.query("insert into kanban.tenants (id, slug, card_number) values ($1, 'x', 1)", [tenant])
  const { rows: [app] } = await old.query("insert into kanban.projects (tenant_id, id, host, path, name, repo, enabled, coder, reviewer) values ($1, gen_random_uuid(), 'casa', '/repos/app', 'app', 'dono/app', true, $2, $2) returning id", [tenant, agent])
  const { rows: [kept] } = await old.query("insert into kanban.cards (tenant_id, id, number, title, board_column, stage, position, project_id, created_at, updated_at) values ($1, gen_random_uuid(), 1, 'Antigo', 'todo', 'idle', 1, $2, now(), now()) returning id", [tenant, app.id])
  await old.end()
  const w = await kanban({ databaseUrl: url })
  assert.deepEqual([await claimed(w), (await w.card(kept.id)).situationText, (await w.card(kept.id)).release], [[], 'Espera você liberar.', null])
  const idea = await w.create(app.id, { column: 'ideas' })
  assert.deepEqual(await claimed(w), [])
  assert.equal((await w.move(idea.id, 'todo')).body.card.release, 'turn')
  assert.deepEqual(await claimed(w), [idea.number])
  await facts(w, idea.id, "lease_until = null, flag = 'paused'")
  assert.equal((await w.act(kept.id, 'start')).body.card.release, 'now')
  assert.deepEqual(await claimed(w), [1])
  await w.service.close()
})

test('automação desligada segura o que foi movido, e ligar faz a fila andar', { skip }, async () => {
  const w = await kanban(), app = await w.project({ enabled: false }), card = await w.create(app.id, { column: 'ideas' })
  const moved = (await w.move(card.id, 'todo')).body.card
  assert.deepEqual([moved.situation, moved.situationText, moved.release, await claimed(w)], ['paused', 'A automação deste projeto está desligada.', 'turn', []])
  await w.client('PATCH', '/projects/' + app.id, { enabled: true })
  assert.deepEqual(await claimed(w), [card.number])
  await w.service.close()
})
