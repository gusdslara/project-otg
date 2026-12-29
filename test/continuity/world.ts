import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { Store } from '../../src/store.ts'
import { temporary, until, type World } from '../kanban/support.ts'
import { freePort } from '../ports.ts'

// The real service, in a process of its own, over a HOME of its own, with programs that only pretend: the three AIs, gh, and the ones of the
// system that no test may reach. Every process of a world carries its HOME, and only those are ever ended.

const main = resolve(import.meta.dirname, '../../src/main.ts')
export const linux = process.platform === 'linux' ? false : 'só onde os processos aparecem em /proc'
const git = linux ? 'git' : execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()

/** One program behind the three names. A turn is written down with who heard it, and the conversations that it knows are files, so one that was never opened cannot be resumed. */
const AI = String.raw`
const fs = require('fs'), { join } = require('path'), P = process.argv[2], kind = process.argv[3], args = process.argv.slice(4);
const folder = join(P, 'conversas'), has = name => fs.existsSync(join(P, name)), out = data => console.log(JSON.stringify(data)), fence = String.fromCharCode(96).repeat(3);
fs.mkdirSync(folder, { recursive: true });
const open = () => { const id = kind + '-' + process.pid + '-' + Date.now(); fs.writeFileSync(join(folder, id), ''); return id };
const known = id => fs.existsSync(join(folder, id));
const pause = ms => new Promise(done => setTimeout(done, ms));
async function held(name) { while (has('segura-' + name)) await pause(40) }
/** Returns the answer of the turn. "say" shows a part of it before the end. */
async function turn(id, text, cwd, say) {
  const commit = /commit ([0-9a-f]{40})/.exec(text), who = commit ? 'revisor' : cwd.includes('/cards/') ? 'programador' : 'conversa';
  fs.appendFileSync(join(P, 'ouvido.jsonl'), JSON.stringify({ kind, id, who, text, cwd, pid: process.pid }) + '\n');
  if (who === 'programador') { fs.writeFileSync(join(cwd, 'metade.txt'), 'metade\n'); await held(who); fs.writeFileSync(join(cwd, 'soma.txt'), 'soma\n'); return 'Feito.' }
  if (who === 'revisor') { await held(who); return fence + 'json\n' + JSON.stringify({ verdict: 'approved', head_sha: commit[1], summary: 'Revisado.', findings: [] }) + '\n' + fence }
  if (/DA-FILA/.test(text)) return 'Li a mensagem da fila.';
  if (/reiniciou/.test(text)) { await held('volta'); return 'Continuei de onde parei.' }
  if (/longo/.test(text)) { fs.appendFileSync(join(cwd, 'prova.txt'), 'passo\n'); say('Comecei o trabalho.'); await new Promise(() => {}) }
  return 'Feito.';
}
const lines = read => require('readline').createInterface({ input: process.stdin }).on('line', line => { let m; try { m = JSON.parse(line) } catch { return } read(m) });
let cwd = process.cwd();
const front = {
  claude() {
    let id = args[args.indexOf('--resume') + 1 || args.length];
    if (id && !known(id)) { console.error('No conversation found with session ID: ' + id); process.exit(1) }
    id ||= open();
    lines(async m => {
      out({ type: 'system', subtype: 'init', session_id: id });
      const text = await turn(id, m.text, cwd, part => out({ type: 'stream_event', session_id: id, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: part } } }));
      out({ type: 'assistant', session_id: id, message: { model: 'falso', content: [{ type: 'text', text }] } });
      out({ type: 'result', subtype: 'success', session_id: id });
    });
  },
  codex() {
    lines(async m => {
      if (m.method === 'thread/start') return out({ id: m.id, result: { thread: { id: open() } } });
      if (m.method === 'thread/resume') return out(known(m.params.threadId) ? { id: m.id, result: { thread: { id: m.params.threadId } } } : { id: m.id, error: { code: -32600, message: 'no rollout found' } });
      if (m.id !== undefined && m.method) out({ id: m.id, result: m.method === 'account/read' ? { account: { type: 'chatgpt' }, requiresOpenaiAuth: true } : {} });
      if (m.method !== 'turn/start') return;
      out({ method: 'turn/started', params: { turn: { id: 't' } } });
      const text = await turn(m.params.threadId, m.params.input.map(item => item.text || '').join('\n'), cwd, delta => out({ method: 'item/agentMessage/delta', params: { delta } }));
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
        const id = m.params.sessionId;
        return send(id && !known(id) ? { id: m.id, error: { code: -32000, message: 'session not found' } } : { id: m.id, result: { sessionId: id || open(), modes } });
      }
      if (m.method === 'session/prompt') {
        const say = text => send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
        say(await turn(m.params.sessionId, m.params.prompt.at(-1).text, cwd, say));
        return send({ id: m.id, result: { stopReason: 'end_turn' } });
      }
      if (m.id !== undefined && m.method) send({ id: m.id, result: {} });
    });
  },
};
front[kind]();
// As a real one in the middle of a command: whoever opened it may die, and it stays.
setInterval(() => {}, 1000);
`

/** Claude Code is opened by its SDK, which brings its own program. This stands in the place of the SDK, with the program above. */
const FAKE_SDK = String.raw`import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
export const listSessions = async () => [], getSessionMessages = async () => [], getSessionInfo = async () => undefined;
export function query({ prompt, options }) {
  const child = spawn('claude', ['--input-format', 'stream-json', ...(options.resume ? ['--resume', options.resume] : [])], { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let said = '';
  child.stderr.on('data', data => { said += data });
  child.stdin.on('error', () => {});
  const stop = () => child.kill();
  options.abortController?.signal.addEventListener('abort', stop);
  async function* run() {
    // The input stays open until the end of the turn, as in the real one.
    void (async () => { for await (const { message } of prompt) child.stdin.write(JSON.stringify({ text: typeof message.content === 'string' ? message.content : message.content.map(item => item.text || '').join('') }) + '\n'); })();
    for await (const line of createInterface({ input: child.stdout })) { const message = JSON.parse(line); yield message; if (message.type === 'result') return }
    throw new Error('Claude Code process exited: ' + said.trim());
  }
  return Object.assign(run(), { close: stop });
}
`
const SDK = `import { registerHooks } from 'node:module';
const url = 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(FAKE_SDK)});
registerHooks({ resolve: (name, context, next) => name === '@anthropic-ai/claude-agent-sdk' ? { shortCircuit: true, url } : next(name, context) });
`

const GH = (path: string, bare: string) => `const fs = require('fs'), { execFileSync } = require('child_process'), P = ${JSON.stringify(path)}, B = ${JSON.stringify(bare)};
const a = process.argv.slice(2), f = P + '/gh.json', opt = name => a[a.indexOf(name) + 1];
let s = { prs: [], comments: [], merges: 0 };
try { s = JSON.parse(fs.readFileSync(f)) } catch {}
const save = () => fs.writeFileSync(f, JSON.stringify(s)), g = (...x) => execFileSync(${JSON.stringify(git)}, x, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// It is held after the effect: the fall finds it done, and the answer lost.
const held = name => { fs.appendFileSync(P + '/gh.log', name + '\\n'); while (fs.existsSync(P + '/segura-' + name)) execFileSync('sleep', ['0.05']) };
const view = p => ({ number: p.n, url: 'https://github.com/dono/app/pull/' + p.n, state: p.state, headRefOid: g('-C', B, 'rev-parse', p.head), mergeable: 'MERGEABLE', mergeCommit: p.merge ? { oid: p.merge } : null, statusCheckRollup: [], isCrossRepository: false });
const [area, what] = a;
if (area === 'pr' && what === 'view') console.log(JSON.stringify(view(s.prs[a[2] - 1])));
else if (area === 'pr' && what === 'list') console.log(JSON.stringify(s.prs.filter(p => p.head === opt('--head')).map(view)));
else if (area === 'pr' && what === 'create') { s.prs.push({ n: s.prs.length + 1, head: opt('--head'), base: opt('--base'), state: 'OPEN' }); save(); held('pr'); console.log('https://github.com/dono/app/pull/' + s.prs.length) }
else if (area === 'pr' && what === 'merge') {
  const p = s.prs[a[2] - 1];
  if (p.state !== 'OPEN') throw Error('already merged');
  const c = P + '/tmp/merge' + ++s.merges;
  g('clone', '-q', '-b', p.base, B, c); g('-C', c, 'merge', '-q', '--no-ff', '-m', 'merge', opt('--match-head-commit')); g('-C', c, 'push', '-q', 'origin', p.base);
  Object.assign(p, { state: 'MERGED', merge: g('-C', c, 'rev-parse', 'HEAD') }); save(); held('merge');
} else if (area === 'pr' && what === 'comment') { s.comments.push(opt('--body')); save() }
else if (area === 'api') console.log(s.comments.join('\\n'));
else if (area === 'repo') console.log('{"homepageUrl":""}');
else process.exit(1);
`

/** While a file of these exists, the checkout of that folder stops after some of the files, as a real one is found when the machine goes down: no index, its lock, and the mark of a worktree still being made. */
const HALF = (path: string, git: string) => String.raw`P='${path}'
case " $* " in
  *" worktree add "*-review*) half=revisao;;
  *" worktree add "*-publish*) half=publicacao;;
  *" worktree add "*) half=card;;
  *) half=;;
esac
if [ -n "$half" ] && [ -e "$P/segura-pasta-$half" ]; then
  for a in "$@"; do shift; set -- "$@" "$a"; [ "$a" = add ] && set -- "$@" --no-checkout; done
  "${git}" "$@" || exit $?
  for a in "$@"; do case "$a" in "$P"/cards/*) dir=$a;; esac; done
  own=$("${git}" -C "$dir" rev-parse --absolute-git-dir)
  : > "$own/index.lock"; echo initializing > "$own/locked"
  for f in teste publica reinicia; do "${git}" -C "$dir" show "HEAD:$f.sh" > "$dir/$f.sh"; done
  echo "$half" >> "$P/pela-metade"
  while :; do sleep 0.05; done
fi
`

const alive = (pid: number) => { try { return !/^State:\s+Z/m.test(readFileSync('/proc/' + pid + '/status', 'utf8')) } catch { return false } }
const environ = (pid: number) => { try { return readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0') } catch { return [] } }

type Options = {
  /** "true": the system accepts units, and this one only writes down what it was asked. */
  systemd?: boolean
  config?: Data
  /** What the relay of the cards has besides, in its file and in its process. */
  relay?: { config?: Data; env?: NodeJS.ProcessEnv }
}
/** HOME, PATH and programs of one test, with the service that lives in it. */
export function home({ systemd = false, config = {} }: Options = {}) {
  const path = temporary('mundo'), bin = join(path, 'bin'), project = join(path, 'app'), file = join(path, 'host.json'), boot = join(path, 'boot')
  for (const folder of [bin, project, join(path, 'tmp'), join(path, 'tmux'), join(path, 'estado')]) mkdirSync(folder)
  const program = (name: string, text: string) => writeFileSync(join(bin, name), '#!/bin/sh\n' + text, { mode: 0o755 })
  writeFileSync(join(path, 'ia.cjs'), AI)
  writeFileSync(join(path, 'sdk.mjs'), SDK)
  writeFileSync(join(path, '.gitconfig'), '[user]\nname = Teste\nemail = teste@example.invalid\n[init]\ndefaultBranch = main\n')
  const ai = (name: string) => 'exec "' + process.execPath + '" "' + path + '/ia.cjs" "' + path + '" ' + name + ' "$@"'
  program('node', 'exec "' + process.execPath + '" "$@"\n')
  // While the file exists its list does not come: it is waited for between the queue and the delivery.
  program('claude', 'case "$1" in agents) while [ -e "' + path + '/segura-agents" ]; do sleep 0.05; done; echo "[]"; exit 0;; --input-format) ' + ai('claude') + ';; esac\necho 2.1.0\n')
  program('codex', '[ "$1" = app-server ] && ' + ai('codex') + '\necho codex-cli 0.0.0\n')
  program('agy', 'case "$1" in acp) ' + ai('agy') + ';; models) printf "neon\\tNeon\\n"; exit 0;; esac\necho 1.0.0\n')
  for (const name of ['systemctl', 'loginctl', 'docker', 'sudo']) program(name, 'exit 1\n')
  program('systemd-run', systemd ? 'printf "%s\\n" "$*" >> "' + path + '/unidades"\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n' : 'exit 1\n')
  writeFileSync(boot, randomUUID() + '\n')
  const env: NodeJS.ProcessEnv = { HOME: path, PATH: bin + ':/usr/bin:/bin', LANG: 'C.UTF-8', TMPDIR: join(path, 'tmp'), TMUX_TMPDIR: join(path, 'tmux'), USER: 'teste', SHELL: '/bin/sh', OTG_BOOT_ID_FILE: boot, OTG_RESOURCES: 'off' }
  const lines = (name: string): string[] => existsSync(join(path, name)) ? readFileSync(join(path, name), 'utf8').trim().split('\n').filter(Boolean) : []
  let host: ChildProcess | undefined, port = 0
  const others = new Set<ChildProcess>()

  /** The service in one of its modes, once it answers. */
  async function open(mode: 'host' | 'relay', configuration: string, at: number, more: NodeJS.ProcessEnv = {}) {
    const log = openSync(join(path, mode + '.log'), 'a')
    const child = spawn(process.execPath, ['--import', join(path, 'sdk.mjs'), main, mode, configuration], { cwd: path, env: { ...env, ...more }, stdio: ['ignore', log, log] })
    closeSync(log)
    // The machine of a host may go down while the relay is still opening, and the relay is in another one.
    if (mode === 'relay') others.add(child)
    await until(async () => {
      if (child.exitCode !== null) throw new Error(mode + ' não abriu: ' + lines(mode + '.log').slice(-5).join('\n'))
      await wait(40)
      return fetch('http://127.0.0.1:' + at + '/health').then(answer => answer.ok, () => false)
    }, mode + ' abrir', 60_000)
    return child
  }
  async function end(child: ChildProcess | undefined, signal: NodeJS.Signals) {
    if (!child || child.exitCode !== null || child.signalCode) return
    child.kill(signal)
    await once(child, 'exit')
  }
  /** Processes of this world besides the service. */
  const working = () => readdirSync('/proc').map(Number).filter(pid => pid && pid !== process.pid && pid !== host?.pid && ![...others].some(child => child.pid === pid) && environ(pid).includes('HOME=' + path) && alive(pid))
  async function endAll() {
    for (let left = working(); left.length; left = working()) {
      for (const pid of left) try { process.kill(pid, 'SIGKILL') } catch { /* It ended first. */ }
      await wait(30)
    }
  }

  return {
    path, bin, project, working, lines, open,
    log: () => lines('host.log').filter(line => !/Serviço OTG|PC conectado/.test(line)).join('\n'),
    hold: (name: string) => writeFileSync(join(path, 'segura-' + name), ''), release: (name: string) => rmSync(join(path, 'segura-' + name), { force: true }),
    heard: (): Data[] => lines('ouvido.jsonl').map(line => JSON.parse(line)),
    /** One more service of this world, which its falls do not touch. */
    keep: (child: ChildProcess) => { others.add(child) },
    async start(more: Data = {}) {
      if (!port) {
        port = await freePort()
        writeFileSync(file, JSON.stringify({ id: 'casa', name: 'Casa', bind: '127.0.0.1', port, web: false, usage: false, database: join(path, 'db.sqlite'), autoProjects: false, projects: [{ id: 'app', name: 'app', cwd: project }], ...config, ...more }), { mode: 0o600 })
      }
      host = await open('host', file, port)
    },
    port: () => port,
    stop: (signal: NodeJS.Signals = 'SIGKILL') => end(host, signal),
    /** The machine goes down with everything in it, and what comes back is another start of it. */
    async reboot() {
      await end(host, 'SIGKILL')
      await endAll()
      writeFileSync(boot, randomUUID() + '\n')
    },
    async close() {
      await end(host, 'SIGKILL')
      for (const child of others) await end(child, 'SIGKILL')
      others.clear()
      await endAll()
      rmSync(path, { recursive: true, force: true })
    },
  }
}

/** The three ways in which the service stops in the middle of something. */
export const FALLS = { 'kill -9': w => w.stop(), SIGTERM: w => w.stop('SIGTERM'), 'máquina reiniciada': w => w.reboot() } satisfies Record<string, (w: ReturnType<typeof home>) => Promise<void>>

/** Conversations of one person on that service. */
export function conversations(options: Options = {}) {
  const w = home(options), store = new Store(join(w.path, 'db.sqlite')), token = store.pair(store.issuePairing(), 'Teste')
  store.close()
  async function call(route: string, body?: Data): Promise<Data> {
    const answer = await fetch('http://127.0.0.1:' + w.port() + '/v1/' + route, { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } })
    return { code: answer.status, ...await answer.json() as Data }
  }
  const detail = (id: string) => call('sessions/' + id + '?full=1')
  return {
    ...w, call, detail,
    messages: async (id: string): Promise<string[]> => (await detail(id)).messages.map((row: Data) => row.role + (row.interrupted ? ' (cortada)' : '') + ': ' + row.text),
    situation: (id: string, wanted: string): Promise<Data> => until(async () => { const row = (await detail(id)).session; await wait(40); return row.situation === wanted && row }, wanted, 60_000),
  }
}

/** One card on a real relay and a real host. "board" is the same database seen from the test. */
export async function cards(board: World, databaseUrl: string, options: Options = {}) {
  const w = home(options), bare = join(w.path, 'origin.git'), token = 'credencial-de-teste-' + randomUUID()
  const sh = (cwd: string, ...args: string[]) => execFileSync(git, args, { cwd, env: { HOME: w.path, PATH: '/usr/bin:/bin' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  writeFileSync(join(w.path, 'gh.cjs'), GH(w.path, bare))
  writeFileSync(join(w.bin, 'gh'), '#!/bin/sh\nexec "' + process.execPath + '" "' + w.path + '/gh.cjs" "$@"\n', { mode: 0o755 })
  writeFileSync(join(w.bin, 'git'), '#!/bin/sh\nfor a in "$@"; do case "$a" in fetch|push|ls-remote|clone) exec "' + git + '" -c "url.' + bare + '.insteadOf=https://github.com/dono/app.git" "$@";; esac; done\n' + HALF(w.path, git) + 'exec "' + git + '" "$@"\n', { mode: 0o755 })
  sh(w.path, 'init', '-q', '--bare', bare)
  sh(w.project, 'init', '-q')
  for (const name of ['teste', 'publica', 'reinicia']) writeFileSync(join(w.project, name + '.sh'), 'printf 1 >> "$HOME/' + name + '.vezes"\n[ -e zz.txt ] || echo ' + name + ' >> "$HOME/faltou"\nwhile [ -e "$HOME/segura-' + name + '" ]; do sleep 0.05; done\n')
  // The last one to come out.
  writeFileSync(join(w.project, 'zz.txt'), 'parte do projeto\n')
  sh(w.project, 'add', '-A')
  sh(w.project, 'commit', '-qm', 'inicio')
  sh(w.project, 'remote', 'add', 'origin', 'https://github.com/dono/app.git')
  sh(w.project, 'push', '-q', bare, 'main')
  const relayPort = await freePort(), relayFile = join(w.path, 'relay.json')
  writeFileSync(relayFile, JSON.stringify({ bind: '127.0.0.1', port: relayPort, web: false, hosts: { casa: createHash('sha256').update(token).digest('hex') }, webPassword: { salt: 'a'.repeat(32), hash: 'b'.repeat(64) }, ...options.relay?.config }), { mode: 0o600 })
  const openRelay = async () => { const child = await w.open('relay', relayFile, relayPort, { OTG_STATE_DIR: join(w.path, 'estado'), OTG_KANBAN_DATABASE_URL: databaseUrl, ...options.relay?.env }); w.keep(child); return child }
  let relay = await openRelay()
  return {
    ...w, sh, relayPort,
    /** The relay dies in the middle, and another one opens over the same files. */
    async relayFalls() { relay.kill('SIGKILL'); await once(relay, 'exit'); relay = await openRelay() },
    start: () => w.start({ relay: { url: 'http://127.0.0.1:' + relayPort, token }, kanban: { worktrees: join(w.path, 'cards'), tickMs: 200 } }),
    /** How many times each step began. */
    times: (name: string) => w.lines(name + '.vezes').join('').length,
    github: (): Data => existsSync(join(w.path, 'gh.json')) ? JSON.parse(readFileSync(join(w.path, 'gh.json'), 'utf8')) : { prs: [], merges: 0 },
    async create(): Promise<string> {
      const found = await until(async () => (await board.client('GET', '/projects')).body.projects.find((item: Data) => item.host === 'casa'), 'projeto', 60_000) as Data
      const agent = { agent: 'antigravity', model: null, effort: null }
      await board.client('PATCH', '/projects/' + found.id, { enabled: true, autoStart: true, autoReview: true, autoPublish: true, testCommand: 'sh teste.sh', deployCommand: 'sh publica.sh && sh reinicia.sh', coder: agent, reviewer: agent })
      return (await board.create(found.id)).id
    },
    settled: (id: string): Promise<Data> => until(async () => { const card = await board.card(id); await wait(60); return (card.flag || card.column === 'delivered') && card }, 'o card assentar', 120_000) as Promise<Data>,
    /** Files of the main branch. */
    files: () => sh(bare, 'ls-tree', '-r', '--name-only', 'main').split('\n'),
    /** Commits that reached the main branch, besides the first and the merges. */
    delivered: () => Number(sh(bare, 'rev-list', '--count', '--no-merges', 'main')) - 1,
  }
}
