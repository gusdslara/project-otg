import { statSync } from 'node:fs'
import { basename } from 'node:path'
import type { Consumer, Known, ProjectUsage, Ready, Unit } from '../../shared/contract.ts'
import type { HostContext, ProjectPlace } from '../modules.ts'
import { LOCKED_HERE } from '../routes.ts'
import { readSites, type Site } from './caddy.ts'
import { createDocker, joinPorts, type Address, type Container, type DockerSpace } from './docker.ts'
import { helperContainers, helperDisk, helperSites, helperStats, type HelperStats, type Rounded } from './helper.ts'
import { memoryMounts, parseNet } from './metrics.ts'
import { agentOf, brandOf, containerIn, createProcesses, groupOf, titleOf, type Process } from './processes.ts'
import { readServices, readSockets, type Listening, type Service } from './services.ts'
import { each, known, lacking, type System } from './system.ts'

/** A unit with what only this module needs to know about it. */
export type Piece = { unit: Unit; container?: Container; service?: Service; pid?: number; fell?: boolean; unhealthy?: boolean }
/** Who is using the machine, still with the project, so each person sees only what is theirs. */
export type Row = { key: string; kind: Consumer['kind']; name: string; brand?: string; project: string | null; ram: number | null; cpu: number | null; down: number | null; up: number | null; limit?: number; sessions?: number; /** Why a container has no network: nothing tells it, or only in round numbers. */ flow?: 'borrowed' | 'rounded' }

const LOCAL = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1|::|host\.docker\.internal|172\.17\.0\.1|)$/
/** Each question to Caddy leaves a line in its log. */
const SITES_MS = 120_000, SITES_IDLE_MS = 600_000, JOURNAL_MS = 600_000
/** Between two readings closer than this, the difference of a counter says nothing. */
const APART_MS = 500
/** "docker stats" and the sizes that come with it are heavy, and are asked as root: only for what this user cannot read by itself, and seldom with nobody looking. */
const STATS_MS = 25_000, STATS_IDLE_MS = 5 * 60_000, STATS_OLD_MS = 11 * 60_000
/** How long the last list of the helper stands when it does not answer. */
const HELD_MS = 10 * 60_000
const add = (a: number | null, b: number | null) => a === null ? b : b === null ? a : a + b
const serviceIn = (cgroup: string) => /^(.*?\.service)(\/|$)/.exec(cgroup.replace(/^(\/user\.slice\/user-\d+\.slice\/user@\d+\.service)(?=\/)/, whole => whole.replace('.service', '.manager')))?.[1].replace('.manager', '.service')

/** The project whose folder holds this path; inside one another, the innermost. */
export function projectIn(projects: ProjectPlace[], path: string | undefined): ProjectPlace | undefined {
  if (!path) return
  return projects.filter(item => path === item.path || path.startsWith(item.path.replace(/\/$/, '') + '/')).sort((a, b) => b.path.length - a.path.length)[0]
}

export function createUnits(sys: System, context: Pick<HostContext, 'projects' | 'services' | 'locks' | 'config'>, watched: () => boolean) {
  const docker = createDocker(sys), readProcesses = createProcesses(sys)
  type Trouble = ReturnType<typeof docker.problem> | 'silent'
  let pieces: Piece[] = [], rows: Row[] = [], held: { containers: Container[]; helped: boolean; problem?: Trouble; systemd: boolean } = { containers: [], helped: false, systemd: false }
  let sites: { at: number; list?: Site[] } = { at: -Infinity }, journal = { at: -Infinity, open: false }, stats: (HelperStats & { at: number }) | undefined, statsAt = -Infinity, heardAt = -Infinity
  let measuredAt = 0, scannedAt = 0, lookedAt = 0, helperLevel: 'none' | 'read' | 'full' = 'none'
  const counters = new Map<string, { cpuMs: number; down: number | null; up: number | null; at: number }>()
  /** Whether a container that ended with 137 was cut by the lack of memory: asked once for each time it ended. */
  const cut = new Map<string, boolean>()
  let volumes = new Map<string, number>()

  /** Changes nothing here: who is measuring meanwhile goes on with the list from before. */
  async function readContainers(): Promise<{ list: Container[]; helped: boolean; problem?: Trouble }> {
    const direct = await docker.containers(), problem = docker.problem(), helper = context.services.helper
    if (direct) return { list: direct, helped: false }
    if (!helper || helperLevel === 'none') return { list: [], helped: false, problem }
    try {
      const list = await helperContainers(helper, sys.now())
      heardAt = sys.now()
      return { list, helped: true, problem }
    } catch { return held.helped && sys.now() - heardAt < HELD_MS ? { list: held.containers, helped: true, problem } : { list: [], helped: false, problem: 'silent' } }
  }

  /** The control group of a container and its first process, which any user may read. Docker is not needed for that. */
  function insides(processes: Process[]): Map<string, { group: string; pid: number }> {
    const found = new Map<string, { group: string; pid: number }>(), of = new Map(processes.map(item => [item.pid, containerIn(item.cgroup)]))
    for (const { pid, parent, cgroup } of processes) {
      const id = of.get(pid)
      if (id && of.get(parent) !== id && !found.has(id)) found.set(id, { group: cgroup.slice(0, cgroup.indexOf(id) + id.length) + (cgroup.includes(id + '.scope') ? '.scope' : ''), pid })
    }
    return found
  }
  const anchors = new Map<string, { bytes: number; at: number; exact: boolean }>()
  /** The speed of a counter that only shows round numbers. It counts from one change to the next; until one is seen, nobody knows, and that is not zero. */
  function pace(key: string, now: Rounded | undefined, at: number): number | null {
    const before = anchors.get(key)
    if (!now) return null
    if (!before || now.bytes < before.bytes) { anchors.set(key, { bytes: now.bytes, at, exact: false }); return null }
    const seconds = (at - before.at) / 1000, moved = now.bytes - before.bytes
    if (seconds <= 0) return null
    if (!moved) return now.step / seconds < 1 ? 0 : null
    anchors.set(key, { bytes: now.bytes, at, exact: true })
    return before.exact || moved >= 10 * now.step ? Math.round(moved / seconds) : null
  }
  let paces = new Map<string, { down: number | null; up: number | null }>()
  /** Only when a container does not show its use to this user, as in a system with the first version of the control groups. */
  async function askStats(list: Container[], inside: ReturnType<typeof insides>) {
    const at = sys.now(), helper = context.services.helper
    if (!helper || at - statsAt < (watched() ? STATS_MS : STATS_IDLE_MS) || list.every(item => item.state !== 'running' || groupUsage(inside.get(item.id)?.group))) return
    statsAt = at
    const said = await helperStats(helper, sys.os.cores()).catch(() => undefined)
    if (!said) return
    const now = sys.now()
    paces = new Map([...said.usage].map(([name, { down, up }]) => [name, { down: pace(name + ' down', down, now), up: pace(name + ' up', up, now) }]))
    for (const key of anchors.keys()) if (!said.usage.has(key.replace(/ (down|up)$/, ''))) anchors.delete(key)
    stats = { ...said, at: now }
  }

  async function readAddresses(containers: Container[], sockets: Listening[] | undefined): Promise<Site[] | undefined> {
    if (sys.now() - sites.at < (watched() ? SITES_MS : SITES_IDLE_MS)) return sites.list
    const found = await readSites(sys, docker, containers, typeof context.config.caddyAdmin === 'string' ? context.config.caddyAdmin : undefined)
    let list = found?.sites
    const helper = context.services.helper
    if (!list && helper && helperLevel !== 'none') list = await helperSites(helper, sockets?.some(item => item.port === '443/tcp') !== false).then(items => items.length ? items : undefined).catch(() => undefined)
    if (!list && sys.has('dev-proxy')) {
      const { code, out } = await sys.run('dev-proxy', ['status', '--json'], { ms: 3000 })
      try { const said = JSON.parse(code === 0 ? out : ''); if (said.domain) list = (said.groups ?? []).flatMap((group: { services?: { slug?: string; port?: number }[] }) => group.services ?? []).filter((item: { slug?: string }) => item.slug).map((item: { slug: string; port: number }) => ({ url: 'https://' + said.domain + '/p/' + item.slug + '/', port: item.port })) } catch { /* It is another program with this name. */ }
    }
    sites = { at: sys.now(), list }
    return list
  }

  async function readsJournal(): Promise<boolean> {
    if (sys.now() - journal.at < JOURNAL_MS) return journal.open
    const { code } = sys.has('journalctl') ? await sys.run('journalctl', ['--system', '-q', '-n', '1', '-o', 'cat', '--no-pager'], { ms: 4000 }) : { code: null }
    journal = { at: sys.now(), open: code === 0 }
    return journal.open
  }

  /** What can be done from here with a unit, or the reason of the lock. */
  function allowed({ service, container }: Pick<Piece, 'service' | 'container'>, state: Unit['state'], own: boolean, helped: boolean): Pick<Unit, 'actions' | 'locked'> {
    const canLog = container ? true : service ? service.scope === 'user' ? sys.has('journalctl') : journal.open || helperLevel !== 'none' : false
    const logs = canLog ? ['logs' as const] : []
    if (!context.locks().ops) return { actions: logs, locked: LOCKED_HERE }
    if (container?.paused) return { actions: logs, locked: 'Este contêiner está pausado. Para continuar, use docker unpause no terminal da máquina.' }
    if ((container && helped && helperLevel !== 'full') || (service?.scope === 'system' && helperLevel !== 'full')) return { actions: logs, locked: helperLevel === 'read' ? 'O OTG só pode ver nesta máquina.' : 'Só root controla este serviço. Falta o ajudante com root nesta máquina.' }
    if (own) return { actions: logs, locked: 'Este serviço é o próprio OTG. Use o terminal da máquina.' }
    // Stopping these would close the way in to the machine.
    const keep = (service && /^(sshd?|systemd-.*|dbus.*)$/.test(service.name))
    return { actions: [...logs, ...(state === 'running' || state === 'starting' ? keep ? ['restart' as const] : ['restart' as const, 'stop' as const] : ['start' as const])] }
  }

  async function look() {
    const projects = context.projects(), helper = context.services.helper, began = sys.now()
    helperLevel = helper ? await helper.level().catch(() => 'none' as const) : 'none'
    const [{ list: containers, helped, problem }, managers, sockets] = await Promise.all([readContainers(), readServices(sys), readSockets(sys), readsJournal()]), services = [...managers.system ?? [], ...managers.user ?? []]
    for (const item of containers) {
      if (item.state !== 'stopped' || !docker.reached() || item.since === undefined) continue
      const key = item.id + ':' + Math.round(item.since / 3_600_000)
      if (!cut.has(key)) cut.set(key, sys.now() - item.since < 86_400_000 && await docker.outOfMemory(item.id).catch(() => false))
      if (cut.get(key)) { item.state = 'failed'; item.fell = true }
    }
    const list = await readAddresses(containers, sockets), processes = await readProcesses(false), byPid = new Map(processes.map(item => [item.pid, item]))
    if (helped) await askStats(containers, insides(processes))
    const self = serviceIn(groupOf(sys.read('/proc/self/cgroup')))
    const published = new Set(containers.flatMap(item => item.ports.map(({ port }) => port)))

    /** The ports of each service and the ones of a process that no service owns. */
    const ofService = new Map<string, Address[]>(), ofProcess = new Map<number, Address[]>()
    const listeners = new Set((sockets ?? []).flatMap(item => item.pid ?? []))
    for (const { pid, process: _name, cgroup: told, ...address } of sockets ?? []) {
      const process = pid === undefined ? undefined : byPid.get(pid), cgroup = (told ?? process?.cgroup ?? '').replace(/\.socket$/, '.service'), service = serviceIn(cgroup), owner = service && services.find(item => item.cgroup === service || (!item.cgroup && service.endsWith('/' + item.id.split(':')[1])) || (told?.endsWith('.socket') && service === '/system.slice/' + item.name + '.service'))
      if (containerIn(cgroup) || (/\/docker\.service/.test(cgroup) && published.has(address.port))) continue
      // The service of the OTG holds what it starts, such as the server of a project. Only its own port is of the service.
      if (owner && !(self === service && pid !== owner.pid)) { ofService.set(owner.id, [...ofService.get(owner.id) ?? [], address]); continue }
      if (!process || agentOf(process)) continue
      let top = process
      for (let next = byPid.get(top.parent); next && listeners.has(next.pid) && !agentOf(next) && next.pid !== globalThis.process.pid; next = byPid.get(next.parent)) top = next
      if (top.pid !== globalThis.process.pid) ofProcess.set(top.pid, [...ofProcess.get(top.pid) ?? [], address])
    }

    const next: Piece[] = containers.map(container => {
      const project = projectIn(projects, container.folder)
      return { container, fell: container.fell, unhealthy: container.unhealthy, unit: {
        id: 'docker:' + container.name, kind: 'container', name: container.name, brand: brandOf(container.image, container.service), image: container.image, project: project?.id ?? null, ...(container.group ? { group: container.group } : {}),
        ports: container.ports, urls: [], state: container.state, ...(container.since ? { since: container.since } : {}), ...(container.volumes.some(name => volumes.has(name)) ? { volumeBytes: container.volumes.reduce((sum, name) => sum + (volumes.get(name) ?? 0), 0) } : {}),
        ...allowed({ container }, container.state, false, helped),
      } }
    })
    for (const service of services) {
      const ports = joinPorts(ofService.get(service.id) ?? []), folder = service.folder && service.folder !== sys.home ? service.folder : byPid.get(service.pid)?.folder, project = projectIn(projects, folder), brand = brandOf(service.name)
      const noise = /^(systemd-|user@|user-runtime-dir@|getty@|serial-getty@|snapd|cloud-|containerd$|dbus)/.test(service.name)
      const matters = Boolean(project) || (!noise && (service.own || Boolean(brand) || ports.length > 0 || /^sshd?$/.test(service.name) || (service.state === 'failed' && service.scope === 'system' && service.enabled)))
      // A command that ended with an error, like tests that did not pass, is an answer to who ran it, and not a service that fell.
      if (service.passing && service.state === 'failed') continue
      // A task that runs and ends is not something that is on, unless it went wrong.
      if (!matters || (service.oneshot && service.state !== 'failed') || (service.state === 'stopped' && !service.enabled && !project)) continue
      next.push({ service, fell: service.state === 'failed', unit: {
        id: service.id, kind: 'service', name: service.name, ...(brand ? { brand } : {}), project: project?.id ?? null, ports, urls: [], state: service.state, ...(service.since ? { since: service.since } : {}), ...allowed({ service }, service.state, service.cgroup !== '' && service.cgroup === self, helped),
      } })
    }
    for (const [pid, ports] of ofProcess) {
      const process = byPid.get(pid)!, project = projectIn(projects, process.folder), brand = brandOf(titleOf(process), process.args[0], process.name)
      const canLog = logFile(sys, pid) !== undefined
      next.push({ pid, unit: { id: 'pid:' + pid, kind: 'process', name: titleOf(process), ...(brand ? { brand } : {}), project: project?.id ?? null, ports: joinPorts(ports), urls: [], state: 'running',
        actions: canLog ? ['logs' as const] : [], ...(context.locks().ops ? {} : { locked: LOCKED_HERE }) } })
    }

    const folders = new Map<string, Piece>()
    for (const site of list ?? []) {
      if (site.root) {
        let piece = folders.get(site.root)
        if (!piece) {
          const project = projectIn(projects, site.root)
          piece = { unit: { id: 'static:' + site.root, kind: 'static', name: project?.name ?? (basename(site.root.replace(/\/(dist|build|public|out|www|html|current)\/?$/, '')) || new URL(site.url).hostname), project: project?.id ?? null, ports: [], urls: [], state: 'running', actions: [] } }
          folders.set(site.root, piece); next.push(piece)
        }
        piece.unit.urls.push(site.url)
        continue
      }
      const same = LOCAL.test(site.host ?? '') ? next.filter(({ unit }) => unit.ports.some(({ port }) => port === site.port + '/tcp'))
        : next.filter(({ container }) => container && (container.name === site.host || container.addresses.includes(site.host!) || container.service === site.host))
      // Two projects may have a service called "web": without the exact name, nobody gets the address.
      const target = same.length > 1 ? same.find(({ container }) => container?.name === site.host) : same[0]
      if (target && !target.unit.urls.includes(site.url)) target.unit.urls.push(site.url)
    }
    for (const { unit } of next) {
      const before = pieces.find(item => item.unit.id === unit.id)?.unit
      if (before) for (const field of ['ram', 'cpu', 'net'] as const) if (before[field] !== undefined) (unit as Record<typeof field, unknown>)[field] = unit.state === 'running' || unit.state === 'starting' ? before[field] : null
      // Who answers the whole address does not need each of the paths in it.
      unit.urls = unit.urls.filter(url => !unit.urls.some(other => other !== url && url.startsWith(other + '/'))).sort((a, b) => a.length - b.length || a.localeCompare(b))
    }
    // All at once, so no measure takes half of each look.
    held = { containers, helped, problem, systemd: Boolean(managers.system || managers.user) }; pieces = next
    scannedAt = sys.now(); lookedAt = began
  }

  /** The difference between two readings of a counter, by second. */
  function rate(key: string, now: { cpuMs: number; down: number | null; up: number | null }, at: number) {
    const before = counters.get(key)
    counters.set(key, { ...now, at })
    if (!before || at <= before.at || now.cpuMs < before.cpuMs) return { cpu: null, down: null, up: null }
    const seconds = (at - before.at) / 1000, by = (field: 'down' | 'up') => now[field] === null || before[field] === null || now[field] < before[field] ? null : Math.round((now[field] - before[field]) / seconds)
    return { cpu: Math.min(100, (now.cpuMs - before.cpuMs) / 10 / seconds / sys.os.cores()), down: by('down'), up: by('up') }
  }
  function groupUsage(cgroup: string | undefined): { cpuMs: number; ram: number; limit?: number } | undefined {
    if (!cgroup) return
    const at = '/sys/fs/cgroup' + cgroup, used = Number(sys.read(at + '/memory.current') ?? NaN), spent = Number(/^usage_usec (\d+)/m.exec(sys.read(at + '/cpu.stat') ?? '')?.[1] ?? NaN)
    if (!Number.isFinite(used) || !Number.isFinite(spent)) return
    const limit = Number(sys.read(at + '/memory.max') ?? NaN)
    return { cpuMs: spent / 1000, ...(limit > 0 && Number.isFinite(limit) ? { limit } : {}), ram: Math.max(0, used - Number(/^inactive_file (\d+)/m.exec(sys.read(at + '/memory.stat') ?? '')?.[1] ?? 0)) }
  }

  async function measure() {
    if (measuredAt && sys.now() >= measuredAt && sys.now() - measuredAt < APART_MS) return
    const { containers, helped } = held, at = sys.now(), projects = context.projects(), names = new Map(projects.map(item => [item.id, item.name])), processes = await readProcesses(true), byPid = new Map(processes.map(item => [item.pid, item]))
    const elapsed = measuredAt ? (at - measuredAt) / 1000 : 0, cores = sys.os.cores(), found = new Map<string, Row & { unit?: string }>()
    const share = (ms: number) => elapsed > 0 ? Math.min(100, ms / 10 / elapsed / cores) : null
    const running = containers.filter(item => item.state === 'running' || item.state === 'starting' || item.paused), inside = helped ? insides(processes) : undefined, listed = new Set(containers.map(item => item.id))
    const shownServices = pieces.filter(({ service }) => service?.cgroup), byGroup = new Map(shownServices.map(piece => [piece.service!.cgroup, piece])), servers = new Map(pieces.filter(({ pid }) => pid !== undefined).map(piece => [piece.pid!, piece]))

    const ofUnit = ({ unit }: Piece): Row & { unit: string } => unit.project ? { key: unit.id, unit: unit.id, kind: 'project', name: names.get(unit.project) ?? unit.project, project: unit.project, ram: null, cpu: null, down: null, up: null }
      : { key: unit.id, unit: unit.id, kind: 'unit', name: unit.name, brand: unit.brand, project: null, ram: null, cpu: null, down: null, up: null }
    const blank = { ram: null, cpu: null, down: null, up: null }
    await each(running, 16, async container => {
      const piece = pieces.find(item => item.container?.id === container.id)
      if (!piece) return
      const row = ofUnit(piece)
      // Who does not show its use now is still on the list: "not measured" is not the same as "off".
      found.set(row.key, row)
      if (container.borrows) row.flow = 'borrowed'
      if (inside) {
        const first = inside.get(container.id), usage = groupUsage(first?.group), said = stats && at - stats.at < STATS_OLD_MS ? stats.usage.get(container.name) : undefined
        const net = first && !container.borrows ? parseNet(sys.read('/proc/' + first.pid + '/net/dev') ?? '', name => /^eth\d/.test(name)) : undefined, own = { down: net?.down ?? null, up: net?.up ?? null }
        if (usage) Object.assign(row, { ram: usage.ram, limit: usage.limit, ...rate(container.id, { ...usage, ...own }, at) })
        else {
          const { down, up } = rate(container.id, { cpuMs: 0, ...own }, at)
          Object.assign(row, { down, up }, said && { ram: said.ram, cpu: said.cpu, limit: said.limit })
        }
        if (!net && !container.borrows && said) { row.flow = 'rounded'; Object.assign(row, paces.get(container.name)) }
      } else {
        const usage = await docker.usage(container.id).catch(() => undefined)
        if (!usage) return
        Object.assign(row, { ram: usage.ram, limit: usage.limit, ...rate(container.id, usage, at) })
      }
    })

    /** Whose each process is. What an agent starts is of the agent, except the server of a project, which stays on after it. */
    const owners = new Map<number, { row: string; passes: boolean } | null>()
    function ownerOf(process: Process, depth = 0): { row: string; passes: boolean } | null {
      const known = owners.get(process.pid)
      if (known !== undefined) return known
      owners.set(process.pid, null)
      const container = containerIn(process.cgroup), parent = depth < 64 ? byPid.get(process.parent) : undefined, above = parent ? ownerOf(parent, depth + 1) : null
      const give = (row: Row, passes = false) => { if (!found.has(row.key)) found.set(row.key, row); return { row: row.key, passes } }
      const agent = agentOf(process), server = servers.get(process.pid), service = byGroup.get(serviceIn(process.cgroup) ?? ''), project = projectIn(projects, process.folder)
      const owner = container && listed.has(container) ? null
        : server ? give(ofUnit(server), true)
        : agent && !(above?.passes && above.row.startsWith('agent:')) ? give({ key: 'agent:' + agent.id + ':' + (project?.id ?? ''), kind: 'agent', name: agent.name, brand: agent.id, project: project?.id ?? null, sessions: 0, ...blank }, true)
        : above?.passes ? above
        : service ? give(ofUnit(service))
        : project ? give({ key: 'work:' + project.id, kind: 'project', name: project.name, project: project.id, ...blank })
        : give({ key: 'process:' + process.name, kind: 'process', name: process.name, brand: brandOf(process.name), project: null, ...blank })
      owners.set(process.pid, owner)
      if (owner && agent && owner.row.startsWith('agent:') && !(above?.passes && above.row === owner.row)) { const row = found.get(owner.row)!; row.sessions = (row.sessions ?? 0) + 1 }
      return owner
    }
    const shared = new Set<string>()
    for (const process of processes) {
      const owner = ownerOf(process), row = owner && found.get(owner.row)
      if (!row) continue
      row.ram = (row.ram ?? 0) + process.ram
      row.cpu = add(row.cpu, share(process.spentMs))
      const group = serviceIn(process.cgroup)
      if (group && byGroup.has(group) && row.unit !== byGroup.get(group)!.unit.id) shared.add(group)
    }
    for (const [group, piece] of byGroup) {
      const usage = piece.unit.state === 'running' || piece.unit.state === 'starting' ? groupUsage(group) : undefined
      if (!usage) continue
      const { cpu } = rate(group, { ...usage, down: null, up: null }, at), row = found.get(piece.unit.id) ?? ofUnit(piece)
      // The group counts also what an agent does inside it, which is already in the line of the agent.
      if (!shared.has(group)) { row.ram = usage.ram; row.cpu = cpu; found.set(row.key, row) }
    }
    // Files kept in memory, such as the ones of /dev/shm, take RAM and are of no process.
    let files = 0
    for (const mount of memoryMounts(sys.read('/proc/self/mountinfo') ?? '')) files += await sys.disk(mount).then(({ used }) => used, () => 0)
    if (files >= 16 * 1024 * 1024) found.set('memory-files', { key: 'memory-files', kind: 'process', name: 'Arquivos em memória', project: null, ...blank, ram: files })
    const live = new Set([...running.map(item => item.id), ...byGroup.keys()])
    for (const key of counters.keys()) if (!live.has(key)) counters.delete(key)
    const tidy = (value: number | null) => value === null ? null : Math.round(value * 10) / 10
    rows = [...found.values()].map(row => ({ ...row, cpu: tidy(row.cpu), ram: row.ram === null ? null : Math.round(row.ram) }))
    for (const { unit } of pieces) {
      if (unit.kind === 'static') continue
      const row = rows.find(item => item.key === unit.id)
      Object.assign(unit, { ram: row?.ram ?? null, cpu: row?.cpu ?? null, net: row && row.down !== null && row.up !== null ? { down: row.down, up: row.up } : null })
    }
    measuredAt = at
  }

  let looking: Promise<void> | undefined, measuring: Promise<void> | undefined
  return {
    scan: () => looking ??= look().finally(() => { looking = undefined }),
    measure: () => measuring ??= measure().finally(() => { measuring = undefined }),
    pieces: () => pieces, rows: () => rows, scannedAt: () => scannedAt, /** When the last look began: what happened after that may not be in it. */ lookedAt: () => lookedAt, sites: () => sites.list, docker, viaHelper: () => held.helped, journal: () => journal.open,
    /** Asked again at the next look: something changed that may have changed the addresses too. */
    refreshSites() { sites.at = -Infinity },
    setVolumes(found: Map<string, number>) { volumes = found },
    /** The sizes of images and volumes take long to count, so this is only for who measures the whole disk. */
    async helperSpace(): Promise<DockerSpace | undefined> {
      const helper = context.services.helper
      return held.helped && helper ? helperDisk(helper).catch(() => undefined) : undefined
    },
    usage(project: string): Pick<ProjectUsage, 'cpu' | 'ram' | 'net'> | undefined {
      const mine = rows.filter(row => row.project === project && row.kind === 'project')
      if (!mine.length) return
      const sum = (field: 'cpu' | 'ram' | 'down' | 'up') => mine.reduce<number | null>((all, row) => add(all, row[field]), null)
      const cpu = sum('cpu'), ram = sum('ram'), down = sum('down'), up = sum('up'), total = sys.os.memory().total
      const limits = mine.map(row => row.limit), limit = limits.every(value => value && value < total) ? (limits as number[]).reduce((all, value) => all + value, 0) : undefined
      const pending = lacking('pending') as Known<never>
      return {
        cpu: cpu === null ? pending : known(tidyUp(cpu), measuredAt), ram: ram === null ? pending : known({ used: ram, ...(limit ? { limit } : {}) }, measuredAt),
        net: down !== null && up !== null ? known({ down, up, source: 'container' }, measuredAt) : mine.some(row => row.flow === 'rounded') ? lacking('pending', 'O Docker só mostra aqui a rede arredondada: a velocidade aparece quando o número mudar.')
          : mine.some(row => row.key.startsWith('docker:') && !row.flow) ? pending : mine.some(row => row.flow === 'borrowed') ? lacking('unsupported', 'Este contêiner usa a rede da máquina, sem conta separada.') : lacking('unsupported', 'O sistema não separa a rede de serviços e processos.'),
      }
    },
    features(): { docker: Ready; services: Ready; caddy: Ready } {
      const waiting = { ready: false, reason: 'Ainda medindo.' }
      if (!scannedAt) return { docker: waiting, services: waiting, caddy: waiting }
      return {
        docker: docker.reached() || held.helped ? { ready: true } : { ready: false, reason: held.problem === 'silent' ? 'O ajudante com root não respondeu sobre o Docker. O OTG tenta de novo sozinho.' : held.problem === 'elsewhere' ? 'DOCKER_HOST aponta para outro endereço, e o OTG só lê o Docker pelo socket desta máquina.' : held.problem === 'denied' ? 'O usuário do OTG não tem acesso ao Docker. Aceite a leitura com root nesta máquina para ver contêineres, endereços e logs.' : 'O Docker não está instalado ou não está rodando.' },
        services: held.systemd ? { ready: true } : { ready: false, reason: 'Esta máquina não usa systemd: só aparecem os processos.' },
        caddy: sites.list ? { ready: true } : { ready: false, reason: 'Não encontrei um Caddy que responda ao OTG nesta máquina.' },
      }
    },
  }
}
const tidyUp = (value: number) => Math.round(value * 10) / 10
export type Units = ReturnType<typeof createUnits>

/** Opening a pipe with a name would wait for somebody to write in it. */
const isFile = (path: string) => { try { return statSync(path).isFile() } catch { return false } }
/** A server started by hand usually writes in a file. What goes to a terminal or to another program cannot be read from outside. */
export function logFile(sys: System, pid: number): string | undefined {
  const target = sys.link('/proc/' + pid + '/fd/1')
  return target?.startsWith('/') && !/^\/(dev|proc|sys)\//.test(target) && !target.endsWith(' (deleted)') && isFile(target) ? target : undefined
}
