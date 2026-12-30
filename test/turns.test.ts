import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import './outside.ts'
import { setTimeout as wait } from 'node:timers/promises'
import { claudeHook } from '../src/claude-hook.ts'
import type { Data } from '../src/common.ts'
import { doneText } from '../src/situation.ts'
import { Store } from '../src/store.ts'
import { person } from './people.ts'
import { hostApp, until } from './host-app.ts'
import { temporaryFolder } from './temporary.ts'
import { freePort } from './ports.ts'

const answer = async (a: ReturnType<typeof hostApp>, id: string, body: Data) => {
  const pending = await until(async () => (await a.call('GET', 'inventory')).body.pending.find((item: Data) => item.session === id))
  assert.equal((await a.call('POST', 'decision', { pending: pending.id, ...body })).status, 200)
}

test('teste que espera permissão não roda nem falha: negar, cancelar ou interromper deixa o resultado anterior', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('rode os testes')
    assert.equal((await a.line(id, 'done')).tests.summary, '12 de 12 testes passaram.')
    let asked = 0
    for (const stop of [() => answer(a, id, { option: 'reject_once' }), () => answer(a, id, { cancelled: true }), () => a.call('POST', 'interrupt', { session: id })]) {
      // The request may come before or after the tool itself is told.
      await a.call('POST', 'message', { session: id, text: 'pode autorizar' + (asked++ % 2 ? '' : ' antes') })
      await a.line(id, 'permission')
      // One line from the first message, and one from each of these.
      await until(() => a.store.page(id).filter(row => row.tool?.name === 'Run bun test').length === asked + 1)
      const waiting = await a.line(id)
      assert.deepEqual([waiting.tests.state, waiting.tests.passed], ['passed', 12], 'esperando a permissão nada está rodando')
      await stop()
      const ended = await until(async () => { const row = await a.line(id); return row.status !== 'aguardando' && row.status !== 'em execução' && row })
      assert.deepEqual([ended.tests?.state, ended.tests?.passed], ['passed', 12])
    }
    await a.call('POST', 'message', { session: id, text: 'pode autorizar' })
    await answer(a, id, { option: 'allow_once' })
    assert.deepEqual([(await a.line(id, 'done')).tests.passed], [3], 'permitido, o resultado novo vale')
    await a.call('POST', 'message', { session: id, text: 'deixe no fundo' })
    await until(() => a.prompts().some(text => text.includes('fundo')))
    assert.equal((await a.line(id, 'done')).tests.passed, 3, 'o que ficou no fundo não diz nada quando o turno acaba')
    const denied = a.store.page(id).filter(row => row.tool?.name === 'Run bun test' && row.tool.state === 'error')
    assert.ok(denied.length >= 1 && denied[0].tool.unfinished)
  } finally { a.close() }
})

test('ferramenta que chega depois do fim do turno não deixa a conversa pronta com testes rodando', async () => {
  const a = hostApp()
  try {
    const { id } = await a.start('rode os testes')
    await a.line(id, 'done')
    for (let i = 0; i < 6; i++) {
      await a.call('POST', 'message', { session: id, text: 'ferramenta atrasada ' + i })
      await until(() => a.prompts().length === i + 2)
      await a.line(id, 'done')
      await wait(40)
      assert.equal((await a.line(id)).tests.state, 'passed')
      assert.ok(a.store.page(id).every(row => row.tool?.state !== 'running'))
    }
  } finally { a.close() }
})

test('serviço que para com a permissão aberta não inventa falha de testes', async () => {
  const a = hostApp()
  try {
    a.store.configure('autoResume', 'off')
    const { id } = await a.start('pode autorizar')
    await a.line(id, 'permission')
    a.restart()
    assert.equal((await a.line(id, 'interrupted')).tests, null)
  } finally { a.close() }
})

test('resposta final gravada antes da queda fecha a conversa como pronta, sem repetir o trabalho', async () => {
  const a = hostApp()
  try {
    const cut = (final: boolean) => {
      const session = a.store.create('otg', 'antigravity', 'Conversa', 's-1')
      a.store.append(session.id, 'user', 'faça')
      a.store.append(session.id, 'assistant', 'Feito, tudo certo.', Date.now(), final ? { final: true } : { interrupted: true })
      a.store.update(session.id, 'em execução')
      return session.id
    }
    const ended = cut(true), middle = cut(false)
    a.store.enqueue(ended, 'próxima da fila', [])
    a.restart()
    // Read before the queue has time to go on.
    const row = a.store.get(ended)
    assert.deepEqual([row.situation, row.situationText], ['done', 'Feito, tudo certo.'])
    await until(() => a.prompts().length >= 2)
    await a.line(middle, 'done')
    assert.deepEqual(a.prompts().sort().map(text => /reiniciou/.test(text)), [true, false], 'só a cortada continua; a pronta segue para a fila')
  } finally { a.close() }
})

test('status e state antigos dizem o mesmo que a situação, e um fato vira um evento só', async () => {
  const a = hostApp({ config: { claudeHooks: true } })
  try {
    const cwd = a.project, id = randomUUID(), file = join(a.path, '.claude', 'projects', cwd.replace(/[^a-z0-9]/gi, '-'), id + '.jsonl')
    mkdirSync(join(file, '..'), { recursive: true })
    const say = (row: Data) => appendFileSync(file, JSON.stringify({ sessionId: id, cwd, timestamp: new Date().toISOString(), uuid: randomUUID(), ...row }) + '\n')
    const use = (tool: string, name: string, input: Data) => say({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: tool, name, input }] } })
    const result = (tool: string, content: string, more: Data = {}) => say({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content, ...more }] }, toolUseResult: more.detail, tool_use_result: more.detail })
    // A long conversation goes on in a new file, which begins with a summary written by Claude Code.
    say({ type: 'user', isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.' } })
    say({ type: 'user', message: { role: 'user', content: 'Arrume a soma dos pedidos e rode os testes' } })
    use('c1', 'TaskCreate', { subject: 'Somar' }); result('c1', 'Task #1 created successfully: Somar', { detail: { task: { id: '1' } } })
    use('c2', 'TaskCreate', { subject: 'Testar' }); result('c2', 'Task #2 created successfully: Testar', { detail: { task: { id: '2' } } })
    use('c3', 'TaskUpdate', { taskId: '1', status: 'completed' }); result('c3', 'ok')
    use('t0', 'Bash', { command: 'npm test' }); result('t0', 'Exit code 1\nℹ tests 2\nℹ pass 1\nℹ fail 1\n', { is_error: true })
    a.claude([{ pid: process.pid, sessionId: id, cwd, status: 'busy', name: 'demo-fa', startedAt: Date.now() }])
    const changes: Data[] = []
    a.host.automation.onSession(change => { if (change.extern) changes.push(change) })
    // The terminal is seen first by its nickname, before the history of the machine is read.
    await until(() => changes.length > 0)
    assert.deepEqual([changes[0].session.title, changes[0].request], ['Arrume a soma dos pedidos e rode os testes', 'Arrume a soma dos pedidos e rode os testes'])
    const row = () => until(async () => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.providerId === id))
    const working = await until(async () => { const line = await row(); return line.situation === 'working' && line })
    assert.deepEqual([working.progress.done, working.progress.total, working.progress.label, working.tests.state, working.tests.failed], [1, 2, 'Testar', 'failed', 1])
    assert.deepEqual([working.title, working.titleBy, working.request], ['Arrume a soma dos pedidos e rode os testes', 'auto', undefined])
    assert.deepEqual([changes.at(-1)!.request, changes.at(-1)!.todos.length, changes.at(-1)!.tests.failed], ['Arrume a soma dos pedidos e rode os testes', 2, 1])
    use('t1', 'Bash', { command: 'npm test' })
    assert.equal((await until(async () => { const line = await row(); return line.tests?.state === 'running' && line })).tests.summary, 'Testes rodando.')
    result('t1', "The user doesn't want to proceed with this tool use.", { is_error: true })
    assert.equal((await until(async () => { const line = await row(); return line.tests?.state !== 'running' && line })).tests.failed, 1, 'recusado, vale o último que rodou')

    // A script that only speaks of tests, and a run whose exit code was hidden, do not replace what is known.
    use('r1', 'REPL', { code: 'await agent(`rode; npm test; e diga`)', calls: [{ name: 'Bash' }] }); result('r1', ' Tests  9 passed (9)')
    use('t2', 'Bash', { command: 'npm test | tail -1' }); result('t2', 'fim')
    use('c4', 'TaskUpdate', { taskId: '2', status: 'in_progress', activeForm: 'Testar de novo' }); result('c4', 'ok')
    use('c5', 'TaskCreate', { subject: 'Publicar' }); result('c5', 'Task #3 created successfully: Publicar', { detail: { task: { id: '3' } } })
    const later = await until(async () => { const line = await row(); return line.progress.total === 3 && line })
    assert.deepEqual([later.tests.state, later.tests.failed], ['failed', 1])

    // The hook asks and is answered on the machine; every line says one thing.
    a.items.length = 0
    const config = { claudeHooks: true, projects: [{ id: 'otg', cwd }] }
    const asking = claudeHook(config, a.store, { hook_event_name: 'PermissionRequest', session_id: id, cwd, tool_name: 'Bash', tool_input: { command: 'ls' }, transcript_path: file }, 20)
    const asked = await until(async () => { const line = await row(); return line.situation === 'permission' && line })
    assert.deepEqual([asked.status, asked.state, asked.hook], ['aguardando', 'waiting_input', true])
    await wait(200)
    await claudeHook(config, a.store, { hook_event_name: 'Stop', session_id: id, cwd, last_assistant_message: 'FEITO' })
    await asking
    const done = await until(async () => { const line = await row(); return line.situation === 'done' && line })
    assert.deepEqual([done.status, done.state, done.situationText, done.hook], ['ativa fora do OTG', 'idle', 'FEITO', undefined])
    const lines = a.items.filter(item => item.type === 'session').map(item => JSON.stringify(item.session))
    for (const [index, line] of lines.entries()) assert.notEqual(line, lines[index - 1], 'o mesmo estado não é contado duas vezes')
    for (const item of a.items) if (item.type === 'session') {
      const waiting = ['question', 'permission'].includes(item.session.situation)
      assert.equal(item.session.state === 'waiting_input', waiting, JSON.stringify([item.session.status, item.session.state, item.session.situation]))
    }
  } finally { a.close() }
})

test('conversa do OTG aberta no terminal, ou parada com erro lá, não mostra dois estados', async () => {
  const a = hostApp()
  try {
    const session = a.store.create('otg', 'claude', 'Minha', randomUUID())
    a.store.settle(session.id, 'interrompida', { situation: 'interrupted', by: 'user', reason: 'x' }, null)
    a.store.configure('terminal', JSON.stringify([['claude:' + session.providerId, { situation: 'error', text: 'Falhou na máquina.', at: Date.now() + 1000 }]]))
    a.restart()
    const line = await a.line(session.id)
    assert.deepEqual([line.situation, line.status, line.state], ['error', 'erro', 'error'])
  } finally { a.close() }
})

test('texto do estado: credencial com sublinhado é mascarada e link vira só o nome', () => {
  const token = 'ghp_' + 'a1B2c3D4e5'.repeat(4)
  assert.ok(!doneText('O token é ' + token + '.').includes('a1B2'))
  assert.ok(!doneText('**O token é** `' + token + '`').includes('a1B2'))
  assert.equal(doneText('Criei [soma.ts](file:///home/x/app/soma.ts) e a função `soma_total`.'), 'Criei soma.ts e a função soma_total.')
  assert.equal(doneText('Veja file:///home/x/app/soma.ts agora'), 'Veja soma.ts agora')
  assert.equal(doneText('## _Pronto_: **tudo** certo'), 'Pronto: tudo certo')
  assert.equal(doneText('![tela](https://x.com/a.png)\nok'), 'tela')
})

test('host morto com kill -9 no meio do turno: o agente órfão é encerrado e a conversa tem um fim só', { skip: process.env.OTG_TEST_LOOPBACK !== '1' }, async () => {
  const path = temporaryFolder('otg-kill-'), project = join(path, 'projeto'), database = join(path, 'db.sqlite'), file = join(path, 'host.json')
  mkdirSync(project)
  // An agent that ignores the end of its input, as one in the middle of the work does.
  writeFileSync(join(path, 'mock.cjs'), `setInterval(() => {}, 1000); require('node:fs').appendFileSync(${JSON.stringify(join(path, 'pids'))}, process.pid + '\\n');
    const send = message => console.log(JSON.stringify({jsonrpc:'2.0',...message}));
    require('node:readline').createInterface({input:process.stdin}).on('line', line => { const m = JSON.parse(line);
      if (m.method === 'initialize') send({id:m.id,result:{protocolVersion:1,agentCapabilities:{sessionCapabilities:{resume:{}}}}});
      if (/^session.(new|resume)$/.test(m.method)) send({id:m.id,result:{sessionId:'s-1'}});
      if (m.method === 'session/prompt' && /reiniciou/.test(m.params.prompt.at(-1).text)) { send({method:'session/update',params:{sessionId:'s-1',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Continuei.'}}}}); send({id:m.id,result:{stopReason:'end_turn'}}) } })`)
  writeFileSync(join(path, 'agy'), `#!/bin/sh\ncase "$1" in models|--version) echo 1.0.0; exit 0;; esac\nexec "${process.execPath}" "${join(path, 'mock.cjs')}" "$@"\n`, { mode: 0o700 })
  writeFileSync(join(path, 'claude'), '#!/bin/sh\n[ "$1" = agents ] && echo "[]" || echo 2.1.0\n', { mode: 0o700 })
  const port = await freePort()
  writeFileSync(file, JSON.stringify({ id: 'casa', name: 'Casa', bind: '127.0.0.1', port, web: false, database, autoProjects: false, projects: [{ id: 'app', name: 'App', cwd: project }] }), { mode: 0o600 })
  const first = new Store(database), token = first.pair(first.issuePairing(), 'Teste')
  first.close()
  const start = () => spawn(process.execPath, [new URL('../src/main.ts', import.meta.url).pathname, 'host', file], { env: { ...process.env, HOME: path, CLAUDE_CONFIG_DIR: join(path, '.claude'), PATH: path + ':' + process.env.PATH }, stdio: 'ignore' })
  const call = async (route: string, body?: Data): Promise<Data> => (await fetch('http://127.0.0.1:' + port + '/v1/' + route, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } })).json()
  const up = () => until(() => fetch('http://127.0.0.1:' + port + '/health').then(response => response.ok, () => false), 20_000)
  const alive = (pid: number) => existsSync('/proc/' + pid)
  const pids = () => existsSync(join(path, 'pids')) ? readFileSync(join(path, 'pids'), 'utf8').trim().split('\n').map(Number) : []
  let host = start()
  try {
    await up()
    // Straight to the machine, without the relay, an attachment comes in the parts the machine itself asked for.
    const bytes = Buffer.alloc(1024 * 1024 + 300_000, 7)
    const upload = await call('uploads', { name: 'a.bin', size: bytes.length })
    for (let index = 0; index < upload.parts; index++) {
      const sent = await call('uploads/' + upload.id + '/part', { index, data: bytes.subarray(index * upload.chunkSize, (index + 1) * upload.chunkSize).toString('base64') })
      assert.equal(sent.received?.length, index + 1, JSON.stringify(sent))
    }
    assert.equal((await call('uploads/' + upload.id + '/complete', {})).size, bytes.length)
    const stranger = await fetch('http://127.0.0.1:' + port + '/v1/uploads/' + upload.id + '/part', { method: 'POST', headers: { Authorization: 'Bearer ruim', 'Content-Type': 'application/json' }, body: JSON.stringify({ data: 'a'.repeat(1_400_000) }) })
    assert.equal(stranger.status, 413)
    const { session } = await call('start', { project: 'app', agent: 'antigravity', text: 'trabalho longo' })
    const [orphan] = await until(() => pids().length > 0 && pids())
    await until(async () => (await call('sessions/' + session.id)).session.providerId === 's-1')
    host.kill('SIGKILL')
    await once(host, 'exit')
    assert.ok(alive(orphan), 'sem o conserto o agente seguiria mexendo nos arquivos')
    host = start()
    await up()
    await until(() => !alive(orphan), 10_000)
    const line = await until(async () => { const row = (await call('sessions/' + session.id)).session; return row.situation === 'done' && row }, 15_000)
    assert.deepEqual([line.status, line.state, line.situationText], ['pronta', 'completed', 'Continuei.'])
    assert.equal(pids().length, 2, 'um agente novo, e só um')
  } finally {
    if (host.exitCode === null) { host.kill(); await once(host, 'exit') }
    for (const pid of pids()) if (alive(pid) && readFileSync('/proc/' + pid + '/cmdline', 'utf8').includes(path)) process.kill(pid, 'SIGKILL')
    rmSync(path, { recursive: true, force: true })
  }
})

test('sem banco em arquivo, a pasta temporária de anexos some ao fechar', () => {
  const saved = process.env.TMPDIR, own = temporaryFolder('otg-tmp-')
  const folders = () => readdirSync(own).filter(name => name.startsWith('otg-anexos-')).length
  process.env.TMPDIR = own
  try {
    const a = hostApp({ config: { database: ':memory:' } })
    assert.equal(folders(), 1)
    a.close()
    assert.equal(folders(), 0)
  } finally {
    if (saved === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = saved
    rmSync(own, { recursive: true, force: true })
  }
})

test('conversa aberta na pasta pessoal aparece e continua daqui para quem administra, sem abrir a pasta para os aparelhos', async () => {
  const a = hostApp()
  try {
    mkdirSync(join(a.path, 'outra'))
    const [home, elsewhere] = [randomUUID(), randomUUID()]
    const told: Data[] = []
    a.host.automation.onSession(change => { if (change.extern) told.push(change) })
    a.claude([home, elsewhere].map((id, index) => ({ pid: process.pid, sessionId: id, cwd: index ? join(a.path, 'outra') : a.path, status: 'busy', name: 'Cuidar do servidor', startedAt: Date.now() })))
    const line = await until(async () => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.providerId === home))
    assert.deepEqual([line.project, line.situation, line.title], ['pasta-pessoal', 'working', 'Cuidar do servidor'])
    // This is what gives the conversation a card.
    assert.ok(await until(() => told.some(change => change.session.id === line.id)))
    const { sessions, projects } = (await a.call('GET', 'inventory')).body
    // A folder inside of it where somebody opened an AI is a project of its own.
    const own = sessions.find((item: Data) => item.providerId === elsewhere)
    assert.equal(projects.find((item: Data) => item.id === own.project)?.name, 'outra')
    const place = projects.find((item: Data) => item.id === 'pasta-pessoal')
    assert.deepEqual([place.available, /inclua a pasta nos projetos/.test(place.reason)], [false, true])
    assert.equal((await a.call('GET', 'sessions/' + line.id)).status, 200)
    for (const [route, body, status] of [['files', { target: { session: line.id }, action: 'list', path: '' }, 403], ['git', { target: { session: line.id }, action: 'status' }, 403],
      ['files', { target: { project: 'pasta-pessoal' }, action: 'list', path: '' }, 404], ['start', { project: 'pasta-pessoal', agent: 'antigravity', text: 'oi' }, 404]] as const) {
      const answer = await a.call('POST', route, body)
      assert.equal(answer.status, status, route + ' ' + JSON.stringify(body.target ?? '') + ' ' + JSON.stringify(answer.body))
    }
    a.claude([])
    await until(async () => (await a.call('GET', 'inventory')).body.sessions.find((item: Data) => item.providerId === home)?.live === undefined)
    const refused = await a.call('POST', 'resume', { session: line.id, text: 'continue' }, { principal: person('admin', { can: person('admin').can.filter(item => item !== 'sessions.general') }) })
    assert.deepEqual([refused.status, /pasta pessoal/.test(refused.body.error)], [403, true])
    // Whoever may open a general conversation can do as much here, and goes on with it: now, and through the queue.
    const resumed = await a.call('POST', 'resume', { session: line.id, text: 'continue' }, { principal: person('admin') })
    assert.equal(resumed.status, 200, JSON.stringify(resumed.body))
    assert.deepEqual([resumed.body.session.project, a.store.get(resumed.body.session.id).cwd], ['pasta-pessoal', a.path])
  } finally { a.close() }
})
