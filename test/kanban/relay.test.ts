import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { createKanban, type KanbanEvent } from '../../src/kanban/index.ts'
import { migrate, migrateBoard, migrationFiles } from '../../src/kanban/migrate.ts'
import { cluster, database, errors, kanban, skip, startPostgres, stopCluster, until } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })
const sha = 'a'.repeat(40)
const query = async (url: string, work: (client: any) => Promise<unknown>) => {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try { return await work(client) } finally { await client.end() }
}

test('migrations aplicam uma vez, também com vários processos juntos, e recusam arquivo alterado', { skip }, async () => {
  const url = await database()
  const files = migrationFiles()
  const results = await Promise.all([1, 2, 3].map(() => query(url, client => migrate(client)))) as string[][]
  assert.equal(results.flat().length, files.length)
  assert.deepEqual(await query(url, client => migrate(client)), [])
  await assert.rejects(query(url, client => migrate(client, files.map(file => ({ ...file, sql: file.sql + '\n--' })))), /alterada/)
  await assert.rejects(query(url, client => migrate(client, [])), /versão mais nova/)
  const broken = await database()
  await assert.rejects(query(broken, client => migrate(client, [...files, { version: '29990101000000', name: 'x.sql', sql: 'create table kanban.x (a int); selec' }])))
  assert.equal(((await query(broken, client => client.query("select to_regclass('kanban.x') as x"))) as any).rows[0].x, null)
})

test('a pasta de migrations que a 0.3.1 confere fica como era nela: arquivo novo vai para src/kanban/later', { skip }, async () => {
  // Version 0.3.1 does not open over a file it does not know, and the panel must be able to go back to it.
  const known = ['20261223090000_kanban.sql', '20261224180000_v21.sql', '20261224230000_unknown_cost.sql']
  assert.deepEqual(migrationFiles().map(file => file.name), known)
  // Several services at once, several times: the file of one changes a table while another gives the permissions over it.
  let url = ''
  for (let turn = 0; turn < 8; turn++) {
    url = await database()
    const made = (await Promise.all([1, 2, 3, 4].map(() => query(url, client => migrateBoard(client)))) as string[][]).flat()
    assert.deepEqual(made.filter(name => !known.includes(name)), ['20261228030000_docs.sql', '20270101090000_sequencia.sql', '20270102100000_github.sql'])
  }
  assert.deepEqual(await query(url, client => migrateBoard(client)), [])
  assert.deepEqual(((await query(url, client => client.query('select name from kanban.schema_migrations order by 1'))) as any).rows.map((row: Data) => row.name), known)
})

test('um tenant não lê, altera nem apaga dados de outro, nem direto no banco', { skip }, async () => {
  const databaseUrl = await database()
  const a = await kanban({ databaseUrl })
  const b = await kanban({ databaseUrl, tenantId: randomUUID() })
  const project = await a.project()
  const card = await a.create(project.id)
  assert.deepEqual((await b.client('GET', '/board')).body.cards, [])
  assert.equal((await b.client('GET', '/cards/' + card.id)).status, 404)
  assert.equal((await b.client('PATCH', '/cards/' + card.id, { version: 1, title: 'x' })).status, 404)
  assert.equal((await b.act(card.id, 'archive')).status, 404)
  assert.equal((await b.client('POST', '/cards', { title: 'x', project: project.id })).status, 404)
  assert.deepEqual((await b.host('claim', { capacity: 3 })).body.jobs, [])
  await query(databaseUrl, async client => {
    await client.query('begin')
    await client.query('set local role otg_kanban_app')
    assert.equal((await client.query('select * from kanban.cards')).rowCount, 0)
    await client.query("select set_config('app.tenant_id', $1, true)", [randomUUID()])
    for (const table of ['tenants', 'projects', 'cards', 'events', 'feed', 'operations']) assert.equal((await client.query('select * from kanban.' + table)).rowCount, 0, table)
    assert.equal((await client.query("update kanban.cards set title = 'x'")).rowCount, 0)
    assert.equal((await client.query('delete from kanban.events')).rowCount, 0)
    await client.query('rollback')
  })
  assert.equal((await a.card(card.id)).title, 'Somar números')
  await a.service.close()
  await b.service.close()
})

test('funciona com um dono do banco sem superusuário', { skip }, async () => {
  const name = 'dono' + randomUUID().slice(0, 8)
  await cluster.admin('create role ' + name + " login password 'x' nosuperuser nobypassrls")
  await cluster.admin('create database ' + name + ' owner ' + name)
  const url = new URL(cluster.url(name))
  Object.assign(url, { username: name, password: 'x' })
  const world = await kanban({ databaseUrl: url.href })
  const card = await world.create((await world.project()).id)
  assert.equal(card.column, 'todo')
  await query(url.href, async client => assert.equal((await client.query('select * from kanban.cards')).rowCount, 0))
  await world.service.close()
})

test('versão concorrente: uma edição vence, a outra recebe 409 com o card atual', { skip }, async () => {
  const w = await kanban()
  const card = await w.create((await w.project()).id)
  const replies = await Promise.all(['A', 'B'].map(title => w.client('PATCH', '/cards/' + card.id, { version: card.version, title })))
  assert.deepEqual(replies.map(item => item.status).sort(), [200, 409])
  const lost = replies.find(item => item.status === 409)!
  assert.equal(lost.body.card.title, replies.find(item => item.status === 200)!.body.card.title)
  assert.equal((await w.client('PATCH', '/cards/' + card.id, { title: 'sem versão' })).status, 400)
  assert.equal((await w.client('POST', '/cards/' + card.id + '/move', { column: 'ideas', version: card.version })).status, 409)
  assert.equal((await w.client('POST', '/cards/' + card.id + '/move', { column: 'coding', version: lost.body.card.version })).status, 409)
  await w.service.close()
})

test('repetir a chave devolve a mesma resposta, mesmo em paralelo ou depois de um erro', { skip }, async () => {
  const w = await kanban()
  const project = await w.project()
  const body = { title: 'Uma vez', project: project.id }
  const replies = await Promise.all([1, 2, 3].map(() => w.client('POST', '/cards', body, 'mesma')))
  assert.equal(new Set(replies.map(item => item.body.card.id)).size, 1)
  assert.equal((await w.client('GET', '/board')).body.cards.length, 1)
  assert.equal((await w.client('POST', '/cards', { ...body, title: 'Outro' }, 'mesma')).status, 409)
  const id = replies[0].body.card.id
  assert.equal((await w.client('POST', '/cards/' + id + '/action', { action: 'publish' }, 'erro')).status, 409)
  assert.equal((await w.client('POST', '/cards/' + id + '/action', { action: 'publish' }, 'erro')).status, 409)
  assert.equal((await w.service.handleClient({ method: 'POST', path: '/v1/kanban/cards', token: '', body })).status, 400)
  await w.service.close()
})

test('ordem do quadro acompanha o cartão de referência, mesmo sem espaço entre posições', { skip }, async () => {
  const w = await kanban()
  const project = await w.project()
  const [a, b, c] = [await w.create(project.id, { title: 'a' }), await w.create(project.id, { title: 'b' }), await w.create(project.id, { title: 'c' })]
  for (let i = 0; i < 70; i++) assert.equal((await w.move(i % 2 ? b.id : c.id, 'todo', { before: i % 2 ? c.id : b.id })).status, 200)
  const titles = (await w.client('GET', '/board')).body.cards.map((card: Data) => card.title)
  assert.deepEqual(titles, ['a', 'b', 'c'])
  assert.ok(a.id)
  await w.service.close()
})

test('duas reservas simultâneas nunca pegam o mesmo card nem o mesmo repositório', { skip }, async () => {
  const w = await kanban()
  const app = await w.project({ autoStart: true })
  for (let i = 0; i < 3; i++) await w.create(app.id)
  const other = await w.project({ autoStart: true }, '/outro/app', 'notebook')
  await w.create(other.id)
  const jobs = (await Promise.all([1, 2, 3, 4].map(i => w.host('claim', { capacity: 3 }, i % 2 ? 'casa' : 'notebook')))).flatMap(item => item.body.jobs)
  assert.equal(jobs.length, 1)
  await w.service.close()
})

test('no máximo três cards por PC', { skip }, async () => {
  const w = await kanban()
  for (let i = 0; i < 5; i++) await w.create((await w.project({ autoStart: true }, '/repos/r' + i, 'casa', 'dono/r' + i)).id)
  const jobs = (await Promise.all([1, 2, 3].map(() => w.host('claim', { capacity: 3 })))).flatMap(item => item.body.jobs)
  assert.equal(jobs.length, 3)
  assert.equal((await w.client('GET', '/board')).body.controls.running, 3)
  await w.service.close()
})

test('reserva vencida pode ser retomada, e a cerca antiga é recusada', { skip }, async () => {
  let now = 1_000_000
  const w = await kanban({ now: () => now })
  await w.create((await w.project({ autoStart: true })).id)
  const [first] = (await w.host('claim')).body.jobs
  const held = [{ card: first.card.id, fence: first.fence }]
  now += 30_000
  assert.equal((await w.host('lease', { cards: held })).body.cards[0].ok, true)
  now += 59_000
  assert.equal((await w.host('claim')).body.jobs.length, 0)
  now += 2000
  const [second] = (await w.host('claim')).body.jobs
  assert.equal(second.card.stage, 'preparing')
  assert.ok(second.fence > first.fence)
  const report = (fence: number, host = 'casa') => w.host('report', { card: first.card.id, fence, stage: 'coding' }, host, randomUUID())
  const stale = await report(first.fence)
  assert.deepEqual([stale.status, stale.body.stale], [409, true])
  assert.equal((await w.host('lease', { cards: held })).body.cards[0].ok, false)
  assert.equal((await report(second.fence, 'intruso')).status, 404)
  assert.equal((await report(second.fence)).status, 200)
  // After a restart, whoever proves the current fence does not wait for the lease to end.
  const [third] = (await w.host('claim', { held: [{ card: first.card.id, fence: second.fence }] })).body.jobs
  assert.ok(third.fence > second.fence)
  await w.service.close()
})

test('relatório repetido não duplica evento nem anda duas vezes', { skip }, async () => {
  const w = await kanban()
  await w.create((await w.project({ autoStart: true })).id)
  const [job] = (await w.host('claim')).body.jobs
  const event = { key: 'plano', author: 'coder', kind: 'plan', text: 'fazer' }
  const body = { card: job.card.id, fence: job.fence, stage: 'coding', events: [event] }
  const replies = [await w.host('report', body, 'casa', 'r1'), await w.host('report', body, 'casa', 'r1'), await w.host('report', body, 'casa', 'r2')]
  assert.deepEqual(replies.map(item => item.status), [200, 200, 200])
  assert.equal((await w.events(job.card.id)).filter(item => item.kind === 'plan').length, 1)
  // The report that gives the card back may also lose its answer.
  const last = { card: job.card.id, fence: job.fence, release: true }
  assert.equal((await w.host('report', last, 'casa', 'fim')).status, 200)
  assert.equal((await w.host('report', last, 'casa', 'fim')).status, 200)
  assert.equal((await w.host('report', last, 'casa', 'outro')).body.stale, true)
  await w.service.close()
})

test('o relay repete as regras do merge contra um motor com defeito', { skip }, async () => {
  const w = await kanban()
  await w.create((await w.project({ autoStart: true, autoReview: true })).id)
  let [job] = (await w.host('claim')).body.jobs
  const report = (body: Data) => w.host('report', { card: job.card.id, fence: job.fence, ...body }, 'casa', randomUUID())
  assert.equal((await report({ stage: 'merging', sha })).status, 409)
  await report({ stage: 'coding' })
  await report({ stage: 'testing' })
  assert.equal((await report({ stage: 'opening_pr', patch: { tests: { state: 'failed', sha, summary: '' } } })).status, 409)
  await report({ stage: 'opening_pr', patch: { tests: { state: 'passed', sha, summary: '' } } })
  assert.equal((await report({ stage: 'waiting_review', patch: { pr: { number: 1, url: 'https://github.com/dono/app/pull/1', state: 'open' } } })).body.card.column, 'ready')
  ;[job] = (await w.host('claim')).body.jobs
  assert.deepEqual([job.card.column, job.card.stage], ['review', 'reviewing'])
  assert.equal((await report({ stage: 'merging', sha })).status, 409)
  const approved = { patch: { review: { state: 'approved', sha, summary: '' } } }
  assert.equal((await report({ stage: 'merging', sha: 'b'.repeat(40), ...approved })).status, 409)
  await w.client('POST', '/controls', { paused: true, reason: 'teste' })
  const stopped = (await report({ stage: 'merging', sha, ...approved })).body
  assert.deepEqual([stopped.stopped, stopped.card.stage], [true, 'reviewing'])
  assert.equal((await w.host('claim')).body.paused, true)
  await w.service.close()
})

test('eventos seguem em ordem para quem assina e podem ser retomados', { skip }, async () => {
  const w = await kanban()
  const seen: KanbanEvent[] = []
  const stop = w.service.subscribe(event => { seen.push(event) })
  const project = await w.project()
  await Promise.all(Array.from({ length: 12 }, (_, i) => w.create(project.id, { title: 'c' + i })))
  const { seq } = await w.service.events()
  await until(() => seen.at(-1)?.seq === seq)
  assert.deepEqual(seen.map(item => item.seq), seen.map(item => item.seq).toSorted((a, b) => a - b))
  assert.equal(new Set(seen.map(item => item.seq)).size, seen.length)
  assert.equal(seen.filter(item => item.type === 'card').length, 12)
  const middle = seen[5].seq
  const again = await w.service.events({ after: middle, epoch: w.service.epoch })
  assert.deepEqual(again.events, seen.filter(item => item.seq > middle))
  assert.equal((await w.service.events({ after: middle, epoch: 'outra' })).reset, true)
  assert.equal((await w.service.events({ after: seq + 10 })).reset, true)
  assert.equal((await w.client('GET', '/events?after=' + middle)).body.events.length, again.events.length)
  stop()
  await w.service.close()
})

test('comentário para a sessão chega ao PC uma vez e responde à pergunta da IA', { skip }, async () => {
  const w = await kanban()
  const card = await w.create((await w.project({ autoStart: true })).id)
  const [job] = (await w.host('claim')).body.jobs
  await w.host('report', { card: card.id, fence: job.fence, stage: 'coding' }, 'casa', randomUUID())
  await w.host('report', { card: card.id, fence: job.fence, flag: 'needs_you', hold: 'question', flagReason: 'Qual cor?' }, 'casa', randomUUID())
  assert.equal((await w.card(card.id)).flag, 'needs_you')
  assert.equal((await w.host('claim')).body.jobs.length, 0)
  await w.client('POST', '/cards/' + card.id + '/comment', { text: 'Azul', toSession: true })
  const [again] = (await w.host('claim')).body.jobs
  assert.equal(again.comments[0].text, 'Azul')
  assert.equal((await w.host('commands', { done: [again.comments[0].id] })).body.commands.length, 0)
  await w.service.close()
})

test('DNS de projeto novo: 503 sem provedor; repetir não cria de novo', { skip }, async () => {
  const none = await kanban()
  const first = await none.project()
  await assert.rejects(async () => { const reply = await none.client('POST', '/projects/' + first.id + '/domain', { domain: 'example.com', name: 'x' }); throw Object.assign(new Error(reply.body.error), reply) }, { status: 503, body: { error: 'O DNS de projetos novos não está configurado.', setup: true } })
  await none.service.close()
  const records: string[] = []
  const w = await kanban({ names: { target: '203.0.113.5', lookup: async () => records.map(value => ({ type: 'A', value })), create: async record => { records.push(record.value) } } })
  const project = await w.project()
  const ask = () => w.client('POST', '/projects/' + project.id + '/domain', { domain: 'example.com', name: 'app' }, 'dns')
  const replies = [await ask(), await ask()]
  assert.deepEqual(replies.map(item => item.status), [201, 201])
  assert.deepEqual([records.length, replies[1].body.project.url], [1, 'https://app.example.com/'])
  await w.service.close()
})

test('sem banco acessível, o serviço não sobe', { skip }, async () => {
  await assert.rejects(createKanban({ databaseUrl: 'postgres://postgres:teste@127.0.0.1:1/nada' }))
})
