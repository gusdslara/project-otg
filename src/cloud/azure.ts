import type { CloudAbility, CloudInstance, CloudState } from '../../shared/cloud.ts'
import type { PowerAction } from '../../shared/power.ts'
import { digest, HttpError, type Data } from '../common.ts'
import { COST as COSTS, createLimiter, createSender, parsed, type CallKind, type Limiter } from './caller.ts'
import { CloudFailure, type CloudDriver, type CostRow } from './driver.ts'
import { places } from './places.ts'

const GUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', GROUP = '[\\p{L}\\p{N}_().-]{0,89}[\\p{L}\\p{N}_()-]', NAME = '[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,78}[A-Za-z0-9_])?'
export const AZURE_FIELDS = {
  tenant: { test: new RegExp('^' + GUID + '$', 'i') }, client: { test: new RegExp('^' + GUID + '$', 'i') }, secret: { test: /^[\x21-\x7e]{16,128}$/, tail: true as const },
  subscription: { test: new RegExp('^' + GUID + '$', 'i') }, /** Names, with a comma between them. The key only reaches these. */ groups: { test: new RegExp('^' + GROUP + '(?:\\s*,\\s*' + GROUP + '){0,19}$', 'u') },
}
export const azureLimiter = () => createLimiter(240)

const COMPUTE = '2026-04-01', NETWORK = '2026-03-01', METRICS = '2023-10-01', COST = '2026-06-01'
/** What Azure itself adds to the address of a next page. */
const PAGE = '(?:&\\$?[A-Za-z]{1,30}=[A-Za-z0-9%._~+/=:-]{0,4000}){0,4}'
const VMS = 'Microsoft\\.Compute/virtualMachines', VM = VMS + '/' + NAME
const list: [string, string, CallKind, string][] = [
  ['GET', VMS, 'read', 'api-version=' + COMPUTE + PAGE], ['GET', VM, 'read', 'api-version=' + COMPUTE], ['GET', VM + '/instanceView', 'read', 'api-version=' + COMPUTE],
  // The ones of powerOff and of deleting are not here: powered off and not released, Azure goes on charging the whole machine.
  ['POST', VM + '/(?:start|deallocate|restart)', 'act', 'api-version=' + COMPUTE],
  ['POST', VM + '/retrieveBootDiagnosticsData', 'read', 'api-version=' + COMPUTE + '&sasUriExpirationTimeInMinutes=5'],
  ['GET', 'Microsoft\\.Network/(?:networkInterfaces|publicIPAddresses)(?:/' + NAME + ')?', 'read', 'api-version=' + NETWORK + PAGE],
  // It is a POST that only reads.
  ['POST', 'Microsoft\\.CostManagement/query', 'read', 'api-version=' + COST + PAGE],
  ['GET', VM + '/providers/Microsoft\\.Insights/metrics', 'read', 'api-version=' + METRICS + '&metricnames=[A-Za-z%0-9,]{1,200}&aggregation=[a-z,]{1,40}&interval=PT5M&timespan=[0-9TZ:./-]{1,60}'],
]
const RULES = list.map(([method, path, kind, query]) => ({ method, path: new RegExp('^/subscriptions/(' + GUID + ')/resourceGroups/([^/?]{1,270})/providers/' + path + '$', 'i'), kind, query: new RegExp('^' + query + '$', 'i') }))
RULES.push({ method: 'GET', path: new RegExp('^/subscriptions/(' + GUID + ')()/providers/Microsoft\\.Compute/locations/[a-z0-9]{2,40}/operations/' + GUID + '$', 'i'), kind: 'read', query: new RegExp('^api-version=' + COMPUTE + '$') })

const same = (one: unknown, other: unknown) => String(one).toLowerCase() === String(other).toLowerCase()
const decoded = (text: string) => { try { return decodeURIComponent(text) } catch { return '' } }
export const groupsOf = ({ groups = '' }: Record<string, string>) => groups.split(',').map(name => name.trim()).filter((name, index, all) => name && all.findIndex(other => same(other, name)) === index)
/** Refuses before anything leaves, also what Azure itself wrote in an answer: another subscription, another group and any other verb. */
export function azureRule(method: string, path: string, secret: Record<string, string>) {
  const [clean, query = '', more] = path.split('?')
  for (const rule of RULES) {
    const [, subscription, group] = rule.method === method && more === undefined && rule.query.test(query) && rule.path.exec(clean) || []
    if (subscription && same(subscription, secret.subscription) && (!group || groupsOf(secret).some(name => same(name, decoded(group))))) return rule
  }
  throw new HttpError(422, 'O OTG não faz este pedido à Azure.')
}

/** stopped is off and charged in full: it is what is left when somebody shuts the system down from the inside. */
const STATES: Record<string, CloudState> = { creating: 'starting', starting: 'starting', running: 'running', stopping: 'stopping', stopped: 'stopped-billed', deallocating: 'stopping', deallocated: 'stopped' }
const VERBS: Record<PowerAction, string> = { start: 'start', stop: 'deallocate', restart: 'restart' }
const FULL = /^(?:Overconstrained)?(?:Zonal)?Allocation(?:Failed|Request)$|^SkuNotAvailable$/i
const statusIn = (statuses: unknown, kind: string) => (Array.isArray(statuses) ? statuses as Data[] : []).find(item => String(item?.code ?? '').toLowerCase().startsWith(kind.toLowerCase() + '/'))
const codeIn = (statuses: unknown, kind: string) => String(statusIn(statuses, kind)?.code ?? '').slice(kind.length + 1)
/** Without a state in the answer, nobody knows. It is never taken for off. */
export const azureState = (statuses: unknown): CloudState => { const code = codeIn(statuses, 'PowerState').toLowerCase(); return Object.hasOwn(STATES, code) ? STATES[code] : 'unknown' }

const CONSOLE_TAIL = 256 * 1024, MINUTE = 60_000

export function createAzure(open: () => Record<string, string>, limiter: Limiter = azureLimiter()): CloudDriver {
  /** Only here, for less than an hour, and never written down. */
  let kept: { text: string; until: number } | undefined, asking: Promise<string> | undefined
  const secrets = () => [...Object.values(open()).filter(word => word.length >= 16), ...(kept ? [kept.text] : [])]
  const enter = createSender({ limiter, secrets, told({ status, text }) {
    let body: Data = {}
    try { body = JSON.parse(text) } catch { /* The status says it. */ }
    return { ...(status === 400 || status === 401 ? { problem: 'credential' as const } : {}), said: typeof body.error_description === 'string' ? body.error_description.split(/[\r\n]| Trace ID/)[0] : undefined, tag: body.error_codes?.[0] === undefined ? undefined : 'AADSTS' + body.error_codes[0] }
  } })
  const send = createSender({ limiter, secrets, told({ status, headers, text }) {
    let body: Data = {}
    try { body = JSON.parse(text) } catch { /* The status says it. */ }
    const { code, message } = (body.error ?? body) as Data, tag = typeof code === 'string' ? code : undefined
    // Cost has a wait of its own, in a name of its own. The longest one is the one that works.
    const waits = [...headers].filter(([name]) => name === 'retry-after' || /^x-ms-ratelimit-microsoft\.costmanagement-\w+-retry-after$/.test(name)).map(([, value]) => Number(value)).filter(value => value > 0)
    return {
      ...(tag && FULL.test(tag) ? { problem: 'no-capacity' as const } : tag === 'ScopeLocked' ? { problem: 'protected' as const } : status === 409 && /InProgress|Conflict|Preempted/i.test(tag ?? '') ? { problem: 'busy' as const } : {}),
      said: typeof message === 'string' ? message : undefined, tag, ...(waits.length ? { wait: Math.max(...waits) * 1000 } : {}),
    }
  } })
  function token(): Promise<string> {
    if (kept && kept.until > Date.now()) return Promise.resolve(kept.text)
    return asking ??= (async () => {
      const { tenant, client, secret } = open()
      const { text } = await enter('read', () => new Request(places.azureLogin + '/' + tenant.toLowerCase() + '/oauth2/v2.0/token', { method: 'POST', headers: { Accept: 'application/json' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: client, scope: 'https://management.azure.com/.default', client_secret: secret }) }))
      const { access_token, expires_in } = parsed(text)
      if (typeof access_token !== 'string' || !access_token) throw new CloudFailure('credential')
      kept = { text: access_token, until: Date.now() + Number(expires_in || 0) * 1000 - 5 * MINUTE }
      return access_token
    })().finally(() => { asking = undefined })
  }
  async function call(method: 'GET' | 'POST', path: string, body?: Data) {
    const { kind } = azureRule(method, path, open())
    let used = ''
    const once = async () => { const bearer = used = await token(); return send(kind, () => new Request(places.azure + path, { method, headers: { Authorization: 'Bearer ' + bearer, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), /\/Microsoft\.CostManagement\//i.test(path) ? COSTS : undefined) }
    try { return await once() } catch (error) {
      if (!(error instanceof CloudFailure && error.problem === 'credential' && used)) throw error
      // It may be only the pass that ended before its time. An action is not sent again even so.
      if (kept?.text === used) kept = undefined
      if (kind !== 'read') throw error
      return once()
    }
  }
  const read = async (method: 'GET' | 'POST', path: string, body?: Data): Promise<any> => parsed((await call(method, path, body)).text)

  const base = (group: string) => '/subscriptions/' + open().subscription.toLowerCase() + '/resourceGroups/' + encodeURIComponent(group) + '/providers/'
  const at = (ref: string) => {
    const [group, name, more] = ref.split('/'), known = groupsOf(open()).find(item => same(item, group))
    if (!known || !name || more !== undefined || !new RegExp('^' + NAME + '$').test(name)) throw new CloudFailure('not-found')
    return { group: known, name, path: base(known) + 'Microsoft.Compute/virtualMachines/' + name }
  }
  /** It is Azure who writes this address, and the pass goes with the request: it has to be in the same place, and in the list. */
  function after(nextLink: unknown): string {
    let link = ''
    try { link = new URL(String(nextLink)).href } catch { /* Refused below. */ }
    if (!link.startsWith(places.azure + '/')) throw new CloudFailure('unreachable', 'A lista continua num endereço que não é da Azure.')
    return link.slice(places.azure.length)
  }
  async function pages(path: string): Promise<Data[]> {
    const found: Data[] = []
    let next = path
    for (let page = 0; page < 40; page++) {
      const { value, nextLink } = await read('GET', next)
      if (!Array.isArray(value)) throw new CloudFailure('unreachable', 'A lista veio num formato que o OTG não conhece.')
      found.push(...value)
      if (!nextLink) break
      next = after(nextLink)
    }
    return found
  }

  type Faces = { faces: Data[]; addresses: Data[] }
  const refused = (error: unknown) => { if (error instanceof CloudFailure && ['denied', 'not-found'].includes(error.problem)) return undefined; throw error }
  /** Only the fields below leave here. */
  function instance(row: Data, group: string, statuses: unknown, network: Faces | undefined): CloudInstance {
    const { vmId, hardwareProfile, storageProfile, networkProfile, virtualMachineScaleSet } = (row.properties ?? {}) as Data, state = azureState(statuses), going = codeIn(statuses, 'ProvisioningState').toLowerCase()
    const mine = ((networkProfile?.networkInterfaces ?? []) as Data[]).map(face => String(face.id)), faces = network?.faces.filter(face => mine.some(id => same(id, face.id))) ?? []
    const own = network?.addresses.filter(address => mine.some(id => String(address.properties?.ipConfiguration?.id ?? '').toLowerCase().startsWith(id.toLowerCase() + '/'))) ?? []
    const text = (values: unknown[]) => [...new Set(values.filter((value): value is string => typeof value === 'string' && value !== ''))]
    return {
      provider: 'azure', ref: group + '/' + row.name, uid: String(vmId ?? '').toLowerCase(), name: String(row.name), region: row.location ? String(row.location) : null, ...(row.zones?.[0] ? { zone: String(row.zones[0]) } : {}), ...(hardwareProfile?.vmSize ? { size: String(hardwareProfile.vmSize) } : {}),
      state, busy: state === 'starting' || state === 'stopping' || ['creating', 'updating', 'deleting', 'migrating'].includes(going),
      publicIps: text(own.map(address => address.properties?.ipAddress)), privateIps: text(faces.flatMap(face => (face.properties?.ipConfigurations ?? []) as Data[]).map(item => item.properties?.privateIPAddress)),
      ...(own.length ? { ipFixed: own.every(address => address.properties?.publicIPAllocationMethod === 'Static') } : {}),
      guards: [...(virtualMachineScaleSet?.id ? ['group' as const] : []), ...(storageProfile?.osDisk?.diffDiskSettings?.option === 'Local' ? ['local-disk' as const] : [])],
    }
  }
  const statusesOf = async (path: string) => (await read('GET', path + '/instanceView?api-version=' + COMPUTE)).statuses
  async function inGroup(group: string): Promise<CloudInstance[]> {
    const network = (what: string) => pages(base(group) + 'Microsoft.Network/' + what + '?api-version=' + NETWORK).catch(refused)
    const [rows, faces, addresses] = await Promise.all([pages(base(group) + 'Microsoft.Compute/virtualMachines?api-version=' + COMPUTE), network('networkInterfaces'), network('publicIPAddresses')])
    // The list does not say which ones are on. A machine whose state did not come stays in the list, as unknown.
    return Promise.all(rows.map(async row => instance(row, group, await statusesOf(at(group + '/' + row.name).path).catch(() => undefined), { faces: faces ?? [], addresses: addresses ?? [] })))
  }
  const get = async (ref: string) => (await look(ref)).found
  async function look(ref: string): Promise<{ found: CloudInstance; statuses: unknown }> {
    const { group, path } = at(ref), [row, statuses] = await Promise.all([read('GET', path + '?api-version=' + COMPUTE), statusesOf(path)])
    // Each one by its own address, that Azure writes with any case. One that is in a group out of reach is only not known.
    const one = async (id: unknown) => { try { return await read('GET', String(id) + '?api-version=' + NETWORK) as Data } catch (error) { if (error instanceof HttpError && error.status === 422) return undefined; return refused(error) } }
    const all = async (ids: unknown[]) => (await Promise.all(ids.filter(Boolean).slice(0, 8).map(one))).filter(item => item !== undefined)
    const faces = await all((row.properties?.networkProfile?.networkInterfaces ?? []).map((face: Data) => face.id))
    const addresses = await all(faces.flatMap(face => (face.properties?.ipConfigurations ?? []) as Data[]).map(item => item.properties?.publicIPAddress?.id))
    return { found: instance(row, group, statuses, { faces, addresses }), statuses }
  }

  const billOf = (group: string) => digest('azure ' + open().subscription.toLowerCase() + ' ' + group.toLowerCase())
  /** What each resource of the group cost. The disks, the network and the address of a machine are resources of their own, and count in it. */
  async function spent(group: string, { from, to }: { from: string; to: string }): Promise<CostRow[]> {
    const machines = await pages(base(group) + 'Microsoft.Compute/virtualMachines?api-version=' + COMPUTE), addresses = await pages(base(group) + 'Microsoft.Network/publicIPAddresses?api-version=' + NETWORK).catch(refused) ?? []
    const owners = new Map<string, string>(), whose = billOf(group)
    for (const { id, properties: { vmId, storageProfile, networkProfile } = {} as Data } of machines) {
      const faces = ((networkProfile?.networkInterfaces ?? []) as Data[]).map(face => String(face.id).toLowerCase())
      const own = addresses.filter(address => faces.some(face => String(address.properties?.ipConfiguration?.id ?? '').toLowerCase().startsWith(face + '/'))).map(address => address.id)
      for (const part of [id, storageProfile?.osDisk?.managedDisk?.id, ...((storageProfile?.dataDisks ?? []) as Data[]).map(disk => disk.managedDisk?.id), ...faces, ...own]) if (part) owners.set(String(part).toLowerCase(), String(vmId).toLowerCase())
    }
    const body = { type: 'ActualCost', timeframe: 'Custom', timePeriod: { from: from + 'T00:00:00Z', to: to + 'T23:59:59Z' }, dataset: { granularity: 'None', aggregation: { totalCost: { name: 'PreTaxCost', function: 'Sum' } }, grouping: [{ type: 'Dimension', name: 'ResourceId' }] } }
    const found: CostRow[] = []
    let next = base(group) + 'Microsoft.CostManagement/query?api-version=' + COST
    for (let page = 0; ; page++) {
      const { properties: { columns, rows, nextLink } = {} as Data } = await read('POST', next, body), at = (name: string) => Array.isArray(columns) ? columns.findIndex(column => same(column?.name, name)) : -1
      const cost = at('PreTaxCost'), resource = at('ResourceId'), currency = at('Currency')
      if (!Array.isArray(rows) || cost < 0 || resource < 0 || currency < 0 || page >= 40) throw new CloudFailure('unreachable', 'O gasto veio num formato que o OTG não conhece.')
      for (const row of rows) { const uid = owners.get(String(row[resource]).toLowerCase()); found.push({ whose, ...(uid ? { uid } : {}), amount: row[cost], currency: row[currency] }) }
      if (!nextLink) return found
      next = after(nextLink)
    }
  }

  /** The end of it. The address opens the file by itself, so it stays in this function: no answer, no error and no line of the log has it, and the pass does not go there. */
  async function tail(address: unknown): Promise<{ text: string; cut: boolean } | undefined> {
    let url = ''
    try { url = new URL(String(address)).href } catch { return undefined }
    if (!places.azureBlobs.test(url)) return undefined
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
      if (!response.ok) { await response.body?.cancel(); return undefined }
      let last: Buffer = Buffer.alloc(0), size = 0
      for await (const part of response.body ?? []) { size += part.length; if (size > 64 * 1024 * 1024) return undefined; last = Buffer.concat([last, part]).subarray(-CONSOLE_TAIL) }
      const text = last.toString('utf8'), cut = size > last.length
      return { text: cut ? text.slice(text.indexOf('\n') + 1) : text, cut }
    } catch { return undefined }
  }

  return {
    // The restart is said to be clean, and what is left of the console once released is not written anywhere: it is read before.
    abilities: { billsWhenStopped: 'partly', restartStartsStopped: false, restart: 'clean', console: 'live-only', metrics: true, snapshots: 'none' },
    async check(ref) {
      const can: Record<CloudAbility, boolean | 'unknown'> = { view: true, start: 'unknown', stop: 'unknown', restart: 'unknown', console: 'unknown', cost: 'unknown' }
      if (ref) { await get(ref); return { account: '', can } }
      const answers = await Promise.allSettled(groupsOf(open()).map(group => pages(base(group) + 'Microsoft.Compute/virtualMachines?api-version=' + COMPUTE)))
      const wrong = answers.flatMap(answer => answer.status === 'rejected' ? [answer.reason as unknown] : [])
      // One group with another name should not wait to be found out: every one of them has to open.
      for (const error of wrong) if (!(error instanceof CloudFailure && error.problem === 'denied')) throw error
      can.view = wrong.length === 0
      return { account: 'final ' + open().subscription.slice(-4), can }
    },
    async list() {
      const groups = groupsOf(open()), answers = await Promise.allSettled(groups.map(inGroup))
      const failed = answers.flatMap((answer, index) => answer.status === 'rejected' ? [{ where: groups[index], reason: answer.reason instanceof HttpError ? answer.reason.message : 'O provedor não respondeu.' }] : [])
      if (failed.length === answers.length) throw (answers[0] as PromiseRejectedResult).reason
      return { items: answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : []), failed }
    },
    get,
    async act(ref, action) {
      const { path } = at(ref), { found: { state, busy, guards }, statuses } = await look(ref)
      // Off and still charged is not stopped: to stop here is to release.
      if (action !== 'restart' && state === (action === 'stop' ? 'stopped' : 'running') && !busy) return { already: true }
      if (busy) throw new CloudFailure('busy')
      if (action === 'stop' && guards.length) throw new CloudFailure('protected')
      if (action === 'start' ? !['stopped', 'stopped-billed'].includes(state) : action === 'stop' ? !['running', 'stopped-billed'].includes(state) : state !== 'running') throw new CloudFailure('wrong-state')
      const { headers } = await call('POST', path + '/' + VERBS[action] + '?api-version=' + COMPUTE)
      // Only the place and the number: what comes after them in that address is a signature.
      const [, place, id] = new RegExp('/locations/([a-z0-9]{2,40})/operations/(' + GUID + ')(?:[?]|$)', 'i').exec(headers.get('azure-asyncoperation') ?? '') ?? []
      // A failure of another day may still be what the machine tells first. The hour Azure wrote on it tells it from the one of now.
      const before = statusIn(statuses, 'ProvisioningState')?.time
      return id ? { follow: place + '/' + id + (before ? '@' + before : '') } : {}
    },
    async followed(ref, follow) {
      const [operation, before] = follow.split('@') as [string, string | undefined], failed = (code: unknown) => FULL.test(String(code)) ? 'no-capacity' as const : 'failed' as const
      try {
        const { status, error } = await read('GET', '/subscriptions/' + open().subscription.toLowerCase() + '/providers/Microsoft.Compute/locations/' + operation.replace('/', '/operations/') + '?api-version=' + COMPUTE)
        return status === 'Succeeded' ? 'ok' : status === 'Failed' || status === 'Canceled' ? failed(error?.code) : 'running'
      } catch (error) { if (!(error instanceof HttpError && ['denied', 'not-found'].includes((error as CloudFailure).problem))) throw error }
      // To read the operation takes a permission in the whole subscription, that the roles we give do not have. The machine says how its last change ended.
      const statuses = await statusesOf(at(ref).path), [state, code] = codeIn(statuses, 'ProvisioningState').split('/') as [string, string | undefined]
      return state.toLowerCase() === 'failed' && !(before && statusIn(statuses, 'ProvisioningState')!.time === before) ? failed(code) : 'running'
    },
    async console(ref) {
      const { path } = at(ref), missing = { missing: 'A Azure não entregou o console. Ele precisa do diagnóstico de inicialização ligado na máquina, com a conta de armazenamento gerenciada.' }
      const answer = await read('POST', path + '/retrieveBootDiagnosticsData?api-version=' + COMPUTE + '&sasUriExpirationTimeInMinutes=5').catch(error => { if (error instanceof CloudFailure && ['wrong-state', 'not-found', 'busy'].includes(error.problem)) return undefined; throw error })
      const got = answer && await tail(answer.serialConsoleLogBlobUri)
      return got?.text.trim() ? { text: got.text, at: Date.now(), ...(got.cut ? { cut: true } : {}) } : missing
    },
    bills: async () => groupsOf(open()).map(billOf),
    async costs(period) {
      const rows: CostRow[] = []
      // One after the other: the limit of this service is short, and of everybody in the directory.
      for (const group of groupsOf(open())) rows.push(...await spent(group, period))
      return { source: 'azure-cost-management' as const, rows }
    },
    async metrics(ref) {
      const { path } = at(ref), end = Date.now(), iso = (time: number) => new Date(time).toISOString().slice(0, 19) + 'Z'
      const { value = [] } = await read('GET', path + '/providers/Microsoft.Insights/metrics?api-version=' + METRICS + '&metricnames=' + encodeURIComponent('Percentage CPU,Network In Total,Network Out Total').replaceAll('%2C', ',') + '&aggregation=average,total&interval=PT5M&timespan=' + iso(end - 60 * MINUTE) + '/' + iso(end))
      // A point without a number is a hole, and not zero.
      const last = (name: string, field: string) => ((value as Data[]).find(item => item.name?.value === name)?.timeseries?.[0]?.data as Data[] | undefined)?.filter(point => typeof point[field] === 'number').map(point => ({ at: Date.parse(point.timeStamp), value: point[field] as number })).at(-1)
      const cpu = last('Percentage CPU', 'average'), down = last('Network In Total', 'total'), up = last('Network Out Total', 'total'), when = cpu?.at ?? down?.at
      return when ? { at: when, ...(cpu ? { cpu } : {}), ...(down && up ? { net: { value: { down: down.value / 300, up: up.value / 300 }, at: down.at } } : {}) } : {}
    },
  }
}
