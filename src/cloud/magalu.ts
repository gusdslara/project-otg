import type { CloudInstance, CloudState } from '../../shared/cloud.ts'
import { digest, HttpError, type Data } from '../common.ts'
import { centsIn } from './amount.ts'
import { COST, createLimiter, createSender, parsed, type CallKind, type Limiter } from './caller.ts'
import { CloudFailure, type CloudDriver, type CostRow } from './driver.ts'
import { places } from './places.ts'

/** Each address is of a single region, and there are two. */
export const MAGALU_REGIONS = ['br-se1', 'br-ne1'] as const
export const magaluLimiter = () => createLimiter(60)
const ID = '[a-f0-9-]{36}', BASE = '/(?:' + MAGALU_REGIONS.join('|') + ')/compute/v1', PAGE = /^[a-z_,=&0-9-]{0,120}$/
const list: [string, string, CallKind, RegExp?][] = [
  ['GET', '/instances', 'read', PAGE], ['GET', '/instances/' + ID, 'read', PAGE], ['GET', '/instances/' + ID + '/init-logs', 'read', /^max-lines-count=\d{1,4}$/],
  // The scope that turns on and off also creates and deletes. Suspending keeps charging, so it is not here either.
  ['POST', '/instances/' + ID + '/(?:start|stop|reboot)', 'act'], ['GET', '/snapshots', 'read', PAGE], ['POST', '/snapshots', 'act'], ['GET', '/machine-types', 'read', PAGE],
]
const RULES = list.map(([method, path, kind, query]) => ({ method, path: new RegExp('^' + BASE + path + '$'), kind, query }))
// What was used, and the public list of prices. Neither is of a region.
RULES.push({ method: 'GET', path: /^\/consumption\/usage$/, kind: 'read', query: /^start_date=\d{4}-\d{2}-\d{2}&end_date=\d{4}-\d{2}-\d{2}&limit=1000&offset=\d{1,7}$/ }, { method: 'GET', path: /^\/sku\/v0\/skus$/, kind: 'read', query: undefined })
export function magaluRule(method: string, path: string) {
  const [clean, query, more] = path.split('?'), rule = RULES.find(item => item.method === method && item.path.test(clean) && more === undefined && (query === undefined || item.query?.test(query)))
  if (!rule) throw new HttpError(422, 'O OTG não faz este pedido à Magalu.')
  return rule
}

const GOING: Record<string, CloudState> = {
  provisioning: 'starting', creating: 'starting', starting: 'starting', starting_pending: 'starting', rebooting: 'starting', rebooting_pending: 'starting',
  stopping: 'stopping', stopping_pending: 'stopping', suspending: 'stopping', suspending_pending: 'stopping', retyping: 'repairing', retyping_pending: 'repairing', deleting: 'deleted', deleting_pending: 'deleted', deleted: 'deleted',
}
const RESTING: Record<string, CloudState> = { new: 'starting', running: 'running', stopped: 'stopped', suspended: 'suspended', deleted: 'deleted', error: 'error' }
const stateOf = ({ state, status }: Data): CloudState => state === 'error' || String(status).includes('_error') ? 'error' : (status === 'completed' ? RESTING[state] : GOING[status]) ?? 'unknown'
const time = (value: unknown) => Date.parse(String(value)) || 0

export function createMagalu(open: () => Record<string, string>, limiter: Limiter = magaluLimiter()): CloudDriver {
  const send = createSender({ limiter, secrets: () => Object.values(open()), told({ text }) {
    let body: Data = {}
    try { body = JSON.parse(text) } catch { /* The status says it. */ }
    const said = [body.message, ...(Array.isArray(body.detail) ? body.detail.map((item: Data) => item?.msg) : [])].filter(item => typeof item === 'string').join(' ')
    return { said: said || undefined, tag: typeof body.slug === 'string' ? body.slug : undefined }
  } })
  async function call(method: 'GET' | 'POST', path: string, body?: Data): Promise<any> {
    const { kind } = magaluRule(method, path)
    // The version says how the network comes. An action answers 204, with nothing in it.
    const { text } = await send(kind, () => new Request(places.magalu + path, { method, headers: { 'x-api-key': open().key, 'x-api-version': '1.1', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), /^\/(?:consumption|sku)\//.test(path) ? COST : undefined)
    return parsed(text)
  }
  const at = (ref: string) => {
    const [region, id, more] = ref.split('/')
    if (!(MAGALU_REGIONS as readonly string[]).includes(region) || !id || more !== undefined) throw new CloudFailure('not-found')
    return { region, id, base: '/' + region + '/compute/v1' }
  }
  const EXPAND = 'expand=network,machine-type,image'

  /** Only the fields below leave here. What the row brings besides them, such as user_data, may have a password in it. */
  function instance(row: Data, region: string): CloudInstance {
    const faces: Data[] = row.network?.interfaces ?? [], ports: Data[] = row.network?.ports ?? [], state = stateOf(row)
    const texts = (values: unknown[]) => [...new Set(values.filter((value): value is string => typeof value === 'string' && value !== ''))]
    return { provider: 'magalu', ref: region + '/' + row.id, uid: String(row.id), name: String(row.name || row.id), region, ...(row.availability_zone ? { zone: String(row.availability_zone) } : {}), ...(row.machine_type?.name ? { size: String(row.machine_type.name) } : {}),
      state, busy: state !== 'error' && row.status !== 'completed',
      // The public IPv4 is a resource of its own, that stays associated and outlives even the machine: docs.magalu.cloud, "Criar instância".
      ...(faces.some(face => face.associated_public_ipv4) || ports.some(port => port.ipAddresses?.publicIpAddress) ? { ipFixed: true } : {}),
      publicIps: texts([...faces.flatMap(face => [face.associated_public_ipv4, face.ip_addresses?.public_ipv6]), ...ports.flatMap(port => [port.ipAddresses?.publicIpAddress, port.ipAddresses?.ipV6Address])]),
      privateIps: texts([...faces.map(face => face.ip_addresses?.private_ipv4), ...ports.map(port => port.ipAddresses?.privateIpAddress)]), guards: [] }
  }
  async function pages(region: string, what: 'instances' | 'snapshots' | 'machine_types', expand: string): Promise<Data[]> {
    const found: Data[] = []
    for (let page = 0; page < 40; page++) {
      const answer = await call('GET', '/' + region + '/compute/v1/' + what.replace('_', '-') + '?' + expand + '&_limit=50&_offset=' + found.length), rows = answer[what]
      if (!Array.isArray(rows)) throw new CloudFailure('unreachable', 'A lista veio num formato que o OTG não conhece.')
      found.push(...rows)
      const total = answer.meta?.page?.total
      if (!rows.length || (typeof total === 'number' ? found.length >= total : rows.length < 50)) break
    }
    return found
  }
  const get = async (ref: string) => { const { region, id, base } = at(ref); return instance(await call('GET', base + '/instances/' + id + '?' + EXPAND), region) }
  const driver: CloudDriver = {
    abilities: { billsWhenStopped: 'partly', restartStartsStopped: false, restart: 'clean', console: 'live-only', metrics: false, snapshots: 'many' },
    async check(ref) {
      if (ref) await get(ref); else if (!(await driver.list()).items) throw new CloudFailure('unreachable')
      // Nothing there says what a key may do before it is tried.
      return { account: '', can: { view: true, start: 'unknown', stop: 'unknown', restart: 'unknown', console: 'unknown', cost: false } }
    },
    async list() {
      const answers = await Promise.allSettled(MAGALU_REGIONS.map(async region => (await pages(region, 'instances', EXPAND)).map(row => instance(row, region))))
      const failed = answers.flatMap((answer, index) => answer.status === 'rejected' ? [{ where: MAGALU_REGIONS[index] as string, reason: answer.reason instanceof HttpError ? answer.reason.message : 'O provedor não respondeu.' }] : [])
      if (failed.length === answers.length) throw (answers[0] as PromiseRejectedResult).reason
      return { items: answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : []), failed }
    },
    get,
    async act(ref, action) {
      const { id, base } = at(ref), { state, busy } = await get(ref)
      if (action !== 'restart' && state === (action === 'stop' ? 'stopped' : 'running')) return { already: true }
      if (busy) throw new CloudFailure('busy')
      if (action !== 'start' && state !== 'running') throw new CloudFailure('wrong-state')
      await call('POST', base + '/instances/' + id + '/' + (action === 'restart' ? 'reboot' : action))
      return {}
    },
    async console(ref) {
      const { id, base } = at(ref)
      if ((await get(ref)).state !== 'running') return { missing: 'A Magalu só entrega o console com a máquina ligada.' }
      const { logs } = await call('GET', base + '/instances/' + id + '/init-logs?max-lines-count=5000'), lines = Array.isArray(logs) ? logs : []
      return { text: lines.join('\n'), at: Date.now(), ...(lines.length >= 5000 ? { cut: true } : {}) }
    },
    bills: async () => [digest('magalu ' + open().key)],
    async costs({ from, to }) {
      const rows: CostRow[] = [], [whose] = await driver.bills!() as [string]
      for (let page = 0, read = 0; ; page++) {
        const { results, meta } = await call('GET', '/consumption/usage?start_date=' + from + '&end_date=' + to + '&limit=1000&offset=' + read), total = meta?.page?.total
        if (!Array.isArray(results) || typeof total !== 'number' || page >= 100) throw new CloudFailure('unreachable', 'O gasto veio num formato que o OTG não conhece.')
        // Its own volumes and addresses have another number here, and nothing in this list says of which machine they are.
        for (const row of results as Data[]) rows.push({ whose, ...(row.ServiceCategory === 'Compute' && row.ResourceId ? { uid: String(row.ResourceId) } : {}), amount: row.BilledCost, currency: row.BillingCurrency })
        read += results.length
        if (read >= total) return { source: 'magalu-consumption' as const, rows }
        // It said there was more and gave nothing: half a month is not a month.
        if (!results.length) throw new CloudFailure('unreachable', 'O gasto veio pela metade.')
      }
    },
    async prices() {
      const found = await Promise.all(MAGALU_REGIONS.map(async region => {
        const rows = await pages(region, 'instances', EXPAND)
        return rows.length ? { region, rows, types: await pages(region, 'machine_types', 'expand=') } : undefined
      })), used = found.filter(item => item !== undefined)
      if (!used.length) return []
      const list = await call('GET', '/sku/v0/skus'), skus = (Array.isArray(list) ? list as Data[] : []).flatMap(product => (product.skus ?? []) as Data[])
      return used.flatMap(({ region, rows, types }) => rows.flatMap(row => {
        // By the code, and never by the size: the same size has another price with Windows.
        const code = types.find(type => type.id === row.machine_type?.id)?.sku, sku = code && skus.find(item => item.sku_external_name === code && 'br-' + String(item.region).toLowerCase() === region)
        return sku ? [{ uid: String(row.id), kind: 'list' as const, currency: 'BRL', cents: centsIn(sku.monthly_price) }] : []
      }))
    },
    snapshots: {
      async list(ref) {
        const { region, id } = at(ref)
        return (await pages(region, 'snapshots', 'expand=image,machine-type')).filter(row => row.instance?.id === id)
          .map(row => ({ id: String(row.id), name: String(row.name ?? ''), at: time(row.created_at), ...(typeof row.size === 'number' ? { bytes: row.size * 1024 ** 3 } : {}), state: row.state === 'available' ? 'ready' as const : /error/.test(row.state + ' ' + row.status) ? 'failed' as const : 'creating' as const }))
      },
      async create(ref, name) {
        const { id, base } = at(ref), clean = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
        await call('POST', base + '/snapshots', { name: clean || 'otg-' + new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-'), instance: { id } })
      },
    },
  }
  return driver
}
