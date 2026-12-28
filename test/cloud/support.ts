import { randomUUID } from 'node:crypto'
import { ALERT_LIMITS, reaches, type Principal } from '../../shared/contract.ts'
import type { Busy } from '../../shared/work.ts'
import { cloudClock, cloudTiming } from '../../src/cloud/caller.ts'
import { here } from '../../src/cloud/panel.ts'
import { powerClock } from '../../src/cloud/power.ts'
import type { Data, Reply } from '../../src/common.ts'
import type { RelayContext } from '../../src/relay-modules.ts'
import { folder, world, type World } from '../access/world.ts'
import { database, until } from '../kanban/support.ts'
import type { FakeCloud, FakeMachine, FakeProvider, Power } from './fake.ts'
import { KEYS } from './fake.ts'

/** Nothing here waits for the clock: a pause ends at once and only moves this one. */
export function quickClock() {
  const before = { ...cloudClock }, state = { at: 1_000_000, slept: [] as number[] }
  cloudClock.now = () => state.at
  cloudClock.sleep = async ms => { state.slept.push(ms); state.at += ms; await new Promise(done => setImmediate(done)) }
  return { ...state, state, restore: () => { Object.assign(cloudClock, before) } }
}
export function shortTimeout(ms = 400) { const before = { ...cloudTiming }; Object.assign(cloudTiming, { timeoutMs: ms }); return () => { Object.assign(cloudTiming, before) } }

export type CloudWorld = World & { context: RelayContext; owner: string; send(method: string, path: string, body?: Data, token?: string): Promise<Reply> }
/** A relay with accounts in a real Postgres, the modules it has in production, and an administrator who typed the password now. */
export async function cloudWorld(options: Parameters<typeof world>[0] = {}): Promise<CloudWorld> {
  const pg = (await import('pg')).default, url = options.databaseUrl ?? await database(), pool = new pg.Pool({ connectionString: url, max: 4 })
  pool.on('error', () => {})
  let context!: RelayContext
  const a = await world({ ...options, databaseUrl: url, options: { ...options.options, database: pool, modules: [given => { context = given; return {} }, ...options.options?.modules ?? []] } })
  for (const open of a.relay.opening) await open()
  const owner = await a.login()
  await a.elevate(owner)
  return { ...a, context, owner, send: (method, path, body, token = owner) => a.call(method, '/v1/' + path, method === 'GET' || method === 'DELETE' ? undefined : body ?? {}, token), async close() { await a.close(); await pool.end() } }
}
export const principalOf = (a: CloudWorld, token = a.owner, machine = 'casa'): Principal => a.context.principal(token, machine)!
/** Everything the cloud wrote in the database, as text. */
export async function written(url: string): Promise<string> {
  const pg = (await import('pg')).default, client = new pg.Client({ connectionString: url }), parts: string[] = []
  await client.connect()
  try {
    for (const { schemaname, tablename } of (await client.query("select schemaname, tablename from pg_tables where schemaname in ('cloud', 'access', 'power', 'names')")).rows) parts.push(tablename + ' ' + JSON.stringify((await client.query('select * from ' + schemaname + '.' + tablename)).rows))
  } finally { await client.end() }
  return parts.join('\n')
}

/** The machines that are on, and whether each one is calling the relay of now. */
const live = new Set<{ calling: boolean }>()
/** In minutes of the real clock every machine that is on calls many times. Here a pause never ends before they do, however busy this computer is. */
async function everyone() { for (const end = Date.now() + 10_000; [...live].some(({ calling }) => !calling) && Date.now() < end;) await new Promise(done => setTimeout(done, 4)) }

/** The hours of the follow-up pass in this clock, and a pause takes some milliseconds of the real one. */
export function fastPower(stepMs = 15) {
  const before = { ...powerClock }, limits = { ...cloudClock }, state = { passed: 0 }
  powerClock.now = () => Date.now() + state.passed
  // The limit of the provider is by the minute, and the minute is of the same clock.
  cloudClock.now = powerClock.now
  cloudClock.sleep = async ms => { state.passed += ms; await new Promise(done => setImmediate(done)) }
  powerClock.sleep = (ms, early) => { let timer: NodeJS.Timeout | undefined, over = false; return Promise.race([new Promise(done => { timer = setTimeout(async () => { await everyone(); if (over) return; state.passed += ms; done(undefined) }, stepMs) }), early]).finally(() => { over = true; clearTimeout(timer) }) }
  return { state, /** Waits for this much of that clock. */ pass: (ms: number) => { const end = state.passed + ms; return until(() => state.passed >= end, 'o tempo passar') }, restore: () => { Object.assign(powerClock, before); Object.assign(cloudClock, limits) } }
}
/** Where the relay is, for the ones of these tests, which all run in the same machine. */
export function relayIn(bootId: string | undefined = '0d2f7c1e-0000-4222-8333-944455556666', addresses: Record<string, string[]> = {}) {
  const before = { ...here }
  here.bootId = () => bootId
  here.resolve = async name => { if (!addresses[name]) throw new Error('ENOTFOUND'); return addresses[name] }
  return () => { Object.assign(here, before) }
}

/**
 * The OTG of a machine as the relay sees it: it calls, tells what runs and gets quiet. What it answers is of the test, which here is about the
 * relay. The whole cycle, with the real service, is in cycle.test.ts.
 */
export function puppet(a: Pick<World, 'call'>, id: string, { name = id, role = 'dev', old = false }: { name?: string; role?: string; /** Version 0.3.1. */ old?: boolean } = {}) {
  let stop: AbortController | undefined, over = false
  const state = {
    boot: randomUUID() as string, busy: [] as Busy[], cloud: undefined as Data | undefined, quiet: undefined as { id: string; sent: boolean; reason?: string } | undefined, mute: false, admin: false, locked: false, addresses: [] as string[],
    checks: [{ id: 'unit', state: 'ok', what: { text: 'x' } }] as Data[], asked: [] as Data[], /** Paired with a code. */ devices: [] as string[], task: { id: 't-1', state: 'running' } as Data, idleSince: null as number | null, reboots: 0,
  }
  const answer = ({ method, path, body = {}, principal }: Data): Reply | undefined => {
    if (state.mute) return
    const route = method + ' ' + path.replace('/v1/', ''), who = principal as Principal, sees = (item: Busy) => reaches(who, { project: item.project, owner: item.owner }) || who.id === 'otg'
    if (route !== 'GET machine/work') state.asked.push({ route, ...body, who: who?.id })
    if (route === 'GET machine/work') { const busy = state.busy.filter(sees); return { status: 200, body: { at: Date.now(), busy, others: state.busy.length - busy.length, idleSince: null } } }
    if (route === 'POST machine' && body.action === 'prepare-stop') {
      if (state.quiet && state.quiet.id !== body.id) return { status: 409, body: { error: 'Outra parada desta máquina já está sendo preparada.' } }
      const waits = body.reason === 'idle' ? state.busy.some(item => item.holds !== false) : state.busy.some(({ kind }) => kind === 'publishing')
      state.quiet = { id: body.id, sent: Boolean(body.sent || state.quiet?.sent), reason: body.reason }
      return { status: 200, body: waits && !state.quiet.sent ? { ready: false, busy: state.busy } : { ready: true, until: Date.now() + 30_000, busy: state.busy } }
    }
    if (route === 'POST machine' && body.action === 'cancel-stop') { const released = state.quiet?.id === body.id; if (released) state.quiet = undefined; return { status: 200, body: { ready: false, busy: [], released } } }
    if (route === 'GET machine/always') return { status: 200, body: { at: Date.now(), checks: state.checks, boot: null, units: [] } }
    if (route === 'POST ops' && body.action === 'plan') return { status: 200, body: { id: 'pl-' + state.asked.length, op: body.op, params: body.params, machine: id, expiresAt: Date.now() + 300_000, title: { text: 'Reiniciar' }, steps: [], commands: [], confirm: name, effects: { down: [], sessions: [], total: { projects: 0, sessions: 0 }, notes: [] } } }
    if (route === 'POST ops' && body.action === 'run') { state.reboots++; return { status: 202, body: { ...state.task } } }
    if (route.startsWith('GET tasks/')) return { status: 200, body: { task: state.task } }
    return { status: 404, body: { error: 'Rota desconhecida.' } }
  }
  const info = () => ({ id, name, role, os: { id: 'debian', name: 'Debian', arch: 'x64' }, addresses: state.addresses, otg: { version: '0.4.0', protocol: 3 }, limits: ALERT_LIMITS, features: { ops: state.locked ? { ready: false, reason: 'Travado no host.json desta máquina.' } : { ready: true }, admin: { ready: state.admin } } })
  async function run(signal: AbortSignal) {
    const post = (action: string, body: Data) => a.call('POST', '/host/' + id + '/' + action, body, 'pc-' + id, { signal })
    const received: string[] = [], instance = randomUUID(), me = { calling: false }
    live.add(me)
    signal.addEventListener('abort', () => { live.delete(me) })
    while (!signal.aborted) {
      const { status, body } = await post('poll', { name, devices: state.devices, instance, received, ...(old ? {} : { protocol: 3, info: info(), bootId: state.boot, work: { busy: state.busy, idleSince: state.idleSince }, ...(state.cloud ? { cloud: state.cloud } : {}) }) })
      me.calling = status === 200
      if (status !== 200) { await new Promise(done => setTimeout(done, 20)); continue }
      const { job } = body
      if (!job || received.includes(job.id)) continue
      received.push(job.id)
      const result = answer(job.request)
      if (result) void post('result', { id: job.id, result })
    }
  }
  const power = {
    async on() { if (stop || over) return; stop = new AbortController(); void run(stop.signal) },
    /** The next start is another one, and nothing of what ran is there. */
    async off() { stop?.abort(); stop = undefined; state.boot = randomUUID(); state.quiet = undefined; state.busy = [] },
  } satisfies Power
  return { id, name, state, ...power, on_: () => Boolean(stop), work: (...busy: Busy[]) => { state.busy = busy }, /** Silent, and still on. */ cut() { stop?.abort(); stop = undefined },
    /** The test is over. A provider that turns it on late finds nobody: calling for ever, it would keep the process of the tests from ending. */ end() { over = true; stop?.abort(); stop = undefined } }
}
export type Puppet = ReturnType<typeof puppet>

/** "casa" is a machine of the cloud, already linked; "outro" is the one of the panel, unless told otherwise. */
export async function fleet(cloud: FakeCloud, { provider = 'aws-ec2', role = 'dev', relay = true, link = true, machine = {}, options = {}, hosts }: { provider?: FakeProvider; role?: string | null; relay?: boolean; link?: boolean; machine?: Partial<FakeMachine>; options?: Parameters<typeof world>[0]; hosts?: Record<string, string> } = {}) {
  const dir = folder(), given: Parameters<typeof world>[0] = { registry: dir.file('hosts.json'), timing: { poll: 60, job: 3000, online: 5000, grace: 30 }, ...(hosts ? { hosts } : {}), ...options, options: { stateDir: dir.path, ...options.options } }
  let a = await cloudWorld(given), out = false
  // While the relay is out nobody answers, also what was on its way.
  const line: Pick<World, 'call'> = { async call(...args) { const at = a, answer = out ? undefined : await at.call(...args); return answer && at === a && !out ? answer : { status: 502, body: {} } } }
  const casa = puppet(line, 'casa', { name: 'vps-dev' }), outro = puppet(line, 'outro', { name: 'vps-deploy', role: 'deploy' }), others: Puppet[] = []
  const vm = cloud.add({ provider, name: 'dev-1', ips: ['203.0.113.' + (10 + cloud.machines.length)], ...machine, power: { on: () => casa.on(), off: () => casa.off() } })
  const ref = provider === 'hostinger' ? vm.id : provider === 'aws-lightsail' ? vm.region + '/' + vm.name : provider === 'azure' ? 'rg-otg/' + vm.name : provider === 'google' ? 'exemplo-projeto/' + vm.region + '/' + vm.name : vm.region + '/' + vm.id
  const secret = provider === 'hostinger' ? KEYS.hostinger : provider === 'magalu' ? KEYS.magalu : provider === 'azure' ? KEYS.azure : provider === 'google' ? KEYS.google : { ...KEYS.aws, regions: vm.region }
  await casa.on(); await outro.on()
  const see = async (id: string, token = a.owner) => ((await a.send('GET', 'machines', undefined, token)).body.items as Data[]).find(item => item.id === id)
  const all = {
    ...a, dir, casa, outro, vm, ref, see, others,
    account: '',
    /** The relay goes away in the middle, and another one opens over the same database and the same files. */
    async fall() {
      const { url, kept } = a
      out = true
      await a.close()
      a = await cloudWorld({ ...given, databaseUrl: url, kept })
      out = false
      Object.assign(all, { ...a, close: all.close })
      await until(async () => (await see('outro'))?.state === 'online', 'as máquinas chamarem de novo')
    },
    async must(method: string, path: string, body?: Data, token?: string) { const answer = await a.send(method, path, body, token); if (answer.status >= 400) throw new Error(path + ': ' + answer.status + ' ' + JSON.stringify(answer.body)); return answer.body },
    plan: (action = 'stop', id = 'casa', token?: string) => all.must('POST', 'machines/' + id + '/power/plan', { action }, token),
    run: (plan: Data, more: Data = {}, id = 'casa', token?: string) => a.send('POST', 'machines/' + id + '/power/run', { plan: plan.id, when: 'now', ...(plan.confirm ? { confirm: plan.confirm } : {}), ...more }, token),
    start: (id = 'casa', token?: string) => a.send('POST', 'machines/' + id + '/power/start', {}, token),
    power: async (id = 'casa', token?: string) => (await all.must('GET', 'machines/' + id + '/power', undefined, token)) as Data,
    /** Waits for the last action to end, and gives it back. */
    ended: (id = 'casa') => until(async () => { const { power, actions } = await all.power(id); return (!power.flow || ['refused', 'late'].includes(power.flow.step)) && actions[0] && actions[0].state !== 'running' && actions[0] }, 'a ação terminar', 40_000) as Promise<Data>,
    flow: (step: string, id = 'casa') => until(async () => { const { power } = await all.power(id); return power.flow?.step === step && power }, 'a etapa ' + step, 30_000) as Promise<Data>,
    async close() { for (const one of [casa, outro, ...others]) one.end(); await a.close(); dir.remove() },
  }
  try {
    await until(async () => (await see('casa'))?.state === 'online' && (await see('outro'))?.state === 'online', 'as máquinas chamarem')
    if (relay) await all.must('POST', 'machines/outro/cloud', { action: 'relay', here: true, confirm: 'vps-deploy' })
    if (link) {
      all.account = (await all.must('POST', 'cloud/accounts', { provider, name: 'Conta de teste', secret })).account.id
      await all.must('POST', 'machines/casa/cloud', { action: 'link', account: all.account, ref, uid: vm.id, ...(role ? { role, confirm: 'vps-dev' } : {}) })
    }
  } catch (error) { await all.close(); throw error }
  return all
}
export type Fleet = Awaited<ReturnType<typeof fleet>>
