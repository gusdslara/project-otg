import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { places } from '../../src/cloud/places.ts'
import type { Data } from '../../src/common.ts'

// A cloud that speaks as each provider, with the samples of the research, and that behind each machine can have a real one: turning on opens a
// real service in a process of its own, with another boot_id, and turning off ends it. Nothing here knows an address outside 127.0.0.1.

/** The names of the provider that is spoken. P19 adds its own with `provide`. */
export type FakeProvider = 'hostinger' | 'magalu' | 'aws-ec2' | 'aws-lightsail' | (string & {})
type Settled = 'running' | 'stopped' | /** Off from the inside, as Azure has it. */ 'stopped-billed' | 'suspended' | 'terminated' | 'error'
/** What is behind a machine. off ends everything that runs in it. */
export interface Power { on(): Promise<unknown>; off(): Promise<unknown> }
export interface FakeMachine {
  provider: FakeProvider; id: string; name: string; region: string; ips: string[]; privateIp: string
  state: Settled; moving?: { to: Settled; shown: 'starting' | 'stopping' | 'restarting'; reads: number; done: boolean; failed?: true }
  tags: Record<string, string>
  /** false: it comes back with another address. */
  fixedIp: boolean
  disk: 'ebs' | 'instance-store'
  console: string[]; copies: { id: string; name: string; at: number }[]; actions: { id: number; name: string; state: string; at: number }[]
  power?: Power
}
export interface FakeRequest { key: string; provider: FakeProvider; method: string; path: string; query: Record<string, string>; headers: IncomingHttpHeaders; body: any; ok: boolean }
export interface FakeAnswer { status?: number; body?: unknown; headers?: Record<string, string> }
/** hang: the connection stays open without an answer. after: what was asked is done, and only the answer is lost. */
type Fault = FakeAnswer & { match: RegExp; times: number; hang?: true; after?: true }

export const sample = (name: string): any => { const text = readFileSync(new URL('./amostras/' + name, import.meta.url), 'utf8'); return name.endsWith('.json') ? JSON.parse(text) : text }
/** Invented here. Every test that looks for a leaked secret looks for these. */
export const KEYS = {
  hostinger: { token: 'chave-de-teste-da-hostinger-0000000000-4F2A' }, magalu: { key: 'chave-de-teste-da-magalu-00000000000-9C1D' },
  aws: { accessKeyId: 'AKIAEXEMPLO000TESTE1', secretAccessKey: 'segredo-de-teste-da-amazon-000000000000000' },
  azure: { tenant: '00001111-aaaa-4222-bbbb-3333cccc4444', client: '00002222-aaaa-4222-bbbb-3333cccc4444', secret: 'segredo-de-teste-da-azure~000000000-7E3B', subscription: '00000000-0000-4000-8000-000000000000', groups: 'rg-otg' },
  // A pair made now, for whoever reads the repository to find no private key in it. The address of the file is a trap: nothing may go there.
  google: { scope: 'act', file: JSON.stringify({ type: 'service_account', project_id: 'exemplo-projeto', private_key_id: '0123456789abcdef0123456789abcdef01235a6b', private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }), client_email: 'otg@exemplo-projeto.iam.gserviceaccount.com', token_uri: 'https://outro-lugar.exemplo.com/token' }) },
} as const
/** The lines of the private key one by one: written as JSON, or broken by a terminal, it is still the same key. */
export const secretsOf = () => [...[KEYS.hostinger, KEYS.magalu, KEYS.aws].flatMap(item => Object.values(item)), KEYS.azure.secret, ...(JSON.parse(KEYS.google.file).private_key as string).split('\n').filter(line => line.length > 20 && !line.startsWith('-----'))]
/** Where each provider answers, all of them in the false cloud. */
const placesIn = (url: string) => ({
  hostinger: url + '/hostinger', magalu: url + '/magalu', metadata: url + '/metadata', googleMetadata: url + '/metadata-google',
  azure: url + '/azure', azureLogin: url + '/azure-login', google: url + '/google', googleToken: url + '/google-token/token', googleMetrics: url + '/google-metrics',
})

const xml = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
let made = 0
const defaults: Record<string, () => Partial<FakeMachine>> = {
  hostinger: () => ({ id: String(1_000_000 + ++made), region: 'Campinas' }), magalu: () => ({ id: randomUUID(), region: 'br-se1' }),
  'aws-ec2': () => ({ id: 'i-' + (++made).toString(16).padStart(17, '0'), region: 'sa-east-1' }), 'aws-lightsail': () => ({ id: randomUUID(), region: 'us-east-1' }),
  azure: () => ({ id: randomUUID(), region: 'brazilsouth' }), google: () => ({ id: '74145827102319' + String(84_000 + ++made), region: 'southamerica-east1-b' }),
}

export async function fakeCloud(given: (Partial<FakeMachine> & { provider: FakeProvider })[] = []) {
  const machines: FakeMachine[] = [], requests: FakeRequest[] = [], faults: Fault[] = [], hanging = new Set<ServerResponse>(), working = new Set<Promise<void>>()
  const settings = {
    /** Readings that still show the way before the end, when nothing real is behind. */
    reads: 1,
    /** Actions of the provider the key may not do, such as "StartInstances". */
    denied: new Set<string>(),
    /** While true, nothing that began ends. */
    held: false,
    /** Readings that still show the state before the action, as the ones of Amazon may. */
    stale: 0,
    regions: { 'aws-ec2': ['sa-east-1', 'us-east-1'], 'aws-lightsail': ['us-east-1', 'us-west-2'] } as Record<string, string[]>,
    pageSize: 50, account: '123456789012',
  }
  /** What each bill says, as the provider writes it. Without rows, a day of the first machine. */
  const billed = {
    pageSize: 1000, /** From this row on nothing else comes. */ stops: Infinity,
    magalu: undefined as Data[] | undefined, /** The tag, the service and the value. */ aws: [['vps-dev', 'Amazon Elastic Compute Cloud - Compute', '11.4803300457'], ['', 'Tax', '2.1337464807']] as [string, string, string][],
    lightsail: { usageCost: 3.4567, currency: 'USD' },
  }
  const zones = new Map<string, Data[]>([['exemplo.com', sample('hostinger-zona.json')]])
  const others = new Map<string, (request: FakeRequest) => FakeAnswer | undefined>()

  const add = (item: Partial<FakeMachine> & { provider: FakeProvider }): FakeMachine => {
    const machine: FakeMachine = { id: String(++made), name: 'vps-dev', region: 'r1', ips: ['203.0.113.' + (9 + ++made % 240)], privateIp: '192.0.2.10', state: 'running', tags: { otg: 'sim' }, fixedIp: true, disk: 'ebs', console: ['[    0.000000] Linux version 6.8.0', '[\x1b[0;32m  OK  \x1b[0m] Started otg-host.service.'], copies: [], actions: [], ...defaults[item.provider]?.(), ...item }
    machines.push(machine)
    return machine
  }
  for (const item of given) add(item)

  /** Settles what already ended, at a reading, as the ones who ask see it. */
  function look(machine: FakeMachine): FakeMachine {
    const { moving } = machine
    if (!moving || settings.held || !moving.done) return machine
    if (moving.reads > 0) { moving.reads--; return machine }
    if (moving.to === 'running' && moving.shown === 'starting' && !machine.fixedIp) machine.ips = ['203.0.113.' + (100 + ++made % 150)]
    machine.state = moving.to
    machine.moving = undefined
    const last = machine.actions[0]
    if (last?.state === 'started') last.state = 'success'
    return machine
  }
  function act(machine: FakeMachine, action: 'start' | 'stop' | 'restart') {
    const to = action === 'stop' ? 'stopped' as const : 'running' as const
    const moving: FakeMachine['moving'] = { to, shown: action === 'start' ? 'starting' : action === 'stop' ? 'stopping' : 'restarting', reads: settings.reads, done: !machine.power }
    machine.moving = moving
    machine.actions.unshift({ id: 8_000_000 + ++made, name: action, state: 'started', at: Date.now() })
    if (!machine.power) return machine.actions[0]
    const work = (async () => { if (action !== 'start') await machine.power!.off(); if (action !== 'stop') await machine.power!.on(); moving.done = true })()
      .catch(error => { console.error('A máquina falsa não obedeceu:', error); moving.done = true })
    working.add(work); void work.finally(() => working.delete(work))
    return machine.actions[0]
  }
  const of = (provider: string, region?: string) => machines.filter(item => item.provider === provider && (region === undefined || item.region === region))
  /** What a reading shows now: the settled state, or the way. */
  const shown = (machine: FakeMachine) => { const { state, moving } = look(machine); return moving ? moving.shown : state }

  // ---------- Hostinger ----------

  const actionOf = ({ id, name, state, at }: FakeMachine['actions'][number]) => ({ ...sample('hostinger-acao.json'), id, name, state, created_at: new Date(at).toISOString(), updated_at: new Date(at).toISOString() })
  function hostingerRow(machine: FakeMachine): Data {
    const state = shown(machine), lock = machine.moving ? 'locked' : 'unlocked'
    return { ...sample('hostinger-maquinas.json')[0], id: Number(machine.id), hostname: machine.name, state: state === 'restarting' ? 'stopping' : state, actions_lock: lock, data_center_id: 29,
      ipv4: machine.ips.map((address, index) => ({ id: index + 1, address, ptr: null })), ipv6: null }
  }
  const missing = { status: 404, body: { message: 'Not found', correlation_id: randomUUID() } }
  function hostinger({ method, path, body, query, headers }: FakeRequest): FakeAnswer | undefined {
    if (headers.authorization !== 'Bearer ' + KEYS.hostinger.token) return { status: 401, body: sample('hostinger-erro-credencial.json') }
    const parts = path.split('/').slice(2)
    if (path === '/api/vps/v1/virtual-machines' && method === 'GET') return { body: of('hostinger').map(hostingerRow) }
    if (path === '/api/vps/v1/data-centers') return { body: [{ id: 29, name: 'campinas', city: 'Campinas', location: 'br', continent: 'South America' }] }
    if (path === '/api/billing/v1/subscriptions') return { body: sample('hostinger-assinaturas.json') }
    if (parts[0] === 'vps' && parts[2] === 'virtual-machines') {
      const machine = of('hostinger').find(item => item.id === parts[3]), what = parts.slice(4).join('/')
      if (!machine) return missing
      if (method === 'GET' && !what) return { body: hostingerRow(machine) }
      if (method === 'POST' && ['start', 'stop', 'restart'].includes(what)) {
        if (machine.moving) return { status: 422, body: { message: 'Another action is in progress.', correlation_id: randomUUID() } }
        const already = machine.state === (what === 'stop' ? 'stopped' : 'running') && what !== 'restart'
        return { body: { ...actionOf(already ? { id: ++made, name: what, state: 'success', at: Date.now() } : act(machine, what as 'start')), ...(already ? {} : { state: 'sent' }) } }
      }
      if (method === 'GET' && what === 'ongoing-action') return { body: machine.moving ? { data: actionOf(machine.actions[0]), actions_lock: 'locked' } : sample('hostinger-livre.json') }
      if (method === 'GET' && what === 'actions') return { body: { data: machine.actions.map(actionOf), meta: { current_page: Number(query.page ?? 1), per_page: 15, total: machine.actions.length } } }
      if (method === 'GET' && parts[4] === 'actions') { look(machine); const found = machine.actions.find(item => String(item.id) === parts[5]); return found ? { body: actionOf(found) } : missing }
      if (method === 'GET' && what === 'metrics') return { body: sample('hostinger-medidas.json') }
      if (what === 'snapshot' && method === 'GET') { const [copy] = machine.copies; return copy ? { body: { id: 325, restore_time: 1800, created_at: new Date(copy.at).toISOString(), expires_at: new Date(copy.at + 86_400_000).toISOString() } } : missing }
      if (what === 'snapshot' && method === 'POST') { machine.copies = [{ id: '325', name: '', at: Date.now() }]; return { body: actionOf({ id: ++made, name: 'snapshot_create', state: 'sent', at: Date.now() }) } }
      return missing
    }
    return dns(method, parts, body)
  }
  /** As the documentation says: one ttl for all the values of a name and type, 404 for what is not there, 409 beside a value that is off. */
  function dns(method: string, parts: string[], body: any): FakeAnswer | undefined {
    if (parts[0] === 'domains') return { body: [...zones.keys()].map(domain => ({ domain, status: 'active', type: 'domain' })) }
    if (parts[0] !== 'dns') return undefined
    const [, , kind, domain, what] = parts, zone = zones.get(domain), done = { body: { message: 'Request accepted' } }, refused = (message: string): FakeAnswer => ({ status: 422, body: { message, errors: { name: [message] }, correlation_id: randomUUID() } })
    if (!zone) return missing
    if (kind === 'propagation') return { body: { domain, propagated: true } }
    if (kind === 'snapshots') return { body: [] }
    const row = (item: Data) => zone.find(found => found.name === item.name && found.type === item.type)
    if (method === 'GET') return { body: zone }
    if (method === 'POST' && what === 'validate') return settings.denied.has('*') && JSON.stringify(body).includes('"*') ? refused('The name is invalid.') : { body: { message: 'Request is valid' } }
    if (method === 'POST' && what === 'records') {
      if (settings.denied.has('*') && String(body.name).includes('*')) return refused('The name is invalid.')
      const found = row(body), value = { content: body.content, is_disabled: false }
      if (found?.records.some((item: Data) => item.is_disabled)) return { status: 409, body: { message: 'The set has a disabled record.', correlation_id: randomUUID() } }
      if (!found) zone.push({ name: body.name, type: body.type, ttl: body.ttl ?? 14_400, records: [value] })
      else if (!found.records.some((item: Data) => item.content === body.content)) { found.records.push(value); found.ttl = body.ttl ?? found.ttl }
      return done
    }
    if (method === 'PATCH') {
      const found = row(body), value = found?.records.find((item: Data) => item.content === body.content)
      if (!value) return missing
      value.content = body.new_content; found!.ttl = body.ttl ?? found!.ttl
      return done
    }
    if (method === 'DELETE') {
      for (const filter of body.filters) {
        const found = row(filter)
        if (!found) return missing
        // The trap of the real one: without the value, everything goes.
        found.records = filter.content === undefined ? [] : found.records.filter((item: Data) => item.content !== filter.content)
        if (!found.records.length) zone.splice(zone.indexOf(found), 1)
      }
      return done
    }
  }

  // ---------- Magalu ----------

  function magaluRow(machine: FakeMachine, whole: boolean): Data {
    const base = sample('magalu-maquinas.json').instances[0], { state, moving } = look(machine)
    // Right after the request to restart, the real one may still say that everything is done.
    const status = !moving ? 'completed' : moving.failed ? 'starting_error' : moving.shown === 'restarting' ? moving.reads === settings.reads - 1 && settings.reads > 1 ? 'completed' : 'rebooting' : moving.shown
    return { ...base, id: machine.id, name: machine.name, state, status, user_data: 'IyEvYmluL3NoCmVjaG8gc2VncmVkbw==', availability_zone: machine.region + '-a',
      network: whole ? { ...base.network, interfaces: [{ ...base.network.interfaces[0], associated_public_ipv4: machine.ips[0], ip_addresses: { private_ipv4: machine.privateIp } }] } : { vpc: { id: base.network.vpc.id } } }
  }
  function magalu({ method, path, body, query, headers }: FakeRequest): FakeAnswer | undefined {
    if (headers['x-api-key'] !== KEYS.magalu.key) return { status: 401, body: sample('magalu-erro-credencial.json') }
    if (path === '/consumption/usage') {
      const [base] = sample('magalu-consumo.json').results, all = billed.magalu ?? of('magalu').slice(0, 1).map(item => ({ ResourceId: item.id })), offset = Number(query.offset), page = all.slice(offset, offset + Math.min(Number(query.limit), billed.pageSize))
      if (offset >= billed.stops) return { status: 503, body: 'indisponível' }
      return { body: { ...sample('magalu-consumo.json'), start_date: query.start_date, end_date: query.end_date, results: page.map(row => ({ ...base, ...row })), meta: { page: { limit: 1000, offset, count: page.length, total: all.length } } } }
    }
    if (path === '/sku/v0/skus') return { body: sample('magalu-precos.json') }
    if (path.endsWith('/compute/v1/machine-types')) return { body: { ...sample('magalu-tipos.json'), meta: { page: { total: 1 } } } }
    const [, region, area, version, kind, id, what] = path.split('/'), whole = String(query.expand).includes('network')
    if (area !== 'compute' || version !== 'v1') return undefined
    if (kind === 'instances' && !id) {
      const limit = Number(query._limit ?? 50), offset = Number(query._offset ?? 0), all = of('magalu', region), page = all.slice(offset, offset + Math.min(limit, settings.pageSize))
      return { body: { instances: page.map(item => magaluRow(item, whole)), meta: { page: { limit, offset, count: page.length, total: all.length } } } }
    }
    if (kind === 'snapshots') {
      if (method === 'GET') return { body: { snapshots: of('magalu', region).flatMap(item => item.copies.map(copy => ({ ...sample('magalu-copias.json').snapshots[0], id: copy.id, name: copy.name, created_at: new Date(copy.at).toISOString(), instance: { id: item.id } }))), meta: { page: { limit: 50, offset: 0, count: 1, total: 1 } } } }
      const machine = of('magalu', region).find(item => item.id === body.instance.id), copy = { id: randomUUID(), name: body.name, at: Date.now() }
      machine?.copies.push(copy)
      return { status: 202, body: { id: copy.id } }
    }
    const machine = of('magalu', region).find(item => item.id === id)
    if (!machine) return { status: 404, body: { slug: 'not_found', message: 'Instance not found', details: {} } }
    if (method === 'GET' && !what) return { body: magaluRow(machine, whole) }
    if (method === 'GET' && what === 'init-logs') return machine.state === 'running' ? { body: { logs: machine.console } } : { status: 409, body: { slug: 'invalid_state', message: 'Instance is not running', details: {} } }
    if (method === 'POST' && ['start', 'stop', 'reboot'].includes(what)) {
      if (settings.denied.has(what)) return { status: 403, body: { slug: 'forbidden', message: 'Missing permission', details: {} } }
      if (machine.moving || (what === 'start' ? machine.state === 'running' : machine.state !== 'running')) return { status: 409, body: { slug: 'invalid_state', message: 'Invalid state', details: {} } }
      act(machine, what === 'reboot' ? 'restart' : what as 'start')
      return { status: 204 }
    }
  }

  // ---------- Amazon ----------

  const signed = ({ headers }: FakeRequest, service: string, region: string) => {
    const found = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/\d{8}\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=[0-9a-f]{64}$/.exec(String(headers.authorization))
    return Boolean(found && found[1] === KEYS.aws.accessKeyId && found[2] === region && found[3] === service && found[4].split(';').includes('content-type'))
  }
  const ec2Error = (code: string, message: string, status = 400): FakeAnswer => ({ status, body: '<?xml version="1.0" encoding="UTF-8"?>\n<Response><Errors><Error><Code>' + code + '</Code><Message>' + xml(message) + '</Message></Error></Errors><RequestID>' + randomUUID() + '</RequestID></Response>' })
  const CODES: Record<string, [string, number]> = { starting: ['pending', 0], running: ['running', 16], restarting: ['running', 16], stopping: ['stopping', 64], stopped: ['stopped', 80], terminated: ['terminated', 48], suspended: ['hibernating', 90], error: ['error', 99] }
  /** What Amazon shows right after an action may still be the state before it. */
  const old = new Map<string, { state: string; left: number }>()
  const nameOf = (machine: FakeMachine) => { const before = old.get(machine.id); if (before && before.left-- > 0) return before.state; return shown(machine) }
  function ec2Item(machine: FakeMachine): string {
    const [name, code] = CODES[nameOf(machine)], ip = name === 'running' ? machine.ips[0] : undefined
    return '<item><reservationId>r-1234567890abcdef0</reservationId><ownerId>' + settings.account + '</ownerId><groupSet/><instancesSet><item><instanceId>' + machine.id + '</instanceId><instanceState><code>' + code + '</code><name>' + name + '</name></instanceState><reason/>'
      + '<instanceType>t3.small</instanceType><launchTime>2026-12-20T16:46:19.000Z</launchTime><placement><availabilityZone>' + machine.region + 'a</availabilityZone><tenancy>default</tenancy></placement><privateIpAddress>' + machine.privateIp + '</privateIpAddress>'
      + (ip ? '<ipAddress>' + ip + '</ipAddress>' : '') + '<rootDeviceType>' + machine.disk + '</rootDeviceType><tagSet>' + Object.entries({ Name: machine.name, ...machine.tags }).map(([key, value]) => '<item><key>' + xml(key) + '</key><value>' + xml(value) + '</value></item>').join('') + '</tagSet>'
      + (ip ? '<networkInterfaceSet><item><association><publicIp>' + ip + '</publicIp><ipOwnerId>' + (machine.fixedIp ? settings.account : 'amazon') + '</ipOwnerId></association></item></networkInterfaceSet>' : '') + '</item></instancesSet></item>'
  }
  const ec2Answer = (name: string, content: string): FakeAnswer => ({ body: '<?xml version="1.0" encoding="UTF-8"?>\n<' + name + 'Response xmlns="http://ec2.amazonaws.com/doc/2016-11-15/"><requestId>' + randomUUID() + '</requestId>' + content + '</' + name + 'Response>' })
  function ec2(request: FakeRequest, region: string): FakeAnswer | undefined {
    if (!signed(request, 'ec2', region)) return { status: 401, body: sample('ec2-erro-credencial.xml') }
    const form = request.body as Record<string, string>, action = form.Action
    if (settings.denied.has(action)) return ec2Error('UnauthorizedOperation', 'You are not authorized to perform this operation. User: arn:aws:iam::' + settings.account + ':user/otg', 403)
    if (action === 'DescribeRegions') return ec2Answer(action, '<regionInfo>' + settings.regions['aws-ec2'].map(name => '<item><regionName>' + name + '</regionName><regionEndpoint>ec2.' + name + '.amazonaws.com</regionEndpoint></item>').join('') + '</regionInfo>')
    const all = of('aws-ec2', region)
    if (action === 'DescribeInstances' && !form['InstanceId.1']) {
      const from = Number(form.NextToken ?? 0), size = Math.min(Number(form.MaxResults ?? 1000), settings.pageSize), page = all.slice(from, from + size)
      return ec2Answer(action, page.length ? '<reservationSet>' + page.map(ec2Item).join('') + '</reservationSet>' + (from + size < all.length ? '<nextToken>' + (from + size) + '</nextToken>' : '') : '<reservationSet/>')
    }
    const machine = all.find(item => item.id === form['InstanceId.1'] || item.id === form.InstanceId)
    if (!machine) return ec2Error('InvalidInstanceID.NotFound', "The instance ID '" + (form['InstanceId.1'] ?? form.InstanceId) + "' does not exist")
    if (action === 'DescribeInstances') return ec2Answer(action, '<reservationSet>' + ec2Item(machine) + '</reservationSet>')
    if (action === 'GetConsoleOutput') return ec2Answer(action, '<instanceId>' + machine.id + '</instanceId><timestamp>2026-12-26T01:12:41.000Z</timestamp><output>' + Buffer.from(machine.console.join('\n') + '\n').toString('base64') + '</output>')
    const verb = ({ StartInstances: 'start', StopInstances: 'stop', RebootInstances: 'restart' } as const)[action]
    if (!verb) return ec2Error('InvalidAction', 'The action ' + action + ' is not valid for this web service.')
    if (form.DryRun === 'true') return ec2Error('DryRunOperation', 'Request would have succeeded, but DryRun flag is set.', 412)
    const before = shown(machine)
    if (before === 'stopping' || before === 'starting' || (verb === 'restart' && before !== 'running')) return ec2Error('IncorrectInstanceState', 'The instance is not in a state from which it can do this.')
    if (settings.stale) old.set(machine.id, { state: before, left: settings.stale })
    if (before !== (verb === 'stop' ? 'stopped' : 'running') || verb === 'restart') act(machine, verb)
    if (verb === 'restart') return ec2Answer(action, '<return>true</return>')
    const [name, code] = CODES[verb === 'stop' ? 'stopping' : 'starting'], [last, lastCode] = CODES[before]
    return ec2Answer(action, '<instancesSet><item><instanceId>' + machine.id + '</instanceId><currentState><code>' + code + '</code><name>' + name + '</name></currentState><previousState><code>' + lastCode + '</code><name>' + last + '</name></previousState></item></instancesSet>')
  }
  const awsError = (type: string, message: string): FakeAnswer => ({ status: 400, body: { __type: type, message } })
  function lightsailRow(machine: FakeMachine): Data {
    const base = sample('lightsail-instancias.json').instances[0], [name, code] = CODES[nameOf(machine)], { publicIpAddress: _ip, ...rest } = base
    return { ...rest, name: machine.name, arn: 'arn:aws:lightsail:' + machine.region + ':' + settings.account + ':Instance/' + machine.id, isStaticIp: machine.fixedIp, location: { availabilityZone: machine.region + 'a', regionName: machine.region }, privateIpAddress: machine.privateIp,
      ...(name === 'running' ? { publicIpAddress: machine.ips[0] } : {}), state: { code, name }, supportCode: '1234567890/i-0' + machine.id.replaceAll('-', '').slice(0, 16), tags: Object.entries(machine.tags).map(([key, value]) => ({ key, value })) }
  }
  function lightsail(request: FakeRequest, region: string, action: string): FakeAnswer | undefined {
    if (!signed(request, 'lightsail', region)) return { status: 400, body: sample('lightsail-erro-credencial.json') }
    if (settings.denied.has(action)) return awsError('AccessDeniedException', 'User: arn:aws:iam::' + settings.account + ':user/otg is not authorized to perform: lightsail:' + action)
    const all = of('aws-lightsail', region), { body } = request
    if (action === 'GetRegions') return { body: { regions: settings.regions['aws-lightsail'].map(name => ({ name, displayName: name })) } }
    if (action === 'GetBundles') return { body: { bundles: [{ bundleId: 'nano_3_0', price: 5, isActive: true }, { bundleId: 'micro_3_0', price: 7, isActive: false }] } }
    if (action === 'GetInstances') { const from = Number(body.pageToken ?? 0), next = from + settings.pageSize; return { body: { instances: all.slice(from, next).map(lightsailRow), ...(next < all.length ? { nextPageToken: String(next) } : {}) } } }
    const name = body.instanceName ?? body.resourceName, machine = all.find(item => item.name === name)
    if (!machine) return awsError('NotFoundException', 'The Instance does not exist: ' + name)
    if (action === 'GetInstance') return { body: { instance: lightsailRow(machine) } }
    if (action === 'GetCostEstimate') return { body: { resourcesBudgetEstimate: [{ resourceName: name, resourceType: 'Instance', startTime: body.startTime, endTime: body.endTime, costEstimates: [{ usageType: 'USE1-BundleUsage:1GB', resultsByTime: [{ ...billed.lightsail, unit: 'Hrs', pricingUnit: 'Hrs', timePeriod: { start: body.startTime, end: body.endTime } }] }] }] } }
    if (action === 'GetOperationsForResource') return { body: { operations: machine.actions.map(item => ({ ...sample('lightsail-stop.json').operations[0], id: String(item.id), operationType: ({ start: 'StartInstance', stop: 'StopInstance', restart: 'RebootInstance' } as Data)[item.name], status: item.state === 'started' ? 'Started' : 'Succeeded', createdAt: item.at / 1000 })) } }
    if (action === 'GetInstanceMetricData') return { body: { metricName: body.metricName, metricData: [{ average: 4.5, timestamp: Date.now() / 1000 - 300, unit: 'Percent' }] } }
    const verb = ({ StartInstance: 'start', StopInstance: 'stop', RebootInstance: 'restart' } as const)[action]
    if (!verb) return awsError('InvalidInputException', 'Unknown operation')
    const before = shown(machine)
    if (before === 'stopping' || before === 'starting' || (verb === 'restart' && before !== 'running')) return awsError('OperationFailureException', 'The instance is not in a state that allows this.')
    if (settings.stale) old.set(machine.id, { state: before, left: settings.stale })
    if (before !== (verb === 'stop' ? 'stopped' : 'running') || verb === 'restart') act(machine, verb)
    return { body: { operations: [{ ...sample('lightsail-stop.json').operations[0], id: String(machine.actions[0]?.id ?? ++made), resourceName: machine.name, operationType: action }] } }
  }
  function aws(request: FakeRequest): FakeAnswer | undefined {
    const [, , service, region] = request.path.split('/'), target = String(request.headers['x-amz-target'] ?? '').split('.')[1]
    if (service === 'sts') return signed(request, 'sts', region) ? { body: { GetCallerIdentityResponse: { GetCallerIdentityResult: { Account: settings.account, Arn: 'arn:aws:iam::' + settings.account + ':user/otg', UserId: 'AIDAEXEMPLO' } } } } : awsError('InvalidClientTokenId', 'The security token included in the request is invalid.')
    if (service === 'ce') {
      if (!signed(request, 'ce', region) || region !== 'us-east-1') return awsError('UnrecognizedClientException', 'The security token included in the request is invalid.')
      if (settings.denied.has(target)) return awsError('AccessDeniedException', 'User: arn:aws:iam::' + settings.account + ':user/otg is not authorized to perform: ce:' + target)
      const from = Number(request.body.NextPageToken ?? 0), next = from + billed.pageSize, [key] = request.body.GroupBy.map((item: Data) => item.Key)
      return { body: { GroupDefinitions: request.body.GroupBy, ...(next < billed.aws.length ? { NextPageToken: String(next) } : {}), ResultsByTime: [{ Estimated: true, TimePeriod: request.body.TimePeriod, Total: {}, Groups: billed.aws.slice(from, next).map(([tag, name, Amount]) => ({ Keys: [key + '$' + tag, name], Metrics: { UnblendedCost: { Amount, Unit: 'USD' } } })) }] } }
    }
    if (service === 'ec2') return ec2(request, region)
    if (service === 'lightsail') return lightsail(request, region, target)
    if (service === 'monitoring') return signed(request, 'monitoring', region) ? { body: sample('cloudwatch-resposta.json') } : awsError('com.amazon.coral.service#UnrecognizedClientException', 'The security token included in the request is invalid.')
  }

  // ---------- the server ----------

  /** How the list of what was asked calls each thing: "ec2 StopInstances", "lightsail GetInstances", or the method and the path. */
  function keyOf(method: string, path: string, headers: IncomingHttpHeaders, body: any): [FakeProvider, string] {
    const [, first, service] = path.split('/')
    if (first !== 'aws') return [first, method + ' ' + path.slice(first.length + 1)]
    const action = String(headers['x-amz-target'] ?? '').split('.')[1] ?? body?.Action ?? '?'
    return [service === 'lightsail' ? 'aws-lightsail' : 'aws-ec2', service + ' ' + action + (body?.DryRun === 'true' ? ' (ensaio)' : '')]
  }
  const server = createServer((req, res) => void (async () => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    const text = Buffer.concat(parts).toString(), url = new URL(req.url!, 'http://falsa'), type = String(req.headers['content-type'] ?? '')
    const body = !text ? undefined : type.includes('json') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text)), [provider, key] = keyOf(req.method!, url.pathname, req.headers, body)
    const request: FakeRequest = { key, provider, method: req.method!, path: provider.startsWith('aws') ? url.pathname : url.pathname.slice(provider.length + 1), query: Object.fromEntries(url.searchParams), headers: req.headers, body, ok: false }
    requests.push(request)
    const fault = faults.find(item => item.times > 0 && item.match.test(key))
    const real = () => provider === 'hostinger' ? hostinger(request) : provider === 'magalu' ? magalu(request) : provider.startsWith('aws') ? aws(request) : others.get(provider)?.(request)
    let answer: FakeAnswer
    if (fault) {
      fault.times--
      if (fault.after) real()
      if (fault.hang) { hanging.add(res); return }
      answer = fault
    } else answer = real() ?? { status: 404, body: { message: 'Rota que a nuvem falsa não conhece: ' + key } }
    request.ok = (answer.status ?? 200) < 400
    const content = answer.body === undefined ? '' : typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body)
    res.writeHead(answer.status ?? 200, { 'content-type': typeof answer.body === 'string' ? 'text/xml' : 'application/json', ...answer.headers }).end(content)
  })().catch(error => { console.error('A nuvem falsa falhou:', error); res.destroy() })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port, real = { ...places }

  return {
    url, machines, requests, settings, billed, zones, add, act, look,
    /** The addresses of this process go to the false cloud. The function it gives back puts the real ones in place again. */
    use() {
      Object.assign(places, placesIn(url), { aws: (service: string, region: string) => url + '/aws/' + service + '/' + region + '/', azureBlobs: new RegExp('^' + url + '/azure-blob/') })
      return () => { Object.assign(places, real) }
    },
    /** The same for a service that opens in a process of its own: a file for `node --import`. */
    preload(file: string) {
      writeFileSync(file, 'import { places } from ' + JSON.stringify(new URL('../../src/cloud/places.ts', import.meta.url).href) + '\nconst url = ' + JSON.stringify(url)
        + '\nObject.assign(places, ' + JSON.stringify(placesIn(url)) + ", { aws: (service, region) => url + '/aws/' + service + '/' + region + '/', azureBlobs: new RegExp('^' + url + '/azure-blob/') })\n")
      return file
    },
    /** One more provider, or the metadata service. The path of the request begins with its name. */
    provide(name: string, answer: (request: FakeRequest) => FakeAnswer | undefined) { others.set(name, answer) },
    fail(match: RegExp, answer: FakeAnswer & { hang?: true; after?: true } = { status: 503, body: 'indisponível' }, times = Infinity) { const fault = { ...answer, match, times }; faults.unshift(fault); return () => { fault.times = 0 } },
    /** How many requests of a kind arrived. */
    sent: (match: RegExp) => requests.filter(item => match.test(item.key)).length,
    /** Waits for what is turning on or off behind. */
    async calm() { while (working.size) await Promise.all(working) },
    async close() {
      Object.assign(places, real)
      for (const res of hanging) res.destroy()
      server.closeAllConnections()
      await new Promise(done => server.close(done))
      while (working.size) await Promise.all(working)
    },
  }
}
export type FakeCloud = Awaited<ReturnType<typeof fakeCloud>>

/** A machine of test/continuity/world.ts behind one of the cloud: SIGTERM, some time, and then everything in it dies and the next start is another one. */
export function behind(world: { stop(signal?: NodeJS.Signals): Promise<unknown>; start(): Promise<unknown>; reboot(): Promise<unknown> }, graceMs = 10_000): Power {
  return {
    on: () => world.start(),
    async off() {
      let late: NodeJS.Timeout | undefined
      await Promise.race([world.stop('SIGTERM'), new Promise(done => { late = setTimeout(done, graceMs) })]).finally(() => clearTimeout(late))
      await world.reboot()
    },
  }
}
