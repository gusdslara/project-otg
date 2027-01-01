import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import { ALERT_LIMITS, PROTOCOL, type Helper, type LiveEvent, type MachineInfo, type Principal } from '../../shared/contract.ts'
import { HttpError, type Data } from '../../src/common.ts'
import { createMachine } from '../../src/machine/index.ts'
import { createSystem, type System } from '../../src/machine/system.ts'
import { createDispatch, type HelperService, type HostContext } from '../../src/modules.ts'
import { Store } from '../../src/store.ts'
import { person } from '../people.ts'

export const START = Date.parse('2026-12-26T04:00:00Z')
export const IDS = { web: 'a'.repeat(64), db: 'b'.repeat(64), api: 'c'.repeat(64), caddy: 'd'.repeat(64) }
/** In the variables of a container and in the configuration of Caddy: none of them may appear in any answer. */
export const HIDDEN = ['valor-da-variavel-0001', 'chave-que-nao-pode-sair', 'token-dns-que-nao-pode-sair', 'rotulo-que-nao-sai', 'abcdefgh12345678']
export const sample = (name: string, folder = '/srv') => readFileSync(join(import.meta.dirname, 'samples', name), 'utf8').replaceAll('{{raiz}}', folder)

type Options = { docker?: boolean; caddy?: boolean; systemd?: boolean; proc?: boolean; helper?: Helper; ops?: boolean; config?: Data; own?: Partial<System>; env?: Record<string, string> }

export const breathe = async (check: () => unknown) => { for (const end = performance.now() + 8000; performance.now() < end; await new Promise(done => setImmediate(done))) if (check()) return; throw new Error('Tempo de espera do teste excedido.') }
export const settled = async () => { for (const end = performance.now() + 60; performance.now() < end;) await new Promise(done => setImmediate(done)) }
/** The timers are pretend, so the module only takes a turn when the test says so. */
export function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  return { turn(ms = 5000) { t.mock.timers.tick(ms) } }
}

/** A whole machine out of the recorded samples: its files, its Docker, its Caddy, its systemd and a clock that only moves by hand. */
export async function world({ docker = true, caddy = true, systemd = true, proc = true, helper, ops = true, config = {}, own = {}, env = {} }: Options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'otg-m-')), work = join(root, 'projetos')
  const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text) }
  for (const name of ['loja/fila', 'blog/dist', 'site', 'otg', 'www']) mkdirSync(join(work, name), { recursive: true })
  const state = { now: START, stats: 0, disk: { used: 50, total: 100 }, load: '0.50 0.40 0.30 1/500 1', logs: '', requests: [] as string[], asked: [] as string[], answer: undefined as undefined | ((verb: string) => Promise<string | undefined>), ran: [] as string[][], containers: JSON.parse(sample('containers.json', work)) as Data[] }

  function process(pid: number, parent: number, name: string, { args = [name], folder, cgroup = '/', cpu = 100, pages = [1000, 200] }: { args?: string[]; folder?: string; cgroup?: string; cpu?: number; pages?: number[] } = {}) {
    put('proc/' + pid + '/stat', `${pid} (${name}) S ${parent} 1 1 0 -1 4194560 1 0 0 0 ${cpu} 0 0 0 20 0 1 0 ${pid} 1000 100 0`)
    put('proc/' + pid + '/statm', `5000 ${pages[0]} ${pages[1]} 1 0 1 0`)
    put('proc/' + pid + '/cmdline', args.join('\0') + '\0')
    put('proc/' + pid + '/cgroup', '0::' + cgroup + '\n')
    if (folder) { rmSync(join(root, 'proc', String(pid), 'cwd'), { force: true }); symlinkSync(folder, join(root, 'proc', String(pid), 'cwd')) }
  }
  const user = '/user.slice/user-1000.slice/user@1000.service', host = user + '/app.slice/otg-host.service'
  if (proc) {
    put('proc/stat', sample('stat-1.txt')); put('proc/meminfo', sample('meminfo.txt')); put('proc/net/dev', sample('netdev-1.txt')); put('proc/self/mountinfo', sample('mountinfo.txt')); put('proc/loadavg', state.load)
    put('proc/self/cgroup', '0::' + host + '\n'); put('sys/class/net/ens3/x', ''); symlinkSync('/', join(root, 'sys/class/net/ens3/device'))
    process(1, 0, 'systemd', { cgroup: '/init.scope' })
    process(900, 1, 'caddy', { cgroup: '/system.slice/caddy.service' })
    process(910, 1, 'java', { args: ['java', '-jar', '/x/fila.jar'], folder: work + '/loja/fila', cgroup: '/system.slice/fila.service' })
    process(1000, 1, 'node-MainThread', { args: ['node', 'src/main.ts'], folder: work + '/otg', cgroup: host })
    process(1100, 1000, 'claude', { folder: work + '/loja', cgroup: host })
    process(1101, 1100, 'bash', { folder: work + '/loja', cgroup: host })
    process(1200, 1101, 'node-MainThread', { args: ['node', work + '/site/node_modules/.bin/vite', '--token', 'abcdefgh12345678'], folder: work + '/site', cgroup: host })
    process(1300, 1, 'postgres', { args: ['/usr/lib/postgresql/18/bin/postgres'], folder: '/var/lib/postgresql', cgroup: user + '/tmux-spawn-1.scope' })
    process(2000, 1, 'node', { cgroup: '/system.slice/docker-' + IDS.web + '.scope' })
    for (const [cgroup, ram] of [['/system.slice/caddy.service', 60e6], ['/system.slice/fila.service', 220e6]] as const) { put('sys/fs/cgroup' + cgroup + '/memory.current', String(ram)); put('sys/fs/cgroup' + cgroup + '/memory.stat', 'anon 1\ninactive_file 20000000\n'); put('sys/fs/cgroup' + cgroup + '/cpu.stat', 'usage_usec 5000000\nuser_usec 1\n') }
  }

  const servers: Server[] = []
  async function serve(name: string, answer: (request: IncomingMessage, reply: ServerResponse) => void) {
    const server = createServer(answer), path = join(root, name)
    await new Promise<void>(done => server.listen(path, done))
    servers.push(server)
    return path
  }
  const frame = (text: string, stream = 1) => { const body = Buffer.from(text), head = Buffer.alloc(8); head[0] = stream; head.writeUInt32BE(body.length, 4); return Buffer.concat([head, body]) }
  if (docker) await serve('docker.sock', (request, reply) => {
    const url = new URL(request.url!, 'http://x'), [, kind, id, what] = url.pathname.split('/')
    state.requests.push(request.method + ' ' + request.url)
    const say = (body: unknown, status = 200) => { reply.writeHead(status, { 'Content-Type': 'application/json' }); reply.end(JSON.stringify(body)) }
    if (url.pathname === '/containers/json') return say(state.containers)
    if (url.pathname === '/system/df') return say(JSON.parse(sample('df.json')))
    if (kind === 'events') { reply.writeHead(200); reply.flushHeaders(); return }
    if (what === 'stats') { const rows = JSON.parse(sample('stats.json'))[id]; return rows ? say(rows[Math.min(state.stats, 1)]) : say({}, 404) }
    if (what === 'json') return say({ Id: id, State: { OOMKilled: id === IDS.api }, Config: { Env: ['DATABASE_URL=' + HIDDEN[0]] } })
    if (what === 'logs') { reply.writeHead(200, { 'Content-Type': 'application/vnd.docker.multiplexed-stream' }); return reply.end(frame(state.logs)) }
    // Caddy inside a container answers only from inside.
    if (what === 'exec') return say({ Id: 'e1' }, 201)
    if (kind === 'exec') { reply.writeHead(200, { 'Content-Type': 'application/vnd.docker.multiplexed-stream' }); return reply.end(frame(sample('caddy.json', '/srv'))) }
    say({}, 404)
  })
  if (caddy) await serve('caddy.sock', (_request, reply) => { reply.setHeader('Content-Type', 'application/json'); reply.end(sample('caddy.json', work)) })

  const real = createSystem({ env: globalThis.process.env })
  const sys = createSystem({
    root, platform: 'linux', home: join(root, 'casa'), now: () => state.now, env: { DOCKER_HOST: 'unix://' + join(root, 'docker.sock'), PATH: '', ...env },
    disk: async mount => mount === '/' ? state.disk : mount === '/dev/shm' ? { used: 0, total: 100 } : { used: 10, total: 100 },
    has: program => (systemd && ['systemctl', 'journalctl'].includes(program)) || ['du', 'apt-get'].includes(program),
    async run(file, args, limits) {
      state.ran.push([file, ...args])
      if (file === 'du') return real.run(file, args, limits)
      const out = file === 'systemctl' && systemd ? sample(args.includes('--user') ? 'systemctl-user.txt' : 'systemctl-system.txt', work) : file === 'ss' && proc ? sample('ss.txt') : file === 'journalctl' && systemd ? sample('journal.txt') : file === 'apt-get' ? sample('apt.txt') : undefined
      return { code: out === undefined ? null : 0, out: out ?? '', err: '' }
    },
    os: { cores: () => 2, load: () => proc ? [0.5, 0.4, 0.3] : [0, 0, 0], memory: () => proc ? { free: 1, total: 2 } : { free: 0, total: 0 }, times: () => ({ idle: 0, total: 0 }), uid: () => 1000, user: () => 'dev',
      interfaces: () => ({ lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }], ens3: [{ address: '10.0.0.5', family: 'IPv4', internal: false }, { address: '203.0.113.10', family: 'IPv4', internal: false }], docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }] }) as unknown as ReturnType<System['os']['interfaces']> },
    ...own,
  })
  put('etc/os-release', 'NAME="Ubuntu"\nID=ubuntu\nVERSION_ID="24.04"\n')

  const store = new Store(join(root, 'db.sqlite')), told: Data[] = [], lives: LiveEvent[] = [], flags = { watched: true, helper }
  const service: HelperService = { level: async () => flags.helper ?? 'none', async read(verb, args = []) { if (!flags.helper || flags.helper === 'none') throw new Error('Sem leitura.'); state.asked.push(verb); const said = await state.answer?.(verb); return said ?? (verb === 'logs' ? args[0].startsWith('docker:') ? state.logs : sample('journal.txt') : sample('ajudante-' + verb + '.txt', work)) } }
  const projects = ['loja', 'blog', 'site', 'otg'].map(id => ({ id, name: 'Projeto ' + id, path: join(work, id) }))
  const context: HostContext = {
    config: { caddyAdmin: 'unix/' + join(root, 'caddy.sock'), ...config }, stateDir: root, db: store.db,
    machine: () => ({ id: 'casa', name: 'Casa', role: 'dev', user: 'dev', os: { id: 'linux', name: 'Linux', arch: 'x64' }, otg: { version: '0', protocol: PROTOCOL }, limits: ALERT_LIMITS, features: module.features!(), ...module.info!() }) as MachineInfo,
    projects: () => projects, addProject: () => { throw new Error('Fora deste teste.') }, removeProject() {}, locks: () => ({ ops, terminal: true, desktop: true, devices: true }), relayChannels: () => undefined, folder: () => work,
    publish: (type, data, scope) => { told.push({ type, ...data, ...(scope ? { scope } : {}) }) }, live: event => { lives.push(event) }, watched: () => flags.watched, sessions: () => [], activity: () => ({ talks: [], servers: [], tunnels: [] }), save() {},
    services: { ...(helper ? { helper: service } : {}) },
  }
  const module = createMachine(context, sys), dispatch = createDispatch([module], { locks: context.locks, released: () => false })
  /** As the host does: what the person did wrong comes back as an answer. */
  async function ask(method: 'GET' | 'POST', path: string, data: Data = {}, who: Principal = person('admin')) {
    try { const { status = 200, body } = await dispatch({ method, path: '/v1/' + path, token: 't', principal: who, at: Date.now(), ...(method === 'GET' ? { query: data as Record<string, string> } : { body: data }) } as Parameters<typeof dispatch>[0], who) as Data; return { status, body: body as Data } }
    catch (error) { if (error instanceof HttpError) return { status: error.status, body: { error: error.message, ...error.data as Data } }; throw error }
  }
  return {
    root, work, state, flags, told, lives, context, module, store, put, process, sys, projects,
    get: (path: string, query: Data = {}, who?: Principal) => ask('GET', path, query, who), post: (body: Data, who?: Principal) => ask('POST', 'machine', body, who),
    /** Another reading, some seconds later, with the second sample of each counter. */
    second() { state.now += 10_000; state.stats = 1; if (proc) { put('proc/stat', sample('stat-2.txt')); put('proc/net/dev', sample('netdev-2.txt')) } },
    async close() { await module.close!(); real.close(); store.close(); for (const server of servers) { server.closeAllConnections(); await new Promise(done => server.close(done)) } rmSync(root, { recursive: true, force: true }) },
  }
}
