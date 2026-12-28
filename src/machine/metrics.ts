import type { Known, Metrics } from '../../shared/contract.ts'
import { known, lacking, type System } from './system.ts'

const SLOT_MS = 5000, SLOTS = 60
/** Between two readings closer than this, the difference of a counter says little. */
const APART_MS = 500
const BATTERY_MS = 60_000
/** The battery of a phone is of another app: when it does not answer, it is only asked again much later. */
const SILENT_MS = 6 * 3_600_000

export function parseStat(text: string): { idle: number; total: number } | undefined {
  const fields = /^cpu\s+(.+)$/m.exec(text)?.[1].trim().split(/\s+/).slice(0, 8).map(Number)
  // The time of the guests is already inside "user", so it stays out. Waiting for the disk is not work of the processor.
  return fields && fields.length >= 4 && fields.every(Number.isFinite) ? { idle: fields[3] + (fields[4] ?? 0), total: fields.reduce((sum, value) => sum + value, 0) } : undefined
}

export function parseMeminfo(text: string) {
  const rows = new Map([...text.matchAll(/^(\w+(?:\(\w+\))?):\s+(\d+)/gm)].map(([, name, value]) => [name, Number(value) * 1024]))
  const total = rows.get('MemTotal'), swap = rows.get('SwapTotal'), free = rows.get('SwapFree')
  // A kernel before 3.14 does not say how much is available.
  const available = rows.get('MemAvailable') ?? ['MemFree', 'Buffers', 'Cached'].reduce((sum, name) => sum + (rows.get(name) ?? 0), 0)
  return { ram: total ? { used: total - available, total } : undefined, swap: swap === undefined || free === undefined ? undefined : { used: swap - free, total: swap } }
}

const REAL = /^(ext[234]|xfs|btrfs|zfs|f2fs|jfs|reiserfs|bcachefs|ntfs3?|fuseblk|exfat|vfat|hfsplus|apfs)$/
/** Inside a container the root is a layer over a disk of the machine, which has no line of its own here. */
export const isLayered = (text: string) => /^\S+ \S+ \S+ \S+ \/ .* - (overlay|fuse\.fuse-overlayfs) /m.test(text)
/** Files that Docker and Podman put inside each container. They are no disk. */
const PLACED = /^\/etc\/(hosts|hostname|resolv\.conf)$/
/** The disks of the machine: one line for each, without the mounts of memory, of containers and of the network, which could hang the reading. */
export function parseMounts(text: string): string[] {
  const found = new Map<string, { mount: string; part: boolean }>()
  for (const line of text.split('\n')) {
    const [left, right] = line.split(' - ')
    if (!right) continue
    const [, , device, inner, point, options] = left.split(' '), [type, source] = right.split(' ')
    const mount = point.replace(/\\(\d{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)))
    if (!REAL.test(type) || options.split(',').includes('ro') || mount.startsWith('/var/lib/docker/') || PLACED.test(mount) || (type === 'vfat' && mount.startsWith('/boot'))) continue
    const key = type === 'zfs' ? source.split('/')[0] : type === 'btrfs' ? source : device, before = found.get(key)
    // The same disk may show also one folder of it somewhere else; the place where it is whole stands.
    const part = inner !== '/'
    if (!before || (before.part && !part) || (before.part === part && mount.length < before.mount.length)) found.set(key, { mount, part })
  }
  return [...new Set([...(isLayered(text) ? ['/'] : []), ...[...found.values()].map(({ mount }) => mount).sort((a, b) => a.length - b.length || a.localeCompare(b))])]
}

/** Where files live in memory. One mounted in two places counts once. */
export const memoryMounts = (text: string): string[] => [...new Map(text.split('\n').filter(line => / - tmpfs /.test(line)).map(line => line.split(' ')).filter(fields => fields[3] === '/').map(fields => [fields[2], fields[4]])).values()]

const VIRTUAL = /^(lo|docker|br-|veth|virbr|vnet|tun|tap|wg|tailscale|zt|cni|flannel|cali|dummy|ifb|bond|team|sit|ip6tnl|gre)/
export const isVirtual = (name: string) => VIRTUAL.test(name)
export function parseNet(text: string, physical: (name: string) => boolean) {
  const rows = [...text.matchAll(/^\s*([^\s:]+):\s*(.+)$/gm)].map(([, name, values]) => ({ name, values: values.trim().split(/\s+/).map(Number) })).filter(({ name, values }) => name !== 'lo' && values.length >= 9)
  // A machine that is itself a container has no card: its only interface looks like a virtual one.
  const cards = rows.filter(({ name }) => physical(name)), used = cards.length ? cards : rows.filter(({ name }) => !isVirtual(name))
  return used.length ? used.reduce((sum, { values }) => ({ down: sum.down + values[0], up: sum.up + values[8] }), { down: 0, up: 0 }) : undefined
}

const HOT = /^(coretemp|k10temp|zenpower|cpu_thermal|cpu-thermal|soc_thermal)$/

export function createMeter(sys: System) {
  const termux = Boolean(sys.env.TERMUX_VERSION)
  const hidden = (what: string, path: string) => termux ? lacking('denied', 'O Android não deixa ler ' + what + '.')
    : sys.missing(path) === 'denied' ? lacking('denied', 'Este usuário não pode ler ' + what + '.') : lacking('unsupported', 'Este sistema não informa ' + what + '.')
  const UNREAD = lacking('pending')
  let latest: Metrics = { at: 0, load: UNREAD, cpu: UNREAD, ram: UNREAD, swap: UNREAD, disks: UNREAD, net: UNREAD }
  let cpuBefore: { idle: number; total: number; at: number } | undefined, netBefore: { down: number; up: number; at: number } | undefined
  /** What passed in each slot of five seconds, by its number. */
  const traffic = new Map<number, [number, number]>()
  let powerAt = -Infinity, power: Pick<Metrics, 'battery' | 'temperature'> = termux ? { battery: UNREAD, temperature: UNREAD } : {}

  function load(at: number): Metrics['load'] {
    const [one, five] = (sys.read('/proc/loadavg')?.split(' ') ?? sys.os.load()).map(Number), cores = sys.os.cores()
    // Where the system does not tell, Node answers zeros.
    return Number.isFinite(one) && Number.isFinite(five) && (one || five || sys.read('/proc/loadavg')) ? known({ one, five, cores }, at) : hidden('a carga', '/proc/loadavg')
  }

  function cpu(at: number): Metrics['cpu'] {
    const text = sys.read('/proc/stat'), now = text ? parseStat(text) : sys.os.times()
    if (!now?.total) return hidden('o uso do processador', '/proc/stat')
    const before = cpuBefore
    if (before && at - before.at < APART_MS) return latest.cpu
    cpuBefore = { ...now, at }
    if (!before || now.total <= before.total) return before ? latest.cpu : UNREAD
    return known(Math.round(Math.min(100, Math.max(0, (1 - (now.idle - before.idle) / (now.total - before.total)) * 100)) * 10) / 10, at)
  }

  function memory(at: number): Pick<Metrics, 'ram' | 'swap'> {
    const text = sys.read('/proc/meminfo')
    if (text) {
      const { ram, swap } = parseMeminfo(text)
      return { ram: ram ? known(ram, at) : hidden('a memória', '/proc/meminfo'), swap: swap ? known(swap, at) : hidden('o swap', '/proc/meminfo') }
    }
    const { free, total } = sys.os.memory()
    return { ram: total ? known({ used: total - free, total }, at) : hidden('a memória', '/proc/meminfo'), swap: hidden('o swap', '/proc/meminfo') }
  }

  async function disks(at: number): Promise<Metrics['disks']> {
    const text = sys.read('/proc/self/mountinfo') ?? '', mounts = termux ? [] : parseMounts(text), layered = isLayered(text), found: { mount: string; used: number; total: number }[] = []
    for (const mount of mounts.length ? mounts : [termux ? sys.home : '/']) {
      try {
        const disk = await sys.disk(mount)
        // A volume of the container is usually a folder of the same disk that is under its root.
        const same = layered && found.some(item => item.total === disk.total && Math.abs(item.used - disk.used) <= disk.total / 1000)
        if (disk.total && !same) found.push({ mount, ...disk })
      } catch { /* Taken out while it was being read, or only a file. */ }
    }
    return found.length ? known(found, at) : lacking('error', 'Não deu para ler o espaço dos discos.')
  }

  function net(at: number): Metrics['net'] {
    const text = sys.read('/proc/net/dev'), now = text ? parseNet(text, name => sys.link('/sys/class/net/' + name + '/device') !== undefined) : undefined
    if (!now) return hidden('o uso da rede', '/proc/net/dev')
    const before = netBefore
    if (before && at - before.at < APART_MS) return latest.net
    netBefore = { ...now, at }
    // The counters start over when the machine or the card restarts.
    if (!before || now.down < before.down || now.up < before.up) return UNREAD
    const seconds = (at - before.at) / 1000, down = Math.round((now.down - before.down) / seconds), up = Math.round((now.up - before.up) / seconds)
    // A longer interval fills the slots it covers with its average, so the line of the last minutes keeps its scale.
    for (let slot = Math.max(Math.floor(before.at / SLOT_MS) + 1, Math.floor(at / SLOT_MS) - SLOTS + 1); slot <= Math.floor(at / SLOT_MS); slot++) traffic.set(slot, [down, up])
    for (const slot of traffic.keys()) if (slot <= at / SLOT_MS - SLOTS) traffic.delete(slot)
    return known({ down, up }, at)
  }

  function heat(at: number): Known<number> | undefined {
    const chips = sys.list('/sys/class/hwmon').filter(name => HOT.test(sys.read('/sys/class/hwmon/' + name + '/name')?.trim() ?? '')).map(name => sys.read('/sys/class/hwmon/' + name + '/temp1_input'))
    const zones = sys.list('/sys/class/thermal').filter(name => name.startsWith('thermal_zone')).map(name => ({ type: sys.read('/sys/class/thermal/' + name + '/type')?.trim() ?? '', temp: sys.read('/sys/class/thermal/' + name + '/temp') }))
    const named = zones.filter(({ type }) => /cpu|soc|x86_pkg|tsens/i.test(type)), rest = zones.filter(({ type }) => type === 'acpitz')
    for (const group of [chips, named.map(({ temp }) => temp), rest.map(({ temp }) => temp)]) {
      const values = group.filter(Boolean).map(text => Number(text) / 1000).filter(value => value > 0 && value < 150)
      if (values.length) return known(Math.round(Math.max(...values)), at)
    }
  }

  /** It belongs to another app, which may not be installed and then never answers: nothing else waits for it. */
  async function askPhone() {
    powerAt = Infinity
    const { code, out } = await sys.run('termux-battery-status', [], { ms: 5000 }), at = sys.now()
    try {
      const said = JSON.parse(code === 0 ? out : ''), charging = ['CHARGING', 'FULL'].includes(said.status)
      if (!Number.isFinite(said.percentage)) throw new Error('Sem a bateria.')
      power = { battery: known({ percent: said.percentage, charging, plugged: said.plugged ? said.plugged !== 'UNPLUGGED' : charging }, at), temperature: Number.isFinite(said.temperature) ? known(Math.round(said.temperature), at) : hidden('a temperatura', '') }
      powerAt = at + BATTERY_MS
    } catch {
      power = { battery: lacking('denied', 'Instale o Termux:API para ver a bateria.'), temperature: lacking('denied', 'Instale o Termux:API para ver a temperatura.') }
      powerAt = at + SILENT_MS
    }
    if (latest.at) latest = { ...latest, ...power }
  }

  /** A server has neither: the fields stay out instead of saying that something is missing. */
  function supply(at: number): typeof power {
    const temperature = heat(at)
    for (const name of sys.list('/sys/class/power_supply')) {
      const field = (what: string) => sys.read('/sys/class/power_supply/' + name + '/' + what)?.trim(), percent = Number(field('capacity') || NaN), status = field('status')
      // The battery of a mouse is of the mouse.
      if (field('type') !== 'Battery' || field('scope') === 'Device' || !Number.isFinite(percent)) continue
      return { battery: known({ percent, charging: status === 'Charging' || status === 'Full', plugged: status !== 'Discharging' }, at), ...(temperature ? { temperature } : {}) }
    }
    return temperature ? { temperature } : {}
  }

  let reading: Promise<Metrics> | undefined
  async function take(): Promise<Metrics> {
    const at = sys.now(), first = { load: load(at), cpu: cpu(at), ...memory(at), net: net(at) }
    if (at >= powerAt) { if (termux) void askPhone(); else { powerAt = at + BATTERY_MS; power = supply(at) } }
    const all = await disks(at)
    latest = { at, ...first, disks: all, ...power }
    return latest
  }

  return {
    sample: () => reading ??= take().finally(() => { reading = undefined }),
    now: () => latest,
    /** With the traffic of the last five minutes, for who opens the screen now. */
    full(): Metrics {
      if (!('value' in latest.net) || !traffic.size) return latest
      return { ...latest, net: { ...latest.net, value: { ...latest.net.value, last: [...traffic].sort(([a], [b]) => a - b).map(([, pair]) => pair) } } }
    },
  }
}
