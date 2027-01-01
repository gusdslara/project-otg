import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createSessions, ownerWords } from '../../src/automation.ts'
import type { Data } from '../../src/common.ts'
import { localApi } from '../../src/engine/api.ts'
import { agentEnv } from '../../src/engine/guard.ts'
import type { Api } from '../../src/engine/ports.ts'
import type { Judge, Verdict } from '../../src/finish.ts'
import { activities, provisionalTitle, startSessionCards } from '../../src/session-cards.ts'
import { hostApp } from '../host-app.ts'
import { errors, kanban, skip, startPostgres, stopCluster, until } from './support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

/** A real host with a pretend agent, a real board and the bridge between them. */
async function bridge(title: Parameters<typeof startSessionCards>[0]['title'] = async () => null, options: Parameters<typeof hostApp>[0] = {}) {
  const w = await kanban()
  const app = hostApp({ config: { claudeHooks: undefined }, ...options })
  const problems: string[] = []
  const line = { up: true }
  const verdict: { now: Verdict | null } = { now: { finished: true, certain: true, missing: [] } }, asked: Parameters<Judge>[0][] = []
  const local = localApi('casa', w.service.handleHost)
  const api: Api = { async call(...input) { if (!line.up) throw new Error('sem rede'); return local.call(...input) } }
  // On a loaded machine the news of a conversation arrive after what they tell.
  const late = { ms: 0 }
  const host = () => ({ ...app.host, automation: { ...app.host.automation, onSession: (listener: Parameters<typeof app.host.automation.onSession>[0]) => app.host.automation.onSession(change => { if (late.ms) setTimeout(() => listener(change), late.ms); else listener(change) }) } })
  const begin = () => startSessionCards({ host: host(), store: app.store, api, title, judge: async input => { asked.push(input); return verdict.now }, delayMs: 10, pollMs: 20, retryMs: 5, recheckMs: 500, onError: error => { problems.push(String(error)) } })
  let cards = begin()
  const board = async (): Promise<Data[]> => (await w.client('GET', '/board')).body.cards
  const found = (check: (card: Data) => unknown): Promise<Data> => until(async () => (await board()).find(check), 'card: ' + problems.slice(-3).join(' | '))
  const allow = () => writeFileSync(join(app.path, 'pode'), '')
  const hold = () => rmSync(join(app.path, 'pode'), { force: true })
  return { ...w, app, line, late, verdict, judged: asked, problems, board, found, allow, hold,
    comment: (id: string, text: string, extra: Data = {}) => w.client('POST', '/cards/' + id + '/comment', { text, toSession: true, ...extra }),
    async restart() { await cards.stop(); app.restart(); cards = begin() },
    async close() { await cards.stop(); app.close(); await w.service.close() } }
}

test('conversa iniciada sem falar de card ganha um, com nome da IA, atividades, testes e conclusão', { skip }, async () => {
  const asked: string[] = []
  const s = await bridge(async request => { asked.push(request); return 'Cria tela de vendas' })
  try {
    const session = await s.app.start('etapas testes espera crie a tela de vendas com a senha=supersecreta123')
    const working = await s.found(card => card.situation === 'working')
    assert.deepEqual([working.origin, working.column, working.session], ['session', 'coding', { host: 'casa', id: session.id }])
    const named = await s.found(card => card.title === 'Cria tela de vendas' && card.progress.total)
    assert.deepEqual([named.progress.done, named.progress.total, named.progress.label], [1, 4, 'Escrever a tela'])
    assert.equal((await s.app.line(session.id)).title, 'Cria tela de vendas')
    s.allow()
    // This agent answers and leaves three of its tasks open: it stopped, and did not finish.
    const done = await s.found(card => card.check?.state === 'pending')
    assert.deepEqual([done.column, done.tests?.state, done.tests?.passed, done.id, done.edited], ['coding', 'passed', 12, working.id, false])
    assert.deepEqual([done.check.items, done.progress.label], [['Tarefas da lista ainda abertas: 3.'], 'Falta terminar'])
    const events = await until(async () => { const list = await s.events(done.id); return list.some(item => item.author === 'coder' && /Feito/.test(item.text)) && list })
    assert.ok(events.some(item => item.author === 'user' && /crie a tela de vendas/.test(item.text)))
    assert.ok(events.some(item => item.kind === 'tests'))
    assert.ok(!JSON.stringify([events, done, asked]).includes('supersecreta123'))
    await wait(120)
    const again = await s.events(done.id)
    assert.equal(again.length, new Set(again.map(item => item.kind + item.author + item.text)).size, 'nada repetido')
    assert.deepEqual([(await s.board()).length, asked.length], [1, 1])
    assert.equal((await s.app.line(session.id)).cardRef.id, done.id)
    assert.equal((await s.act(done.id, 'conclude')).status, 409)
    assert.equal((await s.client('POST', '/cards/' + done.id + '/action', { action: 'conclude', force: true })).body.card.column, 'delivered')
  } finally { await s.close() }
})

test('a IA diz que terminou sem fazer o commit: o card não oferece concluir, e se conclui sozinho quando o commit aparece', { skip }, async () => {
  const s = await bridge(undefined, { before: path => execFileSync('git', ['init', '-q', join(path, 'projeto')]) })
  try {
    // The tests of the pretend agent are a command: this conversation worked in the folder.
    const session = await s.app.start('testes espera')
    await s.found(card => card.situation === 'working')
    writeFileSync(join(s.app.project, 'tela.ts'), 'x')
    s.allow()
    const open = await s.found(card => card.check?.state === 'unsure')
    assert.deepEqual([open.situation, open.column, open.check.items], ['blocked', 'coding', ['Mudou durante a conversa e está sem commit em projeto: tela.ts.']])
    const refused = await s.act(open.id, 'conclude')
    assert.deepEqual([refused.status, refused.body.force], [409, true])
    assert.equal((await s.card(open.id)).column, 'coding')
    await s.restart()
    await wait(150)
    assert.equal((await s.card(open.id)).check.state, 'unsure', 'reiniciar não faz esquecer')
    assert.equal((await s.app.line(session.id)).check.state, 'unsure', 'a conversa diz o mesmo que o card')
    execFileSync('git', ['add', '.'], { cwd: s.app.project })
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@exemplo.com', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'tela'], { cwd: s.app.project })
    const ended = await s.found(card => card.column === 'delivered')
    assert.deepEqual([ended.id, ended.situation, ended.check.state, ended.progress.percent], [open.id, 'delivered', 'complete', 100])
    await until(async () => (await s.app.line(session.id)).check.state === 'complete')
    // Taken back by the person, it is not concluded again by the same end, not even after the machine tells it once more.
    await s.act(open.id, 'reopen')
    await s.restart()
    await wait(300)
    assert.equal((await s.card(open.id)).column, 'ready')
  } finally { await s.close() }
})

test('a IA que confere vê o que ficou para depois; sem ela, ninguém dá por terminado', { skip }, async () => {
  const s = await bridge()
  try {
    s.verdict.now = { finished: false, certain: true, missing: ['Fazer o commit e o deploy'] }
    const { id } = await s.app.start('comece')
    const open = await s.found(card => card.check?.state === 'pending')
    assert.deepEqual([open.situation, open.situationText, s.judged[0]!.requests, s.judged[0]!.answer], ['blocked', 'Fazer o commit e o deploy', ['comece'], 'Feito: comece'])
    s.verdict.now = null
    await s.app.call('POST', 'message', { session: id, text: 'continue' })
    assert.deepEqual((await s.found(card => card.check?.state === 'unsure')).check.items, ['Nenhuma IA conseguiu conferir a última resposta.'])
    // It is asked again by itself when the model comes back.
    s.verdict.now = { finished: true, certain: true, missing: [] }
    assert.equal((await s.found(card => card.column === 'delivered')).id, open.id)
  } finally { await s.close() }
})

test('o que a conferência acha em aberto volta para a IA terminar, até duas vezes por pedido, sem parar o card no meio', { skip }, async () => {
  const s = await bridge()
  try {
    s.app.store.configure('delivery', 'on')
    // The pretend agent reads words in the request to go back: it has no repository to commit in, and waits for nobody.
    writeFileSync(join(s.app.path, 'teimosa'), '')
    s.allow()
    s.verdict.now = { finished: false, certain: true, missing: ['Confirmar que o CI passou'] }
    const { id } = await s.app.start('comece')
    const open = await s.found(card => card.check?.state === 'pending')
    assert.equal(s.app.prompts().length, 3, 'a primeira vez e as duas voltas')
    assert.match(s.app.prompts()[1]!, /Aviso do OTG[^]*Confirmar que o CI passou/)
    assert.equal((await s.events(open.id)).filter(item => item.kind === 'blocker').length, 1, 'só avisa a pessoa quando desiste')
    assert.equal((await s.app.line(id)).check.state, 'pending')
    // Concluded by the person, the conversation stops saying that something is open.
    assert.equal((await s.client('POST', '/cards/' + open.id + '/action', { action: 'conclude', force: true })).status, 200)
    await until(async () => (await s.app.line(id)).check === null)
    // Another request has its own turns, and one that ends well concludes the card.
    s.verdict.now = { finished: true, certain: true, missing: [] }
    await s.app.call('POST', 'message', { session: id, text: 'mais uma coisa' })
    await until(async () => (await s.events(open.id)).some(item => item.text === 'A IA terminou, e o OTG conferiu que nada ficou em aberto.'))
    assert.equal((await s.card(open.id)).column, 'delivered')
    assert.equal(s.app.prompts().length, 4)
  } finally { await s.close() }
})

test('teste vermelho de um pedido antigo volta para a IA uma vez só; explicado e aceito, não é perguntado a cada pedido', { skip }, async () => {
  const s = await bridge()
  try {
    s.app.store.configure('delivery', 'on')
    s.allow()
    const { id } = await s.app.start('comece')
    const card = await s.found(item => item.column === 'delivered')
    // As in a run made on purpose without the fix, with the proof coming later from the CI.
    writeFileSync(join(s.app.path, 'sem-testes'), '')
    s.app.store.patch(id, { tests: JSON.stringify({ state: 'failed', total: 38, passed: 37, failed: 1, skipped: 0, failures: [], summary: '1 de 38 testes falharam.', command: 'bunx vitest run', startedAt: 1, at: 2, durationMs: 1, source: 'agent' }) })
    await s.app.call('POST', 'message', { session: id, text: 'e por que religar?' })
    await until(async () => s.app.prompts().length === 3 && (await s.app.line(id)).check?.state === 'complete', 'a IA volta uma vez e a conversa termina')
    assert.match(s.app.prompts()[2]!, /Aviso do OTG[^]*Os testes falharam em um pedido anterior e não rodaram de novo\./)
    assert.equal((await s.app.line(id)).tests.state, 'failed', 'ninguém rodou de novo: foi a resposta que explicou')
    await s.app.call('POST', 'message', { session: id, text: 'obrigado' })
    await until(async () => s.app.prompts().length >= 4 && (await s.app.line(id)).check?.state === 'complete')
    await new Promise(done => setTimeout(done, 300))
    assert.equal(s.app.prompts().length, 4, 'o aviso não se repete no pedido seguinte')
    assert.equal((await s.card(card.id)).column, 'delivered')
  } finally { await s.close() }
})

test('a volta que já começou não para o card, mesmo com a notícia dela atrasada', { skip }, async () => {
  const s = await bridge()
  try {
    s.app.store.configure('delivery', 'on')
    writeFileSync(join(s.app.path, 'teimosa'), '')
    s.allow()
    s.late.ms = 100
    s.verdict.now = { finished: false, certain: true, missing: ['Confirmar que o CI passou'] }
    await s.app.start('comece')
    const open = await s.found(card => card.check?.state === 'pending')
    assert.equal(s.app.prompts().length, 3, 'só para depois das duas voltas')
    assert.equal((await s.events(open.id)).filter(item => item.kind === 'blocker').length, 1)
  } finally { await s.close() }
})

test('o que só a pessoa pode fazer não volta para a IA, e o card diz que depende dela', { skip }, async () => {
  const s = await bridge()
  try {
    s.app.store.configure('delivery', 'on')
    s.verdict.now = { finished: false, certain: true, owner: true, missing: ['Entrar com a conta na outra máquina'] }
    await s.app.start('comece')
    const open = await s.found(card => card.check?.state === 'pending')
    await wait(200)
    assert.deepEqual([open.check.owner, open.situation, s.app.prompts().length], [true, 'blocked', 1])
  } finally { await s.close() }
})

test('arquivar a conversa conclui o card, mesmo com algo em aberto, e ele volta se ela trabalhar de novo', { skip }, async () => {
  const s = await bridge()
  try {
    s.verdict.now = { finished: false, certain: true, missing: ['Fazer o deploy'] }
    const { id } = await s.app.start('comece')
    const open = await s.found(card => card.check?.state === 'pending')
    await s.app.call('POST', 'session', { session: id, action: 'archive' })
    assert.equal((await s.found(card => card.column === 'delivered')).id, open.id)
    await s.restart()
    await wait(150)
    assert.equal((await s.card(open.id)).column, 'delivered', 'reiniciar não o traz de volta')
    s.hold()
    await s.app.call('POST', 'message', { session: id, text: 'espera mais isto' })
    assert.equal((await s.found(card => card.situation === 'working')).id, open.id)
    s.allow()
  } finally { await s.close() }
})

test('comentário no card chega à conversa uma vez só, e a resposta volta para o card', { skip }, async () => {
  const s = await bridge()
  try {
    await s.app.start('comece')
    const card = await s.found(item => item.column === 'delivered')
    const sent = await s.comment(card.id, 'Agora mude a cor')
    assert.deepEqual([sent.status, sent.body.delivered], [201, 'reopened'])
    await until(async () => (await s.events(card.id)).some(item => item.author === 'coder' && item.text === 'Feito: Agora mude a cor'))
    await wait(150)
    assert.equal(s.app.prompts().filter(text => text === 'Agora mude a cor').length, 1)
    assert.equal((await s.events(card.id)).filter(item => item.author === 'user' && item.text === 'Agora mude a cor').length, 1, 'o comentário não volta como outra mensagem')
    assert.equal((await s.host('messages')).body.messages.length, 0)
    await s.found(item => item.column === 'delivered')
    assert.equal((await s.comment(card.id, 'Mais um ajuste')).body.delivered, 'reopened')
    await until(async () => (await s.events(card.id)).some(item => item.text === 'Feito: Mais um ajuste') && (await s.card(card.id)).column === 'delivered')
    // A conversation that no longer exists says so in the card.
    await s.query('update kanban.cards set session_id = $2 where id = $1', [card.id, randomUUID()])
    await s.comment(card.id, 'ninguém ouve')
    await until(async () => (await s.events(card.id)).some(item => /não chegou à conversa/.test(item.text)))
    assert.equal((await s.host('messages')).body.messages.length, 0)
  } finally { await s.close() }
})

test('interrupção, pergunta e título do dono aparecem no card', { skip }, async () => {
  const s = await bridge(async () => 'Nome da IA para isso')
  try {
    const session = await s.app.start('espera um pouco')
    const card = await s.found(item => item.title === 'Nome da IA para isso')
    await s.client('PATCH', '/cards/' + card.id, { version: card.version, title: 'Nome do dono' })
    await s.app.call('POST', 'interrupt', { session: session.id })
    const cut = await s.found(item => item.situation === 'interrupted')
    assert.deepEqual([cut.id, cut.title, cut.stoppedBy, cut.column], [card.id, 'Nome do dono', 'user', 'coding'])
    await s.app.call('POST', 'message', { session: session.id, text: 'peça permissão' })
    assert.equal((await s.found(item => item.situation === 'permission')).title, 'Nome do dono')
    const pending = (await s.app.call('GET', 'inventory')).body.pending[0]
    await s.app.call('POST', 'decision', { pending: pending.id, option: 'allow_once' })
    assert.equal((await s.found(item => item.column === 'delivered')).id, card.id)
  } finally { await s.close() }
})

test('conversa que espera a internet para continuar segue como trabalho no card, sem chamar a pessoa', { skip }, async () => {
  let online = false
  const s = await bridge(undefined, { timing: { online: async () => online } })
  try {
    writeFileSync(join(s.app.path, 'semrede'), '')
    const session = await s.app.start('faça')
    const card = await s.found(item => item.situationText === 'Esperando a internet para continuar.')
    assert.deepEqual([card.situation, card.column], ['working', 'coding'])
    assert.ok(!(await s.events(card.id)).some(item => item.kind === 'blocker'), 'ninguém é chamado')
    rmSync(join(s.app.path, 'semrede'))
    online = true
    await s.app.line(session.id, 'done')
    // Going on, this agent leaves a test run in background, and nobody knows how it ended.
    const ended = await s.found(item => item.check?.state === 'unsure')
    assert.deepEqual([ended.id, ended.check.items], [card.id, ['Um comando ficou em segundo plano, sem resultado.']])
    assert.ok(!s.problems.length, s.problems.join('\n'))
  } finally { await s.close() }
})

test('sem rede nada se perde: o card nasce quando ela volta, mesmo depois de reiniciar', { skip }, async () => {
  const s = await bridge()
  try {
    s.line.up = false
    const session = await s.app.start('trabalho sem rede')
    await s.app.line(session.id, 'done')
    await until(() => s.problems.length)
    await s.restart()
    s.line.up = true
    const card = await s.found(item => item.column === 'delivered')
    assert.equal(card.session.id, session.id)
    assert.ok((await s.events(card.id)).some(item => item.text === 'Feito: trabalho sem rede'))
    // A service that stops in the middle finds the same card again.
    await s.restart()
    await s.app.call('POST', 'message', { session: session.id, text: 'segunda parte' })
    await until(async () => (await s.events(card.id)).some(item => item.text === 'Feito: segunda parte'))
    assert.equal((await s.board()).length, 1)
  } finally { await s.close() }
})

test('conversa dos cards do motor, conversa parada e opção desligada não criam card', { skip }, async () => {
  const s = await bridge()
  try {
    s.app.store.configure('autoCards', 'off')
    const session = await s.app.start('sem card')
    await s.app.line(session.id, 'done')
    s.app.store.configure('autoCards', '')
    const engine = s.app.store.create('otg', 'antigravity', 'Card 1')
    s.app.store.patch(engine.id, { card: randomUUID() })
    await s.app.call('POST', 'message', { session: engine.id, text: 'do motor' })
    await s.app.line(engine.id, 'done')
    s.app.store.create('otg', 'antigravity', 'parada')
    await wait(150)
    assert.deepEqual([(await s.board()).length, s.problems], [0, []])
    await s.app.call('POST', 'message', { session: session.id, text: 'agora com card' })
    await s.found(item => item.session.id === session.id)
  } finally { await s.close() }
})

test('imagem que a IA produziu vira evidência; imagem do dono no card vira anexo da conversa', { skip }, async () => {
  const s = await bridge()
  try {
    // Noise does not compress, so this is a picture big enough to be a screen.
    const { execFileSync } = await import('node:child_process')
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=200x120,geq=random(1)*255:128:128', '-frames:v', '1', join(s.app.path, 'tela.png')])
    const session = await s.app.start('mostre a imagem')
    const card = await s.found(item => item.column === 'delivered')
    const shown = await until(async () => (await s.events(card.id)).find(item => item.kind === 'evidence'))
    assert.deepEqual([shown.author, shown.images[0].width, shown.images[0].height], ['coder', 200, 120])
    const data = readFileSync(join(s.app.path, 'tela.png')).toString('base64')
    const { image } = (await s.client('POST', '/cards/' + card.id + '/evidence', { name: 'a.png', data })).body
    await s.comment(card.id, 'igual a esta', { images: [image.id] })
    const message = await until(() => s.app.store.page(session.id).find(row => row.role === 'user' && row.text.startsWith('igual a esta')))
    assert.deepEqual([message.attachments.length, message.attachments[0].mime], [1, 'image/png'])
  } finally { await s.close() }
})

test('conversa do terminal: acompanha, ganha nome e recusa mensagem com o motivo', { skip }, async () => {
  const asked: string[] = []
  const s = await bridge(async request => { asked.push(request); return 'Arruma o relatório' })
  try {
    const id = randomUUID()
    const row = { pid: process.pid, sessionId: id, cwd: s.app.project, kind: 'interactive', status: 'busy', name: 'projeto-da', startedAt: Date.now(), updatedAt: Date.now() }
    s.app.claude([row])
    await s.app.call('GET', 'inventory')
    // Until the request is known, the nickname of the terminal is not taken for a name of the work.
    const card = await s.found(item => item.origin === 'session')
    assert.deepEqual([card.situation, card.title, card.excerpt, asked], ['working', 'Conversa em projeto', '', []])
    const folder = join(s.app.path, '.claude', 'projects', s.app.project.replace(/[^a-z0-9]/gi, '-'))
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, id + '.jsonl'), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Arrume o relatório de vendas do mês' } }) + '\n')
    const named = await s.found(item => item.title === 'Arruma o relatório')
    assert.deepEqual([named.id, named.excerpt, asked], [card.id, 'Arrume o relatório de vendas do mês', ['Arrume o relatório de vendas do mês']])
    const events = await s.events(card.id)
    assert.equal(events.filter(item => item.author === 'user' && item.text === 'Arrume o relatório de vendas do mês').length, 1)
    const refused = await s.comment(card.id, 'oi')
    assert.equal(refused.status, 409)
    assert.match(refused.body.error, /terminal da máquina/)
  } finally { await s.close() }
})

test('título provisório e atividades saem do que aconteceu', () => {
  assert.equal(provisionalTitle('# Corrija o login\ne o resto'), 'Corrija o login')
  assert.ok(provisionalTitle('palavra '.repeat(30)).length <= 60)
  assert.equal(provisionalTitle(''), 'Conversa')
  const change = (situation: string) => ({ session: { situation, situationText: 'Qual cor?', situationAt: 9 }, todos: [], usage: {}, lastText: '', tests: null, extern: false }) as any
  const rows = [{ sequence: 1, role: 'user', text: 'faça' }, { sequence: 2, role: 'tool', text: '', tool: { name: 'Edit', kind: 'edit', diff: [{ path: '/a/b.ts' }] } },
    { sequence: 3, role: 'tool', text: '', tool: { name: 'ExitPlanMode', kind: 'plan', input: '{"plan":"1. fazer"}' } }, { sequence: 4, role: 'assistant', text: 'pronto, veja [b.ts](file:///home/eu/a/b.ts)' }]
  assert.deepEqual(activities(rows, change('done')).map(item => [item.key, item.kind, item.text]), [['m1', 'comment', 'faça'], ['m3', 'plan', '1. fazer'], ['w4', 'state', 'Mudou 1 arquivo: b.ts.'], ['m4', 'comment', 'pronto, veja b.ts']])
  assert.deepEqual(activities(rows, change('working')).map(item => item.key), ['m1', 'm3'])
  assert.equal(activities(rows, change('question')).at(-1)!.text, 'Qual cor?')
  // A command that was refused or cut never ran.
  const command = (unfinished?: true) => ({ sequence: 5, role: 'tool', text: '', tool: { name: 'Bash', kind: 'command', ...(unfinished ? { unfinished } : {}) } })
  const work = (...more: Data[]) => activities([rows[0], ...more], change('done')).find(item => item.kind === 'state')?.text
  assert.deepEqual([work(command(), command(true)), work(command(true))], ['Rodou 1 comando.', undefined])
})

test('só o que o dono escreve na conversa do card vai para o card, com as respostas às perguntas', async () => {
  const app = hostApp()
  try {
    // The pretend agent of these tests has no modes, so the limits of the automation stay out.
    const { automation } = app.host
    const plain = { ...automation, start: (options: any, created: any) => automation.start({ ...options, mode: undefined, extras: {} }, created), send: (session: string, text: string) => automation.send(session, text, {}) }
    const sessions = createSessions({ projectAt: app.host.projectAt, automation: plain }, app.store, async () => app.project)
    const input = { key: 'k1', card: 'c1', role: 'coder' as const, title: '#1', cwd: app.project, agent: 'antigravity', model: null, effort: null, mode: 'auto' as const, text: 'Você vai implementar', env: {} }
    const { id } = await sessions.start({ ...input, env: agentEnv() })
    const idle = () => until(async () => { const turn = await sessions.status(id); if (turn.state === 'error') throw new Error(turn.reason); return turn.state === 'idle' })
    await idle()
    assert.deepEqual(ownerWords(app.store, id).said, [])
    await app.call('POST', 'message', { session: id, text: 'Use azul' })
    await idle()
    await sessions.send(id, { ...input, key: 'k2', text: 'Os testes falharam', env: agentEnv() })
    await idle()
    const question = app.store.append(id, 'tool', 'Pergunta', Date.now(), { tool: { name: 'AskUserQuestion', state: 'running' } })!
    app.store.append(id, 'user', 'E borda')
    const first = ownerWords(app.store, id)
    assert.deepEqual(first.said.map(item => item.text), ['Use azul'], 'espera a pergunta aberta terminar')
    assert.deepEqual(ownerWords(app.store, id).said, first.said, 'conta de novo até alguém confirmar')
    first.done()
    app.store.updateMessage(id, question, { tool: { name: 'AskUserQuestion', state: 'done', output: 'Your questions have been answered: "Qual fonte?"="Inter". You can now continue.' } })
    const second = ownerWords(app.store, id)
    assert.deepEqual(second.said.map(item => item.text), ['Qual fonte? Inter', 'E borda'])
    second.done()
    assert.deepEqual(ownerWords(app.store, id).said, [])
    // The relay may have been away while the agent did a lot.
    app.store.append(id, 'user', 'Antes de tudo')
    for (let i = 0; i < 250; i++) app.store.append(id, 'tool', 'Passo ' + i)
    assert.deepEqual(ownerWords(app.store, id).said.map(item => item.text), ['Antes de tudo'])
    // A conversation from before these notes begins from now on.
    const old = app.store.create('otg', 'antigravity', 'antiga')
    app.store.append(old.id, 'user', 'texto do motor antigo')
    assert.deepEqual(ownerWords(app.store, old.id).said, [])
    app.store.append(old.id, 'user', 'novo')
    assert.deepEqual(ownerWords(app.store, old.id).said.map(item => item.text), ['novo'])
  } finally { app.close() }
})

test('o motor enxerga por que a conversa parou, quem parou e a lista de tarefas', async () => {
  const app = hostApp()
  try {
    const sessions = createSessions(app.host, app.store, async () => app.project)
    const { id } = await app.start('etapas espera')
    const running = await until(async () => { const turn = await sessions.status(id); return turn.todos?.length ? turn : null })
    assert.equal(running.state, 'running')
    assert.ok(running.now)
    await app.call('POST', 'interrupt', { session: id })
    const cut = await until(async () => { const turn = await sessions.status(id); return turn.state !== 'running' && turn })
    assert.deepEqual([cut.state, cut.stoppedBy], ['interrupted', 'user'])
    await app.call('POST', 'message', { session: id, text: 'peça permissão' })
    const asking = await until(async () => { const turn = await sessions.status(id); return turn.state === 'waiting' && turn })
    assert.deepEqual([asking.pendingKind, asking.pending], ['permission', 'Publicar o site'])
    const [pending] = (await app.call('GET', 'inventory')).body.pending
    await app.call('POST', 'decision', { pending: pending.id, option: 'allow_once' })
    await until(async () => (await sessions.status(id)).state === 'idle')
    await app.call('POST', 'message', { session: id, text: 'quebra' })
    const broken = await until(async () => { const turn = await sessions.status(id); return turn.state !== 'running' && turn })
    assert.equal(broken.state, 'error')
    assert.ok(broken.reason)
  } finally { app.close() }
})
