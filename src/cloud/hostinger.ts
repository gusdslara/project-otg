import type { CloudEvent, CloudInstance, CloudMetrics, CloudState } from '../../shared/cloud.ts'
import { ratio } from '../../shared/finance.ts'
import { HttpError, type Data } from '../common.ts'
import { createLimiter, createSender, parsed, type CallKind, type Limiter } from './caller.ts'
import { CloudFailure, type CloudDriver } from './driver.ts'
import { places } from './places.ts'
import type { HostingerRequest } from './service.ts'

/**
 * The key of Hostinger has no scope: it buys, reinstalls and deletes. So only what is in this list leaves the relay, whoever asks.
 * The limit of the provider is 90 a minute, of the person and of everything they use: we stay in 30, and the names never take all of it.
 */
export const hostingerLimiter = () => createLimiter(30, { dns: 20 })

const VPS = '/api/vps/v1/virtual-machines', ONE = VPS + '/\\d{1,12}', LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', DOMAIN = LABEL + '(?:\\.' + LABEL + ')+'
const list: [HostingerRequest['method'], string, CallKind, 'vps' | 'dns', RegExp?][] = [
  ['GET', VPS, 'read', 'vps'], ['GET', ONE, 'read', 'vps'], ['POST', ONE + '/(?:start|stop|restart)', 'act', 'vps'],
  ['GET', ONE + '/ongoing-action', 'read', 'vps'], ['GET', ONE + '/actions', 'read', 'vps', /^page=\d{1,4}$/], ['GET', ONE + '/actions/\\d{1,15}', 'read', 'vps'],
  ['GET', '/api/vps/v2/virtual-machines/\\d{1,12}/metrics', 'read', 'vps', /^period=(?:daily|weekly|monthly|6months)$/],
  // Making a copy takes the place of the one before. Deleting and restoring are not here.
  ['GET', ONE + '/snapshot', 'read', 'vps'], ['POST', ONE + '/snapshot', 'act', 'vps'],
  ['GET', '/api/vps/v1/data-centers', 'read', 'vps'], ['GET', '/api/billing/v1/subscriptions', 'read', 'vps'],
  ['GET', '/api/domains/v1/portfolio', 'read', 'dns'], ['GET', '/api/dns/v1/zones/' + DOMAIN, 'read', 'dns'], ['GET', '/api/dns/v1/snapshots/' + DOMAIN, 'read', 'dns'],
  ['GET', '/api/dns/v1/propagation/' + DOMAIN + '/[A-Z]{1,8}', 'read', 'dns', /^[a-z_]+=[A-Za-z0-9._*@%:-]*(?:&[a-z_]+=[A-Za-z0-9._*@%:-]*)*$/],
  // It checks without writing.
  ['POST', '/api/dns/v1/zones/' + DOMAIN + '/validate', 'read', 'dns'],
  ['POST', '/api/dns/v1/zones/' + DOMAIN + '/records', 'act', 'dns'], ['PATCH', '/api/dns/v1/zones/' + DOMAIN + '/records', 'act', 'dns'], ['DELETE', '/api/dns/v1/zones/' + DOMAIN, 'act', 'dns'],
]
const RULES = list.map(([method, path, kind, use, query]) => ({ method, path: new RegExp('^' + path + '$'), kind, use, query }))

/** Refuses before anything leaves: what buys, recreates, deletes or changes a password is not something this program can say. */
export function hostingerRule({ method, path, body }: Pick<HostingerRequest, 'method' | 'path' | 'body'>) {
  const [clean, query, more] = String(path).split('?')
  const rule = RULES.find(item => item.method === method && item.path.test(clean) && more === undefined && (query === undefined || item.query?.test(query)))
  const filters = method === 'DELETE' ? (body as Data | undefined)?.filters : undefined
  // Without the value, Hostinger deletes everything that has that name and type.
  const whole = method !== 'DELETE' || (Array.isArray(filters) && filters.length > 0 && filters.every(item => [item?.name, item?.type, item?.content].every(value => typeof value === 'string' && value)))
  if (!rule || !whole) throw new HttpError(422, 'O OTG não faz este pedido à Hostinger.')
  return rule
}

const STATES: Record<string, CloudState> = {
  running: 'running', starting: 'starting', stopping: 'stopping', stopped: 'stopped', suspended: 'suspended', error: 'error', creating: 'starting', initial: 'starting',
  suspending: 'repairing', unsuspending: 'repairing', recreating: 'repairing', restoring: 'repairing', recovery: 'repairing', stopping_recovery: 'repairing', destroying: 'deleted', destroyed: 'deleted',
}
/** In months. What is not here has no monthly value: it is not guessed. */
const MONTHS: Record<string, number> = { month: 1, year: 12 }
const DONE: Record<string, CloudEvent['result']> = { success: 'ok', error: 'failed', cancelled: 'failed', created: 'running', sent: 'running', delayed: 'running', started: 'running' }
const time = (value: unknown) => Date.parse(String(value)) || 0

/** One key of Hostinger. `open` opens the vault, at each call. */
export function createHostinger(open: () => Record<string, string>, limiter: Limiter = hostingerLimiter()) {
  const send = createSender({ limiter, secrets: () => Object.values(open()), told({ text }) {
    let body: Data = {}
    try { body = JSON.parse(text) } catch { /* The status says it. */ }
    return { said: [body.message, ...Object.values(body.errors ?? {}).flat(), body.correlation_id && '(' + body.correlation_id + ')'].filter(item => typeof item === 'string').join(' ') || undefined }
  } })

  async function call({ method, path, body }: Omit<HostingerRequest, 'account'>): Promise<any> {
    const rule = hostingerRule({ method, path, body })
    const { text } = await send(rule.kind, () => new Request(places.hostinger + path, { method, headers: { Authorization: 'Bearer ' + open().token, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), rule.use)
    return parsed(text)
  }

  let centers: Promise<Map<number, string>> | undefined
  /** The name of the place. Without it the machine is shown all the same. */
  const regions = () => centers ??= call({ method: 'GET', path: '/api/vps/v1/data-centers' }).then(items => new Map<number, string>((Array.isArray(items) ? items : []).map((item: Data) => [item.id, String(item.city || item.name || '')])), () => { centers = undefined; return new Map() })

  async function instance(row: Data): Promise<CloudInstance> {
    const id = String(row.id), state = STATES[row.state] ?? 'unknown', addresses = [...(row.ipv4 ?? []), ...(row.ipv6 ?? [])].map((item: Data) => String(item.address))
    return { provider: 'hostinger', ref: id, uid: id, name: String(row.hostname || id), region: (await regions()).get(row.data_center_id) || null, ...(row.plan ? { size: String(row.plan) } : {}),
      state, busy: row.actions_lock === 'locked' || ['starting', 'stopping', 'repairing'].includes(state), publicIps: addresses, privateIps: [], guards: [] }
  }
  const of = (ref: string) => VPS + '/' + ref
  const get = async (ref: string) => instance(await call({ method: 'GET', path: of(ref) }))

  const driver: CloudDriver = {
    abilities: { billsWhenStopped: 'all', restartStartsStopped: true, restart: 'clean', console: 'none', metrics: true, snapshots: 'single' },
    async check(ref) {
      if (ref) await get(ref); else await call({ method: 'GET', path: VPS })
      // The key may do everything its owner may, and there is no way to give it less.
      return { account: '', can: { view: true, start: true, stop: true, restart: true, console: false, cost: true } }
    },
    async list() {
      const rows = await call({ method: 'GET', path: VPS })
      if (!Array.isArray(rows)) throw new CloudFailure('unreachable', 'A lista de máquinas veio num formato que o OTG não conhece.')
      return { items: await Promise.all(rows.map(instance)), failed: [] }
    },
    get,
    async act(ref, action) {
      const { state, busy } = await get(ref)
      if (action !== 'restart' && state === (action === 'stop' ? 'stopped' : 'running')) return { already: true }
      // This one turns on what was off.
      if (action === 'restart' && state !== 'running') throw new CloudFailure('wrong-state')
      if (busy) throw new CloudFailure('busy')
      const { id } = await call({ method: 'POST', path: of(ref) + '/' + action })
      return id === undefined ? {} : { follow: String(id) }
    },
    async followed(ref, follow) {
      const result = DONE[(await call({ method: 'GET', path: of(ref) + '/actions/' + follow })).state]
      return result === 'ok' || result === 'failed' ? result : 'running'
    },
    console: async () => ({ missing: 'A Hostinger não entrega o console da máquina pela API. Ele fica no painel dela.' }),
    async history(ref) {
      const { data } = await call({ method: 'GET', path: of(ref) + '/actions?page=1' })
      return (Array.isArray(data) ? data : []).map((item: Data) => ({ at: time(item.created_at), action: String(item.name ?? ''), result: DONE[item.state] ?? 'unknown' }))
    },
    /** What the plan costs, and what it will cost when renewed. The first period may have a discount. */
    async prices() {
      const [machines, plans] = await Promise.all([call({ method: 'GET', path: VPS }), call({ method: 'GET', path: '/api/billing/v1/subscriptions' })])
      return (Array.isArray(machines) ? machines as Data[] : []).flatMap(row => {
        const plan = row.subscription_id && (Array.isArray(plans) ? plans as Data[] : []).find(item => item.id === row.subscription_id && ['active', 'not_renewing'].includes(item.status))
        const months = plan ? (Object.hasOwn(MONTHS, plan.billing_period_unit) ? MONTHS[plan.billing_period_unit]! : 0) * plan.billing_period : 0, cents = [plan?.total_price, plan?.renewal_price]
        if (!Number.isSafeInteger(months) || months <= 0 || !cents.every(value => value === null || value === undefined || (Number.isSafeInteger(value) && value >= 0)) || typeof cents[0] !== 'number') return []
        const [now, later] = cents.map(value => typeof value === 'number' ? ratio(value, 1, months) : undefined), renews = plan!.is_auto_renewed === true ? Date.parse(plan!.next_billing_at) : NaN
        return [{ uid: String(row.id), kind: 'plan' as const, currency: String(plan!.currency_code), cents: now!, ...(later !== undefined && later !== now ? { renewal: later } : {}), ...(renews ? { renews: new Date(renews).toISOString().slice(0, 10) } : {}) }]
      })
    },
    async metrics(ref): Promise<CloudMetrics> {
      const { points } = await call({ method: 'GET', path: '/api/vps/v2/virtual-machines/' + ref + '/metrics?period=daily' })
      // A point without a number is a point without a measure, never zero.
      const last = (Array.isArray(points) ? points : []).filter((point: Data) => point.cpu_usage && point.memory).at(-1)
      if (!last) return {}
      const at = last.timestamp * 1000, { disk } = await call({ method: 'GET', path: of(ref) }), traffic = last.bandwidth
      return { at, cpu: { value: last.cpu_usage.avg, at }, ram: { value: { used: last.memory.used_avg, total: last.memory.total }, at },
        ...(last.disk && disk ? { disks: { value: [{ mount: '/', used: last.disk.used_avg, total: disk * 1024 * 1024 }], at } } : {}), ...(traffic ? { net: { value: { down: traffic.in / 300, up: traffic.out / 300 }, at } } : {}) }
    },
    snapshots: {
      async list(ref) {
        // Here 404 only says that there is none.
        const found = await call({ method: 'GET', path: of(ref) + '/snapshot' }).catch(error => { if (error instanceof CloudFailure && error.problem === 'not-found') return undefined; throw error })
        return found?.id === undefined ? [] : [{ id: String(found.id), name: '', at: time(found.created_at), ...(found.expires_at ? { expiresAt: time(found.expires_at) } : {}), state: 'ready' as const }]
      },
      async create(ref) { await call({ method: 'POST', path: of(ref) + '/snapshot' }) },
    },
  }
  return { call, driver }
}
