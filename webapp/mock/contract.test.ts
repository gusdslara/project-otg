// Compara o simulador com o servidor de verdade (src/): os mesmos pedidos nos dois, e os campos de cada resposta têm de bater.
// Roda com node, não com o Vitest: bun run test:contract. O HOME é descartável (test/host-app.ts) e o Kanban usa um Postgres embutido;
// sem Postgres, a parte do Kanban é pulada com o motivo.
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import table from '../../shared/situations.json' with { type: 'json' }
import type { CardSource } from '../../shared/github.ts'
import { hostApp, until } from '../../test/host-app.ts'
import { kanban, skip, startPostgres, stopCluster } from '../../test/kanban/support.ts'
import { screenshot } from './png.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>
/** caminho → tipos vistos, quantas vezes apareceu e em quantas era um objeto. Listas somam os itens no mesmo caminho. */
type Shape = Map<string, { kinds: Set<string>; seen: number; objects: number }>
function shape(value: unknown, path = '', into: Shape = new Map()): Shape {
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  const entry = into.get(path) ?? { kinds: new Set<string>(), seen: 0, objects: 0 }
  into.set(path, entry)
  entry.kinds.add(kind)
  entry.seen++
  if (kind === 'object') entry.objects++
  if (kind === 'array') for (const item of value as unknown[]) shape(item, path + '[]', into)
  else if (kind === 'object') for (const [key, item] of Object.entries(value as object)) shape(item, path + '.' + key, into)
  return into
}
/**
 * O simulador tem de mandar tudo o que o servidor manda, com o mesmo tipo, e nada além disso. Um campo que o servidor
 * manda em todos os itens (toda conversa, todo card) também tem de vir em todos os itens do simulador.
 * allowed: campos que o servidor só manda em situações que este teste não alcança com agentes falsos, cada um com o motivo.
 * free: campos de conteúdo livre (entrada de ferramenta, consumo), em que só o tipo de fora é comparado.
 */
function same(name: string, real: unknown, mock: unknown, { allowed = {}, free = [] }: { allowed?: Record<string, string>; free?: string[] } = {}) {
  const inside = (path: string, list: string[]) => list.some(item => path === item || path.startsWith(item + '.') || path.startsWith(item + '['))
  const [a, b] = [shape(real), shape(mock)].map(all => new Map([...all].filter(([path]) => !free.some(item => path !== item && inside(path, [item])))))
  const missing = [...a!.keys()].filter(path => !b!.has(path))
  const extra = [...b!.keys()].filter(path => !a!.has(path) && !inside(path, Object.keys(allowed)))
  const always = (all: Shape, path: string) => path.endsWith('[]') || all.get(path)!.seen === (all.get(path.slice(0, path.lastIndexOf('.')))?.objects ?? 1)
  const sometimes = [...a!.keys()].filter(path => path && b!.has(path) && always(a!, path) && !always(b!, path))
  const typed = [...a!].flatMap(([path, { kinds }]) => {
    const [x, y] = [kinds, b!.get(path)?.kinds ?? new Set<string>()].map(set => [...set].filter(kind => kind !== 'null'))
    return x!.length && y!.length && !x!.some(kind => y!.includes(kind)) ? [path + ': servidor ' + x!.join('|') + ', simulador ' + y!.join('|')] : []
  })
  assert.deepEqual({ 'falta no simulador': missing, 'o simulador nem sempre manda': sometimes, 'só o simulador manda': extra, 'tipo diferente': typed },
    { 'falta no simulador': [], 'o simulador nem sempre manda': [], 'só o simulador manda': [], 'tipo diferente': [] }, name)
  // Uma exceção que deixou de ser necessária sai da lista, para ela não esconder uma diferença nova.
  assert.deepEqual(Object.keys(allowed).filter(path => !b!.has(path) || a!.has(path)), [], name + ': exceção que não é mais necessária')
}
const SITUATIONS = Object.keys(table.situations)
const picture = screenshot(360, 640, [20, 120, 200])

// ---------- simulador ----------
let child: ChildProcess, base = ''
const mock = async (path: string, body?: Json, token = '') => {
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' } })
  return { status: response.status, body: await response.json() as Json }
}
let token = ''
const pc = (path: string, body?: Json, id = 'casa') => mock('/pc/' + id + '/v1/' + path, body, token)
const relay = (path: string, body?: Json) => mock('/v1/kanban/' + path, body, token)
before(async () => {
  const port = await new Promise<number>(resolve => { const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => resolve(port)) }) })
  child = spawn('bun', ['mock/server.ts'], { cwd: join(import.meta.dirname, '..'), env: { ...process.env, OTG_MOCK_PORT: String(port), OTG_MOCK_STEP: '5' }, stdio: 'ignore' })
  base = 'http://127.0.0.1:' + port
  for (let tries = 0; ; tries++) {
    try { if ((await fetch(base + '/v1/access')).ok) break } catch { if (tries > 200) throw new Error('O simulador não subiu.') }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  token = (await mock('/v1/login', { password: 'otg-demo-1234' })).body.token
  await startPostgres()
})
after(async () => { child?.kill(); await stopCluster() })

/** Um Codex que só diz que modelos tem. Sem ele, a lista viria do que está instalado em quem roda o teste, e numa máquina sem Codex faltaria. */
const CODEX = `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('codex-cli 1.0.0'); process.exit() }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  const result = method === 'model/list' ? { data: [{ id: 'falso', model: 'falso', displayName: 'Falso', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'low', isDefault: true }] } : method === 'account/read' ? { account: { type: 'chatgpt' }, requiresOpenaiAuth: true } : {}
  if (id != null) console.log(JSON.stringify({ id, result }))
})`

test('PC: inventário, sessão, conversa, pedido e miniatura têm os mesmos campos', async () => {
  const app = hostApp({ before: path => { writeFileSync(join(path, 'tela.png'), picture); writeFileSync(join(path, 'codex'), CODEX, { mode: 0o700 }) } })
  try {
    for (const [key, value] of [['voiceKind', 'gemini'], ['voiceModel', 'gemini-flash-latest'], ['geminiKey', 'chave-de-teste']]) await app.call('POST', 'settings', { key, value })
    const done = await app.start('etapas testes imagem título gasto')
    await app.line(done.id, 'done')
    const asks = await app.start('permissão para publicar')
    await app.line(asks.id, 'permission')
    const blocked = await app.start('tokens')
    await app.line(blocked.id, 'blocked')
    const broken = await app.start('quebra')
    await app.line(broken.id, 'error')
    const working = await app.start('espera aberta etapas')
    await until(async () => (await app.line(working.id, 'working')).progress.total > 0)
    const real = (await app.call('GET', 'inventory')).body as Json
    const detail = (await app.call('GET', 'sessions/' + done.id, {}, { query: { full: '1' } })).body as Json
    const open = (await app.call('GET', 'sessions/' + working.id, {}, { query: { full: '1' } })).body as Json
    const upload = detail.messages.flatMap((message: Json) => message.attachments ?? [])[0] as Json
    const thumb = (await app.call('GET', 'uploads/' + upload.id + '/content', {}, { query: { size: 'thumb' } })).body
    await app.call('POST', 'interrupt', { session: working.id })
    const stopped = await app.line(working.id, 'interrupted')

    const sim = (await pc('inventory')).body
    const other = (await pc('inventory', undefined, 'notebook')).body
    // Uma 0.3.1 não diz de quem é a conversa, se ela é geral, se espera para continuar nem se está aberta na CLI; o resto das linhas tem de ser igual ao de uma v3.
    assert.ok(other.sessions.every((row: Json) => ['kind', 'owner', 'retry', 'silentSince', 'askedAt', 'openAt', 'dismissed', 'priority', 'ownPriority', 'hold', 'pausing', 'parent', 'team', 'front'].every(field => !(field in row))))
    other.sessions = other.sessions.map((row: Json) => ({ ...row, kind: 'project', owner: null, used: null, retry: null, silentSince: null, askedAt: null, openAt: null, dismissed: false, priority: 'normal', ownPriority: null, hold: null, pausing: null, parent: null, team: null, front: null }))
    const chat = (await pc('sessions/s-direta?full=1')).body, busy = (await pc('sessions/s-fila?full=1')).body, old = (await pc('sessions/s-relay?full=1')).body
    // Da máquina, o que muda de uma para outra fica de fora: o motivo de cada recurso só vem quando ele falta, e o endereço só quando ela tem um público, e um aviso só quando ela está apertada.
    const apart = (from: Json) => ({ ...from, sessions: [], pending: [], agents: [], projects: [], alerts: from.alerts && [], machine: { ...from.machine, address: undefined, addresses: undefined, bootedAt: undefined } })
    same('inventário', apart(real), apart(sim), { free: ['.machine.features'] })
    // Uma máquina 0.3.1 não diz o protocolo: é assim que o console sabe que ela está atrasada.
    assert.deepEqual([real.protocol, sim.protocol, other.protocol], [3, 3, undefined])
    // A 0.3.1 também não diz por que falta a lista de modelos nem quando uma troca vale.
    const older = other.agents.map((agent: Json) => { assert.ok(!('switching' in agent)); return { ...agent, switching: 'next', modelsReason: null, listing: { from: 'agent', asking: false, at: null, error: null } } })
    const known = 'Só um Claude Code de verdade conta isto; o agente falso do teste não responde.'
    same('agente', real.agents, [...sim.agents, ...older], { allowed: { '[].models[].contextWindow': known, '[].models[].more': known, '[].commands': 'Comandos de barra só vêm de um Claude Code de verdade; o agente falso do teste não tem nenhum.' } })
    same('projeto', real.projects, [...sim.projects, ...other.projects], { free: ['[].repos'] })
    same('capacidades da máquina', real.capabilities, other.capabilities)
    const lines = [...real.sessions, stopped, detail.session, open.session]
    same('sessão', lines, [...sim.sessions, ...other.sessions, chat.session, busy.session, old.session], { allowed: {
      ...Object.fromEntries(['used.model', 'used.label', 'used.effort', 'used.at', 'usage.cacheReadTokens', 'usage.cacheWriteTokens', 'usage.costUsd'].map(path => ['[].' + path, 'O agente falso não deixa histórico; quem confere estes campos é test/usage/host.test.ts.'])),
      '[].external': 'Só nas conversas abertas no terminal da máquina, que o teste não tem.', '[].live': 'Só nas conversas abertas no terminal da máquina.',
      '[].openAt.tty': 'Só com a conversa aberta na CLI da máquina; quem confere é test/elsewhere.test.ts.',
      '[].tests.failures[]': 'Só quando algum teste falha; o agente falso sempre passa.', '[].subagents[]': 'Só quando a IA delega a subagentes.',
      // cardRef é null no servidor deste teste, que roda sem o relay do Kanban; o formato {id, number, title} é conferido no teste do Kanban.
    }, free: ['[].cardRef', '[].check', '[].check.state', '[].check.items', '[].check.items[]', '[].check.at'] })
    same('pedido de permissão', real.pending, sim.pending.filter((item: Json) => item.kind === 'permission'))
    same('conversa', { ...detail, session: 0, messages: [] }, { ...chat, session: 0, messages: [] }, { free: ['.usage'] })
    same('conversa em andamento', { ...open, session: 0, messages: [] }, { ...busy, session: 0, messages: [] }, { free: ['.usage'] })
    same('mensagem', [...detail.messages, ...open.messages], [...chat.messages, ...busy.messages, ...old.messages], { free: ['[].tool.input'], allowed: {
      '[].tool.diff': 'O agente falso deste teste não edita arquivos (test/live.test.ts cobre o diff).',
    } })
    same('miniatura de anexo', thumb, (await pc('uploads/' + chat.messages.flatMap((message: Json) => message.attachments ?? [])[0].id + '/content?size=thumb')).body)

    // Os campos de antes do v2.1 (status, state) acompanham o estado do mesmo jeito nos dois.
    const pair = (rows: Json[]) => Object.fromEntries(rows.filter(row => !row.external).map(row => [row.situation, row.status + ' / ' + row.state]))
    const [realPairs, simPairs] = [pair(lines), pair([...sim.sessions, ...other.sessions])]
    assert.deepEqual(Object.keys(realPairs).sort(), ['blocked', 'done', 'error', 'interrupted', 'permission', 'working'], 'o teste alcança estes estados no servidor de verdade')
    for (const [situation, value] of Object.entries(realPairs)) assert.equal(simPairs[situation], value, 'status / state de ' + situation)
    for (const row of [...sim.sessions, ...other.sessions]) assert.ok(SITUATIONS.includes(row.situation), row.id + ': ' + row.situation)
    // O simulador mostra todos os estados de sessão, com progresso e com testes nos três resultados.
    assert.deepEqual([...new Set([...sim.sessions, ...other.sessions].map((row: Json) => row.situation))].sort(), ['blocked', 'done', 'error', 'idle', 'interrupted', 'permission', 'question', 'working'])
    assert.deepEqual([...new Set(sim.sessions.map((row: Json) => row.tests?.state).filter(Boolean))].sort(), ['failed', 'passed', 'running'])
    assert.ok(sim.sessions.some((row: Json) => row.progress.percent !== null && row.progress.total > 0) && sim.sessions.some((row: Json) => row.progress.percent === null))
    assert.ok(sim.sessions.some((row: Json) => row.cardRef), 'sessão com card')
    // Capacidades desligadas, com o motivo: de agente, de card e da máquina; e um projeto que a máquina não consegue abrir.
    const off = [...sim.agents, ...other.agents].filter((agent: Json) => !agent.capabilities.ready || !agent.capabilities.cards.coder)
    assert.ok(off.length >= 2 && off.every((agent: Json) => agent.capabilities.reason || agent.capabilities.cards.reason))
    assert.ok(Object.values(other.capabilities as Json).some(item => !item.ready && item.reason))
    assert.ok(other.projects.some((project: Json) => project.available === false && project.reason))
    assert.equal((await pc('inventory', undefined, 'termux')).status, 503, 'PC desligado')
  } finally { app.close() }
})

test('simulador: conversa direta ganha card, o card acompanha a conversa até concluir e o PC desligado aparece no quadro', async () => {
  const started = (await pc('start', { project: 'p-otg', agent: 'claude', text: 'Mostre o consumo de tokens por projeto. Use um gráfico simples.' })).body.session
  const row = async () => (await pc('inventory')).body.sessions.find((item: Json) => item.id === started.id) as Json
  const card = async () => (await relay('board')).body.cards.find((item: Json) => item.session?.id === started.id) as Json
  const born = await card()
  assert.deepEqual([born.origin, born.titleBy, born.title, born.column, born.situation, born.project.name], ['session', 'ai', 'Mostre o consumo de tokens por projeto', 'coding', 'working', 'project-otg'])
  assert.deepEqual((await row()).cardRef, { id: born.id, number: born.number, title: born.title })
  const seen: number[] = []
  for (let tries = 0; (await row()).situation !== 'done'; tries++) {
    assert.ok(tries < 400, 'a conversa do simulador não terminou')
    const now = await card()
    if (now.progress.percent !== null) seen.push(now.progress.percent)
    assert.ok(now.column !== 'coding' || now.progress.percent === null || now.progress.percent < 95)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  const ready = await card()
  assert.deepEqual([ready.column, ready.stage, ready.situation, ready.progress.percent, ready.progress.label, ready.tests.state], ['delivered', 'done', 'delivered', 100, 'Concluído', 'passed'])
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b), 'o percentual não volta')
  assert.deepEqual((await relay('cards/' + ready.id)).body.events.map((event: Json) => event.text), ['Card criado da conversa.', 'A IA terminou, e o OTG conferiu que nada ficou em aberto.'])
  // Interromper uma conversa que trabalha: fica "interrompida por você", e os testes que rodavam somem.
  assert.equal((await pc('interrupt', { session: 's-fila' })).status, 202)
  const stopped = (await pc('inventory')).body.sessions.find((item: Json) => item.id === 's-fila')
  assert.deepEqual([stopped.situation, stopped.stoppedBy, stopped.status, stopped.state, stopped.tests], ['interrupted', 'user', 'interrompida', 'interrupted', null])
  // A máquina do notebook some: o card da conversa de lá passa a "PC desligado", e volta quando ele religa.
  const site = async () => (await relay('board')).body.cards.find((item: Json) => item.number === 16) as Json
  assert.equal((await site()).situation, 'working')
  await mock('/__mock/online', { pc: 'notebook', online: false })
  assert.deepEqual([(await site()).situation, (await site()).situationText], ['offline', 'A máquina não responde agora.'])
  assert.equal((await relay('cards/' + (await site()).id + '/comment', { text: 'Use fotos quadradas.', toSession: true })).body.delivered, 'next_round')
  await mock('/__mock/reset', {})
  assert.equal((await site()).situation, 'working')
})

test('voz: transcrever sem som é recusado do mesmo jeito, e o simulador transcreve um áudio', async () => {
  const app = hostApp({ before: path => writeFileSync(join(path, 'tela.png'), picture) })
  try {
    const done = await app.start('imagem')
    await app.line(done.id, 'done')
    const detail = (await app.call('GET', 'sessions/' + done.id, {}, { query: { full: '1' } })).body as Json
    const real = await app.call('POST', 'transcribe', { upload: detail.messages.flatMap((message: Json) => message.attachments ?? [])[0].id }).catch(error => ({ status: error.status, body: { error: error.message } }))
    const image = (await pc('sessions/s-direta?full=1')).body.messages.flatMap((message: Json) => message.attachments ?? [])[0]
    const sim = await pc('transcribe', { upload: image.id })
    assert.deepEqual([sim.status, sim.body], [real.status, real.body])
    const sound = Buffer.from('som de teste')
    const { id } = (await pc('uploads', { name: 'fala.webm', size: sound.length, mime: 'audio/webm' })).body
    await pc('uploads/' + id + '/part', { index: 0, data: sound.toString('base64') })
    await pc('uploads/' + id + '/complete', {})
    assert.deepEqual(Object.keys((await pc('transcribe', { upload: id })).body), ['text'])
    const silent = await pc('transcribe', { upload: id }, 'notebook')
    assert.deepEqual([silent.status, silent.body.setup, typeof silent.body.error], [503, true, 'string'], 'sem chave na máquina: 503 com setup, como o servidor')
    // A conversa por voz: as mesmas recusas, com as mesmas palavras.
    const talk = async (body: object, host?: string) => { const { status, body: answer } = await pc('voice', body, host); return [status, answer] }
    const truth = async (body: object) => { const { status, body: answer } = await app.call('POST', 'voice', body as Json); return [status, answer] }
    assert.deepEqual([(await truth({ action: 'open' }))[0], (await talk({ action: 'open' }))[0]], [503, 200], 'a de teste não tem o motor; a do simulador tem')
    assert.deepEqual(await talk({ action: 'say', text: '...' }), await truth({ action: 'say', text: '...' }))
    assert.deepEqual((await talk({ action: 'say', text: 'Oi' }, 'notebook'))[0], 404, 'a máquina antiga não conhece a conversa por voz')
  } finally { app.close() }
})

test('Kanban: quadro, card, card de conversa, prints, comentário e ações têm os mesmos campos', async context => {
  if (skip) return context.skip(skip)
  const world = await kanban()
  const project = await world.project({}, '/repos/app')
  const plain = await world.create(project.id)
  const at = Date.now()
  const report = { session: 's1', path: '/repos/app', title: 'Ajustar o login', titleBy: 'ai', agent: 'claude', situation: 'working', situationText: 'Executando bun test', progress: { percent: 40, done: 2, total: 5, label: 'Testar' },
    tests: { state: 'running', total: null, passed: null, failed: null, skipped: null, failures: [], summary: '', command: 'bun test', startedAt: at, at, durationMs: null }, now: 'Executando bun test', costUsd: 0.2, startedAt: at }
  const own = (await world.host('session', report)).body.card.id as string
  const posted = await world.client('POST', '/cards/' + own + '/evidence', { name: 'tela.png', mime: 'image/png', data: picture.toString('base64'), caption: 'Tela de login' })
  const answer = await world.client('POST', '/cards/' + own + '/comment', { text: 'Use o tema escuro.', toSession: true })
  // Outra conversa, cuja IA parou deixando algo para trás: é o card 19 do simulador.
  const left = (await world.host('session', { ...report, session: 's2', situation: 'working' })).body.card.id as string
  await world.host('session', { ...report, session: 's2', situation: 'done', tests: null, now: null, check: { state: 'pending', items: ['Sem commit em app: a.ts.'], at } })
  // Um card que veio do GitHub: quem o traz é a máquina, que não roda aqui (test/github cobre). O tipo cobra que os campos sejam os de verdade.
  const source: CardSource = { kind: 'issue', title: 'Somar', url: 'https://github.com/dono/app/issues/1', repo: 'dono/app', number: 1, author: 'ana', board: { title: 'Trabalho', url: 'https://github.com/users/dono/projects/1' } }
  await world.query('update kanban.cards set source=$1 where id=$2', [JSON.stringify(source), plain.id])
  const board = (await world.client('GET', '/board')).body
  const full = (await world.client('GET', '/cards/' + own)).body
  const [live] = await world.service.live()
  const refused = await world.act(own, 'start').catch(error => ({ status: error.status, body: { error: error.message } }))
  await world.host('session', { ...report, situation: 'done', situationText: 'Login ajustado.', check: { state: 'complete', items: [], at }, now: null, progress: { percent: 100, done: 5, total: 5, label: '' }, tests: { ...report.tests, state: 'passed', total: 12, passed: 12, failed: 0, skipped: 0, summary: '12 passaram', durationMs: 1200 } })
  const finished = (await world.client('GET', '/cards/' + own)).body.card
  const concluded = await world.act(own, 'conclude')
  const again = await world.act(own, 'reopen')
  const wrong = await world.act(plain.id, 'conclude').catch(error => ({ status: error.status, body: { error: error.message } }))

  const sim = (await relay('board')).body
  const number = (n: number) => sim.cards.find((card: Json) => card.number === n) as Json
  const simFull = (await relay('cards/' + number(10).id)).body
  same('quadro', { ...board, cards: [], projects: [] }, { ...sim, cards: [], projects: [] })
  same('projeto do quadro', board.projects, sim.projects, { free: ['[].agents'] })
  // PR, review, publicação, documentação e sessão de review são preenchidos pelo motor, que não roda neste teste (test/kanban/engine.test.ts cobre): aqui vale só que o campo existe.
  same('card no quadro', board.cards, sim.cards, { allowed: { '[].tests.failures[]': 'Só quando algum teste falha.', '[].tests.previous': 'Só no resultado que ficou da tentativa anterior de um card do motor (earlier em src/kanban/domain.ts), e o motor não roda neste teste.' }, free: ['[].pr', '[].review', '[].deployment', '[].docs', '[].reviewSession'] })
  same('card aberto', [full.card, finished, concluded.body.card, again.body.card], [simFull.card, (await relay('cards/' + number(16).id)).body.card])
  same('evento do card', full.events, simFull.events)
  const print = simFull.events.flatMap((event: Json) => event.images ?? [])[0] as Json
  const realPrint = full.events.flatMap((event: Json) => event.images ?? [])[0] as Json
  for (const size of ['thumb', 'full']) same('print ' + size, (await world.client('GET', '/evidence/' + realPrint.id + '?size=' + size)).body, (await relay('evidence/' + print.id + '?size=' + size)).body)

  // As mesmas chamadas no simulador devolvem o mesmo.
  const simPosted = await relay('cards/' + number(16).id + '/evidence', { name: 'tela.png', mime: 'image/png', data: picture.toString('base64'), caption: 'Tela de login' })
  assert.equal(simPosted.status, posted.status)
  same('print enviado', posted.body, simPosted.body)
  assert.deepEqual(simPosted.body.image, { ...posted.body.image, id: simPosted.body.image.id })
  const simAnswer = await relay('cards/' + number(16).id + '/comment', { text: 'Use o tema escuro.', toSession: true })
  assert.deepEqual([simAnswer.status, Object.keys(simAnswer.body).sort(), simAnswer.body.delivered], [answer.status, Object.keys(answer.body).sort(), answer.body.delivered])
  const simRefused = await relay('cards/' + number(16).id + '/action', { action: 'start' })
  assert.deepEqual([simRefused.status, simRefused.body.error], [refused.status, refused.body.error])
  const simWrong = await relay('cards/' + number(3).id + '/action', { action: 'conclude' })
  assert.deepEqual([simWrong.status, simWrong.body.error], [wrong.status, wrong.body.error])
  // Sem a prova de que terminou, concluir é 409 com force nos dois.
  const open = await world.act(left, 'conclude').catch(error => ({ status: error.status, body: { error: error.message, ...error.extra } })), simOpen = await relay('cards/' + number(19).id + '/action', { action: 'conclude' })
  assert.deepEqual([open.status, open.body.force, simOpen.status, simOpen.body.force], [409, true, 409, true])
  // Card de conversa com o fim conferido se conclui sozinho; reaberto, fica em Pronto com 95% até o dono concluir.
  const ready = (card: Json) => [card.column, card.stage, card.situation, card.progress.percent, card.progress.label]
  assert.deepEqual(ready(finished), ['delivered', 'done', 'delivered', 100, 'Concluído'])
  assert.deepEqual(ready(number(10)), ready(again.body.card))
  const simConcluded = (await relay('cards/' + number(10).id + '/action', { action: 'conclude' })).body.card
  assert.deepEqual(ready(simConcluded), ready(concluded.body.card))
  assert.deepEqual(ready((await relay('cards/' + number(10).id + '/action', { action: 'reopen' })).body.card), ready(again.body.card))

  // card.live chega sem id nem seq, com os mesmos campos.
  const stream = await fetch(base + '/v1/kanban/events', { headers: { Authorization: 'Bearer ' + token } })
  const reader = stream.body!.getReader()
  await reader.read()
  await mock('/__mock/live', { number: 5, change: {} })
  const frame = new TextDecoder().decode((await reader.read()).value)
  await reader.cancel()
  assert.doesNotMatch(frame, /^id:/m)
  // O relay tira o seq antes de mandar (kanbanStream em src/kanban-routes.ts).
  same('card.live', Object.fromEntries(Object.entries(live as Json).filter(([key]) => key !== 'seq')), JSON.parse(frame.replace(/^data: /, '')))

  // O simulador mostra todos os estados da tabela, os dois ambientes, cards de conversa e prints.
  assert.deepEqual([...new Set(sim.cards.map((card: Json) => card.situation))].sort(), [...SITUATIONS].sort())
  assert.deepEqual([...new Set(sim.cards.map((card: Json) => card.tests?.state).filter(Boolean))].sort(), ['failed', 'passed', 'running'])
  assert.deepEqual([...new Set(sim.cards.map((card: Json) => card.environment))].sort(), ['dev', 'main'])
  assert.ok(sim.cards.filter((card: Json) => card.origin === 'session').length >= 3 && sim.projects.some((item: Json) => item.dev.enabled))
  assert.ok(sim.cards.every((card: Json) => card.column === 'delivered' ? card.progress.percent === 100 : card.progress.percent === null || card.progress.percent < 100), 'só card entregue chega a 100%')
})

// Fica por último: muda o estado dos cards de exemplo.
test('simulador: o comando muda com o texto, o card acompanha o pedido respondido e o aparelho ganha credencial própria', async () => {
  const command = async (text: string) => (await pc('command', { text })).body
  assert.deepEqual(await command('corrigir o menu do celular'), { action: 'start', project: 'p-otg', agent: 'claude', text: 'corrigir o menu do celular' })
  assert.deepEqual(await command('crie um card para exportar o relatório em PDF'), { action: 'card_create', text: 'exportar o relatório em PDF' })
  assert.deepEqual(await command('mova o card #7 para a coluna A fazer'), { action: 'card_move', session: '7', text: 'A fazer' })
  assert.deepEqual(await command('programe o card #7 do lojamodelo'), { action: 'card_start', project: 'lojamodelo', session: '7' })
  assert.deepEqual(await command('diga na conversa Corrigir a reconexão do relay: rode os testes de novo'), { action: 'message', session: 'Corrigir a reconexão do relay', text: 'rode os testes de novo' })
  assert.deepEqual(await command('quais são as pendências?'), { action: 'list_pending' })
  assert.deepEqual(await command('...'), { action: 'unknown' })

  // O card que roda na conversa s-perm espera a permissão; respondida, ele volta a trabalhar. Um pedido novo o traz de volta.
  const card = async () => (await relay('board')).body.cards.find((item: Json) => item.origin !== 'session' && item.session?.id === 's-perm') as Json
  assert.equal((await card()).situation, 'permission')
  assert.equal((await pc('decision', { pending: 'pd-1', option: 'allow' })).status, 200)
  assert.equal((await card()).situation, 'working')
  await mock('/__mock/pending', { pc: 'casa', pending: { id: 'pd-novo', session: 's-perm', kind: 'question', title: 'Qual banco?', expiry: Date.now() + 60_000, questions: [{ question: 'Qual banco?', header: 'Banco', options: [{ label: 'Testes', description: '' }, { label: 'Produção', description: '' }] }] } })
  assert.deepEqual([(await card()).situation, (await card()).situationText], ['question', 'Qual banco?'])

  // Credencial do aparelho (contrato: POST /v1/devices {action: create, name} com elevate → {token, id, machine}).
  const refused = await pc('devices', { action: 'create', name: 'Celular novo' })
  assert.deepEqual([refused.status, refused.body.error], [403, 'Confirme a senha do console para continuar.'])
  assert.equal((await mock('/v1/elevate', { password: 'otg-demo-1234' }, token)).status, 200)
  const created = await pc('devices', { action: 'create', name: 'Celular novo' })
  assert.equal(created.status, 201)
  assert.deepEqual(Object.keys(created.body).sort(), ['id', 'machine', 'token'])
  assert.match(created.body.id, /^[0-9a-f]{64}$/)
  assert.deepEqual(created.body.machine, (await pc('inventory')).body.machine)
  assert.ok((await pc('devices')).body.items.some((item: Json) => item.id === created.body.id && item.name === 'Celular novo' && item.terminal === false))
  assert.equal((await pc('devices', { action: 'create', name: '' })).status, 400)
  // A credencial criada vale: o aparelho lê o inventário com ela, sem terminal liberado; revogada, deixa de valer.
  const asDevice = (path: string, body?: Json) => mock('/pc/casa/v1/' + path, body, created.body.token)
  assert.equal((await asDevice('inventory')).status, 200)
  assert.equal((await asDevice('terminal', { action: 'list' })).status, 403)
  assert.equal((await pc('devices', { action: 'revoke', device: created.body.id })).status, 200)
  assert.equal((await asDevice('inventory')).status, 401)
})

test('simulador: senha para os comandos do projeto, conclusão com pedido aberto, custo não informado e rótulos de correção', async () => {
  const board = (await relay('board')).body
  const patch = async (id: string, body: Json, bearer: string) => {
    const response = await fetch(base + '/v1/kanban/projects/' + id, { method: 'PATCH', body: JSON.stringify(body), headers: { Authorization: 'Bearer ' + bearer, 'Idempotency-Key': crypto.randomUUID(), 'Content-Type': 'application/json' } })
    return { status: response.status, body: await response.json() as Json }
  }
  // Como em src/kanban-scope.ts: mudar comando de teste ou de publicação sem a senha confirmada é 403 com elevate.
  const fresh = (await mock('/v1/login', { password: 'otg-demo-1234' })).body.token as string
  const project = board.projects[0] as Json
  for (const change of [{ testCommand: 'bun test --bail' }, { deployCommand: 'deployer up' }, { dev: { ...project.dev, deployCommand: 'deployer up --env outro' } }]) {
    const refused = await patch(project.id, change, fresh)
    assert.deepEqual([refused.status, refused.body.elevate, refused.body.error], [403, true, 'Os comandos de teste e de publicação rodam na máquina. Abra o Terminal, confirme a senha do site e salve de novo.'], JSON.stringify(change))
  }
  // O que não é comando, e o mesmo comando repetido, salvam sem a senha.
  assert.equal((await patch(project.id, { autoReview: true, testCommand: project.testCommand, deployCommand: project.deployCommand }, fresh)).status, 200)
  assert.equal((await mock('/v1/elevate', { password: 'otg-demo-1234' }, fresh)).status, 200)
  const saved = await patch(project.id, { testCommand: 'bun test --bail' }, fresh)
  assert.deepEqual([saved.status, saved.body.project.testCommand], [200, 'bun test --bail'])

  // Como em src/kanban/domain.ts: concluir card de conversa com pedido aberto é 409 com force; com force, conclui.
  const asking = board.cards.find((card: Json) => card.origin === 'session' && card.situation === 'question') as Json
  const refusal = await relay('cards/' + asking.id + '/action', { action: 'conclude' })
  assert.deepEqual([refusal.status, refusal.body.force, refusal.body.error], [409, true, 'A conversa ainda espera a resposta de uma pergunta. Responda antes, ou confirme para concluir mesmo assim.'])
  const forced = await relay('cards/' + asking.id + '/action', { action: 'conclude', force: true })
  assert.deepEqual([forced.status, forced.body.card.column], [200, 'delivered'])

  // Custo que nenhuma IA informou é null (agy e Codex), nunca zero; os rótulos de correção são os do servidor.
  assert.ok(board.cards.some((card: Json) => card.costUsd === null) && board.cards.some((card: Json) => typeof card.costUsd === 'number'))
  assert.ok(board.cards.filter((card: Json) => card.coder?.agent === 'antigravity').every((card: Json) => card.costUsd === null))
  const fixing = board.cards.map((card: Json) => card.progress.label as string).filter((label: string) => label.startsWith('Corrigindo'))
  assert.ok(fixing.length >= 2)
  for (const label of fixing) assert.match(label, /^Corrigindo (os testes|o que a review apontou|a mudança)(, tentativa \d+ de \d+)?$/)
  // O resultado que ficou da tentativa anterior vem marcado.
  assert.ok(board.cards.some((card: Json) => card.tests?.previous === true && card.attempt > 1))
})
