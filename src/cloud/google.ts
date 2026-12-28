import { createPrivateKey, createSign } from 'node:crypto'
import type { CloudAbility, CloudInstance, CloudState } from '../../shared/cloud.ts'
import type { PowerAction } from '../../shared/power.ts'
import { HttpError, type Data } from '../common.ts'
import { createLimiter, createSender, parsed, type CallKind, type Limiter } from './caller.ts'
import { CloudFailure, type CloudDriver } from './driver.ts'
import { places } from './places.ts'

const PROJECT = '(?:[a-z0-9.-]{1,60}:)?[a-z][a-z0-9-]{4,28}[a-z0-9]', ZONE = '[a-z]{2,20}(?:-[a-z0-9]{1,20}){1,3}', NAME = '[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?', ID = '[0-9a-f-]{36}'
/** The file Google gives, from which only four things are kept. Where it says the signature should be sent is one of the things that are not. */
function keyFile(text: string): Record<string, string> | undefined {
  let file: Data
  try { file = JSON.parse(text) } catch { return undefined }
  const { type, project_id: project, client_email: email, private_key: privateKey, private_key_id: keyId } = file ?? {}
  if (type !== 'service_account' || ![project, email, privateKey, keyId].every(value => typeof value === 'string') || !new RegExp('^' + PROJECT + '$').test(project) || !/^[a-z0-9.@-]{6,200}$/.test(email) || !/^[0-9a-f]{16,64}$/.test(keyId)) return undefined
  try { if (createPrivateKey(privateKey).asymmetricKeyType !== 'rsa') return undefined } catch { return undefined }
  return { project, email, keyId, privateKey }
}
export const GOOGLE_FIELDS = {
  file: { test: /^\{[^]{100,20000}\}$/, read: keyFile, tail: 'keyId' },
  /** What the key asks for each time it enters. With "view", not even a mistake of ours turns anything off. */
  scope: { test: /^(?:view|act)$/ },
}
export const googleLimiter = () => createLimiter(120)

const BASE = '/compute/v1/projects/(' + PROJECT + ')', ONE = BASE + '/zones/' + ZONE + '/instances/' + NAME, SERIES = ['instance/cpu/utilization', 'instance/network/received_bytes_count', 'instance/network/sent_bytes_count']
const list: ['compute' | 'metrics', string, string, CallKind, string?][] = [
  ['compute', 'GET', BASE + '/aggregated/instances', 'read', 'returnPartialSuccess=true&maxResults=500(?:&pageToken=[A-Za-z0-9%._~+/=-]{1,4000})?'], ['compute', 'GET', ONE, 'read'],
  // Suspending goes on being charged, and deleting is not something this program can say. Discarding a local disk neither.
  ['compute', 'POST', ONE + '/(?:start|stop|reset)', 'act', 'requestId=' + ID],
  ['compute', 'POST', ONE + '/testIamPermissions', 'read'], ['compute', 'GET', ONE + '/serialPort', 'read', 'port=1'], ['compute', 'GET', BASE + '/zones/' + ZONE + '/operations/[a-z0-9-]{1,120}', 'read'],
  ['metrics', 'GET', '/v3/projects/(' + PROJECT + ')/timeSeries', 'read', 'filter=[A-Za-z0-9%._-]{1,400}&interval\\.startTime=[0-9ATZ:.%-]{1,40}&interval\\.endTime=[0-9ATZ:.%-]{1,40}&view=FULL'],
]
const RULES = list.map(([place, method, path, kind, query]) => ({ place, method, path: new RegExp('^' + path + '$'), kind, query: query === undefined ? undefined : new RegExp('^' + query + '$') }))
/** Refuses before anything leaves: another project, and any verb that is not here. */
export function googleRule(method: string, path: string, project: string) {
  const [clean, query, more] = path.split('?')
  const rule = RULES.find(item => item.method === method && more === undefined && (query === undefined ? item.query === undefined : item.query?.test(query)) && item.path.exec(clean)?.[1] === project)
  if (!rule) throw new HttpError(422, 'O OTG não faz este pedido ao Google.')
  return rule
}

const STATES: Record<string, CloudState> = {
  PENDING: 'starting', PROVISIONING: 'starting', STAGING: 'starting', RUNNING: 'running', PENDING_STOP: 'stopping', STOPPING: 'stopping', DEPROVISIONING: 'stopping', SUSPENDING: 'stopping',
  // The word is the one Amazon uses for a machine that was deleted. Here it is only off.
  TERMINATED: 'stopped', STOPPED: 'stopped', SUSPENDED: 'suspended', REPAIRING: 'repairing',
}
const VERBS: Record<PowerAction, string> = { start: 'start', stop: 'stop', restart: 'reset' }, SCOPE = 'https://www.googleapis.com/auth/', MINUTE = 60_000
const FULL = /RESOURCE_POOL_EXHAUSTED|STOCKOUT/i
const last = (url: unknown) => String(url ?? '').split('/').at(-1)!

export function createGoogle(open: () => Record<string, string>, limiter: Limiter = googleLimiter()): CloudDriver {
  /** Only here, for less than an hour, and never written down. */
  let kept: { text: string; until: number } | undefined, asking: Promise<string> | undefined
  const secrets = () => [...Object.values(open()).filter(word => word.length >= 16), ...(kept ? [kept.text] : [])]
  const enter = createSender({ limiter, secrets, told({ status, text }) {
    let body: Data = {}
    try { body = JSON.parse(text) } catch { /* The status says it. */ }
    const said = typeof body.error_description === 'string' ? body.error_description : undefined
    return { ...(status === 400 || status === 401 ? { problem: /\biat\b|\bexp\b|short-lived/.test(said ?? '') ? 'clock' as const : 'credential' as const } : {}), said, tag: typeof body.error === 'string' ? body.error : undefined }
  } })
  const send = createSender({ limiter, secrets, told({ status, text }) {
    let error: Data = {}
    try { error = JSON.parse(text).error ?? {} } catch { /* The status says it. */ }
    const reason = String(error.errors?.[0]?.reason ?? ''), said = typeof error.message === 'string' ? error.message : undefined
    // Too many calls come as 403 as well, and there they have nothing to do with a permission.
    const problem = /rateLimitExceeded/i.test(reason) || error.status === 'RESOURCE_EXHAUSTED' ? 'too-many' as const : FULL.test(reason + ' ' + said) ? 'no-capacity' as const : (status === 400 || status === 409) && /notReady|InUse/i.test(reason) ? 'busy' as const : undefined
    return { ...(problem ? { problem } : {}), said, tag: reason || (typeof error.status === 'string' ? error.status : undefined) }
  } })
  function token(): Promise<string> {
    if (kept && kept.until > Date.now()) return Promise.resolve(kept.text)
    return asking ??= (async () => {
      const { email, keyId, privateKey, scope } = open(), now = Math.floor(Date.now() / 1000), part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
      const wanted = [scope === 'act' ? 'compute' : 'compute.readonly', 'monitoring.read'].map(name => SCOPE + name).join(' ')
      const head = part({ alg: 'RS256', typ: 'JWT', kid: keyId }) + '.' + part({ iss: email, scope: wanted, aud: places.googleToken, iat: now, exp: now + 3600 }), assertion = head + '.' + createSign('RSA-SHA256').update(head).sign(privateKey, 'base64url')
      const { text } = await enter('read', () => new Request(places.googleToken, { method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) }))
      const { access_token, expires_in } = parsed(text)
      if (typeof access_token !== 'string' || !access_token) throw new CloudFailure('credential')
      kept = { text: access_token, until: Date.now() + Number(expires_in || 0) * 1000 - 5 * MINUTE }
      return access_token
    })().finally(() => { asking = undefined })
  }
  async function call(method: 'GET' | 'POST', path: string, body?: Data): Promise<any> {
    const { kind, place } = googleRule(method, path, open().project)
    if (kind === 'act' && open().scope !== 'act') throw new CloudFailure('denied')
    let used = ''
    const once = async () => { const bearer = used = await token(); return send(kind, () => new Request((place === 'metrics' ? places.googleMetrics : places.google) + path, { method, headers: { Authorization: 'Bearer ' + bearer, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })) }
    try { return parsed((await once()).text) } catch (error) {
      if (!(error instanceof CloudFailure && error.problem === 'credential' && used)) throw error
      // It may be only the pass that ended before its time. An action is not sent again even so.
      if (kept?.text === used) kept = undefined
      if (kind !== 'read') throw error
      return parsed((await once()).text)
    }
  }

  const at = (ref: string) => {
    const [, project, zone, name] = new RegExp('^(' + PROJECT + ')/(' + ZONE + ')/(' + NAME + ')$').exec(ref) ?? []
    if (!name || project !== open().project) throw new CloudFailure('not-found')
    return { project, zone, name, path: '/compute/v1/projects/' + project + '/zones/' + zone + '/instances/' + name }
  }
  /** Only the fields below leave here. What the row brings besides them, such as the metadata, may have a key in it. */
  function instance(row: Data, project: string): CloudInstance {
    const state = Object.hasOwn(STATES, String(row.status)) ? STATES[row.status] : 'unknown', zone = last(row.zone), faces = (row.networkInterfaces ?? []) as Data[], text = (values: unknown[]) => [...new Set(values.filter((value): value is string => typeof value === 'string' && value !== ''))]
    const grouped = ((row.metadata?.items ?? []) as Data[]).some(item => item.key === 'created-by' && String(item.value).includes('/instanceGroupManagers/'))
    return {
      // Google never says whether the address is a fixed one: that takes a permission of its own.
      provider: 'google', ref: project + '/' + zone + '/' + row.name, uid: String(row.id), name: String(row.name), region: zone.split('-').slice(0, -1).join('-') || null, zone, ...(row.machineType ? { size: last(row.machineType) } : {}),
      state, busy: state === 'starting' || state === 'stopping' || state === 'repairing', publicIps: text(faces.flatMap(face => (face.accessConfigs ?? []) as Data[]).map(item => item.natIP)), privateIps: text(faces.map(face => face.networkIP)),
      guards: [...(grouped ? ['group' as const] : []), ...(((row.disks ?? []) as Data[]).some(disk => disk.type === 'SCRATCH') ? ['local-disk' as const] : [])],
    }
  }
  const get = async (ref: string) => { const { path, project } = at(ref); return instance(await call('GET', path), project) }
  async function everyone(): Promise<{ items: CloudInstance[]; failed: { where: string; reason: string }[] }> {
    const { project } = open(), items: CloudInstance[] = [], failed = new Map<string, string>()
    let next = ''
    for (let page = 0; page < 40; page++) {
      const answer = await call('GET', '/compute/v1/projects/' + project + '/aggregated/instances?returnPartialSuccess=true&maxResults=500' + (next ? '&pageToken=' + encodeURIComponent(next) : ''))
      for (const { instances = [] } of Object.values((answer.items ?? {}) as Record<string, Data>)) items.push(...(instances as Data[]).map(row => instance(row, project)))
      for (const zone of (answer.unreachables ?? []) as string[]) failed.set(last(zone), 'O provedor não respondeu.')
      next = typeof answer.nextPageToken === 'string' ? answer.nextPageToken : ''
      if (!next) break
    }
    return { items, failed: [...failed].map(([where, reason]) => ({ where, reason })) }
  }

  return {
    abilities: { billsWhenStopped: 'partly', restartStartsStopped: false, restart: 'forced', console: 'live-only', metrics: true, snapshots: 'none', rehearses: true },
    async check(ref) {
      const { scope, project } = open(), acts = scope === 'act' ? 'unknown' as const : false
      const can: Record<CloudAbility, boolean | 'unknown'> = { view: true, start: acts, stop: acts, restart: acts, console: 'unknown', cost: false }
      if (!ref) {
        try { await everyone() } catch (error) { if (!(error instanceof CloudFailure && error.problem === 'denied')) throw error; can.view = false }
        return { account: project, can }
      }
      await get(ref)
      const names = { start: 'compute.instances.start', stop: 'compute.instances.stop', restart: 'compute.instances.reset', console: 'compute.instances.getSerialPortOutput' } as const
      // Google says which of these the key has in this machine, without doing any of them.
      const answer = await call('POST', at(ref).path + '/testIamPermissions', { permissions: Object.values(names) }).catch(error => { if (error instanceof CloudFailure && ['denied', 'wrong-state', 'not-found'].includes(error.problem)) return undefined; throw error })
      if (answer) for (const [what, name] of Object.entries(names) as [keyof typeof names, string][]) if (can[what] !== false) can[what] = Array.isArray(answer.permissions) && answer.permissions.includes(name)
      return { account: '', can }
    },
    list: everyone,
    get,
    async act(ref, action, id) {
      const { path } = at(ref), { state, busy, guards } = await get(ref)
      if (action !== 'restart' && state === (action === 'stop' ? 'stopped' : 'running')) return { already: true }
      if (busy) throw new CloudFailure('busy')
      // Google only stops one with a local disk when told to throw away what is in it.
      if (action === 'stop' && guards.length) throw new CloudFailure('protected')
      if (action === 'start' ? state !== 'stopped' : state !== 'running') throw new CloudFailure('wrong-state')
      const { name } = await call('POST', path + '/' + VERBS[action] + '?requestId=' + id)
      return typeof name === 'string' && /^[a-z0-9-]{1,120}$/.test(name) ? { follow: name } : {}
    },
    async followed(ref, follow) {
      const { project, zone } = at(ref), { status, error } = await call('GET', '/compute/v1/projects/' + project + '/zones/' + zone + '/operations/' + follow), errors = (error?.errors ?? []) as Data[]
      return status !== 'DONE' ? 'running' : !errors.length ? 'ok' : errors.some(item => FULL.test(String(item.code))) ? 'no-capacity' : 'failed'
    },
    async console(ref) {
      if ((await get(ref)).state !== 'running') return { missing: 'O Google só entrega o console com a máquina ligada.' }
      const { contents } = await call('GET', at(ref).path + '/serialPort?port=1')
      return typeof contents === 'string' && contents.trim() ? { text: contents, at: Date.now() } : { missing: 'O console desta máquina está vazio no Google.' }
    },
    async metrics(ref) {
      const { uid } = await get(ref), { project } = open(), end = Date.now(), iso = (time: number) => encodeURIComponent(new Date(time).toISOString().slice(0, 19) + 'Z')
      const [cpu, down, up] = await Promise.all(SERIES.map(async name => {
        const { timeSeries = [] } = await call('GET', '/v3/projects/' + project + '/timeSeries?filter=' + encodeURIComponent('metric.type="compute.googleapis.com/' + name + '" AND resource.labels.instance_id="' + uid + '"') + '&interval.startTime=' + iso(end - 15 * MINUTE) + '&interval.endTime=' + iso(end) + '&view=FULL')
        // The newest comes first, but nothing here counts on that.
        return ((timeSeries as Data[])[0]?.points as Data[] | undefined ?? []).map(({ interval, value }) => ({ at: Date.parse(interval?.endTime), seconds: (Date.parse(interval?.endTime) - Date.parse(interval?.startTime)) / 1000, value: Number(value?.doubleValue ?? value?.int64Value ?? NaN) })).filter(point => Number.isFinite(point.value) && point.at).sort((a, b) => a.at - b.at).at(-1)
      }))
      const rate = (point: typeof down) => point && point.value / (point.seconds || 60), when = cpu?.at ?? down?.at
      return when ? { at: when, ...(cpu ? { cpu: { value: cpu.value * 100, at: cpu.at } } : {}), ...(down && up ? { net: { value: { down: rate(down)!, up: rate(up)! }, at: down.at } } : {}) } : {}
    },
  }
}
