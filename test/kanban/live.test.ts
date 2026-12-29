import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { kanbanNotices, kanbanStream } from '../../src/kanban-routes.ts'
import { MAX_IMAGE, MAX_THUMB, readPicture, thumbnail } from '../../src/kanban/evidence.ts'
import type { KanbanEvent } from '../../src/kanban/index.ts'
import { cluster, errors, kanban, skip, startPostgres, stopCluster, until, type World } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })
const sha = 'a'.repeat(40)
const DAY = 24 * 3_600_000
const drawing = (size: string, format = 'png') => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=' + size, '-frames:v', '1', '-f', 'image2pipe', '-c:v', format, 'pipe:1'], { maxBuffer: 1e8 })
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()
/** A valid 1 x 1 PNG, for what does not depend on ffmpeg. */
const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const talk = (w: World, patch: Data = {}, host = 'casa') => w.host('session', { session: 's1', path: '/repos/app/src', title: 'Conversa', titleBy: 'auto', agent: 'claude', situation: 'working', situationText: 'Pensando', ...patch }, host)
async function coding(w: World, settings: Data = {}) {
  const card = await w.create((await w.project({ autoStart: true, ...settings })).id)
  const [job] = (await w.host('claim')).body.jobs
  const report = (body: Data) => w.host('report', { card: card.id, fence: job.fence, ...body }, 'casa', randomUUID())
  await report({ stage: 'coding' })
  const renew = (body: Data = {}) => w.host('lease', { cards: [{ card: card.id, fence: job.fence, ...body }] })
  return { id: card.id as string, job, report, renew }
}

test('conversa sem card vira card uma vez, no projeto certo, e guarda atividades sem repetir', { skip }, async () => {
  const w = await kanban()
  const project = await w.project()
  const events = [{ key: 'm1', author: 'user', kind: 'comment', text: 'Crie o login' }]
  const replies = await Promise.all([talk(w, { events }), talk(w, { events }), talk(w, { events })])
  assert.deepEqual(replies.map(item => item.status), [200, 200, 200])
  assert.equal(new Set(replies.map(item => item.body.card.id)).size, 1)
  const { id } = replies[0].body.card
  const card = await w.card(id)
  assert.deepEqual([card.origin, card.project.id, card.column, card.situation, card.session.id], ['session', project.id, 'coding', 'working', 's1'])
  assert.equal((await w.events(id)).filter(item => item.text === 'Crie o login').length, 1)
  assert.equal((await talk(w, { title: 'Criar a tela de login', titleBy: 'ai' })).body.card.title, 'Criar a tela de login')
  // A folder that is not a project of the board still groups its conversations, without letting the engine in.
  const loose = (await talk(w, { session: 's2', path: '/tmp/solto' })).body.card
  const other = (await w.client('GET', '/projects')).body.projects.find((item: Data) => item.path === '/tmp/solto')
  assert.deepEqual([(await w.card(loose.id)).project.id, other.enabled, other.available], [other.id, false, false])
  // The same conversation name on another machine is another conversation.
  assert.notEqual((await talk(w, {}, 'notebook')).body.card.id, id)
  await w.service.close()
})

test('o motor nunca assume um card de conversa, nem escrevendo direto no banco', { skip }, async () => {
  const w = await kanban()
  await w.project({ autoStart: true })
  const { id } = (await talk(w)).body.card
  assert.deepEqual((await w.host('claim', { capacity: 3, held: [{ card: id, fence: 0 }] })).body.jobs, [])
  assert.equal((await w.host('report', { card: id, fence: 0, stage: 'coding' }, 'casa', randomUUID())).status, 409)
  assert.equal((await w.act(id, 'start')).status, 409)
  await assert.rejects(w.query("update kanban.cards set lease_until = now() where id = $1", [id]), /cards_session_never_claimed/)
  await w.service.close()
})

test('comentário no card de conversa vira mensagem para ela; pelo terminal é recusado', { skip }, async () => {
  const w = await kanban()
  await w.project()
  const { id } = (await talk(w)).body.card
  const sent = await w.client('POST', '/cards/' + id + '/comment', { text: 'Use azul', toSession: true })
  assert.deepEqual([sent.status, sent.body.delivered], [201, 'now'])
  const [message] = (await w.host('messages')).body.messages
  assert.deepEqual([message.session, message.text], ['s1', 'Use azul'])
  assert.deepEqual((await w.host('commands')).body.commands, [])
  assert.deepEqual((await w.host('messages', { done: [message.id] })).body.messages, [])
  const extern = (await talk(w, { session: 'x', extern: true })).body.card
  assert.equal((await w.client('POST', '/cards/' + extern.id + '/comment', { text: 'oi', toSession: true })).status, 409)
  assert.equal((await w.client('POST', '/cards/' + extern.id + '/comment', { text: 'anotação' })).status, 201)
  // The same conversation, continued in the OTG, keeps its card.
  assert.equal((await talk(w, { session: 'novo', card: extern.id })).body.card.id, extern.id)
  await w.service.close()
})

test('conversa concluída, parada por 7 dias, arquivada e de volta', { skip }, async () => {
  let now = 1_700_000_000_000
  const w = await kanban({ now: () => now })
  await w.project()
  const { id } = (await talk(w)).body.card
  await talk(w, { situation: 'done', situationText: 'Pronto' })
  assert.equal((await w.card(id)).column, 'ready')
  now += 6 * DAY
  await w.service.sweep()
  assert.equal((await w.client('GET', '/board')).body.cards.length, 1)
  now += 2 * DAY
  await w.service.sweep()
  assert.equal((await w.client('GET', '/board')).body.cards.length, 0)
  assert.match((await w.events(id)).at(-1)!.text, /7 dias/)
  assert.equal((await talk(w, { situation: 'done', situationText: 'Pronto' })).body.archived, true)
  assert.equal((await talk(w)).body.archived, false)
  assert.equal((await w.card(id)).column, 'coding')
  // A machine of an older version does not say whether it is finished, and then the owner confirms.
  await talk(w, { situation: 'done', situationText: 'Fim' })
  assert.deepEqual([(await w.act(id, 'conclude')).status, (await w.card(id)).column], [409, 'ready'])
  await talk(w, { situation: 'done', situationText: 'Fim', check: { state: 'complete', items: [], at: now } })
  assert.equal((await w.act(id, 'conclude')).body.card.situation, 'delivered')
  assert.equal((await w.act(id, 'reopen')).body.card.column, 'ready')
  // What the owner archived stays archived.
  assert.equal((await w.act(id, 'archive')).status, 200)
  assert.equal((await talk(w)).body.archived, true)
  assert.equal((await w.client('GET', '/board')).body.cards.length, 0)
  await w.service.close()
})

test('progresso e atividade chegam ao vivo sem mover o cursor nem a data do card', { skip }, async t => {
  const w = await kanban()
  const { id, renew, report } = await coding(w)
  const before = await w.card(id)
  const { seq } = await w.service.events()
  const seen: KanbanEvent[] = []
  const written: string[] = []
  const stop = w.service.subscribe(event => { seen.push(event) })
  const end = new AbortController()
  t.after(() => end.abort())
  const stream = kanbanStream(w.service, { after: String(seq), epoch: w.service.epoch }, () => true)
    .stream!(text => { written.push(text); return true }, end.signal)
  await until(() => written.some(text => text.includes('card.live')))
  await renew({ progress: { percent: 50, done: 1, total: 2, label: 'Criar a soma' }, now: 'Editando soma.ts' })
  const live = await until(() => seen.find(event => event.type === 'card.live'))
  assert.deepEqual([live.card, live.percent, live.now, live.situation], [id, 23, 'Editando soma.ts', 'working'])
  const frame = await until(() => written.find(text => text.includes('Editando soma.ts')))
  assert.doesNotMatch(frame, /^id:|"seq"/m)
  const now = await w.card(id)
  assert.deepEqual([now.updatedAt, now.progress.percent, now.progress.label], [before.updatedAt, 23, 'Criar a soma'])
  assert.equal((await w.service.events()).seq, seq)
  // Renewing with nothing new tells nothing.
  const count = seen.length
  await renew({ now: 'Editando soma.ts' })
  await report({ stage: 'testing' })
  await until(() => seen.some(event => event.type === 'card'))
  assert.equal(seen.slice(count).filter(event => event.type === 'card.live').length, 0)
  await report({ patch: { tests: { state: 'running', sha, summary: 'Rodando', command: 'bun test', startedAt: 10, at: 10 } } })
  assert.equal((await w.card(id)).tests.state, 'running')
  await report({ patch: { tests: { state: 'failed', sha, summary: '1 falhou', failures: ['soma'], total: 2, failed: 1, startedAt: 10, at: 20 } } })
  const { tests } = await w.card(id)
  assert.deepEqual([tests.state, tests.failures, tests.total, tests.source], ['failed', ['soma'], 2, 'engine'])
  stop()
  end.abort()
  await stream
  await w.service.close()
})

test('PC que some deixa o card “offline” e, na volta, ele segue; cada mudança avisa uma vez', { skip }, async () => {
  let now = 1_700_000_000_000
  const w = await kanban({ now: () => now })
  const { id, renew } = await coding(w)
  const states: string[] = []
  const stop = w.service.subscribe(event => { if (event.type === 'card') states.push(event.card.situation) })
  now += 100_000
  await w.service.sweep()
  await w.service.sweep()
  assert.equal((await w.card(id)).situation, 'offline')
  assert.equal((await w.card(id)).situationAt, now)
  assert.equal((await renew()).body.cards[0].ok, true)
  assert.equal((await w.card(id)).situation, 'working')
  await w.client('POST', '/controls', { paused: true, reason: 'férias' })
  await until(() => states.at(-1) === 'working' && states.includes('offline'))
  assert.deepEqual(states.slice(states.indexOf('offline')), ['offline', 'working'])
  stop()
  await w.service.close()
})

test('comentário para a IA durante os testes volta o card, e o PC confirma o que já leu', { skip }, async () => {
  const w = await kanban()
  const { id, report, renew } = await coding(w)
  const sent = await w.client('POST', '/cards/' + id + '/comment', { text: 'Troque o nome', toSession: true })
  assert.equal(sent.body.delivered, 'now')
  await report({ stage: 'testing' })
  const passed = { stage: 'opening_pr', patch: { tests: { state: 'passed', sha, summary: '' } } }
  const turned = (await report(passed)).body
  assert.deepEqual([turned.card.stage, turned.comments[0].text], ['coding', 'Troque o nome'])
  assert.deepEqual((await report({ stage: 'testing', done: [turned.comments[0].id] })).body.comments, [])
  assert.equal((await report(passed)).body.card.stage, 'opening_pr')
  await report({ stage: 'waiting_review', patch: { pr: { number: 1, url: 'https://github.com/dono/app/pull/1', state: 'open' } } })
  const back = (await w.client('POST', '/cards/' + id + '/comment', { text: 'Falta o teste', toSession: true })).body
  assert.deepEqual([back.delivered, back.card.column, back.card.pr.number], ['reopened', 'coding', 1])
  const [again] = (await w.host('claim')).body.jobs
  assert.deepEqual(again.comments.map((item: Data) => item.text), ['Falta o teste'])
  assert.equal((await renew()).body.cards[0].ok, false)
  // Orders come first, no matter how many messages are waiting.
  await w.act(id, 'pause')
  assert.deepEqual((await w.host('commands')).body.commands.map((item: Data) => item.kind), ['pause', 'comment'])
  await w.act(id, 'cancel')
  assert.deepEqual((await w.host('commands')).body.commands.map((item: Data) => item.kind), ['pause', 'cancel'])
  await w.service.close()
})

test('print do dono: tipo e tamanho reais, sem repetir, com miniatura para o relógio', { skip: skip || (hasFfmpeg ? false : 'sem ffmpeg') }, async () => {
  const w = await kanban()
  const card = await w.create((await w.project()).id)
  const data = drawing('1200x900')
  const send = (body: Data) => w.client('POST', '/cards/' + card.id + '/evidence', { name: 'tela.png', mime: 'text/html', data: data.toString('base64'), ...body })
  const first = (await send({ caption: 'Tela nova' })).body.image
  assert.deepEqual([first.width, first.height, first.mime, first.caption], [1200, 900, 'image/png', 'Tela nova'])
  assert.equal((await send({})).body.image.id, first.id)
  const events = (await w.events(card.id)).filter(item => item.kind === 'evidence')
  assert.deepEqual(events.map(item => item.images), [[first]])
  const thumb = (await w.client('GET', '/evidence/' + first.id + '?size=thumb')).body
  assert.deepEqual([thumb.mime, thumb.width, thumb.height], ['image/jpeg', 320, 240])
  assert.ok(Buffer.from(thumb.data, 'base64').length <= MAX_THUMB)
  assert.ok(Buffer.from((await w.client('GET', '/evidence/' + first.id)).body.data, 'base64').equals(data))
  assert.equal((await send({ data: Buffer.from('<svg/>').toString('base64') })).status, 400)
  assert.equal((await send({ data: Buffer.alloc(MAX_IMAGE + 1).toString('base64') })).status, 413)
  assert.equal((await w.client('GET', '/evidence/' + randomUUID())).status, 404)
  const comment = (images: string[], id = card.id) => w.client('POST', '/cards/' + id + '/comment', { text: 'Veja', images })
  assert.equal((await comment([first.id])).status, 201)
  assert.equal((await comment([randomUUID()])).status, 400)
  const other = await w.create(card.project.id)
  assert.equal((await comment([first.id], other.id)).status, 400)
  await w.service.close()
})

test('imagem da IA exige a reserva do card, e um PC não lê imagem de outro', { skip }, async () => {
  const w = await kanban()
  const { id, job } = await coding(w)
  const send = (fence: number, host = 'casa') => w.host('evidence', { card: id, fence, data: dot.toString('base64'), caption: 'Tela' }, host)
  assert.equal((await send(job.fence - 1)).status, 409)
  assert.equal((await send(job.fence, 'outro')).status, 404)
  const { image, fresh } = (await send(job.fence)).body
  assert.equal(fresh, true)
  assert.equal((await send(job.fence)).body.fresh, false)
  assert.equal((await w.host('image', { id: image.id })).body.data, dot.toString('base64'))
  assert.equal((await w.host('image', { id: image.id }, 'outro')).status, 404)
  await w.service.close()
})

test('o card guarda plano, decisão, comentário, atividade, bloqueio e print, com quem registrou', { skip }, async () => {
  const w = await kanban()
  const { id, job, report } = await coding(w)
  const start = (await w.events(id)).length
  await report({ events: [['coder', 'plan', 'Vou criar a soma.'], ['coder', 'decision', 'Sem números negativos.'], ['coder', 'comment', 'Falta o módulo.'], ['system', 'state', 'Pasta preparada.']]
    .map(([author, kind, text]) => ({ key: text, author, kind, text })) })
  await w.host('evidence', { card: id, fence: job.fence, data: dot.toString('base64'), caption: 'Tela da IA' })
  await w.client('POST', '/cards/' + id + '/comment', { text: 'Use azul' })
  await w.client('POST', '/cards/' + id + '/evidence', { name: 'b.gif', data: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', caption: 'Tela do dono' })
  await report({ flag: 'needs_you', hold: 'other', flagReason: 'Falta o comando de testes.' })
  const events = (await w.events(id)).slice(start)
  assert.deepEqual(events.map(item => [item.author, item.kind, item.text]), [
    ['coder', 'plan', 'Vou criar a soma.'], ['coder', 'decision', 'Sem números negativos.'], ['coder', 'comment', 'Falta o módulo.'], ['system', 'state', 'Pasta preparada.'],
    ['coder', 'evidence', 'Tela da IA'], ['user', 'comment', 'Use azul'], ['user', 'evidence', 'Tela do dono'], ['system', 'blocker', 'Falta o comando de testes.'],
  ])
  assert.deepEqual(events.filter(item => item.kind === 'evidence').map(item => item.images.length), [1, 1])
  await w.service.close()
})

test('leitura das medidas de PNG, JPEG, WebP e GIF; arquivo quebrado é recusado', { skip: hasFfmpeg ? false : 'sem ffmpeg' }, async () => {
  for (const [format, mime] of [['png', 'png'], ['mjpeg', 'jpeg'], ['gif', 'gif'], ['libwebp', 'webp']]) {
    let data: Buffer
    try { data = drawing('300x200', format) } catch { continue }
    const { width, height, mime: found } = readPicture(data)
    assert.deepEqual([width, height, found], [300, 200, 'image/' + mime], format)
  }
  assert.throws(() => readPicture(Buffer.from('GIF89a')))
  assert.throws(() => readPicture(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40)])))
  const small = await thumbnail(readPicture(drawing('20x10')))
  assert.deepEqual([small.width, small.height], [20, 10])
})

test('ambiente de dev pela tela: incompleto é recusado e o card nasce na branch de dev', { skip }, async () => {
  const w = await kanban()
  const project = await w.project({ autoStart: true, url: 'https://app.example.com', deployCommand: 'deploy' })
  const patch = (dev: Data) => w.client('PATCH', '/projects/' + project.id, { dev })
  assert.equal(project.dev.enabled, false)
  assert.equal((await patch({ enabled: true })).status, 400)
  assert.equal((await patch({ enabled: true, deployCommand: 'deploy dev', url: 'https://dev.example.com', branch: 'main' })).status, 400)
  assert.deepEqual((await patch({ enabled: true, deployCommand: 'deploy dev', url: 'https://dev.example.com' })).body.project.dev,
    { enabled: true, branch: 'dev', deployCommand: 'deploy dev', url: 'https://dev.example.com/' })
  const card = await w.create(project.id)
  const [job] = (await w.host('claim')).body.jobs
  assert.deepEqual([job.project.targetBranch, job.project.deployCommand, job.project.url], ['dev', 'deploy dev', 'https://dev.example.com/'])
  assert.equal((await w.card(card.id)).environment, 'dev')
  await w.service.close()
})

test('concluir com pergunta aberta é recusado com o motivo; confirmar conclui', { skip }, async () => {
  const w = await kanban()
  await w.project()
  const { id } = (await talk(w)).body.card
  await talk(w, { situation: 'question', situationText: 'Qual banco?' })
  const conclude = (extra: Data = {}) => w.client('POST', '/cards/' + id + '/action', { action: 'conclude', ...extra })
  for (const extra of [{}, { force: 'sim' }]) {
    const refused = await conclude(extra)
    assert.deepEqual([refused.status, refused.body.force, /resposta de uma pergunta/.test(refused.body.error)], [409, true, true])
  }
  assert.equal((await w.card(id)).column, 'coding')
  assert.equal((await conclude({ force: true })).body.card.column, 'delivered')
  await w.service.close()
})

test('custo que ninguém informou fica vazio, no quadro e na conversa; o informado aparece, mesmo zero', { skip }, async () => {
  const w = await kanban()
  const { id, report } = await coding(w)
  assert.equal((await w.card(id)).costUsd, null)
  await report({ patch: { costUsd: null } })
  assert.equal((await w.card(id)).costUsd, null)
  await report({ patch: { costUsd: 0.25 } })
  assert.equal((await w.card(id)).costUsd, 0.25)
  const talked = async (patch?: Data) => (await w.card((await talk(w, patch)).body.card.id)).costUsd
  assert.deepEqual([await talked(), await talked({ costUsd: 0 })], [null, 0])
  await w.service.close()
})

test('registrar os mesmos projetos de novo não gera novidade; o PC diz o que o Codex pode fazer', { skip }, async () => {
  const w = await kanban()
  const found = [{ path: '/repos/a', name: 'a', repo: 'dono/a' }, { path: '/repos/b', name: 'b', repo: 'dono/b' }]
  await w.host('register', { projects: found })
  const { seq } = await w.service.events()
  await w.host('register', { projects: found })
  assert.equal((await w.service.events()).seq, seq)
  await w.host('register', { projects: found.slice(0, 1), agents: { codex: { coder: true, reviewer: false, reason: 'O sandbox não abriu.' } } })
  assert.equal((await w.service.events()).seq, seq + 2)
  const [project] = (await w.client('GET', '/projects')).body.projects
  assert.equal(project.agents.codex.coder, true)
  const card = (extra: Data) => w.client('POST', '/cards', { title: 'x', project: project.id, ...extra })
  assert.equal((await card({ coder: { agent: 'codex' } })).status, 201)
  const refused = await card({ reviewer: { agent: 'codex' } })
  assert.deepEqual([refused.status, /sandbox/.test(refused.body.error)], [409, true])
  await w.service.close()
})

test('avisos: um por mudança que interessa, com o nome do estado, e também quando o projeto para sozinho', { skip }, async () => {
  const w = await kanban()
  const notices: Data[] = []
  await kanbanNotices(w.service, { notify: (notice: Data, key: string) => { notices.push({ ...notice, key }) }, cancel() {} } as any)
  const { id, report } = await coding(w)
  await report({ flag: 'needs_you', hold: 'pending', waiting: 'permission', flagReason: 'Permissão: rm' })
  await report({ flag: null })
  await report({ flag: 'needs_you', hold: 'question', flagReason: 'Qual cor?' })
  await until(() => notices.length === 1)
  // The words travel as the key of the text, for the relay to say them in the language of each person.
  assert.deepEqual([notices[0].title, notices[0].tag], [{ text: 'Tem pergunta' }, 'card:' + id])
  await talk(w)
  await talk(w, { situation: 'question', situationText: 'Qual banco?' })
  await talk(w, { situation: 'interrupted', situationText: 'Você interrompeu.', stoppedBy: 'user' })
  await talk(w, { situation: 'done', situationText: 'Pronto' })
  await until(() => notices.length === 2)
  assert.deepEqual(notices[1].title, { text: 'Concluída' })
  // The provisional title is what the owner wrote: the notice says only which card it is, until there is a real name.
  assert.match(notices[1].body.text, /^Card #\d+$/)
  await talk(w, { title: 'Criar a tela de login', titleBy: 'ai' })
  await talk(w, { situation: 'done', situationText: 'De novo' })
  await until(() => notices.length === 3)
  assert.match(notices[2].body.text, /^#\d+ Criar a tela de login$/)
  const project = (await w.card(id)).project.id
  for (let i = 0; i < 3; i++) {
    const card = await w.create(project)
    await w.act(card.id, 'start')
    const [job] = (await w.host('claim')).body.jobs
    await w.host('report', { card: job.card.id, fence: job.fence, flag: 'failed', hold: 'other', flagReason: 'Falhou' }, 'casa', randomUUID())
  }
  const stopped = await until(() => notices.find(item => item.tag === 'project:' + project))
  assert.deepEqual([stopped.title, stopped.hash], [{ text: 'Projeto pausado' }, '#/kanban'])
  await w.service.close()
})

test('falha passageira do banco não cala o quadro ao vivo', { skip }, async () => {
  const w = await kanban({ onError() {} })
  const seen: KanbanEvent[] = []
  w.service.subscribe(event => { seen.push(event) })
  const project = await w.project()
  await w.query('alter table kanban.feed rename to feed_fora')
  const creating = w.create(project.id).catch(() => undefined)
  await creating
  await w.query('alter table kanban.feed_fora rename to feed')
  await w.create(project.id)
  await until(() => seen.some(event => event.type === 'card'))
  await w.service.close()
})
