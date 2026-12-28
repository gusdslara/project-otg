import type { CloudAbility, CloudInstance, CloudState } from '../../shared/cloud.ts'
import type { PowerAction } from '../../shared/power.ts'
import type { Data } from '../common.ts'
import { addDays } from '../../shared/finance.ts'
import { createAws, everyRegion, identity, itemsOf, payer, regionsOf } from './aws.ts'
import { createLimiter, type Limiter } from './caller.ts'
import { CloudFailure, type CloudDriver, type CostRow } from './driver.ts'

/** The tag that says whose cost it is. Amazon only tells it apart after the owner turns the tag on in the billing. */
export const COST_TAG = 'otg-maquina'
export const ec2Limiter = () => createLimiter(120)
const STATES: Record<string, CloudState> = { pending: 'starting', running: 'running', stopping: 'stopping', stopped: 'stopped', 'shutting-down': 'deleted', terminated: 'deleted' }
const VERBS: Record<PowerAction, string> = { start: 'StartInstances', stop: 'StopInstances', restart: 'RebootInstances' }

export function createEc2(open: () => Record<string, string>, limiter: Limiter = ec2Limiter()): CloudDriver {
  const call = createAws(open, limiter)
  const regions = regionsOf(open, async () => itemsOf((await call('ec2', 'us-east-1', 'DescribeRegions')).regionInfo).map(item => String(item.regionName)))
  const at = (ref: string) => {
    const [, region, id] = /^([a-z0-9-]+)\/(i-[0-9a-f]{8,20})$/.exec(ref) ?? []
    if (!id) throw new CloudFailure('not-found')
    return { region, id }
  }
  function instance(row: Data, region: string): CloudInstance {
    const tags = Object.fromEntries(itemsOf(row.tagSet).map(tag => [tag.key, String(tag.value ?? '')])), state = STATES[row.instanceState?.name] ?? 'unknown', id = String(row.instanceId)
    const links = itemsOf(row.networkInterfaceSet).map(face => face.association).filter(link => link?.publicIp)
    return { provider: 'aws-ec2', ref: region + '/' + id, uid: id, name: tags.Name || id, region, ...(row.placement?.availabilityZone ? { zone: row.placement.availabilityZone } : {}), ...(row.instanceType ? { size: row.instanceType } : {}),
      state, busy: state === 'starting' || state === 'stopping', publicIps: [...new Set([row.ipAddress, ...links.map(link => link.publicIp)].filter(Boolean))] as string[], privateIps: row.privateIpAddress ? [row.privateIpAddress] : [],
      // Amazon owns the automatic address, and gives another at the next start. While it is off there is nothing to look at.
      ...(links.length ? { ipFixed: links.every(link => link.ipOwnerId !== 'amazon') } : {}),
      guards: [...('aws:autoscaling:groupName' in tags ? ['group' as const] : []), ...(row.rootDeviceType && row.rootDeviceType !== 'ebs' ? ['local-disk' as const] : [])] }
  }
  async function rowsIn(region: string): Promise<Data[]> {
    const found: Data[] = []
    let next = ''
    for (let page = 0; page < 40; page++) {
      const answer = await call('ec2', region, 'DescribeInstances', { MaxResults: '200', ...(next ? { NextToken: next } : {}) })
      found.push(...itemsOf(answer.reservationSet).flatMap(group => itemsOf(group.instancesSet)))
      next = answer.nextToken ?? ''
      if (!next) break
    }
    return found
  }
  const inRegion = async (region: string) => (await rowsIn(region)).map(row => instance(row, region))
  async function get(ref: string) {
    const { region, id } = at(ref), answer = await call('ec2', region, 'DescribeInstances', { 'InstanceId.1': id })
    const [row] = itemsOf(answer.reservationSet).flatMap(group => itemsOf(group.instancesSet))
    if (!row) throw new CloudFailure('not-found')
    return instance(row, region)
  }
  /** The call itself, that Amazon answers without obeying. */
  async function may(ref: string, action: PowerAction): Promise<boolean | 'unknown'> {
    const { region, id } = at(ref)
    try { await call('ec2', region, VERBS[action], { 'InstanceId.1': id, DryRun: 'true' }); return 'unknown' } catch (error) {
      if (!(error instanceof CloudFailure)) throw error
      return error.tag === 'DryRunOperation' ? true : error.problem === 'denied' ? false : 'unknown'
    }
  }

  return {
    abilities: { billsWhenStopped: 'partly', restartStartsStopped: false, restart: 'clean', console: 'kept', metrics: true, snapshots: 'none', rehearses: true },
    async check(ref) {
      if (ref) {
        await get(ref)
        const [start, stop, restart] = await Promise.all((['start', 'stop', 'restart'] as const).map(action => may(ref, action)))
        return { account: '', can: { view: true, start, stop, restart, console: 'unknown', cost: 'unknown' } }
      }
      const account = await identity(call), can: Record<CloudAbility, boolean | 'unknown'> = { view: true, start: 'unknown', stop: 'unknown', restart: 'unknown', console: 'unknown', cost: 'unknown' }
      try { await everyRegion(await regions(), region => inRegion(region)) } catch (error) { if (!(error instanceof CloudFailure && error.problem === 'denied')) throw error; can.view = false }
      return { account, can }
    },
    list: async () => everyRegion(await regions(), inRegion),
    get,
    async act(ref, action) {
      const { region, id } = at(ref), { state, busy, guards } = await get(ref)
      if (action !== 'restart' && state === (action === 'stop' ? 'stopped' : 'running')) return { already: true }
      if (action === 'stop' && guards.length) throw new CloudFailure('protected')
      if (busy) throw new CloudFailure('busy')
      if (action === 'restart' && state !== 'running') throw new CloudFailure('wrong-state')
      await call('ec2', region, VERBS[action], { 'InstanceId.1': id })
      return {}
    },
    async console(ref) {
      const { region, id } = at(ref), read = (more: Data) => call('ec2', region, 'GetConsoleOutput', { InstanceId: id, ...more })
      // Only the newer machines have the last one.
      const answer = await read({ Latest: 'true' }).catch(error => { if (error instanceof CloudFailure && error.problem === 'wrong-state') return read({}); throw error })
      const text = Buffer.from(String(answer.output ?? '').replace(/\s/g, ''), 'base64').toString('utf8'), when = Date.parse(answer.timestamp)
      return text.trim() ? { text, ...(when ? { at: when } : {}) } : { missing: 'A Amazon ainda não gravou o console desta máquina. Ele aparece alguns minutos depois de ligar, parar ou reiniciar.' }
    },
    bills: async () => [await payer(call)],
    async costs({ from, to }) {
      const whose = await payer(call), { items, failed } = await everyRegion(await regions(), rowsIn), owners = new Map<string, string>()
      if (failed.length) throw new CloudFailure('unreachable', failed[0]!.reason)
      for (const row of items) { const name = itemsOf(row.tagSet).find(tag => tag.key === COST_TAG)?.value; if (name) owners.set(String(name), owners.has(String(name)) ? '' : String(row.instanceId)) }
      const rows: CostRow[] = []
      let next = ''
      for (let page = 0; ; page++) {
        const answer = await call('ce', 'us-east-1', 'GetCostAndUsage', { TimePeriod: { Start: from, End: addDays(to, 1) }, Granularity: 'MONTHLY', Metrics: ['UnblendedCost'], GroupBy: [{ Type: 'TAG', Key: COST_TAG }, { Type: 'DIMENSION', Key: 'SERVICE' }], ...(next ? { NextPageToken: next } : {}) })
        if (!Array.isArray(answer.ResultsByTime) || page >= 20) throw new CloudFailure('unreachable', 'O gasto veio num formato que o OTG não conhece.')
        for (const group of answer.ResultsByTime.flatMap((time: Data) => time.Groups ?? []) as Data[]) {
          const [key = '', service] = group.Keys ?? [], tag = String(key).slice(COST_TAG.length + 1), uid = owners.get(tag), { Amount, Unit } = group.Metrics?.UnblendedCost ?? {}
          // Without the tag, or with one that two machines have, it is of the account: nothing is divided by guess. One that no machine of these
          // regions has goes with its name, since another connection of the same bill may know it.
          rows.push({ whose, ...(uid ? { uid } : {}), ...(tag && uid !== '' ? { tag } : {}), ...(service ? { service: String(service) } : {}), amount: Amount, currency: Unit })
        }
        next = answer.NextPageToken ?? ''
        if (!next) return { source: 'aws-cost-explorer' as const, rows }
      }
    },
    async metrics(ref) {
      const { region, id } = at(ref), end = Math.floor(Date.now() / 1000)
      const read = async (MetricName: string) => {
        const { Datapoints = [] } = await call('monitoring', region, 'GetMetricStatistics', { Namespace: 'AWS/EC2', MetricName, Dimensions: [{ Name: 'InstanceId', Value: id }], StartTime: end - 3600, EndTime: end, Period: 300, Statistics: ['Average', 'Sum'] })
        return (Datapoints as Data[]).map(point => ({ ...point, at: typeof point.Timestamp === 'number' ? point.Timestamp * 1000 : Date.parse(point.Timestamp) }) as Data).sort((a, b) => a.at - b.at).at(-1)
      }
      const [cpu, down, up] = await Promise.all(['CPUUtilization', 'NetworkIn', 'NetworkOut'].map(read)), at_ = cpu?.at ?? down?.at
      return at_ ? { at: at_, ...(typeof cpu?.Average === 'number' ? { cpu: { value: cpu.Average, at: cpu.at } } : {}), ...(typeof down?.Sum === 'number' && typeof up?.Sum === 'number' ? { net: { value: { down: down.Sum / 300, up: up.Sum / 300 }, at: down.at } } : {}) } : {}
    },
  }
}
