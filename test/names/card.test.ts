import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { startAutomation } from '../../src/automation.ts'
import { devOf } from '../../src/dev/index.ts'
import { free } from '../../src/dev/ports.ts'
import { devTiming } from '../../src/dev/servers.ts'
import { routeFor } from '../../src/dev/site.ts'
import { unitPlaces } from '../../src/dev/units.ts'
import { localApi } from '../../src/engine/api.ts'
import { hostApp } from '../host-app.ts'
import { repository, sh, skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { IP, namesWorld, ZONE } from './world.ts'

await startPostgres()
after(stopCluster)
const git = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(), caddy = spawnSync('caddy', ['version'], { encoding: 'utf8' }), DEV = 'dev.' + ZONE

/** One program behind the three names. Each one hears of the server of the card in the form of its own agent, and calls it as the real one does. */
const AI = String.raw`
const fs = require('fs'), { join, dirname } = require('path'), P = process.argv[2], kind = process.argv[3], out = data => console.log(JSON.stringify(data)), pause = ms => new Promise(done => setTimeout(done, ms));
const note = data => fs.appendFileSync(join(P, 'ouvido.jsonl'), JSON.stringify({ kind, ...data }) + '\n');
let server, cwd = process.cwd(), turns = 0;
async function rpc(method, params) {
  const reply = await fetch(server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...server.headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const { result, error } = await reply.json();
  if (error) throw Error(error.message);
  return result;
}
const use = async (name, args) => (await rpc('tools/call', { name, arguments: args })).content[0].text;
async function turn(text) {
  const label = /rotulo-(\w+)/.exec(text)?.[1] ?? fs.readFileSync(join(P, 'rotulo-' + kind), 'utf8');
  fs.writeFileSync(join(P, 'rotulo-' + kind), label);
  const tools = (await rpc('tools/list', {})).tools.map(tool => tool.name);
  let state = await use('dev_server', { action: 'up' });
  for (let tries = 0; !/ligado em/.test(state) && tries < 400; tries++) { await pause(50); state = await use('dev_server', { action: 'status' }) }
  const said = await use('card_request_address', { label, reason: 'Ver a tela no celular' });
  note({ text, tools, state, said, cwd });
  if (/^Endereço: /.test(said)) fs.writeFileSync(join(cwd, 'feito.txt'), said + '\n');
  return 'Feito.';
}
const lines = read => require('readline').createInterface({ input: process.stdin }).on('line', line => { let m; try { m = JSON.parse(line) } catch { return } read(m) });
({
  claude() {
    const list = JSON.parse(process.argv[4]), one = list['otg-card'];
    if (one) server = { url: one.type === 'http' && one.url, headers: one.headers };
    lines(async m => {
      out({ type: 'system', subtype: 'init', session_id: 'c-1' });
      const text = await turn(m.text);
      out({ type: 'assistant', session_id: 'c-1', message: { model: 'falso', content: [{ type: 'text', text }] } });
      out({ type: 'result', subtype: 'success', session_id: 'c-1' });
    });
  },
  codex() {
    lines(async m => {
      const answer = result => out({ id: m.id, result });
      if (m.method === 'account/read') return answer({ account: { type: 'chatgpt' }, requiresOpenaiAuth: true });
      if (m.method === 'model/list') return answer({ data: [{ id: 'falso', model: 'falso', displayName: 'Falso', isDefault: true, supportedReasoningEfforts: [] }] });
      if (m.method === 'config/read') return answer({ config: { mcp_servers: { pessoal: { url: 'http://127.0.0.1:1' } } } });
      // It does what the policy says, as the real isolation.
      if (m.method === 'command/exec') { if (m.params.sandboxPolicy.type === 'workspaceWrite') fs.writeFileSync(join(m.params.cwd, 'prova'), ''); return answer({ exitCode: 0, stdout: 'ok\n', stderr: '' }) }
      if (m.method === 'thread/start' || m.method === 'thread/resume') { const one = m.params.config.mcp_servers['otg-card']; server = { url: one.url, headers: one.http_headers }; cwd = m.params.cwd || cwd; return answer({ thread: { id: m.params.threadId || 'x-1' } }) }
      if (m.id !== undefined && m.method) answer({});
      if (m.method !== 'turn/start') return;
      out({ method: 'turn/started', params: { turn: { id: 't' } } });
      const text = await turn(m.params.input.map(item => item.text || '').join('\n'));
      out({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'a', text } } });
      out({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
    });
  },
  agy() {
    const send = m => out({ jsonrpc: '2.0', ...m }), modes = { currentModeId: 'default', availableModes: ['default', 'plan', 'acceptEdits'].map(id => ({ id, name: id })) };
    lines(async m => {
      if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } } });
      if (/^session.(new|resume|load)$/.test(m.method)) {
        cwd = m.params.cwd || cwd;
        const one = m.params.mcpServers.find(item => item.name === 'otg-card');
        if (one) server = { url: one.type === 'http' && one.url, headers: Object.fromEntries(one.headers.map(item => [item.name, item.value])) };
        return send({ id: m.id, result: { sessionId: m.params.sessionId || 'g-1', modes } });
      }
      if (m.method === 'session/prompt') {
        const text = await turn(m.params.prompt.at(-1).text);
        send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
        return send({ id: m.id, result: { stopReason: 'end_turn' } });
      }
      if (m.id !== undefined && m.method) send({ id: m.id, result: {} });
    });
  },
})[kind]();
`
/** Claude Code is opened by its SDK, which brings its own program. This stands in the place of the SDK, and gives the servers to the program above as it got them. */
const SDK = 'data:text/javascript,' + encodeURIComponent(String.raw`import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
export const getSessionMessages = async () => [], getSessionInfo = async () => undefined;
export function query({ prompt, options }) {
  const child = spawn('claude', ['--falso', JSON.stringify(options.mcpServers ?? {})], { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  let said = '';
  child.stderr.on('data', data => { said += data });
  const stop = () => child.kill();
  options.abortController?.signal.addEventListener('abort', stop);
  async function* run() {
    // The input stays open until the end of the turn, as in the real one.
    void (async () => { for await (const { message } of prompt) child.stdin.write(JSON.stringify({ text: typeof message.content === 'string' ? message.content : message.content.map(item => item.text || '').join('') }) + '\n'); })();
    for await (const line of createInterface({ input: child.stdout })) { const message = JSON.parse(line); yield message; if (message.type === 'result') return }
    throw new Error('Claude Code process exited: ' + said.trim());
  }
  return Object.assign(run(), { close: stop });
}`)
registerHooks({ resolve: (name, context, next) => name === '@anthropic-ai/claude-agent-sdk' ? { shortCircuit: true, url: SDK } : next(name, context) })

const page = (port: number, url: string, cookie = '') => new Promise<{ status: number; location: string; cookie: string; body: string }>((done, fail) => {
  const { host, pathname, search } = new URL(url)
  let body = ''
  request({ host: '127.0.0.1', port, path: pathname + search, headers: { host, accept: 'text/html', ...(cookie ? { cookie } : {}) }, agent: false }, reply => {
    reply.setEncoding('utf8').on('data', chunk => { body += chunk }).on('end', () => done({ status: reply.statusCode!, location: String(reply.headers.location ?? ''), cookie: String(reply.headers['set-cookie'] ?? '').split(';')[0]!, body })) }).once('error', fail).end()
})

test('um card com cada IA liga o servidor, pede o endereço, espera a aprovação e abre pelo nome; no automático, sem parar', { skip: skip || (caddy.status !== 0 && 'O Caddy não está instalado aqui.'), timeout: 240_000 }, async t => {
  const repo = repository(), timing = { ...devTiming }, places = { ...unitPlaces }, commands = ['systemctl', 'systemd-run', 'loginctl', 'docker', 'podman', 'sudo', 'crontab']
  writeFileSync(join(repo.checkout, 'server.mjs'), "import { createServer } from 'node:http'\nimport { basename } from 'node:path'\ncreateServer((request, reply) => reply.end('loja em ' + basename(process.cwd()))).listen(Number(process.env.PORT), '127.0.0.1')\n")
  sh(repo.checkout, 'add', '-A'); sh(repo.checkout, 'commit', '-qm', 'servidor'); sh(repo.checkout, 'push', '-q', 'origin', 'main')
  sh(repo.checkout, 'remote', 'set-url', 'origin', 'https://github.com/dono/app.git')
  Object.assign(devTiming, { tickMs: 60, probeMs: 30, againMs: 30 })
  // As in a machine without systemd: the one of whoever runs this test is not touched.
  unitPlaces.system = join(repo.checkout, 'nao-ha')
  const projects = [{ id: 'app', name: 'Loja', cwd: repo.checkout }]
  const app = hostApp({ config: { projects, relay: { url: 'https://painel.exemplo.com', token: 'x' } }, before(path) {
    const program = (name: string, text: string) => writeFileSync(join(path, name), '#!/bin/sh\n' + text, { mode: 0o755 }), ai = (name: string) => 'exec "' + process.execPath + '" "' + path + '/ia.cjs" "' + path + '" ' + name
    for (const name of commands) program(name, 'exit 1\n')
    program('gh', 'exit 1\n')
    // The board only takes a project of GitHub: here its address leads to the folder of the test.
    program('git', 'for a in "$@"; do case "$a" in fetch|push|ls-remote|clone) exec "' + git + '" -c "url.' + repo.bare + '.insteadOf=https://github.com/dono/app.git" "$@";; esac; done\nexec "' + git + '" "$@"\n')
    writeFileSync(join(path, 'ia.cjs'), AI)
    writeFileSync(join(path, '.gitconfig'), '[user]\nname = Teste\nemail = teste@example.invalid\n')
    program('claude', 'case "$1" in agents) echo "[]"; exit 0;; --falso) ' + ai('claude') + ' "$2";; esac\necho 2.1.0\n')
    program('codex', '[ "$1" = app-server ] && ' + ai('codex') + '\necho codex-cli 0.0.0\n')
    program('agy', 'case "$1" in acp) ' + ai('agy') + ';; models) printf "neon\\tNeon\\n"; exit 0;; esac\necho 1.0.0\n')
  } })
  const a = await namesWorld({ projects: [] })
  let automation: Awaited<ReturnType<typeof startAutomation>>, web = 18_490, gate = 18_479
  const heard = (): Data[] => existsSync(join(app.path, 'ouvido.jsonl')) ? readFileSync(join(app.path, 'ouvido.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  t.after(async () => {
    await automation?.stop()
    for (const { id } of devOf(app.host.context.services)!.servers.rows()) await devOf(app.host.context.services)!.servers.down(id).catch(() => {})
    await a.close(); app.close(); repo.remove(); Object.assign(devTiming, timing); Object.assign(unitPlaces, places)
  })
  while (!await free(gate)) gate--
  while (!await free(web)) web++
  // The machine was prepared before: its web server sends the names of dev to the door.
  app.store.configure('dev.zone', JSON.stringify({ name: DEV, gate, ready: true }))
  app.restart()
  const folder = join(app.path, 'caddy')
  mkdirSync(folder)
  writeFileSync(join(folder, 'Caddyfile'), '{\n admin off\n auto_https off\n storage file_system ' + folder + '/dados\n}\nhttp://*.' + DEV + ':' + web + ' {\n bind 127.0.0.1\n' + routeFor(gate) + '\n}\n')
  const child = spawn('caddy', ['run', '--config', join(folder, 'Caddyfile')], { cwd: folder, env: { PATH: '/usr/bin:/bin', HOME: folder }, stdio: 'ignore' })
  t.after(() => { child.kill('SIGKILL') })
  await a.connect(app)
  const dev = () => devOf(app.host.context.services)!
  await until(() => dev().ready(), 'o porteiro abrir')
  const main = await a.call('POST', '/pc/casa/v1/dev', { action: 'configure', project: 'app', name: 'web', command: [process.execPath, 'server.mjs'] }, a.owner)
  assert.equal(main.status, 200, JSON.stringify(main.body))

  automation = await startAutomation(app.host, app.store, { id: 'casa', database: join(app.path, 'db.sqlite'), projects, kanban: { worktrees: join(app.path, 'cards'), tickMs: 40 } }, localApi('casa', a.kanban.handleHost))
  const project = await until(async () => { const { body } = await a.send('GET', 'kanban/projects'); return body.projects.find((item: Data) => item.path === repo.checkout && item.agents?.codex?.coder) as Data | undefined }, 'registrar o projeto', 60_000)
  assert.equal((await a.send('PATCH', 'kanban/projects/' + project.id, { enabled: true, autoStart: true, testCommand: 'true' })).status, 200)
  // This provider has no name for all, so each address is a record and a request.
  a.cloud.settings.denied.add('*')
  await a.make({ action: 'prepare', zone: ZONE, prefix: 'dev', machine: 'casa' })
  const writes = () => a.writes().length, first = writes(), slug = 'app'
  const card = async (agent: string, label: string) => (await a.send('POST', 'kanban/cards', { title: 'Mostrar a loja, rotulo-' + label, project: project.id, column: 'todo', coder: { agent, model: null, effort: null } })).body.card as { id: string }
  const turns = (label: string) => heard().filter(({ text, said }) => text.includes('rotulo-' + label) || said.includes(label))
  /** Through the web server of this test, by the name, with the entry the panel gives. */
  const opens = async (id: string, name: string) => {
    // With another name it opens again, because the program is told its name when it opens.
    await until(() => dev().servers.rows().some(item => item.card === id && dev().servers.phase(item.id) === 'running'), 'o servidor do card abrir')
    const row = dev().servers.rows().find(item => item.card === id)!, given = await a.call('POST', '/pc/casa/v1/dev', { action: 'ticket', id: row.id }, a.owner)
    assert.equal(new URL(given.body.url).hostname, name)
    // Without the entry, it goes to the panel to ask for one.
    assert.match((await page(web, 'https://' + name + '/')).location, /^https:\/\/painel\.exemplo\.com\/#\/projetos\?lado=projeto/)
    const entry = await page(web, given.body.url)
    return (await page(web, 'https://' + name + '/', entry.cookie)).body
  }
  for (const agent of ['claude', 'codex', 'antigravity']) {
    const label = 'pede' + agent, name = slug + '-' + label + '.' + DEV, made = await card(agent, label), before = writes()
    const stopped = await until(async () => { const { card } = await a.read(made); return card.flag === 'needs_you' && card }, agent + ' parar em Precisa de você', 60_000)
    assert.match(stopped.flagReason, new RegExp(name.replaceAll('.', '\\.')), JSON.stringify(heard().map(({ text, ...rest }) => rest)) + '\n' + dev().servers.rows().flatMap(row => [JSON.stringify(row), ...dev().servers.lines(row.id, 20)]).join('\n'))
    const [{ tools, state, said }] = turns(label) as [Data]
    assert.ok(tools.includes('dev_server') && tools.includes('card_request_address'))
    assert.match(state, /^web: ligado em https:/)
    assert.match(said, /^O pedido foi para o dono/)
    assert.deepEqual([writes(), a.values(slug + '-' + label + '.dev')], [before, []])
    const [asked] = (await a.report()).requests
    assert.deepEqual([asked!.name, asked!.reason, asked!.card], [name, 'Ver a tela no celular', made.id])
    assert.equal((await a.run(await a.plan({ action: 'approve', request: asked!.id }))).status, 200)
    assert.deepEqual([writes(), a.values(slug + '-' + label + '.dev')], [before + 1, [IP]])
    const second = await until(() => turns(label)[1], agent + ' continuar', 60_000)
    assert.match(second.said, new RegExp('^Endereço: https://' + name.replaceAll('.', '\\.')))
    assert.match(await opens(made.id, name), /^loja em /)
    await a.send('POST', 'kanban/cards/' + made.id + '/action', { action: 'pause' })
    await dev().release(made.id)
  }
  assert.equal((await a.send('POST', 'kanban/projects/' + project.id + '/domain', { addressByAi: 'auto' })).status, 200)
  for (const agent of ['claude', 'codex', 'antigravity']) {
    const label = 'sozinho' + agent, name = slug + '-' + label + '.' + DEV, made = await card(agent, label)
    const only = await until(() => turns(label)[0], agent + ' sozinho', 60_000)
    assert.match(only.said, new RegExp('^Endereço: https://' + name.replaceAll('.', '\\.')))
    assert.match(await opens(made.id, name), /^loja em /)
    assert.equal(turns(label).length, 1)
    assert.ok(!(await a.read(made)).events.some((item: Data) => /aprova em/.test(item.text)))
    await a.send('POST', 'kanban/cards/' + made.id + '/action', { action: 'pause' })
    await dev().release(made.id)
  }
  assert.equal(writes(), first + 6)
})
