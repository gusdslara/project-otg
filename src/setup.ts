import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { agentEnv, detectAgents } from './agents.ts'
import { digest, id, publicUrl, secret, type Data } from './common.ts'

export type EnvironmentKind = 'termux' | 'linux' | 'macos' | 'other'

export type ProjectEntry = { id: string; name: string; cwd: string }

export type SetupOptions = {
  id?: string
  name?: string
  relay?: string
  token?: string
  enroll?: string
  port?: number
  dirs: string[]
  configPath?: string
  databasePath?: string
  noService?: boolean
  rotateToken?: boolean
  prune?: boolean
  help?: boolean
}

export function detectEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): EnvironmentKind {
  if (env.TERMUX_VERSION || (env.PREFIX && env.PREFIX.includes('com.termux')) || existsSync('/data/data/com.termux')) {
    return 'termux'
  }
  if (platform === 'linux') return 'linux'
  if (platform === 'darwin') return 'macos'
  return 'other'
}

export function slugifyId(raw: string, fallback = 'host'): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-._]+$/g, '')
    .slice(0, 64)
  return cleaned || fallback
}

function isDir(target: string): boolean {
  try {
    return statSync(target).isDirectory()
  } catch {
    return false
  }
}

export function discoverProjects(explicitDirs: string[], home = homedir()): ProjectEntry[] {
  const seenCwd = new Set<string>()
  const seenId = new Set<string>()
  const result: ProjectEntry[] = []

  const add = (rawPath: string, customName?: string) => {
    const expanded = rawPath.startsWith('~/') ? join(home, rawPath.slice(2)) : rawPath === '~' ? home : rawPath
    const resolved = resolve(expanded)
    if (!isDir(resolved)) return
    let real: string
    try {
      real = realpathSync(resolved)
    } catch {
      return
    }
    if (seenCwd.has(real)) return
    seenCwd.add(real)
    const label = customName || (real === home ? 'Home' : basename(real))
    let projectId = slugifyId(label, 'projeto')
    let n = 2
    while (seenId.has(projectId)) {
      projectId = `${slugifyId(label, 'projeto')}-${n++}`
    }
    seenId.add(projectId)
    result.push({ id: projectId, name: label, cwd: real })
  }

  if (explicitDirs.length > 0) {
    for (const dir of explicitDirs) add(dir)
    if (result.length > 0) return result
  }

  const candidates = ['dev', 'projects', 'projetos', 'repos', 'workspace', 'code']
  for (const folder of candidates) {
    const base = join(home, folder)
    if (!isDir(base)) continue
    let subdirs: string[] = []
    try {
      subdirs = readdirSync(base, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
        .map(entry => join(base, entry.name))
        .slice(0, 12)
    } catch {
      subdirs = []
    }
    const gitRepos = subdirs.filter(dir => existsSync(join(dir, '.git')))
    for (const repo of gitRepos.slice(0, 8)) add(repo)
    add(base, folder)
    if (result.length > 0) break
  }

  if (result.length === 0) {
    add(home, 'Home')
  }
  return result
}

/** Conversations are saved with the ID of their project, so the ones already configured never change. */
export function addProjects(existing: ProjectEntry[], found: ProjectEntry[]): ProjectEntry[] {
  const result = [...existing]
  for (const project of found) {
    if (result.some(item => item?.cwd === project.cwd)) continue
    let name = project.id
    for (let n = 2; result.some(item => item?.id === name); n++) name = project.id + '-' + n
    result.push({ ...project, id: name })
  }
  return result
}

export function parseSetupArgs(argv: string[]): SetupOptions {
  const options: SetupOptions = { dirs: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => {
      const value = argv[++i]
      if (!value || value.startsWith('--')) throw new Error(`Faltou o valor para ${arg}.`)
      return value
    }
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--id') options.id = next()
    else if (arg === '--name') options.name = next()
    else if (arg === '--relay') options.relay = next()
    else if (arg === '--token') options.token = next()
    else if (arg === '--enroll') options.enroll = next()
    else if (arg === '--port') options.port = Number(next())
    else if (arg === '--dir' || arg === '--project') options.dirs.push(next())
    else if (arg === '--config') options.configPath = next()
    else if (arg === '--database') options.databasePath = next()
    else if (arg === '--prune') options.prune = true
    else if (arg === '--no-service') options.noService = true
    else if (arg === '--rotate-token') options.rotateToken = true
    else throw new Error(`Opção desconhecida: ${arg}`)
  }
  return options
}

export function buildHostConfig(params: {
  hostId: string
  hostName: string
  relayUrl: string
  token: string
  databasePath: string
  port: number
  hasClaude: boolean
  projects: ProjectEntry[]
  existing?: Data
}): Data {
  const validId = id(params.hostId, 'Máquina')
  const validRelay = publicUrl(params.relayUrl)
  if (!Number.isSafeInteger(params.port) || params.port < 1 || params.port > 65_535) {
    throw new Error('Porta inválida.')
  }
  const base = params.existing && typeof params.existing === 'object' ? { ...params.existing } : {}
  return {
    ...base,
    id: validId,
    name: params.hostName.trim() || validId,
    bind: typeof base.bind === 'string' ? base.bind : '127.0.0.1',
    port: params.port,
    database: params.databasePath,
    relay: {
      url: validRelay,
      token: params.token,
    },
    claudeHooks: params.hasClaude ? (base.claudeHooks ?? true) : false,
    projects: params.projects,
  }
}

export function renderSystemdUnit(params: {
  hostId: string
  repoDir: string
  nodeBin: string
  configPath: string
  pathEnv: string
}): string {
  return [
    '[Unit]',
    `Description=Project OTG Host (${params.hostId})`,
    'After=network-online.target',
    // Never give up on starting; the wait between tries grows instead.
    'StartLimitIntervalSec=0',
    '',
    '[Service]',
    'Type=simple',
    `WorkingDirectory=${params.repoDir}`,
    `Environment=PATH=${params.pathEnv}`,
    `ExecStart=${params.nodeBin} ${join(params.repoDir, 'src', 'main.ts')} host ${params.configPath}`,
    'Restart=always',
    'RestartSec=3',
    'RestartSteps=6',
    'RestartMaxDelaySec=300',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
}

export function renderHostRunnerScript(params: {
  repoDir: string
  nodeBin: string
  configPath: string
  logFile: string
  pidFile: string
  pathEnv: string
  isTermux: boolean
}): string {
  const wakeLock = params.isTermux
    ? '  command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true\n'
    : ''
  const wakeUnlock = params.isTermux
    ? '  command -v termux-wake-unlock >/dev/null 2>&1 && termux-wake-unlock || true\n'
    : ''
  return `#!/usr/bin/env bash
set -euo pipefail

export PATH="${params.pathEnv}:$PATH"
REPO_DIR="${params.repoDir}"
NODE_BIN="${params.nodeBin}"
CONFIG_PATH="${params.configPath}"
LOG_FILE="${params.logFile}"
PID_FILE="${params.pidFile}"

mkdir -p "$(dirname "$LOG_FILE")" "$(dirname "$PID_FILE")"

is_running() {
  [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

start_host() {
  if is_running; then
    echo "Project OTG já está rodando (PID $(cat "$PID_FILE"))."
    return 0
  fi
${wakeLock}  cd "$REPO_DIR"
  nohup "$NODE_BIN" "$REPO_DIR/src/main.ts" host "$CONFIG_PATH" >>"$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  echo "Project OTG iniciado em segundo plano (PID $(cat "$PID_FILE"))."
  echo "Logs: $LOG_FILE"
}

stop_host() {
  if is_running; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "Project OTG parado."
  else
    rm -f "$PID_FILE"
    echo "Project OTG não estava rodando."
  fi
${wakeUnlock}}

case "\${1:-status}" in
  start) start_host ;;
  stop) stop_host ;;
  restart) stop_host; sleep 1; start_host ;;
  fg)
    cd "$REPO_DIR"
    exec "$NODE_BIN" "$REPO_DIR/src/main.ts" host "$CONFIG_PATH"
    ;;
  logs)
    touch "$LOG_FILE"
    tail -n 60 -f "$LOG_FILE"
    ;;
  status)
    if is_running; then
      echo "Project OTG ativo (PID $(cat "$PID_FILE"))."
    else
      echo "Project OTG parado."
      exit 1
    fi
    ;;
  *)
    echo "Uso: otg-host {start|stop|restart|status|logs|fg}"
    exit 1
    ;;
esac
`
}

export function renderTermuxServiceRun(params: {
  repoDir: string
  nodeBin: string
  configPath: string
  pathEnv: string
}): string {
  return `#!/data/data/com.termux/files/usr/bin/sh
export PATH="${params.pathEnv}:$PATH"
cd "${params.repoDir}"
exec "${params.nodeBin}" "${join(params.repoDir, 'src', 'main.ts')}" host "${params.configPath}" 2>&1
`
}

const readConfig = (path: string): Data | undefined => {
  try { const value = JSON.parse(readFileSync(path, 'utf8')); return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined } catch { return undefined }
}

/**
 * The configuration already on this PC. A damaged file is never taken as "no configuration": the token of the machine and the
 * list of projects are in it, so the last good copy is used or the setup stops.
 */
export function savedConfig(path: string): { data?: Data; from?: string } {
  if (!existsSync(path)) return {}
  const current = readConfig(path)
  if (current) return { data: current }
  const backup = readConfig(path + '.bak')
  if (backup) return { data: backup, from: path + '.bak' }
  throw new Error(`O arquivo ${path} existe, mas não pôde ser lido. Nada foi alterado. Corrija o JSON ou mova o arquivo para outro lugar e rode o setup de novo.`)
}

/** Keeps the previous version beside it and never leaves a half-written file. */
export function saveConfig(path: string, config: Data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  if (readConfig(path)) { copyFileSync(path, path + '.bak'); chmodSync(path + '.bak', 0o600) }
  writeFileSync(path + '.tmp', JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
  chmodSync(path + '.tmp', 0o600)
  renameSync(path + '.tmp', path)
}

function buildEffectivePath(nodeBin: string): string {
  const base = agentEnv().PATH ?? ''
  const parts = base.split(delimiter).filter(Boolean)
  const nodeDir = dirname(nodeBin)
  if (!parts.includes(nodeDir)) parts.unshift(nodeDir)
  return parts.join(delimiter)
}

function installService(params: {
  envKind: EnvironmentKind
  hostId: string
  repoDir: string
  nodeBin: string
  configPath: string
  pathEnv: string
  home: string
  env: NodeJS.ProcessEnv
}): { mode: string; detail: string } {
  if (params.envKind === 'linux') {
    const systemctl = spawnSync('systemctl', ['--user', '--version'], { stdio: 'ignore' })
    if (systemctl.status === 0) {
      const unitDir = join(params.home, '.config', 'systemd', 'user')
      const unitPath = join(unitDir, 'otg-host.service')
      mkdirSync(unitDir, { recursive: true })
      writeFileSync(unitPath, renderSystemdUnit(params), 'utf8')
      const reload = spawnSync('systemctl', ['--user', 'daemon-reload'], { encoding: 'utf8' })
      const enable = spawnSync('systemctl', ['--user', 'enable', '--now', 'otg-host.service'], { encoding: 'utf8' })
      if (reload.status === 0 && enable.status === 0) {
        return { mode: 'systemd-user', detail: `Serviço ativo em ${unitPath} (systemctl --user status otg-host)` }
      }
      return { mode: 'systemd-user-file', detail: `Unit gravada em ${unitPath}. Inicie com: systemctl --user enable --now otg-host.service` }
    }
  }

  const isTermux = params.envKind === 'termux'
  const binDir = isTermux && params.env.PREFIX ? join(params.env.PREFIX, 'bin') : join(params.home, '.local', 'bin')
  const stateDir = join(params.home, '.local', 'share', 'project-otg')
  const runnerPath = join(binDir, 'otg-host')
  mkdirSync(binDir, { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(runnerPath, renderHostRunnerScript({
    repoDir: params.repoDir,
    nodeBin: params.nodeBin,
    configPath: params.configPath,
    logFile: join(stateDir, `${params.hostId}.log`),
    pidFile: join(stateDir, `${params.hostId}.pid`),
    pathEnv: params.pathEnv,
    isTermux,
  }), { mode: 0o755 })
  chmodSync(runnerPath, 0o755)

  if (isTermux && params.env.PREFIX) {
    const svDir = join(params.env.PREFIX, 'var', 'service')
    if (existsSync(svDir)) {
      const serviceDir = join(svDir, 'otg-host')
      const runFile = join(serviceDir, 'run')
      mkdirSync(serviceDir, { recursive: true })
      writeFileSync(runFile, renderTermuxServiceRun(params), { mode: 0o755 })
      chmodSync(runFile, 0o755)
      const svEnable = spawnSync('sv-enable', ['otg-host'], { stdio: 'ignore' })
      spawnSync('sv', ['up', 'otg-host'], { stdio: 'ignore' })
      if (svEnable.status === 0) {
        return { mode: 'termux-services', detail: `Serviço Termux ativo (sv status otg-host) + atalho ${runnerPath}` }
      }
    }
    const bootDir = join(params.home, '.termux', 'boot')
    if (existsSync(bootDir)) {
      const bootFile = join(bootDir, 'otg-host.sh')
      writeFileSync(bootFile, `#!/data/data/com.termux/files/usr/bin/sh\n"${runnerPath}" start\n`, { mode: 0o755 })
      chmodSync(bootFile, 0o755)
    }
    spawnSync(runnerPath, ['restart'], { stdio: 'inherit' })
    return { mode: 'termux-runner', detail: `Iniciado via ${runnerPath} (comandos: otg-host status | logs | restart | stop)` }
  }

  spawnSync(runnerPath, ['restart'], { stdio: 'inherit' })
  return { mode: 'runner', detail: `Iniciado via ${runnerPath} (comandos: otg-host status | logs | restart | stop)` }
}

function printHelp() {
  console.log(`Uso: node src/main.ts setup [opções]

Configura este computador ou Termux como um host do Project OTG.

Opções:
  --id <id>          ID único da máquina no relay (ex: trabalho, termux, casa)
  --name <nome>      Nome amigável exibido no app (ex: "Celular (Termux)")
  --relay <url>      URL HTTPS do relay (padrão: https://projetos.gustavolara.pro)
  --enroll <código>  Código temporário de uso único gerado no console web (ou env OTG_ENROLL_CODE)
  --token <token>    Token da máquina cadastrado no relay (ou env OTG_HOST_TOKEN; se omitido, gera um novo)
  --dir <pasta>      Pasta de projeto para expor (pode repetir; soma às que já estão configuradas)
  --port <porta>     Porta local loopback (padrão: 8788)
  --config <caminho> Caminho do host.json (padrão: ~/.config/project-otg/host.json)
  --database <arq>   Caminho do banco SQLite
  --prune            Tira da lista os projetos cuja pasta não existe mais (sem isso, eles são mantidos)
  --rotate-token     Gera um novo token mesmo se já existir configuração
  --no-service       Apenas grava o host.json sem instalar/iniciar o serviço

O setup não altera a configuração do Claude Code. No fim ele mostra os dois comandos que
ligam o OTG a um Claude aberto no terminal (hook-settings).`)
}

const quoted = (path: string) => /^[\w./-]+$/.test(path) ? path : "'" + path.replaceAll("'", "'\\''") + "'"

/** The one step the setup never takes alone: the configuration of Claude Code belongs to the owner. */
export function hookSteps(repoDir: string, configPath: string): string[] {
  const file = quoted(join(dirname(configPath), 'otg-claude-hook.json'))
  return [
    'Para responder pelo OTG as permissões de um Claude Code aberto no terminal (opcional):',
    `  1. node ${quoted(join(repoDir, 'src', 'main.ts'))} hook-settings ${quoted(configPath)} > ${file}`,
    `  2. claude --settings ${file}`,
    'O OTG não altera a sua configuração do Claude. Para valer em todo terminal, copie você o conteúdo de "hooks" para ~/.claude/settings.json.',
  ]
}

export async function redeemEnrollmentCode(
  relayUrl: string,
  hostId: string,
  code: string,
): Promise<{ token: string; hash: string; persisted: boolean }> {
  const validRelay = publicUrl(relayUrl)
  const validId = id(hostId, 'Máquina')
  const trimmed = code.trim()
  if (trimmed.length < 16 || trimmed.length > 128) {
    throw new Error('Código de ativação inválido.')
  }
  const response = await fetch(`${validRelay}/host/${encodeURIComponent(validId)}/enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ code: trimmed }),
    signal: AbortSignal.timeout(15_000),
  })
  const payload = await response.json().catch(() => ({})) as Data
  if (!response.ok || typeof payload.token !== 'string') {
    throw new Error(typeof payload.error === 'string' ? payload.error : `Falha ao ativar host no relay (HTTP ${response.status}).`)
  }
  return {
    token: payload.token,
    hash: typeof payload.hash === 'string' ? payload.hash : digest(payload.token),
    persisted: Boolean(payload.persisted),
  }
}

export async function runSetup(argv: string[]) {
  const options = parseSetupArgs(argv)
  if (options.help) {
    printHelp()
    return
  }

  const envEnroll = process.env.OTG_ENROLL_CODE?.trim()
  const envToken = process.env.OTG_HOST_TOKEN?.trim()
  delete process.env.OTG_ENROLL_CODE
  delete process.env.OTG_HOST_TOKEN

  const home = homedir()
  const envKind = detectEnvironment()
  const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const configPath = resolve(options.configPath ?? join(home, '.config', 'project-otg', 'host.json'))

  const { data: existing, from: restored } = savedConfig(configPath)

  const defaultId = envKind === 'termux' ? 'termux' : slugifyId(hostname(), 'host')
  const hostId = id(options.id ?? (typeof existing?.id === 'string' ? existing.id : defaultId), 'Máquina')
  const defaultName = envKind === 'termux' ? 'Celular (Termux)' : (hostname() || hostId)
  const hostName = options.name ?? (typeof existing?.name === 'string' ? existing.name : defaultName)
  const relayUrl = publicUrl(options.relay ?? (typeof existing?.relay?.url === 'string' ? existing.relay.url : 'https://projetos.gustavolara.pro'))

  const enrollCode = options.enroll?.trim() || envEnroll
  const explicitToken = options.token?.trim() || envToken
  const existingToken = typeof existing?.relay?.token === 'string' ? existing.relay.token : undefined
  let enrolled: { token: string; hash: string; persisted: boolean } | undefined
  let token: string
  let generatedNewToken = false
  if (enrollCode) {
    enrolled = await redeemEnrollmentCode(relayUrl, hostId, enrollCode)
    token = enrolled.token
  } else if (explicitToken) {
    token = explicitToken
  } else if (options.rotateToken || !existingToken) {
    generatedNewToken = true
    token = secret()
  } else {
    token = existingToken
  }
  const port = options.port ?? (typeof existing?.port === 'number' ? existing.port : 8788)
  const databasePath = resolve(options.databasePath ?? (typeof existing?.database === 'string' ? existing.database : join(home, '.local', 'share', 'project-otg', `${hostId}.sqlite`)))

  const agents = await detectAgents(true)
  const hasClaude = agents.some(a => a.id === 'claude' && a.available)
  const availableAgents = agents.filter(a => a.available)

  let projects: ProjectEntry[]
  if (Array.isArray(existing?.projects) && existing.projects.length > 0) {
    const kept = existing.projects.filter((project: Data) => !options.prune || isDir(String(project?.cwd ?? '')))
    projects = addProjects(kept, options.dirs.length ? discoverProjects(options.dirs, home) : [])
  } else if (options.dirs.length > 0) {
    projects = discoverProjects(options.dirs, home)
  } else {
    projects = discoverProjects([], home)
  }

  const config = buildHostConfig({
    hostId,
    hostName,
    relayUrl,
    token,
    databasePath,
    port,
    hasClaude,
    projects,
    existing,
  })

  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 })
  saveConfig(configPath, config)

  console.log('')
  console.log(`Project OTG configurado (${envKind})`)
  console.log(`  Máquina:  ${config.name} (${config.id})`)
  console.log(`  Relay:    ${config.relay.url}`)
  console.log(`  Config:   ${configPath} (chmod 600)`)
  console.log(`  Banco:    ${databasePath}`)
  console.log(`  Projetos: ${projects.map(p => `${p.name} (${p.cwd})`).join(', ')}`)
  if (restored) console.log(`  Aviso: o host.json estava ilegível; a configuração veio de ${restored}.`)
  const missing = projects.filter(project => !isDir(String(project?.cwd ?? '')))
  if (missing.length) {
    console.log(`  Aviso: pasta não encontrada: ${missing.map(project => `${project?.name} (${project?.cwd})`).join(', ')}`)
    console.log('         O projeto fica fora de uso até a pasta voltar. Para tirar da lista, rode o setup com --prune.')
  }
  console.log('  Agentes:')
  for (const agent of agents) {
    const status = agent.available ? `disponível${agent.version ? ` (${agent.version})` : ''}` : 'não instalado'
    console.log(`    - ${agent.name}: ${status}`)
  }
  if (availableAgents.length === 0) {
    console.log('  Aviso: nenhuma CLI (agy, claude ou codex) foi encontrada no PATH atual.')
  }

  if (enrolled) {
    console.log('')
    if (enrolled.persisted) {
      console.log('Ativação concluída! Nova chave segura gerada, salva em host.json (chmod 600) e persistida no relay.')
    } else {
      console.log('Ativação concluída e host autorizado em memória no relay!')
      console.log('Aviso: se o relay usa relay.json somente leitura (Docker :ro), salve também este hash em "hosts" para sobreviver a reinícios:')
      console.log(`  "${config.id}": "${enrolled.hash}"`)
    }
  } else if (generatedNewToken) {
    console.log('')
    console.log('Novo token gerado! Cadastre o hash abaixo no relay.json da VPS em "hosts":')
    console.log(`  "${config.id}": "${digest(token)}"`)
  }

  if (!options.noService) {
    const pathEnv = buildEffectivePath(process.execPath)
    const service = installService({
      envKind,
      hostId: config.id,
      repoDir,
      nodeBin: process.execPath,
      configPath,
      pathEnv,
      home,
      env: process.env,
    })
    console.log('')
    console.log(`  Serviço:  ${service.detail}`)
  }
  if (config.claudeHooks) {
    console.log('')
    for (const line of hookSteps(repoDir, configPath)) console.log('  ' + line)
  }
  console.log('')
}
