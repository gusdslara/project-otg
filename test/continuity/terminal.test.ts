import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { cliCommand } from '../../shared/commands.ts'
import type { Data } from '../../src/common.ts'
import { heard } from '../../src/i18n.ts'
import { Store } from '../../src/store.ts'
import { until } from '../kanban/support.ts'
import { home, linux } from './world.ts'

// The same conversation, now in the console and now in the CLI, over the real service. The three programs are pretend, but what they keep
// on the disk has the form of the real ones: the transcript of Claude Code (read by its own SDK), the index and the rollout of Codex, and
// the summaries and the lock of an open conversation of Antigravity.

const AI = String.raw`
const fs = require('fs'), { join } = require('path'), { randomUUID } = require('crypto'), { DatabaseSync } = require('node:sqlite');
const [H, kind, ...args] = process.argv.slice(2), talks = join(H, 'conversas-' + kind), file = id => join(talks, id + '.json');
const out = data => console.log(JSON.stringify(data)), load = id => JSON.parse(fs.readFileSync(file(id), 'utf8'));
fs.mkdirSync(talks, { recursive: true });
const db = (path, sql, run) => { fs.mkdirSync(join(path, '..'), { recursive: true }); const d = new DatabaseSync(path); d.exec('PRAGMA busy_timeout=5000;' + sql); try { return run(d) } finally { d.close() } };
const codexDb = join(H, '.codex/state_5.sqlite'), agyDb = join(H, '.gemini/antigravity-cli/conversation_summaries.db');
const rollout = id => join(H, '.codex/sessions/rollout-2026-01-01T00-00-00-' + id + '.jsonl');
function save(id, cwd, role, text) {
  const talk = fs.existsSync(file(id)) ? load(id) : { cwd, rows: [] }, now = Date.now(), last = talk.rows.at(-1);
  const row = { role, text, uuid: randomUUID(), parent: last ? last.uuid : null };
  talk.rows.push(row); fs.writeFileSync(file(id), JSON.stringify(talk));
  const title = talk.rows[0].text;
  if (kind === 'claude') {
    const path = join(H, '.claude/projects', talk.cwd.replace(/[^a-z0-9]/gi, '-'), id + '.jsonl');
    fs.mkdirSync(join(path, '..'), { recursive: true });
    fs.appendFileSync(path, JSON.stringify({ type: role, uuid: row.uuid, parentUuid: row.parent, sessionId: id, cwd: talk.cwd, timestamp: new Date(now).toISOString(), isSidechain: false, userType: 'external', version: '2.1.0', message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } }) + '\n');
  } else if (kind === 'codex') {
    fs.mkdirSync(join(H, '.codex/sessions'), { recursive: true });
    fs.appendFileSync(rollout(id), JSON.stringify({ type: 'event_msg', payload: { type: role === 'user' ? 'user_message' : 'agent_message', message: text } }) + '\n');
    db(codexDb, 'CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, title TEXT, cwd TEXT, approval_mode TEXT, updated_at INTEGER, rollout_path TEXT, archived INTEGER DEFAULT 0)', d =>
      d.prepare('INSERT INTO threads VALUES (?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET updated_at = MAX(updated_at + 1, excluded.updated_at)').run(id, title, talk.cwd, 'on-request', Math.floor(now / 1000), rollout(id)));
  } else db(agyDb, "CREATE TABLE IF NOT EXISTS conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, workspace_uris TEXT, status TEXT DEFAULT '', has_waiting_steps INTEGER DEFAULT 0, last_modified_time TEXT, non_top_level INTEGER DEFAULT 0)", d =>
      d.prepare('INSERT INTO conversation_summaries (conversation_id, title, workspace_uris, last_modified_time) VALUES (?,?,?,?) ON CONFLICT(conversation_id) DO UPDATE SET last_modified_time = excluded.last_modified_time').run(id, title, JSON.stringify(['file://' + talk.cwd]), new Date(now).toISOString()));
}
// The OTG sends more than the person wrote; it is kept in the history, as the real ones do, and not answered.
const asked = text => text.split('<otg-afiar>')[0].trimEnd();
const reply = (who, id, cwd, text) => { save(id, cwd, 'user', text); const said = who + ' respondeu: ' + asked(text); save(id, cwd, 'assistant', said); return said };
const held = async text => { while (text.includes('segura') && !fs.existsSync(join(H, 'pode'))) await new Promise(done => setTimeout(done, 20)) };
const lines = read => require('readline').createInterface({ input: process.stdin }).on('line', read);
const json = read => lines(line => read(JSON.parse(line)));
let cwd = process.cwd();
// ---- In a terminal, with a person writing.
if (args[0] !== '--input-format' && args[0] !== 'app-server' && args[0] !== 'acp') {
  const at = args.findIndex(item => ['--resume', 'resume', '--conversation'].includes(item)), id = at < 0 ? randomUUID() : args[at + 1];
  if (at >= 0 && !fs.existsSync(file(id))) { console.error('conversa não encontrada: ' + id); process.exit(1) }
  const mark = join(H, 'abertas-' + kind + '-' + process.pid + '.json');
  const tell = status => { if (kind === 'claude') fs.writeFileSync(mark, JSON.stringify({ pid: process.pid, sessionId: id, cwd, kind: 'interactive', status, name: 'apelido', startedAt: Date.now() })) };
  tell('idle');
  process.on('SIGTERM', () => { fs.rmSync(mark, { force: true }); process.exit(143) });
  if (kind === 'agy') { const lock = join(H, '.gemini/antigravity-cli/presence', id + '.lock'); fs.mkdirSync(join(lock, '..'), { recursive: true }); fs.openSync(lock, 'a') }
  if (kind === 'codex') { fs.mkdirSync(join(H, '.codex/sessions'), { recursive: true }); fs.openSync(rollout(id), 'a') }
  console.log('aberta ' + id);
  lines(text => { if (text === 'trabalha') { save(id, cwd, 'user', text); tell('busy'); console.log('CLI respondeu: trabalha') } else console.log(reply('CLI', id, cwd, text)) }).on('close', () => { fs.rmSync(mark, { force: true }); process.exit() });
} else if (kind === 'claude') {
  const id = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : randomUUID();
  // Opened by the OTG, the real one is in its own list too, until it closes.
  const mark = join(H, 'abertas-claude-' + process.pid + '.json'), gone = () => fs.rmSync(mark, { force: true });
  fs.writeFileSync(mark, JSON.stringify({ pid: process.pid, sessionId: id, cwd, kind: 'interactive', status: 'busy', name: 'apelido', startedAt: Date.now() }));
  process.on('SIGTERM', () => { gone(); process.exit() }).on('exit', gone);
  json(async m => { out({ type: 'system', subtype: 'init', session_id: id }); await held(m.text); const text = reply('OTG', id, cwd, m.text); out({ type: 'assistant', session_id: id, message: { model: 'falso', content: [{ type: 'text', text }] } }); out({ type: 'result', subtype: 'success', session_id: id }) });
} else if (kind === 'codex') {
  json(async m => {
    if (m.method === 'thread/start') return out({ id: m.id, result: { thread: { id: randomUUID() } } });
    if (m.method === 'thread/resume') return out({ id: m.id, result: { thread: { id: m.params.threadId } } });
    if (m.id !== undefined && m.method) out({ id: m.id, result: m.method === 'account/read' ? { account: { type: 'chatgpt' }, requiresOpenaiAuth: true } : {} });
    if (m.method !== 'turn/start') return;
    // As the real one: the message is saved when the turn begins, and the answer when it ends.
    const text = m.params.input.map(item => item.text || '').join('\n'), said = 'OTG respondeu: ' + text.split('<otg-afiar>')[0].trimEnd();
    out({ method: 'turn/started', params: { turn: { id: 't' } } });
    save(m.params.threadId, cwd, 'user', text); await held(text); save(m.params.threadId, cwd, 'assistant', said);
    out({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'a', text: said } } });
    out({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  });
} else {
  const send = m => out({ jsonrpc: '2.0', ...m }), modes = { currentModeId: 'default', availableModes: [{ id: 'default', name: 'default' }] };
  const say = (id, sessionUpdate, text, messageId) => send({ method: 'session/update', params: { sessionId: id, update: { sessionUpdate, messageId, content: { type: 'text', text } } } });
  json(m => {
    if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, list: {} } } } });
    if (m.method === 'session/list') return send({ id: m.id, result: { sessions: fs.readdirSync(talks).map(name => ({ sessionId: name.slice(0, -5), ...load(name.slice(0, -5)) })).map(({ sessionId, cwd, rows }) => ({ sessionId, cwd, title: rows[0].text })) } });
    if (/^session.(new|resume|load)$/.test(m.method)) {
      const id = m.params.sessionId || randomUUID(); cwd = m.params.cwd || cwd;
      if (m.method === 'session/load' && fs.existsSync(join(H, 'sem-leitura'))) return send({ id: m.id, error: { code: -32000, message: 'demorou' } });
      if (m.method === 'session/load') for (const row of load(id).rows) say(id, row.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', row.text, row.uuid);
      return send({ id: m.id, result: { sessionId: id, modes } });
    }
    if (m.method === 'session/prompt') { const id = m.params.sessionId; say(id, 'agent_message_chunk', reply('OTG', id, cwd, m.params.prompt.at(-1).text)); return send({ id: m.id, result: { stopReason: 'end_turn' } }) }
    if (m.id !== undefined && m.method) send({ id: m.id, result: {} });
  });
}
`

/** Only the turns are pretended: the list and the reading of what was saved are the ones of the real SDK. */
const SDK = (real: string) => 'import { registerHooks } from "node:module";\n' + 'const url = "data:text/javascript," + encodeURIComponent(' + JSON.stringify(String.raw`
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
export { listSessions, getSessionMessages, getSessionInfo } from 'REAL';
export function query({ prompt, options }) {
  const child = spawn('claude', ['--input-format', 'stream-json', ...(options.resume ? ['--resume', options.resume] : [])], { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'inherit'] });
  const stop = () => child.kill();
  options.abortController?.signal.addEventListener('abort', stop);
  async function* run() {
    // The input stays open until the end of the turn, as in the real one.
    void (async () => { for await (const { message } of prompt) child.stdin.write(JSON.stringify({ text: typeof message.content === 'string' ? message.content : message.content.map(item => item.text || '').join('') }) + '\n'); })();
    for await (const line of createInterface({ input: child.stdout })) { const message = JSON.parse(line); yield message; if (message.type === 'result') { stop(); return } }
  }
  return Object.assign(run(), { close: stop });
}
`.replace('REAL', real)) + ');\nregisterHooks({ resolve: (name, context, next) => name === "@anthropic-ai/claude-agent-sdk" ? { shortCircuit: true, url } : next(name, context) });\n'

function world(config: Data = {}) {
  const w = home({ config: { autoProjects: true, ...config } })
  // Each one in a file with its name, as the real ones appear in the list of processes.
  mkdirSync(join(w.path, 'programas'))
  for (const name of ['claude', 'codex', 'agy']) writeFileSync(join(w.path, 'programas', name + '.cjs'), AI)
  writeFileSync(join(w.path, 'sdk.mjs'), SDK('file://' + resolve(import.meta.dirname, '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs')))
  const run = (name: string) => 'NODE_NO_WARNINGS=1 exec "' + process.execPath + '" "' + w.path + '/programas/' + name + '.cjs" "' + w.path + '" ' + name + ' "$@"\n'
  const program = (name: string, text: string) => writeFileSync(join(w.bin, name), '#!/bin/sh\n' + text, { mode: 0o755 })
  program('claude', 'case "$1" in agents) [ -e "' + w.path + '/claude-falha" ] && exit 1; echo >> "' + w.path + '/olhadas"; set -- "' + w.path + '"/abertas-claude-*.json; [ -e "$1" ] || { echo "[]"; exit 0; }; printf "["; s=; for f; do printf "%s" "$s"; cat "$f"; s=,; done; echo "]"; exit 0;; --version|auth) echo 2.1.0; exit 0;; esac\n' + run('claude'))
  program('codex', 'case "$1" in --version|login) echo codex-cli 0.0.0; exit 0;; esac\n' + run('codex'))
  program('agy', 'case "$1" in models) printf "neon\\tNeon\\n"; exit 0;; --version) echo 1.0.0; exit 0;; esac\n' + run('agy'))
  const env = { HOME: w.path, PATH: w.bin + ':/usr/bin:/bin', LANG: 'C.UTF-8', SHELL: '/bin/sh' }
  const open = new Set<ChildProcess>()
  const store = new Store(join(w.path, 'db.sqlite')), token = store.pair(store.issuePairing(), 'Teste')
  store.close()
  async function call(method: 'GET' | 'POST', path: string, body?: Data) {
    const answer = await fetch('http://127.0.0.1:' + w.port() + '/v1/' + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(body ? { 'Idempotency-Key': randomUUID() } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: answer.status, body: await answer.json() as Data }
  }
  return {
    ...w, call,
    /** A person in a terminal: runs the command as it was copied, writes and reads the answers. */
    async terminal(command: string) {
      const child = spawn('/bin/sh', ['-c', command], { cwd: w.path, env, stdio: ['pipe', 'pipe', 'inherit'] })
      open.add(child)
      let heard = ''
      child.stdout!.setEncoding('utf8').on('data', text => { heard += text })
      const id = await until(() => /aberta (\S+)/.exec(heard)?.[1], 'a CLI abrir')
      return {
        id,
        async say(text: string) { child.stdin!.write(text + '\n'); await until(() => heard.includes('CLI respondeu: ' + text), 'a CLI responder') },
        async leave() { child.stdin!.end(); if (child.exitCode === null) await once(child, 'exit'); open.delete(child) },
      }
    },
    sessions: async () => (await call('GET', 'inventory')).body.sessions as Data[],
    talk: async (id: string) => ((await call('GET', 'sessions/' + id + '?full=1')).body.messages as Data[]).filter(row => row.role !== 'system').map(row => (row.role === 'user' ? '> ' : '') + row.text),
    async close() { for (const child of open) child.kill('SIGKILL'); await w.close() },
  }
}
const turn = (who: string, text: string) => ['> ' + text, who + ' respondeu: ' + text]
const AGENTS = [['claude', 'claude'], ['codex', 'codex'], ['antigravity', 'agy']] as const

for (const [agent, program] of AGENTS) test('ida e volta duas vezes, começando na CLI: ' + agent, { skip: linux, timeout: 240_000 }, async () => {
  const w = world(), folder = join(w.path, 'so-na-cli')
  try {
    mkdirSync(folder)
    await w.start()
    // Only the CLI ever used this folder, and nobody told the console about it.
    const first = await w.terminal('cd ' + folder + ' && ' + program)
    await first.say('começo na CLI')
    const seen = await until(async () => (await w.sessions()).find(row => row.providerId === first.id && row.openAt), 'a conversa aparecer sozinha, aberta', 90_000)
    assert.equal(seen.cwd, folder)
    assert.equal((await w.call('GET', 'inventory')).body.projects.find((item: Data) => item.id === seen.project)?.name, 'so-na-cli', 'a pasta virou projeto')
    assert.deepEqual(await w.talk(seen.id), turn('CLI', 'começo na CLI'))
    await first.leave()
    const { status, body } = await until(async () => { const answer = await w.call('POST', 'resume', { session: seen.id, text: 'agora no console', closedOnPc: true }); return answer.status !== 409 && answer }, 'continuar no console', 60_000)
    assert.equal(status, 200, JSON.stringify(body))
    const { id } = body.session as Data, history = [...turn('CLI', 'começo na CLI'), ...turn('OTG', 'agora no console')]
    const same = async (expected: string[], what: string) => { await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), what, 60_000).catch(async error => { throw new Error(String(error) + '\n' + JSON.stringify(await w.talk(id), null, 1) + '\n' + w.log()) }) }
    await same(history, 'a primeira ida')
    for (const time of ['um', 'dois']) {
      const row = (await w.sessions()).find(item => item.id === id)!, made = cliCommand({ agent, path: row.cwd, id: row.providerId })
      assert.ok('command' in made)
      const cli = await w.terminal(made.command)
      assert.equal(cli.id, first.id, 'a mesma conversa')
      // The same words on purpose: said again they are another message, and not the one of before.
      await cli.say('continue'); await cli.say('volta ' + time)
      const held = await w.call('POST', 'message', { session: id, text: 'por cima' })
      assert.equal(held.status, 409, 'aberta na CLI, ninguém escreve por cima')
      assert.match(String(held.body.error), /aberta (no|em um) terminal/)
      await until(async () => (await w.sessions()).find(item => item.id === id)?.openAt, 'a lista dizer que está aberta', 60_000)
      await cli.leave()
      history.push(...turn('CLI', 'continue'), ...turn('CLI', 'volta ' + time))
      if (time === 'um') await same(history, 'o que foi dito na CLI')
      const next = await until(async () => { const answer = await w.call('POST', 'message', { session: id, text: 'continue' }); return answer.status !== 409 && answer }, 'mandar pelo console', 60_000)
      assert.equal(next.status, 202, JSON.stringify(next.body))
      history.push(...turn('OTG', 'continue'))
      await same(history, 'a volta ' + time)
    }
    assert.deepEqual((await w.sessions()).filter(row => row.providerId === first.id).map(row => row.id), [id], 'uma linha só')
  } finally { await w.close() }
})

for (const [agent, program] of AGENTS) test('aberta na CLI, a mesma conversa vem para o console sem cópia, e volta: ' + agent, { skip: linux, timeout: 240_000 }, async () => {
  const w = world(), folder = join(w.path, 'troca')
  try {
    mkdirSync(folder)
    await w.start()
    const first = await w.terminal('cd ' + folder + ' && ' + program)
    await first.say('começo na CLI')
    const seen = await until(async () => (await w.sessions()).find(row => row.providerId === first.id && row.openAt), 'a conversa aberta na lista', 90_000)
    // Nobody closed anything over there.
    const came = await w.call('POST', 'resume', { session: seen.id, text: 'agora no console', closedOnPc: true, take: true })
    assert.equal(came.status, 200, JSON.stringify(came.body))
    const { id, providerId, title } = came.body.session as Data, history = [...turn('CLI', 'começo na CLI'), ...turn('OTG', 'agora no console')]
    assert.deepEqual([providerId, /^Cópia/.test(title)], [first.id, false])
    const same = (what: string) => until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(history), what, 60_000)
    await same('a mensagem do console')
    const row = (await w.sessions()).find(item => item.id === id)!, made = cliCommand({ agent, path: row.cwd, id: row.providerId })
    assert.ok('command' in made)
    const again = await until(() => w.terminal(made.command).catch(() => undefined), 'a CLI de novo')
    assert.equal(again.id, first.id)
    await again.say('de volta na CLI')
    const back = await w.call('POST', 'message', { session: id, text: 'e no console', take: true })
    assert.equal(back.status, 202, JSON.stringify(back.body))
    history.push(...turn('CLI', 'de volta na CLI'), ...turn('OTG', 'e no console'))
    await same('a segunda vinda')
    assert.deepEqual((await w.sessions()).filter(item => item.providerId === first.id).map(item => item.id), [id], 'uma linha só')
  } finally { await w.close() }
})

test('com a IA trabalhando na CLI, trazer a conversa ou encerrá-la pergunta antes, e com o sim fecha o programa de lá', { skip: linux, timeout: 240_000 }, async () => {
  const w = world(), folder = join(w.path, 'ocupada')
  try {
    mkdirSync(folder)
    await w.start()
    const cli = await w.terminal('cd ' + folder + ' && claude')
    await cli.say('começo na CLI'); await cli.say('trabalha')
    const seen = await until(async () => (await w.sessions()).find(row => row.providerId === cli.id && row.live === 'busy'), 'a conversa trabalhando', 90_000)
    const resume = (extra: Data = {}) => w.call('POST', 'resume', { session: seen.id, text: 'agora aqui', closedOnPc: true, take: true, ...extra })
    const end = (session: string, extra: Data = {}) => w.call('POST', 'session', { session, action: 'dismiss', ...extra })
    for (const refused of [await resume(), await end(seen.id)]) assert.deepEqual([refused.status, refused.body.force], [409, true], JSON.stringify(refused.body))
    await cli.say('continua aberta')
    const came = await resume({ interrupt: true }), { id, providerId } = came.body.session as Data
    assert.deepEqual([came.status, providerId], [200, cli.id])
    await until(async () => (await w.talk(id)).at(-1) === 'OTG respondeu: agora aqui', 'a resposta aqui', 60_000)

    const row = (await w.sessions()).find(item => item.id === id)!, made = cliCommand({ agent: 'claude', path: row.cwd, id: row.providerId })
    assert.ok('command' in made)
    const again = await w.terminal(made.command)
    await again.say('trabalha')
    await until(async () => (await w.sessions()).find(item => item.id === id)?.live === 'busy', 'trabalhando na CLI de novo', 90_000)
    const over = await end(id, { interrupt: true })
    assert.deepEqual([over.status, over.body.session.situation, over.body.session.dismissed, over.body.session.openAt], [200, 'idle', true, null], JSON.stringify(over.body))
  } finally { await w.close() }
})

for (const [agent, program] of AGENTS) test('a conversa de um card segue pela CLI na pasta do card, e volta: ' + agent, { skip: linux, timeout: 180_000 }, async () => {
  const w = world(), folder = join(w.path, 'estado-dos-cards/loja/card-7')
  try {
    // As the engine makes it: a worktree of the repository of the project.
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.com', '-C', w.project, ...args], { stdio: 'pipe' })
    git('init', '-b', 'main'); git('commit', '--allow-empty', '-m', 'começo'); git('worktree', 'add', '-b', 'card-7', folder)
    const made = await w.terminal('cd ' + folder + ' && ' + program)
    await made.say('o trabalho do card'); await made.leave()
    // The row as the engine of the cards leaves it: in the folder of the card, outside of the project.
    const store = new Store(join(w.path, 'db.sqlite')), { id } = store.create('app', agent, 'Card 7', made.id, folder)
    store.patch(id, { card: 'card-7' }); store.close()
    await w.start()
    const row = (await until(async () => (await w.sessions()).find(item => item.id === id), 'a conversa'))!, command = cliCommand({ agent, path: row.cwd, id: row.providerId })
    assert.ok('command' in command)
    assert.match(command.command, new RegExp('^cd ' + folder + ' && '))
    const cli = await w.terminal(command.command)
    assert.equal(cli.id, made.id)
    await cli.say('ajuste pela CLI'); await cli.leave()
    const expected = [...turn('CLI', 'o trabalho do card'), ...turn('CLI', 'ajuste pela CLI')]
    await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), 'o que foi dito', 60_000).catch(async () => assert.deepEqual(await w.talk(id), expected))
    assert.ok(!(await w.call('GET', 'inventory')).body.projects.some((item: Data) => item.name === 'card-7' ), 'a pasta de um card não é um projeto')
  } finally { await w.close() }
})

for (const [agent] of AGENTS) test('a CLI usada com o serviço parado também volta, uma vez só: ' + agent, { skip: linux, timeout: 180_000 }, async () => {
  const w = world()
  try {
    await w.start()
    const { id } = (await w.call('POST', 'start', { project: 'app', agent, text: 'começo no console' })).body.session as Data
    const row = await until(async () => (await w.sessions()).find(item => item.id === id && item.situation === 'done'), 'o primeiro turno', 60_000)
    await w.stop()
    const made = cliCommand({ agent, path: w.project, id: row.providerId })
    assert.ok('command' in made)
    const cli = await w.terminal(made.command)
    await cli.say('com o serviço parado'); await cli.leave()
    await w.start()
    const expected = [...turn('OTG', 'começo no console'), ...turn('CLI', 'com o serviço parado')]
    await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), 'o que foi dito', 60_000)
    await w.stop('SIGTERM'); await w.start()
    assert.deepEqual(await w.talk(id), expected, 'sem repetir')
  } finally { await w.close() }
})

for (const { agent, broken, what } of [
  { agent: 'claude', broken: false, what: 'Claude Code' }, { agent: 'claude', broken: true, what: 'Claude Code, com a lista dele falhando' }, { agent: 'codex', broken: true, what: 'Codex, em uma máquina sem Claude Code' },
] as const) test('aberta na CLI enquanto a fila espera a vez, a mensagem não vai por cima: fica na fila até a CLI fechar: ' + what, { skip: linux, timeout: 180_000 }, async () => {
  const w = world(), fail = join(w.path, 'claude-falha')
  try {
    if (agent === 'codex') writeFileSync(fail, '')
    await w.start()
    const { id } = (await w.call('POST', 'start', { project: 'app', agent, text: 'começo no console' })).body.session as Data
    const row = await until(async () => (await w.sessions()).find(item => item.id === id && item.situation === 'done' && item.providerId), 'o primeiro turno')
    for (const text of ['segura um pouco', 'da fila']) assert.ok((await w.call('POST', 'message', { session: id, text })).status < 300)
    const made = cliCommand({ agent, path: w.project, id: row.providerId })
    assert.ok('command' in made)
    const cli = await w.terminal(made.command)
    if (broken) writeFileSync(fail, '')
    writeFileSync(join(w.path, 'pode'), '')
    await until(async () => (await w.sessions()).find(item => item.id === id)?.situation === 'error', 'a fila parar', 60_000)
    const { body } = await w.call('GET', 'sessions/' + id + '?full=1')
    assert.deepEqual(body.queue.map((item: Data) => item.text), ['da fila'])
    // The line of the list has the whole reason, or no language but this one would know it.
    assert.doesNotMatch(heard('en', String(body.session.situationText)), /máquina|fila|…/)
    assert.match(String(body.messages.at(-1).text), agent === 'claude' && broken ? /não foi enviada: Não foi possível conferir.*continua na fila/ : /não foi enviada: .*aberta (no|em um) terminal.*continua na fila/)
    if (agent === 'claude') rmSync(fail, { force: true })
    // Nobody touches it again: closing the CLI is enough.
    await cli.say('dito na CLI'); await cli.leave()
    const expected = [...turn('OTG', 'começo no console'), ...turn('OTG', 'segura um pouco'), ...turn('CLI', 'dito na CLI'), ...turn('OTG', 'da fila')]
    await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), 'a fila andar sozinha', 90_000).catch(async () => assert.deepEqual(await w.talk(id), expected))
  } finally { await w.close() }
})

test('depois de um turno do próprio OTG, o Claude Code dele não conta como aberto no terminal, e a próxima mensagem segue na mesma conversa', { skip: linux, timeout: 180_000 }, async () => {
  const w = world(), looks = () => readFileSync(join(w.path, 'olhadas'), 'utf8').length
  try {
    writeFileSync(join(w.path, 'olhadas'), '')
    await w.start()
    const { id } = (await w.call('POST', 'start', { project: 'app', agent: 'claude', text: 'segura um turno longo' })).body.session as Data
    const row = async () => (await w.sessions()).find(item => item.id === id)!
    await until(() => readdirSync(w.path).some(name => name.startsWith('abertas-claude-')), 'o programa abrir', 60_000)
    // The second look that begins from here on also ended the first one.
    const before = looks()
    await until(async () => { assert.equal((await row()).openAt, null, 'trabalhando pelo OTG'); return looks() >= before + 2 }, 'duas olhadas no meio do turno', 90_000)
    writeFileSync(join(w.path, 'pode'), '')
    const ended = await until(async () => { const now = await row(); return now.situation === 'done' && now }, 'o fim do turno', 60_000)
    assert.equal(ended.openAt, null, 'ninguém abriu a conversa no terminal')
    assert.equal((await w.call('POST', 'message', { session: id, text: 'a seguinte' })).status, 202)
    const expected = [...turn('OTG', 'segura um turno longo'), ...turn('OTG', 'a seguinte')]
    await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), 'a resposta', 60_000).catch(async () => assert.deepEqual(await w.talk(id), expected))
    assert.equal((await w.sessions()).length, 1, 'uma linha só')
  } finally { await w.close() }
})

test('a leitura do Antigravity falha uma vez: a mensagem sai, e o que foi dito na CLI chega depois', { skip: linux, timeout: 240_000 }, async () => {
  const w = world(), fail = join(w.path, 'sem-leitura')
  try {
    await w.start()
    const { id } = (await w.call('POST', 'start', { project: 'app', agent: 'antigravity', text: 'começo no console' })).body.session as Data
    const row = await until(async () => (await w.sessions()).find(item => item.id === id && item.situation === 'done' && item.providerId), 'o primeiro turno', 60_000)
    const made = cliCommand({ agent: 'antigravity', path: w.project, id: row.providerId })
    assert.ok('command' in made)
    const cli = await w.terminal(made.command)
    writeFileSync(fail, '')
    await cli.say('dito na CLI'); await cli.leave()
    assert.equal((await w.call('POST', 'message', { session: id, text: 'segunda no console' })).status, 202)
    await until(async () => (await w.talk(id)).includes('OTG respondeu: segunda no console'), 'a resposta', 60_000)
    assert.ok(!(await w.talk(id)).includes('> dito na CLI'), 'a leitura falhou mesmo')
    rmSync(fail)
    const expected = [...turn('OTG', 'começo no console'), ...turn('OTG', 'segunda no console'), ...turn('CLI', 'dito na CLI')]
    await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), 'o que foi dito na CLI', 120_000).catch(async () => assert.deepEqual(await w.talk(id), expected))
  } finally { await w.close() }
})

test('dito na CLI do Codex enquanto o OTG trabalha na mesma conversa também chega, uma vez só', { skip: linux, timeout: 240_000 }, async () => {
  const w = world()
  try {
    await w.start()
    const { id } = (await w.call('POST', 'start', { project: 'app', agent: 'codex', text: 'começo no console' })).body.session as Data
    const row = await until(async () => (await w.sessions()).find(item => item.id === id && item.situation === 'done' && item.providerId), 'o primeiro turno', 60_000)
    assert.ok((await w.call('POST', 'message', { session: id, text: 'segura um pouco' })).status < 300)
    const made = cliCommand({ agent: 'codex', path: w.project, id: row.providerId })
    assert.ok('command' in made)
    const cli = await w.terminal(made.command)
    await cli.say('dito na CLI'); await cli.leave()
    writeFileSync(join(w.path, 'pode'), '')
    const expected = [...turn('OTG', 'começo no console'), ...turn('OTG', 'segura um pouco'), ...turn('CLI', 'dito na CLI')]
    await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), 'o que foi dito na CLI', 90_000).catch(async () => assert.deepEqual(await w.talk(id), expected))
    // The next one goes after it, and nothing comes twice.
    assert.equal((await w.call('POST', 'message', { session: id, text: 'mais uma' })).status, 202)
    expected.push(...turn('OTG', 'mais uma'))
    await until(async () => JSON.stringify(await w.talk(id)) === JSON.stringify(expected), 'a seguinte', 60_000).catch(async () => assert.deepEqual(await w.talk(id), expected))
  } finally { await w.close() }
})

for (const agent of ['codex', 'antigravity'] as const) test('conversa de antes desta versão, com uma mensagem curta e um arquivo, não aparece repetida: ' + agent, { skip: linux, timeout: 180_000 }, async () => {
  const w = world()
  try {
    await w.start()
    const { id } = (await w.call('POST', 'start', { project: 'app', agent, text: 'primeira mensagem' })).body.session as Data
    const row = await until(async () => (await w.sessions()).find(item => item.id === id && item.situation === 'done' && item.providerId), 'o primeiro turno', 60_000)
    const bytes = Buffer.from('conteúdo do arquivo'), { id: upload } = (await w.call('POST', 'uploads', { name: 'nota.txt', size: bytes.length })).body
    await w.call('POST', 'uploads/' + upload + '/part', { index: 0, data: bytes.toString('base64') })
    await w.call('POST', 'uploads/' + upload + '/complete', {})
    assert.equal((await w.call('POST', 'message', { session: id, text: 'veja', attachments: [upload] })).status, 202)
    await until(async () => (await w.talk(id)).length === 4 && (await w.sessions()).find(item => item.id === id)?.situation === 'done', 'o segundo turno', 60_000)
    const before = await w.talk(id)
    await w.stop()
    // What this version keeps of the reading did not exist before it.
    const db = new DatabaseSync(join(w.path, 'db.sqlite')); db.exec("DELETE FROM settings WHERE name LIKE 'elsewhere:%'"); db.close()
    const made = cliCommand({ agent, path: w.project, id: row.providerId })
    assert.ok('command' in made)
    const cli = await w.terminal(made.command)
    await cli.say('ok'); await cli.leave()
    await w.start()
    const expected = [...before, ...turn('CLI', 'ok')]
    await until(async () => (await w.talk(id)).length > before.length, 'o que foi dito na CLI', 60_000)
    assert.deepEqual(await w.talk(id), expected)
  } finally { await w.close() }
})
