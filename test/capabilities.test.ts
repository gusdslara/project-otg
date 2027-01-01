import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { agentEnv, clearAgentCache, detectAgents, extractSubagents, toolchains } from '../src/agents.ts'
import type { Data, Request } from '../src/common.ts'
import { createHost } from '../src/host.ts'
import { Store } from '../src/store.ts'

const get = (path: string, token = ''): Request => ({ path, token, method: 'GET' })
const post = (path: string, body: Data, token = '', requestId = randomUUID()): Request =>
  ({ path, token, body, method: 'POST', requestId })

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'otg-cap-test-'))
  const projectDir = join(dir, 'app')
  mkdirSync(projectDir, { recursive: true })
  const store = new Store(join(dir, 'test.sqlite'))
  const config = { id: 'casa', name: 'Casa', projects: [{ id: 'app', name: 'App Teste', cwd: projectDir }] }
  const host = createHost(config, store)
  return {
    dir,
    projectDir,
    store,
    host,
    close: () => {
      host.close()
      store.close()
      // An agent being ended may still be writing its log in here.
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    },
  }
}

async function until<T>(poll: () => T | undefined): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const result = poll()
    if (result !== undefined) return result
    await wait(20)
  }
  throw new Error('Tempo de espera do teste excedido.')
}

test('detectAgents detecta CLIs no PATH e ~/.local/bin, respeita cache de 60s e retorna estrutura ordenada', async () => {
  const root = mkdtempSync(join(tmpdir(), 'otg-detect-'))
  const binDir = join(root, 'bin')
  const localBin = join(root, '.local', 'bin')
  mkdirSync(binDir, { recursive: true })
  mkdirSync(localBin, { recursive: true })

  const prevPath = process.env.PATH
  const prevHome = process.env.HOME
  const countFile = join(root, 'claude-count')
  writeFileSync(countFile, '')

  const claudeMock = join(binDir, 'claude')
  writeFileSync(claudeMock, `#!/bin/sh
[ "$1" = "--version" ] && echo "1" >> "${countFile}"
echo "2.1.999 (Claude Code)"
`, { mode: 0o755 })

  const agyMock = join(localBin, 'agy')
  writeFileSync(agyMock, `#!/bin/sh
echo "1.5.30"
`, { mode: 0o755 })

  try {
    process.env.HOME = root
    process.env.PATH = [binDir, '/usr/bin', '/bin'].join(delimiter)
    clearAgentCache()

    const first = await detectAgents()
    assert.deepEqual(first.map(a => a.id), ['claude', 'antigravity', 'codex'])

    const claude = first[0]
    assert.equal(claude.name, 'Claude Code')
    assert.equal(claude.available, true)
    assert.equal(claude.version, '2.1.999 (Claude Code)')
    assert.deepEqual(claude.efforts, ['low', 'medium', 'high', 'xhigh', 'max'])
    // None of these said which models it has: the known ones come in their place, and the reason is told.
    assert.deepEqual(claude.models.map(m => m.id), ['default', 'opus', 'sonnet', 'haiku'])
    assert.equal(claude.listing.from, 'known')
    assert.match(String(claude.modelsReason), /Claude Code/)

    const agy = first[1]
    assert.equal(agy.name, 'Antigravity (AGY)')
    assert.equal(agy.available, true)
    assert.equal(agy.version, '1.5.30')
    assert.deepEqual(agy.efforts, ['low', 'medium', 'high', 'xhigh'])
    assert.ok(agy.models.length > 1)

    const codex = first[2]
    assert.equal(codex.name, 'Codex')
    assert.equal(codex.available, false)
    assert.equal(codex.version, null)
    assert.deepEqual(codex.efforts, ['low', 'medium', 'high'])
    assert.ok(codex.models.length > 1)
    assert.equal(codex.modelsReason, 'Instale o Codex nesta máquina.')

    // Second call hits 60s cache (no additional claude invocation)
    const second = await detectAgents()
    // Antigravity is asked for its models in the background and may answer between the two calls: only that can change.
    const settled = (list: typeof first) => list.map(item => item.id === 'antigravity' ? { ...item, modelsReason: '', listing: null } : item)
    assert.deepEqual(settled(second), settled(first))
    assert.equal(readFileSync(countFile, 'utf8').trim().split('\n').length, 1)

    // Force refresh invokes again
    await detectAgents(true)
    assert.equal(readFileSync(countFile, 'utf8').trim().split('\n').length, 2)
  } finally {
    clearAgentCache()
    process.env.PATH = prevPath
    process.env.HOME = prevHome
    rmSync(root, { recursive: true, force: true })
  }
})

test('os agentes acham o que o mise instalou pela tela de ferramentas', () => {
  assert.ok(agentEnv().PATH!.split(delimiter).includes(join(homedir(), '.local', 'share', 'mise', 'shims')))
})

test('os agentes acham os compiladores da máquina e o SDK do Android, mesmo quando o serviço não os tem no PATH', () => {
  const home = mkdtempSync(join(tmpdir(), 'otg-casa-'))
  try {
    const made = ['.sdkman/candidates/java/current/bin', '.sdkman/candidates/gradle/current/bin', '.cargo/bin', 'Android/Sdk/platform-tools', 'Android/Sdk/cmdline-tools/latest/bin'].map(path => join(home, path))
    for (const path of made) mkdirSync(path, { recursive: true })
    // A machine that already says where its SDK is, as the ones of the CI, would answer with that one.
    const names = ['HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'JAVA_HOME'], real = names.map(name => process.env[name])
    for (const name of names) delete process.env[name]
    process.env.HOME = home
    try {
      const agent = agentEnv(), path = agent.PATH!.split(delimiter)
      for (const item of made) assert.ok(path.includes(item), 'no PATH do agente: ' + item)
      assert.equal(agent.ANDROID_HOME, join(home, 'Android/Sdk'))
    } finally { names.forEach((name, at) => { if (real[at] === undefined) delete process.env[name]; else process.env[name] = real[at] }) }
    const env: NodeJS.ProcessEnv = {}, found = toolchains(env, home)
    for (const path of made) assert.ok(found.includes(path), path)
    assert.ok(!found.includes(join(home, 'go', 'bin')), 'só o que existe')
    assert.deepEqual([env.JAVA_HOME, env.ANDROID_HOME, env.ANDROID_SDK_ROOT], [join(home, '.sdkman/candidates/java/current'), join(home, 'Android/Sdk'), join(home, 'Android/Sdk')])
    // What the machine already says is kept.
    const other = join(home, '.cargo'), said: NodeJS.ProcessEnv = { JAVA_HOME: '/jdk', ANDROID_HOME: other }
    assert.ok(toolchains(said, home).includes(join(home, '.cargo/bin')))
    assert.deepEqual([said.JAVA_HOME, said.ANDROID_HOME, said.ANDROID_SDK_ROOT], ['/jdk', other, other])
    assert.deepEqual(toolchains({}, join(home, 'vazia')).filter(path => path.startsWith(home)), [])
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('GET /v1/inventory inclui agents e POST /v1/start valida model e effort', async () => {
  const app = workspace()
  try {
    const token = app.store.pair(app.store.issuePairing(), 'Web')
    const inventory = await app.host.handle(get('/v1/inventory', token))
    assert.equal(inventory.status, 200)
    assert.ok(Array.isArray(inventory.body.agents))
    assert.deepEqual(inventory.body.agents.map((a: Data) => a.id), ['claude', 'antigravity', 'codex'])

    // Invalid model rejections
    for (const badModel of ['', '   ', '-flag', 'gpt-5.4;id', 'a'.repeat(81), 123]) {
      const res = await app.host.handle(post('/v1/start', { project: 'app', agent: 'codex', model: badModel }, token))
      assert.equal(res.status, 400, `Esperava 400 para model=${JSON.stringify(badModel)}`)
    }

    // Invalid effort rejections
    for (const badEffort of ['', 'ultra', 'default', 42]) {
      const res = await app.host.handle(post('/v1/start', { project: 'app', agent: 'claude', effort: badEffort }, token))
      assert.equal(res.status, 400, `Esperava 400 para effort=${JSON.stringify(badEffort)}`)
    }

    // Valid start without text persists model/effort and treats 'default' as null
    const started = await app.host.handle(post('/v1/start', {
      project: 'app', agent: 'codex', model: 'gpt-5.4', effort: 'high',
    }, token))
    assert.equal(started.status, 201)
    assert.equal(started.body.session.model, 'gpt-5.4')
    assert.equal(started.body.session.effort, 'high')
    await until(() => app.store.get(started.body.session.id).status === 'pronta' ? true : undefined)

    const defaultModel = await app.host.handle(post('/v1/start', {
      project: 'app', agent: 'codex', model: 'default', effort: 'low',
    }, token))
    assert.equal(defaultModel.status, 201)
    assert.equal(defaultModel.body.session.model, null)
    assert.equal(defaultModel.body.session.effort, 'low')
    await until(() => app.store.get(defaultModel.body.session.id).status === 'pronta' ? true : undefined)

    const invAfter = await app.host.handle(get('/v1/inventory', token))
    const listed = invAfter.body.sessions.find((s: Data) => s.id === started.body.session.id)
    assert.equal(listed.model, 'gpt-5.4')
    assert.equal(listed.effort, 'high')
    assert.equal(listed.state, 'completed')
    assert.equal(listed.subagentsCount, 0)
  } finally {
    app.close()
  }
})

test('codexTurn envia modelo e esforço ao app-server e preserva opções em POST /v1/message', async () => {
  const app = workspace()
  const prevPath = process.env.PATH
  const binDir = join(app.dir, 'bin')
  mkdirSync(binDir, { recursive: true })
  const callsLog = join(app.dir, 'codex-calls.json')

  try {
    const mockCodex = join(binDir, 'codex')
    writeFileSync(mockCodex, `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "codex-cli 0.99.0"
  exit 0
fi
exec "${process.execPath}" "${join(app.dir, 'codex-mock.cjs')}" "$@"
`, { mode: 0o755 })

    writeFileSync(join(app.dir, 'codex-mock.cjs'), `
const fs = require('node:fs');
const readline = require('node:readline');
const send = msg => console.log(JSON.stringify(msg));
readline.createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: {} });
  if (m.method === 'thread/start') send({ id: m.id, result: { thread: { id: 'thr-1' } } });
  if (m.method === 'thread/resume') send({ id: m.id, result: { thread: { id: m.params.threadId } } });
  if (m.method === 'turn/start') {
    fs.appendFileSync(${JSON.stringify(callsLog)}, JSON.stringify([process.argv.slice(2), m.params.model, m.params.effort]) + '\\n');
    send({ id: m.id, result: {} });
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', text: 'Feito com sucesso.' } } });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }
});
`)

    process.env.PATH = [binDir, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter)
    const token = app.store.pair(app.store.issuePairing(), 'Celular')

    const startRes = await app.host.handle(post('/v1/start', {
      project: 'app', agent: 'codex', text: 'Primeiro turno', model: 'gpt-5.4', effort: 'high',
    }, token))
    assert.equal(startRes.status, 201)
    const sessionId = startRes.body.session.id
    await until(() => app.store.get(sessionId).status === 'pronta' ? true : undefined)

    // Follow-up message without model/effort keeps gpt-5.4 + high; second follow-up overrides model
    const msg1 = await app.host.handle(post('/v1/message', { session: sessionId, text: 'Segundo turno' }, token))
    assert.equal(msg1.status, 202)
    assert.equal(msg1.body.session.model, 'gpt-5.4')
    assert.equal(msg1.body.session.effort, 'high')
    await until(() => app.store.get(sessionId).status === 'pronta' ? true : undefined)

    const msg2 = await app.host.handle(post('/v1/message', { session: sessionId, text: 'Terceiro turno', model: 'o3', effort: 'medium' }, token))
    assert.equal(msg2.status, 202)
    assert.equal(msg2.body.session.model, 'o3')
    assert.equal(msg2.body.session.effort, 'medium')
    await until(() => app.store.get(sessionId).status === 'pronta' ? true : undefined)

    // The app-server ignores -m and -c, so the choice goes in the request of each turn.
    const args = ['app-server', '--listen', 'stdio://']
    const calls = readFileSync(callsLog, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(calls, [[args, 'gpt-5.4', 'high'], [args, 'gpt-5.4', 'high'], [args, 'o3', 'medium']])
  } finally {
    process.env.PATH = prevPath
    app.close()
  }
})

test('Antigravity ACP aplica model/effort com fallback e extrai subagentes live e de mensagens', async () => {
  const app = workspace()
  const prevPath = process.env.PATH
  const binDir = join(app.dir, 'bin')
  mkdirSync(binDir, { recursive: true })
  const rpcLog = join(app.dir, 'acp-rpc.json')

  try {
    writeFileSync(join(binDir, 'agy'), `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "1.5.30"
  exit 0
fi
exec "${process.execPath}" "${join(app.dir, 'agy-mock.cjs')}"
`, { mode: 0o755 })

    writeFileSync(join(app.dir, 'agy-mock.cjs'), `
const fs = require('node:fs');
const readline = require('node:readline');
const send = msg => console.log(JSON.stringify({ jsonrpc: '2.0', ...msg }));
readline.createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(rpcLog)}, JSON.stringify(m) + '\\n');
  if (m.method === 'initialize') {
    send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { list: {}, resume: {} } } } });
  } else if (m.method === 'session/new') {
    send({
      id: m.id,
      result: {
        sessionId: 'agy-sub-1',
        configOptions: [
          { id: 'model', category: 'model', options: [{ value: 'gemini-4-neon', name: 'Gemini Neon' }, { value: 'gemini-4-hydrogen', name: 'Gemini Hydrogen' }] },
          { id: 'thought_level', category: 'thought_level', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }] },
        ],
      },
    });
  } else if (m.method === 'session/set_config_option') {
    send({ id: m.id, result: {} });
  } else if (m.method === 'session/prompt') {
    send({
      method: 'session/update',
      params: {
        sessionId: 'agy-sub-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-1',
          title: 'invoke_subagent',
          rawInput: { Role: 'Codebase Researcher', Prompt: 'Analisar src/host.ts' },
        },
      },
    });
    send({
      method: 'session/update',
      params: {
        sessionId: 'agy-sub-1',
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', status: 'completed' },
      },
    });
    send({
      method: 'session/update',
      params: {
        sessionId: 'agy-sub-1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Análise concluída.' } },
      },
    });
    send({ id: m.id, result: { stopReason: 'end_turn' } });
  }
});
`)

    process.env.PATH = [binDir, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter)
    const token = app.store.pair(app.store.issuePairing(), 'Android')

    const startRes = await app.host.handle(post('/v1/start', {
      project: 'app', agent: 'antigravity', text: 'Investigar código', model: 'hydrogen', effort: 'xhigh',
    }, token))
    assert.equal(startRes.status, 201)
    const sessionId = startRes.body.session.id
    await until(() => app.store.get(sessionId).status === 'pronta' ? true : undefined)

    const rpcs = readFileSync(rpcLog, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    const configCalls = rpcs.filter(r => r.method === 'session/set_config_option')
    assert.deepEqual(configCalls.map(c => [c.params.configId, c.params.value]), [
      ['model', 'gemini-4-hydrogen'],
      ['thought_level', 'xhigh'],
    ])

    const detail = await app.host.handle(get('/v1/sessions/' + sessionId, token))
    assert.equal(detail.status, 200)
    assert.equal(detail.body.session.model, 'hydrogen')
    assert.equal(detail.body.session.effort, 'xhigh')
    assert.equal(detail.body.session.state, 'completed')
    assert.equal(detail.body.session.subagentsCount, 1)
    assert.equal(detail.body.session.subagents.length, 1)
    assert.equal(detail.body.session.subagents[0].role, 'Codebase Researcher')
    assert.equal(detail.body.session.subagents[0].prompt, 'Analisar src/host.ts')
    assert.equal(detail.body.session.subagents[0].status, 'done')

    const inv = await app.host.handle(get('/v1/inventory', token))
    const item = inv.body.sessions.find((s: Data) => s.id === sessionId)
    assert.equal(item.subagentsCount, 1)
  } finally {
    process.env.PATH = prevPath
    app.close()
  }
})

test('extração de subagentes via mensagens e compatibilidade com banco SQLite legado', async () => {
  // 1) Unit tests for extractSubagents across Antigravity and Claude tool formats
  const runningSubs = extractSubagents([
    { sequence: 1, role: 'user', text: 'Refatore o módulo' },
    { sequence: 2, role: 'tool', text: 'Bash: ls -la' },
    { sequence: 3, role: 'tool', text: 'TaskUpdate: mark complete' },
    { sequence: 4, role: 'tool', text: 'Agent: (explore) Mapear endpoints' },
    { sequence: 5, role: 'assistant', text: 'Mapeamento pronto.' },
    { sequence: 6, role: 'tool', text: 'Task: Database Debugger: Otimizar consulta SQL' },
    { sequence: 7, role: 'tool', text: 'invoke_subagent: (UI Reviewer) Validar layout mobile' },
  ], true)

  assert.equal(runningSubs.length, 3)
  assert.deepEqual(runningSubs[0], {
    id: 'sub-4',
    role: 'explore',
    status: 'done',
    prompt: 'Mapear endpoints',
    summary: '(explore) Mapear endpoints',
  })
  assert.deepEqual(runningSubs[1], {
    id: 'sub-6',
    role: 'Database Debugger',
    status: 'running',
    prompt: 'Otimizar consulta SQL',
    summary: 'Database Debugger: Otimizar consulta SQL',
  })
  assert.deepEqual(runningSubs[2], {
    id: 'sub-7',
    role: 'UI Reviewer',
    status: 'running',
    prompt: 'Validar layout mobile',
    summary: '(UI Reviewer) Validar layout mobile',
  })

  const completedSubs = extractSubagents([
    { sequence: 1, role: 'tool', text: 'invoke_subagent: Revisar segurança' },
  ], false)
  assert.equal(completedSubs[0].status, 'done')

  // 2) Legacy SQLite schema without model/effort columns migrates cleanly
  const dir = mkdtempSync(join(tmpdir(), 'otg-legacy-db-'))
  const dbPath = join(dir, 'legacy.sqlite')
  const projectDir = join(dir, 'app')
  mkdirSync(projectDir, { recursive: true })
  const legacy = new DatabaseSync(dbPath)
  legacy.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, agent TEXT NOT NULL,
      title TEXT NOT NULL, providerId TEXT, status TEXT NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE messages (
      sequence INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id),
      role TEXT NOT NULL, text TEXT NOT NULL
    );
    INSERT INTO sessions VALUES ('s-old', 'app', 'claude', 'Sessão antiga', NULL, 'pronta', 1000);
    INSERT INTO messages VALUES (1, 's-old', 'tool', 'Agent: (Code Reviewer) Revisar PR #42');
  `)
  legacy.close()
  chmodSync(dbPath, 0o600)

  const store = new Store(dbPath)
  const host = createHost({ id: 'casa', name: 'Casa', projects: [{ id: 'app', name: 'App', cwd: projectDir }] }, store)
  try {
    const token = store.pair(store.issuePairing(), 'Web')
    const detail = await host.handle(get('/v1/sessions/s-old', token))
    assert.equal(detail.status, 200)
    assert.equal(detail.body.session.model, null)
    assert.equal(detail.body.session.effort, null)
    assert.equal(detail.body.session.state, 'completed')
    assert.equal(detail.body.session.subagentsCount, 1)
    assert.equal(detail.body.session.subagents[0].role, 'Code Reviewer')
    assert.equal(detail.body.session.subagents[0].status, 'done')
  } finally {
    host.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
