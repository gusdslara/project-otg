import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { delimiter, isAbsolute, join, relative } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Project } from './agents.ts'
import { HttpError, id, object, string, type Data } from './common.ts'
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

type ManagedRecord = ManagedProcess & {
  child: ChildProcess
  lines: string[]
}

type TunnelRecord = RuntimeTunnel & {
  child?: ChildProcess
}

const MAX_LOG_LINES = 120
const MAX_MANAGED_HISTORY = 30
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

/** The command line of any program of the PC goes to the screen, so what looks like a credential stays out of it. */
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

function appendLines(target: string[], chunk: string, state: { partial: string }) {
  const text = state.partial + chunk
  const parts = text.split(/\r?\n/)
  state.partial = parts.pop() ?? ''
  for (const line of parts) {
    target.push(line)
  }
  while (target.length > MAX_LOG_LINES) target.shift()
}

function attachLineCollector(stream: NodeJS.ReadableStream | null, target: string[]) {
  if (!stream) return
  const state = { partial: '' }
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => appendLines(target, chunk, state))
  stream.on('end', () => {
    if (state.partial) {
      target.push(state.partial)
      state.partial = ''
      while (target.length > MAX_LOG_LINES) target.shift()
    }
  })
}

function killManagedChild(entry: ManagedRecord) {
  const pid = entry.pid
  if (pid && pid > 1) {
    try {
      process.kill(-pid, 'SIGTERM')
      return
    } catch {
      // Fall back to direct child kill.
    }
  }
  try {
    entry.child.kill('SIGTERM')
  } catch {
    // Ignore already exited processes.
  }
}

export function createRuntime(projects: Map<string, Project>, config?: Data) {
  const managed = new Map<string, ManagedRecord>()
  const tunnels = new Map<string, TunnelRecord>()

  function trimManagedHistory() {
    if (managed.size <= MAX_MANAGED_HISTORY) return
    for (const [key, entry] of managed) {
      if (managed.size <= MAX_MANAGED_HISTORY) break
      if (!entry.running) managed.delete(key)
    }
  }

  function managedPublic(entry: ManagedRecord): ManagedProcess {
    return {
      id: entry.id,
      project: entry.project,
      projectName: entry.projectName,
      command: entry.command,
      pid: entry.pid,
      startedAt: entry.startedAt,
      running: entry.running,
      exitCode: entry.exitCode,
    }
  }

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

  function runningManagedPids(): Set<number> {
    const pids = new Set<number>()
    for (const entry of managed.values()) {
      if (entry.running && entry.pid) pids.add(entry.pid)
    }
    return pids
  }

  async function listServers(): Promise<RuntimeServer[]> {
    let stdout = ''
    try {
      const result = await exec('ss', ['-tlnpH'], { timeout: 3000, maxBuffer: 1024 * 1024 })
      stdout = result.stdout
    } catch {
      return []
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
        containers.push({
          controllable: config?.dockerAll === true || (isAbsolute(folder) && Boolean(matchProject(folder, projects))),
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
      servers,
      containers,
      tunnels: [...tunnels.values()].map(tunnelPublic),
      managed: [...managed.values()].map(managedPublic),
      devProxy: { available: devProxyAvailable },
      tunnelConfigured,
      now: Date.now(),
    }
  }

  function resolveDevCommand(cwd: string): { bin: string; args: string[]; label: string } {
    if (findBinary('devctl')) {
      return { bin: 'devctl', args: ['up', '--dev', cwd], label: `devctl up --dev ${cwd}` }
    }
    const pkgPath = join(cwd, 'package.json')
    if (existsSync(pkgPath)) {
      let pkg: Data | undefined
      try {
        pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Data
      } catch {
        throw new HttpError(400, 'package.json inválido no projeto.')
      }
      if (typeof pkg?.scripts?.dev === 'string' && pkg.scripts.dev.trim()) {
        if (findBinary('bun')) {
          return { bin: 'bun', args: ['run', 'dev'], label: 'bun run dev' }
        }
        if (findBinary('npm')) {
          return { bin: 'npm', args: ['run', 'dev'], label: 'npm run dev' }
        }
        throw new HttpError(503, 'Nem bun nem npm está disponível para iniciar o servidor de dev.')
      }
    }
    throw new HttpError(400, 'Projeto sem devctl disponível e sem script "dev" no package.json.')
  }

  async function startDev(data: Data): Promise<ManagedProcess> {
    const projectId = id(data.project, 'Projeto')
    const project = projects.get(projectId)
    if (!project) throw new HttpError(404, 'Projeto não cadastrado.')

    const { bin, args, label } = resolveDevCommand(project.cwd)
    const child = spawn(bin, args, {
      cwd: project.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })

    const entryId = 'dev-' + randomUUID().slice(0, 12)
    const record: ManagedRecord = {
      id: entryId,
      project: project.id,
      projectName: project.name,
      command: label,
      pid: child.pid ?? null,
      startedAt: Date.now(),
      running: true,
      exitCode: null,
      child,
      lines: [],
    }
    managed.set(entryId, record)
    trimManagedHistory()

    attachLineCollector(child.stdout, record.lines)
    attachLineCollector(child.stderr, record.lines)

    child.on('error', err => {
      record.running = false
      record.exitCode = record.exitCode ?? 1
      record.lines.push(`[erro] ${err.message}`)
      while (record.lines.length > MAX_LOG_LINES) record.lines.shift()
    })
    child.on('exit', code => {
      record.running = false
      record.exitCode = code
    })

    // Give spawn a tick to surface immediate ENOENT errors if any.
    await wait(50)
    return managedPublic(record)
  }

  async function stopProcess(data: Data) {
    if (data.id !== undefined) {
      const procId = string(data.id, 'ID do processo', 128)
      const entry = managed.get(procId)
      if (!entry) throw new HttpError(404, 'Processo gerenciado não encontrado.')
      if (entry.running) {
        killManagedChild(entry)
      }
      return { ok: true, id: procId, pid: entry.pid }
    }

    const pid = parsePort(data.pid, 'PID', 2, 4_194_304)
    const managedEntry = [...managed.values()].find(entry => entry.running && entry.pid === pid)
    if (managedEntry) {
      killManagedChild(managedEntry)
      return { ok: true, pid, id: managedEntry.id }
    }

    const statIds = readProcStatIds(pid)
    const managedPids = runningManagedPids()
    const isManagedChild = statIds !== undefined && (managedPids.has(statIds.pgrp) || managedPids.has(statIds.ppid))
    let belongsToProject = isManagedChild

    if (!belongsToProject) {
      let cwd = ''
      try {
        cwd = readlinkSync(`/proc/${pid}/cwd`)
      } catch {
        throw new HttpError(403, 'Processo inacessível ou fora dos projetos cadastrados.')
      }
      belongsToProject = Boolean(matchProject(cwd, projects))
    }

    if (!belongsToProject) {
      throw new HttpError(403, 'Só é permitido encerrar processos dos projetos cadastrados.')
    }
    // A broad project such as ~/dev also contains agents, editors and this service; only servers can be stopped here.
    if (pid === process.pid || pid === process.ppid || (!isManagedChild && !(await listServers()).some(server => server.pid === pid))) {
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
      const entry = managed.get(procId)
      if (!entry) throw new HttpError(404, 'Processo gerenciado não encontrado.')
      return { logs: entry.lines.join('\n'), running: entry.running, exitCode: entry.exitCode }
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
        throw new HttpError(400, 'dev-proxy não está disponível neste PC.')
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

    // The PC only opens a way in for the address written in its own configuration. What the request says can only repeat it.
    const configured = typeof config?.tunnel?.target === 'string' ? config.tunnel.target.trim() : ''
    const target = validateSshTarget(data.target !== undefined && String(data.target).trim() ? data.target : configured || data.target)

    const rawRemote = data.remotePort !== undefined && data.remotePort !== '' && data.remotePort !== null
      ? data.remotePort
      : (config?.tunnel?.defaultRemotePort ?? localPort)
    const remotePort = parsePort(rawRemote, 'Porta remota', 1024, 65_535)

    if (!configured) throw new HttpError(409, 'Este PC não tem destino de túnel. Defina "tunnel.target" no host.json e reinicie o serviço.')
    if (target !== configured) throw new HttpError(403, 'O túnel só abre para o destino definido no host.json deste PC.')

    const rawBind = typeof config?.tunnel?.bindAddr === 'string' && config.tunnel.bindAddr.trim()
      ? config.tunnel.bindAddr.trim()
      : '127.0.0.1'
    if (rawBind.startsWith('-') || !BIND_ADDR_RE.test(rawBind)) {
      throw new HttpError(400, 'Endereço de bind do túnel inválido.')
    }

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

    sshArgs.push('-R', `${rawBind}:${remotePort}:127.0.0.1:${localPort}`, target)

    const child = spawn('ssh', sshArgs, { stdio: ['ignore', 'ignore', 'pipe'] })
    const tunnelId = 'tun-' + randomUUID().slice(0, 12)
    const url = buildPreviewUrl(target, remotePort)

    const record: TunnelRecord = {
      id: tunnelId,
      localPort,
      remotePort,
      target,
      url,
      pid: child.pid ?? null,
      startedAt: Date.now(),
      status: 'active',
      lastError: null,
      child,
    }
    tunnels.set(tunnelId, record)

    const stderrChunks: string[] = []
    if (child.stderr) {
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        stderrChunks.push(chunk)
        record.lastError = stderrChunks.join('').trim().slice(-500) || null
      })
    }

    const earlyFailure = new Promise<string | null>(resolve => {
      const timer = setTimeout(() => resolve(null), 800)
      child.once('error', err => {
        clearTimeout(timer)
        resolve(err.message)
      })
      child.once('exit', code => {
        clearTimeout(timer)
        const stderr = stderrChunks.join('').trim()
        resolve(stderr || `ssh encerrou com código ${code ?? 'desconhecido'}.`)
      })
    })

    const failure = await earlyFailure
    if (failure !== null) {
      tunnels.delete(tunnelId)
      try { child.kill('SIGTERM') } catch {}
      throw new HttpError(502, failure.slice(0, 400))
    }

    child.on('exit', code => {
      if (!tunnels.has(tunnelId)) return
      record.status = code === 0 ? 'closed' : 'error'
      if (code !== 0 && !record.lastError) {
        record.lastError = `Túnel encerrado (código ${code ?? 'desconhecido'}).`
      }
    })

    return tunnelPublic(record)
  }

  function closeTunnel(data: Data) {
    const tunnelId = string(data.id, 'ID do túnel', 128)
    const entry = tunnels.get(tunnelId)
    if (!entry) throw new HttpError(404, 'Túnel não encontrado.')
    tunnels.delete(tunnelId)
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

  function close() {
    for (const entry of tunnels.values()) {
      try { entry.child?.kill('SIGTERM') } catch {}
    }
    tunnels.clear()
    for (const entry of managed.values()) {
      if (entry.running) killManagedChild(entry)
    }
  }

  return { inspect, action, close }
}
