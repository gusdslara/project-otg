import type { CloudEvent, CloudInstance, CloudState } from '../../shared/cloud.ts'
import type { PowerAction } from '../../shared/power.ts'
import type { Data } from '../common.ts'
import { centsIn } from './amount.ts'
import { createAws, everyRegion, identity, payer, regionsOf } from './aws.ts'
import { createLimiter, type Limiter } from './caller.ts'
import { CloudFailure, type CloudDriver, type CostRow } from './driver.ts'

export const lightsailLimiter = () => createLimiter(60)
const STATES: Record<string, CloudState> = { pending: 'starting', running: 'running', stopping: 'stopping', stopped: 'stopped', 'shutting-down': 'deleted', terminated: 'deleted' }
const VERBS: Record<PowerAction, string> = { start: 'StartInstance', stop: 'StopInstance', restart: 'RebootInstance' }
const RESULTS: Record<string, CloudEvent['result']> = { Succeeded: 'ok', Completed: 'ok', Failed: 'failed', Started: 'running', NotStarted: 'running' }

/** The same key and signature of EC2, in another service, with permissions of its own. */
export function createLightsail(open: () => Record<string, string>, limiter: Limiter = lightsailLimiter()): CloudDriver {
  const call = createAws(open, limiter)
  const regions = regionsOf(open, async () => ((await call('lightsail', 'us-east-1', 'GetRegions')).regions ?? []).map((item: Data) => String(item.name)))
  /** Here a machine is asked for by its name, and a name can be used again by another one: whoever acts compares the uid first. */
  const at = (ref: string) => {
    const [, region, name] = /^([a-z0-9-]+)\/([A-Za-z0-9][A-Za-z0-9_.-]{0,254})$/.exec(ref) ?? []
    if (!name) throw new CloudFailure('not-found')
    return { region, name }
  }
  function instance(row: Data, region: string): CloudInstance {
    const state = STATES[row.state?.name] ?? 'unknown', alias = /\/(i-[0-9A-Za-z]+)$/.exec(row.supportCode ?? '')?.[1]
    return { provider: 'aws-lightsail', ref: region + '/' + row.name, uid: String(row.arn ?? '').split('/').at(-1)!, name: String(row.name), region, ...(row.location?.availabilityZone ? { zone: row.location.availabilityZone } : {}), ...(row.bundleId ? { size: row.bundleId } : {}),
      state, busy: state === 'starting' || state === 'stopping', publicIps: row.publicIpAddress ? [row.publicIpAddress] : [], privateIps: row.privateIpAddress ? [row.privateIpAddress] : [], ipFixed: row.isStaticIp === true, guards: [], ...(alias ? { alias } : {}) }
  }
  async function inRegion(region: string): Promise<CloudInstance[]> {
    const found: CloudInstance[] = []
    let pageToken = ''
    for (let page = 0; page < 40; page++) {
      const answer = await call('lightsail', region, 'GetInstances', pageToken ? { pageToken } : {})
      found.push(...(answer.instances ?? []).map((row: Data) => instance(row, region)))
      pageToken = answer.nextPageToken ?? ''
      if (!pageToken) break
    }
    return found
  }
  async function get(ref: string) {
    const { region, name } = at(ref), { instance: row } = await call('lightsail', region, 'GetInstance', { instanceName: name })
    if (!row) throw new CloudFailure('not-found')
    return instance(row, region)
  }
  return {
    abilities: { billsWhenStopped: 'all', restartStartsStopped: false, restart: 'clean', console: 'none', metrics: true, snapshots: 'none' },
    async check(ref) {
      if (ref) await get(ref)
      const account = ref ? '' : await identity(call)
      let view = true
      if (!ref) try { await everyRegion(await regions(), inRegion) } catch (error) { if (!(error instanceof CloudFailure && error.problem === 'denied')) throw error; view = false }
      // There is no rehearsal here: only an action tells whether it may be done.
      return { account, can: { view, start: 'unknown', stop: 'unknown', restart: 'unknown', console: false, cost: 'unknown' } }
    },
    list: async () => everyRegion(await regions(), inRegion),
    get,
    async act(ref, action) {
      const { region, name } = at(ref), { state, busy } = await get(ref)
      if (action !== 'restart' && state === (action === 'stop' ? 'stopped' : 'running')) return { already: true }
      if (busy) throw new CloudFailure('busy')
      if (action === 'restart' && state !== 'running') throw new CloudFailure('wrong-state')
      await call('lightsail', region, VERBS[action], { instanceName: name })
      return {}
    },
    console: async () => ({ missing: 'O Lightsail não entrega o console da máquina pela API. Ele fica no painel da Amazon.' }),
    async history(ref) {
      const { region, name } = at(ref), { operations = [] } = await call('lightsail', region, 'GetOperationsForResource', { resourceName: name })
      return (operations as Data[]).map(item => ({ at: Math.round(item.createdAt * 1000), action: String(item.operationType ?? ''), result: RESULTS[item.status] ?? 'unknown' }))
    },
    bills: async () => [await payer(call)],
    /** By machine: what this service tells is of each resource, and not of the account. */
    async costs({ from, to }, refs) {
      const whose = await payer(call), rows: CostRow[] = []
      for (const ref of refs) {
        const { region, name } = at(ref)
        // One that was deleted there and is still linked here says nothing about the others.
        const found = await (async () => { const { uid } = await get(ref); return { uid, ...await call('lightsail', region, 'GetCostEstimate', { resourceName: name, startTime: Date.parse(from) / 1000, endTime: Date.parse(to) / 1000 + 86_400 }) } as Data })()
          .catch(error => { if (error instanceof CloudFailure && error.problem === 'not-found') return undefined; throw error })
        if (!found) continue
        const { uid, resourcesBudgetEstimate } = found
        if (!Array.isArray(resourcesBudgetEstimate)) throw new CloudFailure('unreachable', 'O gasto veio num formato que o OTG não conhece.')
        for (const estimate of (resourcesBudgetEstimate as Data[]).flatMap(item => (item.costEstimates ?? []) as Data[])) for (const time of (estimate.resultsByTime ?? []) as Data[]) rows.push({ whose, uid, amount: time.usageCost, currency: time.currency ?? 'USD' })
      }
      return { source: 'lightsail-estimate' as const, rows }
    },
    async prices() {
      const { items } = await everyRegion(await regions(), inRegion), prices = new Map<string, number>()
      if (!items.length) return []
      for (let pageToken = '', page = 0; page < 40; page++) {
        const answer = await call('lightsail', 'us-east-1', 'GetBundles', { includeInactive: true, ...(pageToken ? { pageToken } : {}) })
        for (const bundle of (answer.bundles ?? []) as Data[]) if (typeof bundle.price === 'number') prices.set(String(bundle.bundleId), centsIn(bundle.price))
        pageToken = answer.nextPageToken ?? ''
        if (!pageToken) break
      }
      return items.flatMap(({ uid, size }) => { const cents = prices.get(size ?? ''); return cents === undefined ? [] : [{ uid, kind: 'plan' as const, currency: 'USD', cents }] })
    },
    async metrics(ref) {
      const { region, name } = at(ref), end = Math.floor(Date.now() / 1000)
      const read = async (metricName: string, unit: string, statistic: string) => {
        const { metricData = [] } = await call('lightsail', region, 'GetInstanceMetricData', { instanceName: name, metricName, period: 300, startTime: end - 3600, endTime: end, unit, statistics: [statistic] })
        return (metricData as Data[]).sort((a, b) => a.timestamp - b.timestamp).at(-1)
      }
      const [cpu, down, up] = await Promise.all([read('CPUUtilization', 'Percent', 'Average'), read('NetworkIn', 'Bytes', 'Sum'), read('NetworkOut', 'Bytes', 'Sum')]), last = cpu ?? down
      return last ? { at: last.timestamp * 1000, ...(typeof cpu?.average === 'number' ? { cpu: { value: cpu.average, at: cpu.timestamp * 1000 } } : {}), ...(typeof down?.sum === 'number' && typeof up?.sum === 'number' ? { net: { value: { down: down.sum / 300, up: up.sum / 300 }, at: down.timestamp * 1000 } } : {}) } : {}
    },
  }
}
