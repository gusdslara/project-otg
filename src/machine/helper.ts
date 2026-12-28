import type { Port } from '../../shared/contract.ts'
import type { HelperService } from '../modules.ts'
import type { Site } from './caddy.ts'
import { borrows, isPublic, joinPorts, type Container, type DockerSpace } from './docker.ts'

type Data = Record<string, any>
/** "otg-admin read …" gives one JSON object in each line. What is not one is left out. */
const rows = (text: string): Data[] => text.split('\n').flatMap(line => { try { const row = JSON.parse(line); return row && typeof row === 'object' ? [row] : [] } catch { return [] } })

const SIZES: Record<string, number> = { '': 1, k: 1e3, m: 1e6, g: 1e9, t: 1e12, ki: 1024, mi: 1024 ** 2, gi: 1024 ** 3, ti: 1024 ** 4 }
/** "1.694GB (79%)" and "12.3MiB". */
export function sizeOf(text: unknown): number | undefined {
  const [, amount, unit] = /^\s*([\d.]+)\s*([kmgt]i?)?b/i.exec(String(text ?? '')) ?? []
  return amount === undefined ? undefined : Math.round(Number(amount) * SIZES[(unit ?? '').toLowerCase()])
}

/** What Docker has, for a user that does not reach its socket and accepted the reading as root. */
export async function helperContainers(helper: HelperService, now: number): Promise<Container[]> {
  return rows(await helper.read('units')).filter(row => row.kind === 'container' && typeof row.name === 'string').map(row => {
    const code = Number(row.exitCode ?? 0), started = Date.parse(row.startedAt), running = row.state === 'running'
    const bad = row.state === 'dead' || row.state === 'restarting' || (row.state === 'exited' && ![0, 130, 137, 143].includes(code))
    const ports = Object.entries((row.ports ?? {}) as Record<string, Data[] | null>).flatMap(([inner, open]) => (open ?? []).map(item => ({ port: Number(item.HostPort) + '/' + (inner.endsWith('/udp') ? 'udp' : 'tcp') as Port, address: String(item.HostIp ?? ''), public: isPublic(String(item.HostIp ?? '')) })))
    return {
      id: String(row.id), name: row.name.replace(/^\//, ''), image: String(row.image ?? '').replace(/@sha256:.*$/, ''), state: bad ? 'failed' as const : running ? row.health === 'starting' ? 'starting' as const : 'running' as const : 'stopped' as const,
      ...(running && started > 0 ? { since: started } : {}), unhealthy: row.health === 'unhealthy', fell: bad && (row.state === 'restarting' || now - started < 86_400_000), paused: row.state === 'paused', borrows: borrows(row.network),
      ...(row.folder ? { folder: row.folder } : {}), ...(row.project ? { group: row.project } : {}), ...(row.service ? { service: row.service } : {}),
      ports: joinPorts(ports), addresses: [], networks: [], volumes: [], mounts: [],
    }
  })
}

/** Docker writes three digits, so "1.69GB" only moves at each 10 MB: `step` is the least that shows. */
export type Rounded = { bytes: number; step: number }
export function roundedOf(text: unknown): Rounded | undefined {
  const bytes = sizeOf(text), [, amount, unit] = /^\s*([\d.]+)\s*([kmgt]i?)?b/i.exec(String(text ?? '')) ?? []
  if (bytes === undefined) return
  const one = SIZES[(unit ?? '').toLowerCase()]
  return { bytes, step: Math.max(1, one * 10 ** (Math.floor(Math.log10(Math.max(1, Number(amount)))) - 2)) }
}
export type HelperStats = { usage: Map<string, { cpu: number; ram: number; limit?: number; down?: Rounded; up?: Rounded }> }
/** The processor comes in hundredths of one core; here it is of the whole machine, as in every other measure. */
export async function helperStats(helper: HelperService, cores: number): Promise<HelperStats> {
  const usage: HelperStats['usage'] = new Map()
  for (const row of rows(await helper.read('stats'))) {
    if (row.kind === 'container') {
      const [ram, limit] = String(row.memory ?? '').split('/').map(sizeOf), [down, up] = String(row.net ?? '').split('/').map(roundedOf), cpu = parseFloat(row.cpu)
      if (ram !== undefined && Number.isFinite(cpu)) usage.set(String(row.name), { cpu: Math.round(cpu / cores * 10) / 10, ram, ...(limit ? { limit } : {}), ...(down && up ? { down, up } : {}) })
    }
  }
  return { usage }
}
/** Images, cache and volumes. Counting them can take minutes, so it is asked apart, only by who measures the whole disk. */
export async function helperDisk(helper: HelperService): Promise<DockerSpace | undefined> {
  const space: DockerSpace = { images: { bytes: 0, freeable: 0 }, cache: { bytes: 0, freeable: 0 }, volumes: new Map() }
  let told = false
  for (const row of rows(await helper.read('space'))) {
    if (row.kind === 'space') {
      const kind = row.type === 'Images' ? space.images : row.type === 'Build Cache' ? space.cache : undefined
      if (kind) { told = true; kind.bytes = sizeOf(row.size) ?? 0; kind.freeable = sizeOf(row.reclaimable) ?? 0 }
    }
    if (row.kind === 'volume') space.volumes.set(String(row.name), sizeOf(row.size) ?? 0)
  }
  return told ? space : undefined
}

/** The helper does not say the path nor the door, only the domain, the destination and the folder. */
export async function helperSites(helper: HelperService, secure: boolean): Promise<Site[]> {
  return rows(await helper.read('sites')).filter(row => row.kind === 'site').flatMap(row => (Array.isArray(row.hosts) ? row.hosts : []).filter((host: unknown) => typeof host === 'string' && /^[a-z0-9.-]+$/i.test(host)).flatMap((host: string): Site[] => {
    const url = (secure ? 'https://' : 'http://') + host
    const targets = (Array.isArray(row.proxy) ? row.proxy : []).flatMap((dial: unknown) => { const [, name, port] = /^(?:tcp\/)?(.*):(\d+)$/.exec(String(dial)) ?? []; return port ? [{ url, host: name.replace(/^\[|\]$/g, ''), port: Number(port) }] : [] })
    return targets.length ? targets : typeof row.root === 'string' && row.root.startsWith('/') ? [{ url, root: row.root }] : []
  }))
}
