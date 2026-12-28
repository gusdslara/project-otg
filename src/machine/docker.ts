import type { Port } from '../../shared/contract.ts'
import type { Door, Got, System } from './system.ts'

type Data = Record<string, any>
export type Address = { port: Port; address: string; public: boolean }
/** What is taken from Docker, field by field. Commands and environment variables never enter here. */
export type Container = {
  id: string; name: string; image: string; state: 'running' | 'stopped' | 'failed' | 'starting'; since?: number; unhealthy: boolean
  /** It ended by itself, badly and not long ago. */
  fell: boolean
  /** Frozen: it holds its memory and does nothing. */
  paused: boolean
  /** It has no network of its own to measure. */
  borrows: boolean
  folder?: string; group?: string; service?: string; ports: Address[]; addresses: string[]; networks: string[]; volumes: string[]; mounts: { from: string; to: string }[]
}
/** Processor and network count up since the container started; whoever reads twice makes the difference. */
export type Usage = { cpuMs: number; ram: number; limit?: number; down: number | null; up: number | null }
export type DockerSpace = { images: { bytes: number; freeable: number }; cache: { bytes: number; freeable: number }; volumes: Map<string, number> }

const UNITS: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86_400, week: 604_800, month: 2_592_000, year: 31_536_000 }
/** "Up 3 hours (healthy)" and "Exited (137) 2 days ago" are the only place where the list tells since when. */
function age(text: string): number | undefined {
  const [, amount, unit] = /(\d+|an?|about an?|less than a) (second|minute|hour|day|week|month|year)/i.exec(text.replace(/about /i, '')) ?? []
  return unit ? (Number(amount) || 1) * UNITS[unit.toLowerCase()] * 1000 : undefined
}

export function isPublic(address: string): boolean {
  const plain = address.replace(/^\[|\]$|%.*$/g, '').replace(/^::ffff:/, '')
  if (['', '*', '0.0.0.0', '::'].includes(plain)) return true
  return !/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|fe[89ab]|f[cd])/i.test(plain)
}
/** The same port on IPv4 and on IPv6 is one line, and the open address stands over the closed one. */
export function joinPorts(ports: Address[]): Address[] {
  const found = new Map<string, Address>()
  for (const item of ports) { const before = found.get(item.port); if (!before || (item.public && !before.public)) found.set(item.port, item) }
  return [...found.values()].sort((a, b) => parseInt(a.port) - parseInt(b.port) || a.port.localeCompare(b.port))
}

/** The network of the machine or of another container, by the mode it was started with. */
export const borrows = (mode: unknown) => /^(host|container:)/.test(String(mode ?? ''))

export function containerOf(row: Data, now: number): Container {
  const status = String(row.Status ?? ''), labels: Data = row.Labels ?? {}, code = Number(/^Exited \((\d+)\)/.exec(status)?.[1] ?? 0), ago = age(status)
  // 130, 137 and 143 are how a program ends when somebody asks it to stop.
  const bad = row.State === 'dead' || row.State === 'restarting' || (row.State === 'exited' && ![0, 130, 137, 143].includes(code))
  const mounts: Data[] = Array.isArray(row.Mounts) ? row.Mounts : [], networks: Data = row.NetworkSettings?.Networks ?? {}
  return {
    id: String(row.Id), name: String(row.Names?.[0] ?? row.Id).replace(/^\//, ''), image: String(row.Image ?? '').replace(/@sha256:.*$/, ''),
    state: bad ? 'failed' : row.State === 'running' ? /health: starting/.test(status) ? 'starting' : 'running' : 'stopped',
    ...(ago === undefined ? {} : { since: Math.round((now - ago) / 1000) * 1000 }),
    unhealthy: /\(unhealthy\)/.test(status), fell: bad && (row.State === 'restarting' || (ago ?? 0) < 86_400_000), paused: row.State === 'paused', borrows: borrows(row.HostConfig?.NetworkMode),
    folder: labels['com.docker.compose.project.working_dir'], group: labels['com.docker.compose.project'], service: labels['com.docker.compose.service'],
    ports: joinPorts((Array.isArray(row.Ports) ? row.Ports : []).filter((item: Data) => item.PublicPort).map((item: Data) => ({ port: `${Number(item.PublicPort)}/${item.Type === 'udp' ? 'udp' : 'tcp'}` as Port, address: String(item.IP ?? ''), public: isPublic(String(item.IP ?? '')) }))),
    addresses: Object.values(networks).map((item: Data) => String(item.IPAddress ?? '')).filter(Boolean), networks: Object.keys(networks),
    volumes: mounts.filter(item => item.Type === 'volume').map(item => String(item.Name)), mounts: mounts.filter(item => item.Source).map(item => ({ from: String(item.Source), to: String(item.Destination) })),
  }
}

export function usageOf(stats: Data): Usage {
  const memory: Data = stats.memory_stats ?? {}, networks: Data[] = Object.values(stats.networks ?? {}), bytes = (name: string) => networks.length ? networks.reduce((sum, item) => sum + Number(item[name] ?? 0), 0) : null
  // What is only a copy of the disk goes away by itself when somebody needs the memory; "docker stats" leaves it out too.
  const used = Number(memory.usage ?? 0) - Number(memory.stats?.inactive_file ?? memory.stats?.total_inactive_file ?? 0)
  return { cpuMs: Number(stats.cpu_stats?.cpu_usage?.total_usage ?? 0) / 1e6, ram: Math.max(0, used), ...(memory.limit ? { limit: Number(memory.limit) } : {}), down: bytes('rx_bytes'), up: bytes('tx_bytes') }
}

/** Without a terminal, Docker mixes the two outputs in pieces with a header of eight bytes. */
export function demux(body: Buffer, type: string): string {
  if (type.includes('raw-stream') || (!type.includes('multiplexed') && !(body.length >= 8 && body[0] <= 2 && !body[1] && !body[2] && !body[3]))) return body.toString('utf8')
  const parts: Buffer[] = []
  for (let at = 0; at + 8 <= body.length;) { const size = body.readUInt32BE(at + 4); parts.push(body.subarray(at + 8, at + 8 + size)); at += 8 + size }
  return Buffer.concat(parts).toString('utf8')
}

const json = ({ status, body }: Got) => { if (status !== 200) throw new Error('O Docker respondeu ' + status + '.'); return JSON.parse(body.toString('utf8')) }

/** The API of Docker, or of Podman, on the socket this user already reaches. It only reads. */
export function createDocker(sys: System) {
  const runtime = sys.env.XDG_RUNTIME_DIR || '/run/user/' + sys.os.uid()
  // An address of the network, or of another machine, is not asked: the Docker of this machine is the one on its sockets.
  const chosen = sys.env.DOCKER_HOST ?? '', elsewhere = Boolean(chosen) && !chosen.startsWith('unix://')
  const doors = chosen && !elsewhere ? [chosen.slice(7)] : ['/var/run/docker.sock', runtime + '/docker.sock', runtime + '/podman/podman.sock']
  let door: Door | undefined, problem: 'missing' | 'denied' | 'elsewhere' | undefined

  /** Undefined when Docker is out of reach, and then `problem` says why. */
  async function containers(): Promise<Container[] | undefined> {
    let refused: typeof problem = elsewhere ? 'elsewhere' : 'missing'
    for (const socketPath of doors) {
      try {
        const rows = json(await sys.ask({ socketPath }, '/containers/json?all=1'))
        door = { socketPath }; problem = undefined
        return (Array.isArray(rows) ? rows : []).map(row => containerOf(row, sys.now()))
      } catch (error) { if (['EACCES', 'EPERM'].includes(String((error as NodeJS.ErrnoException).code))) refused = 'denied' }
    }
    door = undefined; problem = refused
    return undefined
  }
  const reach = () => { if (!door) throw new Error('Docker fora de alcance.'); return door }

  return {
    containers,
    problem: () => problem,
    reached: () => door !== undefined,
    usage: async (id: string) => usageOf(json(await sys.ask(reach(), '/containers/' + encodeURIComponent(id) + '/stats?stream=false&one-shot=true'))),
    /** The answer for one container has its variables: only this field is taken from it. */
    outOfMemory: async (id: string): Promise<boolean> => json(await sys.ask(reach(), '/containers/' + encodeURIComponent(id) + '/json')).State?.OOMKilled === true,
    async space(): Promise<DockerSpace> {
      const found: Data = json(await sys.ask(reach(), '/system/df', { ms: 60_000 })), rows = (value: unknown): Data[] => Array.isArray(value) ? value : []
      const add = (list: Data[], field = 'Size') => list.reduce((sum, item) => sum + Math.max(0, Number(item[field] ?? 0)), 0)
      const images = rows(found.Images), cache = rows(found.BuildCache)
      return {
        images: { bytes: Number(found.LayersSize ?? 0), freeable: Math.min(Number(found.LayersSize ?? 0), images.filter(item => !item.Containers).reduce((sum, item) => sum + Math.max(0, Number(item.Size) - Math.max(0, Number(item.SharedSize))), 0)) },
        cache: { bytes: add(cache.filter(item => !item.Shared)), freeable: add(cache.filter(item => !item.Shared && !item.InUse)) },
        volumes: new Map(rows(found.Volumes).map(item => [String(item.Name), Math.max(0, Number(item.UsageData?.Size ?? 0))])),
      }
    },
    async logs(id: string, { lines, since }: { lines: number; since?: string }): Promise<string> {
      const answer = await sys.ask(reach(), '/containers/' + encodeURIComponent(id) + '/logs?stdout=1&stderr=1&timestamps=1&tail=' + lines + (since ? '&since=' + since : ''), { ms: 10_000 })
      if (answer.status !== 200) throw new Error('O Docker respondeu ' + answer.status + '.')
      return demux(answer.body, answer.type)
    },
    /** Asks the Caddy of a container what it serves, from inside it: its address of administration does not answer from outside. */
    async inside(id: string, command: string[]): Promise<string> {
      const made = await sys.ask(reach(), '/containers/' + encodeURIComponent(id) + '/exec', { method: 'POST', body: { AttachStdout: true, AttachStderr: false, Cmd: command } })
      if (made.status !== 201) throw new Error('O Docker respondeu ' + made.status + '.')
      const answer = await sys.ask(reach(), '/exec/' + encodeURIComponent(JSON.parse(made.body.toString()).Id) + '/start', { method: 'POST', body: { Detach: false, Tty: false }, ms: 10_000 })
      return demux(answer.body, answer.type)
    },
    follow: (heard: () => void) => sys.follow(reach(), '/events?filters=' + encodeURIComponent(JSON.stringify({ type: ['container'], event: ['start', 'die', 'destroy', 'rename', 'pause', 'unpause', 'health_status'] })), heard),
  }
}
export type Docker = ReturnType<typeof createDocker>
