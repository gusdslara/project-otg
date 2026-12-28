import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, relative } from 'node:path'
import { promisify } from 'node:util'
import type { Project } from './agents.ts'
import { HttpError, id, object, string, type Data } from './common.ts'
import { bridgeOf } from './dev/bridge.ts'
import type { Row } from './dev/servers.ts'
import { mask } from './kanban/text.ts'

const exec = promisify(execFile)

export type ServerKind = 'frontend' | 'backend' | 'database' | 'service'

export type RuntimeServer = {
  port: number
  address: string
  pid: number
  process: string
  command: string
  cwd: string
  projectId: string | null
  projectName: string | null
  kind: ServerKind
  managed: boolean
}

export type RuntimeContainer = {
  id: string
  name: string
  image: string
  state: string
  status: string
  ports: string
  /** Only containers created from a registered project can be read or controlled remotely. */
  controllable: boolean
  projectId: string | null
}

export type RuntimeTunnel = {
  id: string
  localPort: number
  remotePort: number
  target: string
  url: string
  pid: number | null
  startedAt: number
  status: 'active' | 'closed' | 'error'
  lastError: string | null
}

export type ManagedProcess = {
  id: string
  project: string
  projectName: string
  command: string
  pid: number | null
  startedAt: number
  running: boolean
  exitCode: number | null
}

type TunnelRecord = RuntimeTunnel & {
  child?: ChildProcess
  /** How many times in a row it fell, and when it tries again. */
  falls: number
  again?: NodeJS.Timeout
}

/** After a fall the wait doubles, up to a few minutes. An ssh that did not leave in settleMs is an open tunnel. The tests change them. */
export const tunnelTiming = { againMs: 5000, mostMs: 5 * 60_000, settleMs: 800 }
const CONTAINER_ID_RE = /^[a-z0-9][a-z0-9_.-]{0,127}$/i
const SSH_USER_HOST_RE = /^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9.-]*$/i
const SSH_ALIAS_RE = /^[a-z0-9][a-z0-9._-]*$/i
const BIND_ADDR_RE = /^[a-z0-9.:*_-]+$/i

const DATABASE_PORTS = new Set([5432, 3306, 6379, 27017])
const FRONTEND_PORTS = new Set([5173, 5174, 3000, 4200, 4321])
const BACKEND_PORTS = new Set([8000, 8080, 8787, 9000])

const DATABASE_RE = /\b(postgres|postgresql|mysql|mariadb|redis|redis-server|mongod|mongodb)\b/i
const FRONTEND_RE = /\b(vite|next|next-server|nuxt|nuxi|svelte|svelte-kit|angular|ng|webpack|parcel|astro|storybook)\b/i
const BACKEND_RE = /\b(node|bun|go|java|python|python3|uvicorn|gunicorn|cargo|ruby|php|dotnet)\b/i

function findBinary(name: string): string | undefined {
  const pathEnv = process.env.PATH ?? ''
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, name)
    try {
      if (statSync(candidate).isFile()) {
        accessSync(candidate, constants.X_OK)
        return candidate
      }
    } catch {
      // Ignore missing or non-executable entries.
    }
  }
  return undefined
}

/** The command line of any program of the machine goes to the screen, so what looks like a credential stays out of it. */
const shown = (command: string) => mask(command).replace(/(--?[\w-]*(?:token|secret|passw(?:or)?d|api-?key|senha)[\w-]*)[ =]+(?!-)\S+/gi, '$1 [segredo]')

function belongs(directory: string, project: Project): boolean {
  try {
    const rel = relative(project.cwd, realpathSync(directory))
    return rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !isAbsolute(rel)
  } catch {
    return false
  }
}

function matchProject(cwd: string, projects: Map<string, Project>): Project | undefined {
  let matched: Project | undefined
  for (const project of projects.values()) {
    if (belongs(cwd, project) && (!matched || project.cwd.length > matched.cwd.length)) {
      matched = project
    }
  }
  return matched
}

function classifyKind(processName: string, command: string, port: number): ServerKind {
  const text = `${processName} ${command}`
  if (DATABASE_RE.test(text) || DATABASE_PORTS.has(port)) return 'database'
  if (FRONTEND_RE.test(text) || FRONTEND_PORTS.has(port)) return 'frontend'
  if (BACKEND_RE.test(text) || BACKEND_PORTS.has(port)) return 'backend'
  return 'service'
}

function readProcStatIds(pid: number): { ppid: number; pgrp: number } | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const closeParen = stat.lastIndexOf(')')
    if (closeParen < 0) return undefined
    const fields = stat.slice(closeParen + 2).trim().split(/\s+/)
    const ppid = Number(fields[1])
    const pgrp = Number(fields[2])
    if (!Number.isSafeInteger(ppid) || !Number.isSafeInteger(pgrp)) return undefined
    return { ppid, pgrp }
  } catch {
    return undefined
  }
}

function readProcInfo(pid: number): { command: string; cwd: string } | undefined {
  try {
    const rawCmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    const cwd = readlinkSync(`/proc/${pid}/cwd`)
    const command = rawCmd.split('\0').filter(Boolean).join(' ').slice(0, 500)
    return { command, cwd }
  } catch {
    return undefined
  }
}

function parsePort(value: unknown, label: string, min: number, max: number): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new HttpError(400, `${label} inválida.`)
  }
  return num
}

function validateContainerId(value: unknown): string {
  const containerId = string(value, 'ID do container', 128).trim()
  if (!CONTAINER_ID_RE.test(containerId)) {
    throw new HttpError(400, 'ID do container inválido.')
  }
  return containerId
}

function validateSshTarget(value: unknown): string {
  const target = string(value, 'Destino SSH', 240).trim()
  if (target.startsWith('-') || (!SSH_USER_HOST_RE.test(target) && !SSH_ALIAS_RE.test(target))) {
    throw new HttpError(400, 'Destino SSH inválido.')
  }
  return target
}

export function createRuntime(projects: Map<string, Project>, config?: Data) {
  const tunnels = new Map<string, TunnelRecord>()
  /** The dev servers have a module of their own (src/dev); these old routes speak with it. */
  const bridge = bridgeOf(config ?? {})
  let closed = false

  /** A dev server as the apps of version 0.3.1 know it. */
  function managedOf(row: Row): ManagedProcess {
    const phase = bridge.servers!.phase(row.id), running = phase === 'running' || phase === 'starting'
    return {
      id: row.id, project: row.project, projectName: projects.get(row.project)?.name ?? row.project, command: row.command.join(' '),
      pid: running ? bridge.servers!.pids(row.id)[0] ?? null : null, startedAt: row.started ?? 0, running, exitCode: null,
    }
  }
  const managedList = () => (bridge.servers?.rows() ?? []).filter(row => row.started).map(managedOf)

  function tunnelPublic(entry: TunnelRecord): RuntimeTunnel {
    return {
      id: entry.id,
      localPort: entry.localPort,
      remotePort: entry.remotePort,
      target: entry.target,
      url: entry.url,
      pid: entry.pid,
      startedAt: entry.startedAt,
      status: entry.status,
      lastError: entry.lastError,
    }
  }

  const runningManagedPids = () => new Set((bridge.servers?.rows() ?? []).flatMap(({ id }) => bridge.servers!.pids(id)))

  /** Undefined when this machine could not tell which ports are in use, which is not the same as having none. */
  async function listServers(): Promise<RuntimeServer[] | undefined> {
    let stdout = ''
    try {
      const result = await exec('ss', ['-tlnpH'], { timeout: 3000, maxBuffer: 1024 * 1024 })
      stdout = result.stdout
    } catch {
      return undefined
    }

    const managedPids = runningManagedPids()
    const seen = new Set<string>()
    const servers: RuntimeServer[] = []

    for (const rawLine of stdout.split('\n')) {
      const line = rawLine.trim()
      if (!line) continue
      const cols = line.split(/\s+/)
      if (cols.length < 5) continue
      const local = cols[3]
      const colon = local.lastIndexOf(':')
      if (colon <= 0) continue
      const address = local.slice(0, colon)
      const port = Number(local.slice(colon + 1))
      if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) continue

      const procCol = cols.slice(5).join(' ')
      const matches = [...procCol.matchAll(/\("([^"]*)",pid=(\d+)/g)]
      if (!matches.length) continue

      for (const match of matches) {
        const processName = match[1] || 'processo'
        const pid = Number(match[2])
        if (!Number.isSafeInteger(pid) || pid <= 1) continue
        const dedupKey = `${pid}:${port}`
        if (seen.has(dedupKey)) continue
        seen.add(dedupKey)

        const info = readProcInfo(pid)
        if (!info) continue
        const project = matchProject(info.cwd, projects)
        const command = info.command || processName
        const statIds = readProcStatIds(pid)
        const isManaged = managedPids.has(pid)
          || (statIds !== undefined && (managedPids.has(statIds.pgrp) || managedPids.has(statIds.ppid)))

        servers.push({
          port,
          address,
          pid,
          process: processName,
          command: shown(command),
          cwd: info.cwd,
          projectId: project?.id ?? null,
          projectName: project?.name ?? null,
          kind: classifyKind(processName, command, port),
          managed: isManaged,
        })
      }
    }

    servers.sort((a, b) => {
      if (a.managed !== b.managed) return Number(b.managed) - Number(a.managed)
      if (Boolean(a.projectId) !== Boolean(b.projectId)) return Number(Boolean(b.projectId)) - Number(Boolean(a.projectId))
      return a.port - b.port
    })
    return servers
  }

  async function ownsContainer(containerId: string): Promise<boolean> {
    if (config?.dockerAll === true) return true
    try {
      const { stdout } = await exec('docker', ['inspect', '--type', 'container', '--format', '{{index .Config.Labels "com.docker.compose.project.working_dir"}}', containerId], { timeout: 4000 })
      const folder = stdout.trim()
      return isAbsolute(folder) && Boolean(matchProject(folder, projects))
    } catch {
      throw new HttpError(404, 'Container não encontrado.')
    }
  }

  async function requireContainer(value: unknown): Promise<string> {
    const containerId = validateContainerId(value)
    if (!await ownsContainer(containerId)) throw new HttpError(403, 'Este container não foi criado por um projeto cadastrado.')
    return containerId
  }

  async function listContainers(): Promise<RuntimeContainer[]> {
    let stdout = ''
    try {
      const result = await exec('docker', ['ps', '-a', '--no-trunc', '--format', '{{json .}}'], { timeout: 3000, maxBuffer: 1024 * 1024 })
      stdout = result.stdout
    } catch {
      return []
    }

    const containers: RuntimeContainer[] = []
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const row = JSON.parse(trimmed) as Data
        const folder = /(?:^|,)com\.docker\.compose\.project\.working_dir=([^,]*)/.exec(String(row.Labels ?? ''))?.[1] ?? ''
        const project = isAbsolute(folder) ? matchProject(folder, projects) : undefined
        containers.push({
          controllable: config?.dockerAll === true || Boolean(project),
          projectId: project?.id ?? null,
          id: String(row.ID ?? row.id ?? '').slice(0, 12),
          name: String(row.Names ?? row.names ?? row.Name ?? row.name ?? ''),
          image: String(row.Image ?? row.image ?? ''),
          state: String(row.State ?? row.state ?? '').toLowerCase(),
          status: String(row.Status ?? row.status ?? ''),
          ports: String(row.Ports ?? row.ports ?? ''),
        })
      } catch {
        // Ignore malformed JSON lines.
      }
    }
    return containers
  }

  async function inspect() {
    const [servers, containers] = await Promise.all([listServers(), listContainers()])
    const devProxyAvailable = Boolean(findBinary('dev-proxy'))
    const tunnelConfigured = Boolean(
      typeof config?.tunnel?.target === 'string' && config.tunnel.target.trim(),
    )
    return {
      servers: servers ?? [],
      ...(servers ? {} : { unread: true as const }),
      containers,
      tunnels: [...tunnels.values()].map(tunnelPublic),
      managed: managedList(),
      devProxy: { available: devProxyAvailable },
      tunnelConfigured,
      now: Date.now(),
    }
  }

  async function startDev(data: Data): Promise<ManagedProcess> {
    const project = projects.get(id(data.project, 'Projeto'))
    if (!project) throw new HttpError(404, 'Projeto não cadastrado.')
    if (!bridge.servers) throw new HttpError(503, 'Os servidores de desenvolvimento ainda não estão prontos nesta máquina.')
    const row = await bridge.servers.ensure({ project: { id: project.id, name: project.name, path: project.cwd }, name: 'web' })
    bridge.servers.up(row.id)
    return managedOf(bridge.servers.get(row.id)!)
  }

  async function stopProcess(data: Data) {
    if (data.id !== undefined) {
      const procId = string(data.id, 'ID do processo', 128)
      if (!bridge.servers?.get(procId)) throw new HttpError(404, 'Processo gerenciado não encontrado.')
      const [pid = null] = bridge.servers.pids(procId)
      await bridge.servers.down(procId)
      return { ok: true, id: procId, pid }
    }

    const pid = parsePort(data.pid, 'PID', 2, 4_194_304)
    // One process of a dev server alone would be opened again, or leave the others behind: the whole of it stops.
    const own = bridge.servers?.rows().find(({ id }) => bridge.servers!.pids(id).includes(pid))
    if (own) {
      await bridge.servers!.down(own.id)
      return { ok: true, pid, id: own.id }
    }

    let cwd = ''
    try {
      cwd = readlinkSync(`/proc/${pid}/cwd`)
    } catch {
      throw new HttpError(403, 'Processo inacessível ou fora dos projetos cadastrados.')
    }
    const belongsToProject = Boolean(matchProject(cwd, projects))

    if (!belongsToProject) {
      throw new HttpError(403, 'Só é permitido encerrar processos dos projetos cadastrados.')
    }
    // A broad project such as ~/dev also contains agents, editors and this service; only servers can be stopped here.
    if (pid === process.pid || pid === process.ppid || !(await listServers())?.some(server => server.pid === pid)) {
      throw new HttpError(403, 'Só é permitido encerrar servidores que aparecem no painel.')
    }

    try {
      process.kill(pid, 'SIGTERM')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'ESRCH') throw new HttpError(404, 'Processo não está mais em execução.')
      throw new HttpError(403, 'Sem permissão para encerrar este processo.')
    }
    return { ok: true, pid }
  }

  async function getLogs(data: Data) {
    const kind = string(data.kind, 'Tipo de log', 32)
    if (kind === 'container') {
      const containerId = await requireContainer(data.id)
      try {
        const { stdout, stderr } = await exec('docker', ['logs', '--tail', '80', containerId], {
          timeout: 4000,
          maxBuffer: 1024 * 1024,
        })
        const logs = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join('\n')
        return { logs }
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Falha ao ler logs do container.'
        throw new HttpError(502, msg.slice(0, 400))
      }
    }
    if (kind === 'managed') {
      const procId = string(data.id, 'ID do processo', 128)
      if (!bridge.servers?.get(procId)) throw new HttpError(404, 'Processo gerenciado não encontrado.')
      const phase = bridge.servers.phase(procId)
      return { logs: bridge.servers.lines(procId, 500).join('\n'), running: phase === 'running' || phase === 'starting', exitCode: null }
    }
    throw new HttpError(400, 'Tipo de log inválido.')
  }

  async function controlContainer(data: Data) {
    validateContainerId(data.id)
    const op = string(data.op, 'Operação', 16)
    if (!['start', 'stop', 'restart'].includes(op)) {
      throw new HttpError(400, 'Operação de container inválida.')
    }
    const containerId = await requireContainer(data.id)
    try {
      await exec('docker', [op, containerId], { timeout: 15_000, maxBuffer: 512 * 1024 })
      return { ok: true }
    } catch (error) {
      const err = error as { stderr?: string; message?: string }
      const msg = (err.stderr || err.message || 'Falha ao operar container Docker.').trim()
      throw new HttpError(502, msg.slice(0, 400))
    }
  }

  function buildPreviewUrl(target: string, remotePort: number): string {
    const rawBase = config?.tunnel?.publicBaseUrl
    if (typeof rawBase === 'string' && rawBase.trim()) {
      const trimmed = rawBase.trim().replace(/\/$/, '')
      if (trimmed.includes('{port}')) return trimmed.replaceAll('{port}', String(remotePort))
      return trimmed
    }
    const host = target.includes('@') ? target.split('@')[1] : target
    return `http://${host}:${remotePort}`
  }

  async function openTunnel(data: Data) {
    const localPort = parsePort(data.localPort, 'Porta local', 1, 65_535)
    const mode = data.mode === undefined ? 'ssh' : string(data.mode, 'Modo', 32)
    if (!['ssh', 'dev-proxy'].includes(mode)) {
      throw new HttpError(400, 'Modo de túnel inválido.')
    }

    if (mode === 'dev-proxy') {
      if (!findBinary('dev-proxy')) {
        throw new HttpError(400, 'dev-proxy não está disponível nesta máquina.')
      }
      try {
        const { stdout, stderr } = await exec('dev-proxy', ['expose', String(localPort)], {
          timeout: 10_000,
          maxBuffer: 512 * 1024,
        })
        const output = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n')
        const urlMatch = /https?:\/\/[^\s"'<>]+/i.exec(output)
        return { ok: true, mode: 'dev-proxy', localPort, url: urlMatch?.[0] ?? '', output }
      } catch (error) {
        const err = error as { stderr?: string; stdout?: string; message?: string }
        const msg = (err.stderr || err.stdout || err.message || 'Falha ao expor porta via dev-proxy.').trim()
        throw new HttpError(502, msg.slice(0, 400))
      }
    }

    // The machine only opens a way in for the address written in its own configuration. What the request says can only repeat it.
    const configured = typeof config?.tunnel?.target === 'string' ? config.tunnel.target.trim() : ''
    const target = validateSshTarget(data.target !== undefined && String(data.target).trim() ? data.target : configured || data.target)

    const rawRemote = data.remotePort !== undefined && data.remotePort !== '' && data.remotePort !== null
      ? data.remotePort
      : (config?.tunnel?.defaultRemotePort ?? localPort)
    const remotePort = parsePort(rawRemote, 'Porta remota', 1024, 65_535)

    if (!configured) throw new HttpError(409, 'Esta máquina não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.')
    if (target !== configured) throw new HttpError(403, 'O túnel só abre para o destino definido no host.json desta máquina.')

    const record: TunnelRecord = {
      id: 'tun-' + randomUUID().slice(0, 12), localPort, remotePort, target, url: buildPreviewUrl(target, remotePort),
      pid: null, startedAt: Date.now(), status: 'active', lastError: null, falls: 0,
    }
    tunnels.set(record.id, record)
    const failure = await connect(record)
    if (failure !== null) {
      tunnels.delete(record.id)
      throw new HttpError(502, failure.slice(0, 400))
    }
    // Written down, so it comes back when the OTG or the machine restarts.
    if (tunnels.has(record.id)) bridge.db?.prepare('INSERT INTO tunnels(id, port, remotePort, bind, created) VALUES (?, ?, ?, ?, ?)').run(record.id, localPort, remotePort, bindAddress(), record.startedAt)
    return tunnelPublic(record)
  }

  function bindAddress(): string {
    const rawBind = typeof config?.tunnel?.bindAddr === 'string' && config.tunnel.bindAddr.trim()
      ? config.tunnel.bindAddr.trim()
      : '127.0.0.1'
    if (rawBind.startsWith('-') || !BIND_ADDR_RE.test(rawBind)) {
      throw new HttpError(400, 'Endereço de bind do túnel inválido.')
    }
    return rawBind
  }

  /** Opens the ssh of a tunnel. Null when it stayed open; a text says why it did not. */
  async function connect(record: TunnelRecord): Promise<string | null> {
    const rawBind = bindAddress()
    const sshArgs = [
      '-N',
      '-o', 'BatchMode=yes',
      '-o', 'ExitOnForwardFailure=yes',
      '-o', 'ServerAliveInterval=15',
      '-o', 'ServerAliveCountMax=3',
    ]

    if (config?.tunnel?.keyPath !== undefined) {
      const keyPath = string(config.tunnel.keyPath, 'Chave SSH', 4096).trim()
      if (keyPath.startsWith('-')) throw new HttpError(400, 'Caminho da chave SSH inválido.')
      sshArgs.push('-i', keyPath)
    }

    sshArgs.push('-R', `${rawBind}:${record.remotePort}:127.0.0.1:${record.localPort}`, record.target)

    const child = spawn('ssh', sshArgs, { stdio: ['ignore', 'ignore', 'pipe'] })
    Object.assign(record, { child, pid: child.pid ?? null, startedAt: Date.now(), status: 'active', lastError: null })

    const stderrChunks: string[] = []
    if (child.stderr) {
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        stderrChunks.push(chunk)
        record.lastError = stderrChunks.join('').trim().slice(-500) || null
      })
    }

    const earlyFailure = new Promise<string | null>(resolve => {
      const timer = setTimeout(() => resolve(null), tunnelTiming.settleMs)
      child.once('error', err => {
        clearTimeout(timer)
        resolve(err.message)
      })
      child.once('exit', code => {
        clearTimeout(timer)
        // What ssh wrote may still be in the pipe when it leaves. Something it left running can hold the pipe, so the wait is short.
        const tell = () => { clearTimeout(late); resolve(stderrChunks.join('').trim() || `ssh encerrou com código ${code ?? 'desconhecido'}.`) }
        const late = setTimeout(tell, tunnelTiming.settleMs)
        child.once('close', tell)
      })
    })

    const failure = await earlyFailure
    if (failure !== null) {
      try { child.kill('SIGTERM') } catch {}
      return failure
    }

    child.on('exit', code => {
      if (closed || tunnels.get(record.id) !== record) return
      record.status = code === 0 ? 'closed' : 'error'
      if (code !== 0 && !record.lastError) {
        record.lastError = `Túnel encerrado (código ${code ?? 'desconhecido'}).`
      }
      // One that stayed open for a while fell by an accident of the network, and not because it never works.
      if (Date.now() - record.startedAt > tunnelTiming.mostMs) record.falls = 0
      retry(record)
    })
    return null
  }

  /** A tunnel that somebody opened stays open until somebody closes it. */
  function retry(record: TunnelRecord) {
    record.again = setTimeout(() => {
      if (closed || tunnels.get(record.id) !== record) return
      void connect(record).catch(error => error instanceof Error ? error.message : 'Falha ao abrir o túnel.').then(failure => {
        if (failure === null || closed || tunnels.get(record.id) !== record) return
        Object.assign(record, { status: 'error', lastError: failure.slice(-500) })
        retry(record)
      })
    }, Math.min(tunnelTiming.mostMs, tunnelTiming.againMs * 2 ** record.falls++))
    record.again.unref()
  }
  /** The ones of before this service started. Only to the destination written now in host.json: another one was not accepted for them. */
  bridge.reopen = () => {
    const target = typeof config?.tunnel?.target === 'string' ? config.tunnel.target.trim() : ''
    for (const row of bridge.db?.prepare('SELECT * FROM tunnels ORDER BY created').all() ?? []) {
      const localPort = Number(row.port), remotePort = Number(row.remotePort)
      if (!target || tunnels.has(String(row.id))) continue
      const record: TunnelRecord = { id: String(row.id), localPort, remotePort, target, url: buildPreviewUrl(target, remotePort), pid: null, startedAt: Date.now(), status: 'error', lastError: null, falls: 0 }
      tunnels.set(record.id, record)
      void (async () => { validateSshTarget(target); return connect(record) })().catch(error => error instanceof Error ? error.message : 'Falha ao abrir o túnel.').then(failure => {
        if (failure === null || closed || tunnels.get(record.id) !== record) return
        Object.assign(record, { status: 'error', lastError: failure.slice(-500) })
        retry(record)
      })
    }
  }

  function closeTunnel(data: Data) {
    const tunnelId = string(data.id, 'ID do túnel', 128)
    const entry = tunnels.get(tunnelId)
    if (!entry) throw new HttpError(404, 'Túnel não encontrado.')
    tunnels.delete(tunnelId)
    clearTimeout(entry.again)
    bridge.db?.prepare('DELETE FROM tunnels WHERE id = ?').run(tunnelId)
    try {
      entry.child?.kill('SIGTERM')
    } catch {
      // Ignore already exited ssh process.
    }
    return { ok: true, id: tunnelId }
  }

  async function action(raw: Data): Promise<Data> {
    const data = object(raw)
    const op = string(data.action, 'Ação', 40)
    if (op === 'start-dev') return startDev(data)
    if (op === 'stop-process') return stopProcess(data)
    if (op === 'logs') return getLogs(data)
    if (op === 'container') return controlContainer(data)
    if (op === 'tunnel-open') return openTunnel(data)
    if (op === 'tunnel-close') return closeTunnel(data)
    throw new HttpError(404, 'Ação de runtime desconhecida.')
  }

  /** The servers go on without this service; the tunnels are part of it, and come back with it. */
  function close() {
    closed = true
    for (const entry of tunnels.values()) {
      clearTimeout(entry.again)
      try { entry.child?.kill('SIGTERM') } catch {}
    }
    tunnels.clear()
  }

  /** What this service holds open. A dev server only counts here where there is no systemd to hold it, so that its processes are not taken for somebody's work. */
  const working = () => ({
    servers: (bridge.servers?.rows() ?? []).flatMap(row => { const pid = bridge.servers!.ownProcess(row.id); return pid && bridge.servers!.phase(row.id) ? [{ name: projects.get(row.project)?.name ?? row.project, project: row.project, since: row.started ?? 0, pid }] : [] }),
    tunnels: [...tunnels.values()].filter(entry => entry.status === 'active').map(({ localPort, startedAt }) => ({ port: localPort, since: startedAt })),
  })

  return { inspect, action, working, close }
}
