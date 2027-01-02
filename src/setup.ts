import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { agentEnv, detectAgents } from './agents.ts'
import { INSTALLERS } from './tools/steps.ts'
import type { Helper } from '../shared/contract.ts'
import { digest, id, publicUrl, secret, type Data } from './common.ts'

export type EnvironmentKind = 'termux' | 'linux' | 'macos' | 'other'

export type ProjectEntry = { id: string; name: string; cwd: string }

export type SetupOptions = {
  id?: string
  name?: string
  relay?: string
  /** The code or the token comes in the first line of the input, out of the list of processes and of the history. Neither has an option with a value. */
  stdin?: 'enroll' | 'token'
  /** Where the program is, by a path that does not change with the version. */
  appDir?: string
  node?: string
  helper?: Helper
  port?: number
  dirs: string[]
  configPath?: string
  databasePath?: string
  noService?: boolean
  /** Only puts the service that is already here in order. */
  onlyService?: boolean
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

const ON_THE_LINE = 'O código e a credencial da máquina não vão na linha de comando nem em OTG_HOST_TOKEN: apareceriam na lista de processos ou no histórico. Mande em uma linha pela entrada, com --enroll-stdin ou --token-stdin.'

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
    else if (/^--(token|enroll)(=|$)/.test(arg)) throw new Error(ON_THE_LINE)
    else if (arg === '--enroll-stdin') options.stdin = 'enroll'
    else if (arg === '--token-stdin') options.stdin = 'token'
    else if (arg === '--app-dir') options.appDir = next()
    else if (arg === '--node') options.node = next()
    else if (arg === '--helper') {
      const helper = next()
      if (helper !== 'none' && helper !== 'read' && helper !== 'full') throw new Error('--helper aceita none, read ou full.')
      options.helper = helper
    }
    else if (arg === '--port') options.port = Number(next())
    else if (arg === '--dir' || arg === '--project') options.dirs.push(next())
    else if (arg === '--config') options.configPath = next()
    else if (arg === '--database') options.databasePath = next()
    else if (arg === '--prune') options.prune = true
    else if (arg === '--no-service') options.noService = true
    else if (arg === '--only-service') options.onlyService = true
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
  /** The folder of a panel that runs here too, opened by the service of this machine. */
  panel?: string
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
    ...(params.panel ? { painel: params.panel } : {}),
  }
}

const ENV_FILE = 'EnvironmentFile=-%h/.config/project-otg/voice.env'
/** An older systemd would only complain in its log about what it does not know. */
const growing = (systemd = Infinity) => systemd >= 254 ? ['RestartSteps=6', 'RestartMaxDelaySec=300'] : []
/** Without this, one program of an AI that the kernel ends for lack of memory takes the whole OTG with it. */
const enduring = (systemd = Infinity) => systemd >= 243 ? ['OOMPolicy=continue'] : []

/**
 * Undefined where systemd is not what started this machine. A container, a chroot or a WSL without it may have the program systemctl, which
 * tells its version and starts nothing. OTG_SYSTEMD_DIR only exists for the tests.
 */
export function systemdVersion(env: NodeJS.ProcessEnv = process.env): number | undefined {
  if (!existsSync(env.OTG_SYSTEMD_DIR || '/run/systemd/system')) return
  const { status, stdout } = spawnSync('systemctl', ['--user', '--version'], { encoding: 'utf8', env })
  return status === 0 ? Number(/^systemd (\d+)/m.exec(stdout)?.[1]) || Infinity : undefined
}

/**
 * The Node.js in a line ExecStart: the words, and which of them is the program. It may come after "/usr/bin/env" and have options of its
 * own. Undefined when what runs is another thing, and then the line is of who wrote it.
 */
export function nodeIn(line: string): { words: string[]; at: number } | undefined {
  const words = line.replace(/^ExecStart=/, '').trim().split(/\s+/), main = words.findIndex(word => /(^|\/)src\/main\.ts$/.test(word))
  if (main < 1 || /["'\\]/.test(line)) return
  const at = words.slice(0, main).findLastIndex(word => /^(node|nodejs|otg-node)$/.test(basename(word)))
  // Any program right before the file is what opens it.
  return at >= 0 ? { words, at } : main === 1 ? { words, at: 0 } : undefined
}

/**
 * The unit already on the machine, with what it takes to come back by itself and everything else as the owner left it. The one of 0.3.1
 * waited for a target that does not exist for a user, had no file of variables and pointed to a version of Node.js.
 */
export function repairUnit(text: string, { systemd, launcher }: { systemd?: number; launcher: string }): string {
  const wanted: Record<string, string[]> = {
    Unit: ['StartLimitIntervalSec=0'], Service: [ENV_FILE, 'Restart=always', 'RestartSec=3', ...growing(systemd), ...enduring(systemd)], Install: ['WantedBy=default.target'],
  }
  const nameOf = (line: string) => line.slice(0, line.indexOf('='))
  // Only these have one right value. The rest of the unit is of who wrote it.
  const ours = new Set(['StartLimitIntervalSec', 'Restart', 'RestartSteps', 'RestartMaxDelaySec', 'OOMPolicy'])
  const sections: { name: string; lines: string[] }[] = [{ name: '', lines: [] }]
  for (const line of text.trimEnd().split('\n')) { const title = /^\[(\w+)\]\s*$/.exec(line)?.[1]; if (title) sections.push({ name: title, lines: [] }); else sections.at(-1)!.lines.push(line) }
  for (const name of Object.keys(wanted)) if (!sections.some(section => section.name === name)) sections.push({ name, lines: [] })
  for (const section of sections) {
    const needs = wanted[section.name] ?? [], first = sections.find(({ name }) => name === section.name) === section
    section.lines = section.lines.filter(line => !ours.has(nameOf(line)) || needs.includes(line)).flatMap(line => {
      if (section.name === 'Unit' && /^(After|Wants)=/.test(line)) { const rest = line.slice(line.indexOf('=') + 1).split(/\s+/).filter(target => target && target !== 'network-online.target'); return rest.length ? [nameOf(line) + '=' + rest.join(' ')] : [] }
      const program = /^ExecStart=/.test(line) ? nodeIn(line) : undefined
      return [program ? 'ExecStart=' + program.words.with(program.at, launcher).join(' ') : line]
    })
    if (!first) continue
    while (section.lines.at(-1)?.trim() === '') section.lines.pop()
    for (const need of needs) if (!section.lines.some(line => need === ENV_FILE ? line === need : nameOf(line) === nameOf(need))) section.lines.push(need)
  }
  return sections.filter(({ name, lines }) => name || lines.some(line => line.trim())).map(({ name, lines }) => (name ? ['[' + name + ']', ...lines] : lines).join('\n').trimEnd()).join('\n\n') + '\n'
}

/** Starts the program with a Node.js that exists. The one of the day of the installation goes away when its version is changed. */
export function renderNodeLauncher(nodeBin: string): string {
  return `#!/bin/sh
# Abre o Project OTG com um Node.js que exista. O de quando ele foi instalado pode sair numa troca de versão.
NODE="${nodeBin}"
serve() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 24 ]; }
if [ ! -x "$NODE" ]; then
  NODE=''
  for one in "$HOME/.volta/bin/node" "$HOME"/.local/share/mise/installs/node/*/bin/node "$HOME"/.local/share/fnm/node-versions/v*/installation/bin/node "\${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/node "$(command -v node 2>/dev/null || :)" "$HOME/.local/share/otg/node/bin/node"; do
    if serve "$one"; then NODE=$one; fi
  done
fi
[ -n "$NODE" ] || { echo 'Erro: não achei o Node.js 24 ou mais novo nesta máquina. Instale-o e o OTG liga sozinho.' >&2; exit 1; }
[ "\${1-}" != --qual ] || { printf '%s\\n' "$NODE"; exit 0; }
PATH=$(dirname "$NODE"):$PATH; export PATH
exec "$NODE" "$@"
`
}
export const launcherIn = (home: string) => join(home, '.local', 'share', 'project-otg', 'otg-node')

export function renderSystemdUnit(params: {
  hostId: string
  repoDir: string
  nodeBin: string
  configPath: string
  pathEnv: string
  /** With one of the two permissions of root accepted, the service has to be able to call sudo. */
  sudo?: boolean
  /** The version of systemd; without it, the newest is assumed. */
  systemd?: number
  /** Lines that the owner of the machine added to [Service]. */
  extra?: string[]
}): string {
  return [
    '[Unit]',
    `Description=Project OTG Host (${params.hostId})`,
    // Never give up on starting; the wait between tries grows instead.
    'StartLimitIntervalSec=0',
    '',
    '[Service]',
    'Type=simple',
    `WorkingDirectory=${params.repoDir}`,
    `Environment=PATH=${params.pathEnv}`,
    ...(params.extra ?? []),
    ENV_FILE,
    `ExecStart=${params.nodeBin} ${join(params.repoDir, 'src', 'main.ts')} host ${params.configPath}`,
    'Restart=always',
    'RestartSec=3',
    ...growing(params.systemd),
    ...enduring(params.systemd),
    ...(params.sudo ? [] : ['NoNewPrivileges=yes']),
    'UMask=0077',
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
  /** The file itself, to call its own loop. */
  runner?: string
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

SELF="${params.runner ?? '$0'}"

mkdir -p "$(dirname "$LOG_FILE")" "$(dirname "$PID_FILE")"

command_of() {
  if [ -r "/proc/$1/cmdline" ]; then { tr '\\0' ' ' <"/proc/$1/cmdline"; } 2>/dev/null || true; else ps -p "$1" -o args= 2>/dev/null || true; fi
}
parent_of() {
  local line
  if [ -r "/proc/$1/stat" ]; then
    { read -r line <"/proc/$1/stat"; } 2>/dev/null || return 0
    line="\${line##*) }"; line="\${line#* }"; echo "\${line%% *}"
  else ps -p "$1" -o ppid= 2>/dev/null | tr -d ' ' || true; fi
}
# Um número guardado pode ser de outro programa depois de um reinício, e o laço pode morrer sem o OTG. Por isso quem diz o que roda são os
# próprios processos: só conta o que tem o comando e a configuração daqui, sem as cópias que o shell faz de si por um instante.
runs() { case "$(command_of "$1") " in *"$2 $CONFIG_PATH "*) return 0 ;; esac; return 1; }
first() { local one; for one in $1; do echo "$one"; return 0; done; }
ours() {
  local pid found=' '
  for pid in $(if [ -d /proc/self ]; then grep -lF -- "$CONFIG_PATH" /proc/[0-9]*/cmdline 2>/dev/null | tr -dc '0-9\\n'; else ps -axwwo pid=,args= | grep -F -- "$CONFIG_PATH" | awk '{ print $1 }'; fi || true); do
    if runs "$pid" "$1" && kill -0 "$pid" 2>/dev/null; then found="$found$pid "; fi
  done
  for pid in $found; do case "$found" in *" $(parent_of "$pid") "*) ;; *) echo "$pid" ;; esac; done
}
loops() { ours "$SELF laco"; }
# O que o termux-services abriu tem quem cuide dele.
hosts() {
  local pid
  for pid in $(ours "/src/main.ts host"); do case "$(command_of "$(parent_of "$pid")")" in runsv*|*/runsv*) ;; *) echo "$pid" ;; esac; done
}

# Quem reergue o OTG onde não há systemd: ele caiu, volta em 3 s, e a espera cresce até 5 min se ele não para em pé.
keep_up() {
  local child='' stopping=0 pause=3 began
  trap 'stopping=1; [ -z "$child" ] || kill "$child" 2>/dev/null || true' TERM INT HUP
  cd "$REPO_DIR"
  # Um OTG que ficou sem laço continua trabalhando. Este passa a cuidar dele em vez de abrir outro ao lado, que brigaria pela mesma porta.
  while child="$(first "$(hosts)")"; [ -n "$child" ]; do
    while runs "$child" "/src/main.ts host"; do sleep 2 & wait "$!" 2>/dev/null || true; done
  done
  while [ "$stopping" = 0 ]; do
    [ "$(wc -c <"$LOG_FILE" 2>/dev/null || echo 0)" -lt 5000000 ] || mv -f "$LOG_FILE" "$LOG_FILE.1"
    began=$(date +%s)
    sh "$NODE_BIN" "$REPO_DIR/src/main.ts" host "$CONFIG_PATH" >>"$LOG_FILE" 2>&1 &
    child=$!
    # O pedido de parar pode ter vindo antes de haver a quem repassar.
    [ "$stopping" = 0 ] || kill "$child" 2>/dev/null || true
    # Um sinal interrompe a espera; o OTG ainda tem de terminar de sair.
    while kill -0 "$child" 2>/dev/null; do wait "$child" 2>/dev/null || true; done
    child=''
    [ "$stopping" = 0 ] || break
    if [ $(($(date +%s) - began)) -ge 60 ]; then pause=3; fi
    echo "O OTG saiu. Volta em $pause s." >>"$LOG_FILE"
    sleep "$pause" & child=$!
    wait "$child" 2>/dev/null || true
    child=''
    pause=$((pause * 2)); [ "$pause" -le 300 ] || pause=300
  done
}

start_host() {
  local loop host
  loop="$(first "$(loops)")"
  if [ -n "$loop" ]; then
    echo "Project OTG já está rodando (PID $loop)."
    return 0
  fi
  host="$(first "$(hosts)")"
${wakeLock}  # Num grupo só dele: ao fechar o terminal o sistema avisa o grupo inteiro, e o Node, que não herda o nohup, sairia no meio do trabalho.
  set -m
  nohup bash "$SELF" laco "$CONFIG_PATH" >/dev/null 2>&1 </dev/null &
  loop=$!
  set +m
  echo "$loop" > "$PID_FILE"
  for _ in 1 2 3 4 5 6 7 8 9 10; do if [ -n "$(loops)" ]; then break; fi; sleep 0.1; done
  sleep 0.3
  if ! kill -0 "$loop" 2>/dev/null; then echo "O OTG não ficou de pé. Confira se esta pasta existe: $REPO_DIR" >&2; return 1; fi
  if [ -n "$host" ]; then echo "Project OTG já estava rodando (PID $host). Agora há quem o ligue de novo se ele cair."
  else echo "Project OTG iniciado em segundo plano (PID $loop)."; fi
  echo "Logs: $LOG_FILE"
}

# Um OTG travado só é encerrado pelo vigia dele depois de 1 min; por isso a força só vem depois disso.
PATIENCE="\${OTG_HOST_PATIENCE:-75}"
stop_host() {
  local now pid asked=' ' began=$SECONDS told=0
  now="$(loops; hosts)"
  if [ -z "$now" ]; then
    rm -f "$PID_FILE"
    echo "Project OTG não estava rodando."
  else
    while :; do
      # O laço passa o pedido ao OTG que ele cuida. Pedir aos dois seria pedir duas vezes ao mesmo.
      now="$(loops)"; [ -n "$now" ] || now="$(hosts)"
      [ -n "$now" ] || break
      if [ $((SECONDS - began)) -ge "$PATIENCE" ]; then
        if [ $((SECONDS - began)) -ge $((PATIENCE + 10)) ]; then echo 'O OTG não saiu nem à força.' >&2; return 1; fi
        if [ "$told" != 2 ]; then echo 'O OTG não saiu a tempo e foi encerrado à força.' >&2; told=2; fi
        for pid in $(hosts) $(loops); do kill -9 "$pid" 2>/dev/null || true; done
      else
        for pid in $now; do case "$asked" in *" $pid "*) ;; *) kill "$pid" 2>/dev/null || true; asked="$asked$pid " ;; esac; done
        if [ "$told" = 0 ] && [ $((SECONDS - began)) -ge 5 ]; then echo "O OTG ainda está encerrando. Espero até $PATIENCE s."; told=1; fi
      fi
      sleep 0.2
    done
    rm -f "$PID_FILE"
    echo "Project OTG parado."
  fi
${wakeUnlock}}

case "\${1:-status}" in
  start) unset OTG_PARTIDA; start_host ;;
  # Quem chama é a partida da máquina, e não uma pessoa: é o que prova que o OTG volta sozinho.
  partida) export OTG_PARTIDA=1; start_host ;;
  stop) stop_host ;;
  # Mesmo que o antigo não saia, o laço novo fica: ele liga o OTG assim que o outro sair.
  restart) unset OTG_PARTIDA; stop_host || true; start_host ;;
  laco) keep_up ;;
  # Só para um OTG que já roda: diz se há quem o ligue de novo, e põe quem o faça sem parar nada.
  vigiado) [ -n "$(loops)" ] ;;
  cuidar) [ -n "$(loops)" ] || { [ -n "$(hosts)" ] && start_host; } ;;
  fg)
    cd "$REPO_DIR"
    exec sh "$NODE_BIN" "$REPO_DIR/src/main.ts" host "$CONFIG_PATH"
    ;;
  logs)
    touch "$LOG_FILE"
    tail -n 60 -f "$LOG_FILE"
    ;;
  status)
    if [ -n "$(loops)" ]; then echo "Project OTG ativo (PID $(first "$(loops)"))."
    elif [ -n "$(hosts)" ]; then echo "Project OTG ativo (PID $(first "$(hosts)")), mas nada o liga de novo se ele cair. Para resolver sem parar nada: otg-host start"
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
  logFile: string
}): string {
  return `#!/data/data/com.termux/files/usr/bin/sh
export PATH="${params.pathEnv}:$PATH"
# Sem isto o Android para o OTG com a tela apagada.
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
cd "${params.repoDir}"
[ "$(wc -c <"${params.logFile}" 2>/dev/null || echo 0)" -lt 5000000 ] || mv -f "${params.logFile}" "${params.logFile}.1"
exec sh "${params.nodeBin}" "${join(params.repoDir, 'src', 'main.ts')}" host "${params.configPath}" >>"${params.logFile}" 2>&1
`
}

/** What Termux:Boot runs when the phone starts, and there nothing of the terminal is ready: neither the PATH nor the interpreters of the first line. */
export function renderTermuxBoot({ prefix, runner, services }: { prefix: string; runner: string; services: boolean }): string {
  return `#!/data/data/com.termux/files/usr/bin/sh
# Liga o Project OTG quando o celular liga. Precisa do app Termux:Boot, da mesma loja do Termux, aberto uma vez.
PREFIX="${prefix}"; PATH="$PREFIX/bin:$PATH"; export PREFIX PATH
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
${services ? `# A pasta dos serviços existe em todo Termux; quem cuida deles, só com o pacote termux-services.
if [ -r "$PREFIX/etc/profile.d/start-services.sh" ]; then OTG_PARTIDA=1; export OTG_PARTIDA; . "$PREFIX/etc/profile.d/start-services.sh"; exit; fi
` : ''}exec bash "${runner}" partida
`
}
export const termuxBootIn = (home: string) => join(home, '.termux', 'boot', 'otg-host.sh')

const readConfig = (path: string): Data | undefined => {
  try { const value = JSON.parse(readFileSync(path, 'utf8')); return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined } catch { return undefined }
}

/**
 * The configuration already on this machine. A damaged file is never taken as "no configuration": the token of the machine and the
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

function putScript(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path + '.novo', content, { mode: 0o755 })
  chmodSync(path + '.novo', 0o755)
  // One that is running is read as it goes: it is changed for another file, never in the middle.
  renameSync(path + '.novo', path)
}
const NO_LINGER = (user: string) => `Aviso: o sistema não deixou o OTG começar com a máquina. Assim ele para quando você sai dela e não volta depois de um reinício. Rode: sudo loginctl enable-linger ${user}`

/** Lets the services of this user begin with the machine and go on after they leave. False when the system refused. */
function linger(): boolean {
  const { username } = userInfo(), on = () => spawnSync('loginctl', ['show-user', username, '--property=Linger', '--value'], { encoding: 'utf8' }).stdout?.trim() === 'yes'
  if (on()) return true
  spawnSync('loginctl', ['enable-linger', username, '--no-ask-password'], { stdio: 'ignore' })
  return on()
}

const CRON = '# project-otg'
export const cronLine = (runner: string) => `@reboot bash "${runner}" partida ${CRON}`
/** The table of the user with the line of the OTG once, and everything else as it was. */
export const withCron = (table: string, runner: string) => [...table.split('\n').filter(line => line.trim() && !line.endsWith(CRON)), cronLine(runner)].join('\n') + '\n'
function cron(runner: string): boolean {
  const { stdout, status, error } = spawnSync('crontab', ['-l'], { encoding: 'utf8' })
  if (error) return false
  const table = status === 0 ? stdout : ''
  return table.includes(cronLine(runner)) || spawnSync('crontab', ['-'], { input: withCron(table, runner), stdio: ['pipe', 'ignore', 'ignore'] }).status === 0
}

type Place = { envKind: EnvironmentKind; hostId: string; repoDir: string; nodeBin: string; configPath: string; pathEnv: string; home: string; env: NodeJS.ProcessEnv; helper?: Helper }
export const unitFileIn = (home: string) => join(home, '.config', 'systemd', 'user', 'otg-host.service')
export const runnerIn = (home: string, env: NodeJS.ProcessEnv = process.env) => join(detectEnvironment(env) === 'termux' && env.PREFIX ? join(env.PREFIX, 'bin') : join(home, '.local', 'bin'), 'otg-host')

/** Writes what keeps the OTG up where there is no systemd: the command with its loop, and what calls it when the machine starts. */
function putRunner(place: Place): { runner: string; services: boolean; notes: string[] } {
  const { home, env, hostId } = place, isTermux = place.envKind === 'termux', stateDir = join(home, '.local', 'share', 'project-otg')
  const runner = runnerIn(home, env), logFile = join(stateDir, `${hostId}.log`)
  mkdirSync(stateDir, { recursive: true })
  putScript(runner, renderHostRunnerScript({ ...place, logFile, pidFile: join(stateDir, `${hostId}.pid`), isTermux, runner }))
  if (!isTermux || !env.PREFIX) return { runner, services: false, notes: cron(runner) ? [] : [`Aviso: nada liga o OTG quando a máquina volta: aqui não há systemd nem cron. Ponha no início do sistema: bash ${runner} partida`] }
  const folder = join(env.PREFIX, 'var', 'service'), services = existsSync(folder)
  if (services) putScript(join(folder, 'otg-host', 'run'), renderTermuxServiceRun({ ...place, logFile }))
  // Written also without the app: nobody comes back here after installing it.
  putScript(termuxBootIn(home), renderTermuxBoot({ prefix: env.PREFIX, runner, services }))
  return { runner, services, notes: ['Para o OTG voltar quando o celular reiniciar: instale o app Termux:Boot, da mesma loja de onde veio o Termux, e abra-o uma vez. Tire também o Termux da economia de bateria.'] }
}

/** failed: the configuration is written and the OTG is not on. */
function installService(place: Place): { mode: string; detail: string; notes: string[]; failed?: true } {
  const systemd = place.envKind === 'linux' ? systemdVersion() : undefined, launcher = launcherIn(place.home)
  putScript(launcher, renderNodeLauncher(place.nodeBin))
  place = { ...place, nodeBin: launcher }
  if (systemd !== undefined) {
    const unitPath = unitFileIn(place.home), before = existsSync(unitPath) ? readFileSync(unitPath, 'utf8') : ''
    mkdirSync(dirname(unitPath), { recursive: true })
    // Without a new answer about root, what the service already had goes on.
    const sudo = place.helper ? place.helper !== 'none' : before !== '' && !/^NoNewPrivileges=(yes|true)$/m.test(before)
    writeFileSync(unitPath, renderSystemdUnit({ ...place, sudo, systemd, extra: before.split('\n').filter(line => /^Environment=(?!"?PATH=)/.test(line)) }), 'utf8')
    const notes = linger() ? [] : [NO_LINGER(userInfo().username)]
    // "enable --now" leaves a running service with the old version and the old configuration.
    const done = [['daemon-reload'], ['enable', 'otg-host.service'], ['restart', 'otg-host.service']].every(args => spawnSync('systemctl', ['--user', ...args], { stdio: 'ignore' }).status === 0)
    return done ? { mode: 'systemd-user', detail: `Serviço ativo em ${unitPath} (systemctl --user status otg-host)`, notes }
      : { mode: 'systemd-user-file', detail: `Unidade gravada em ${unitPath}, mas o OTG não ligou`, notes: [...notes, `Aviso: o systemd não respondeu a ${userInfo().username} ou não conseguiu ligar o serviço. Entre com esse usuário por ssh, em vez de su, e rode: systemctl --user daemon-reload && systemctl --user enable --now otg-host.service`], failed: true }
  }
  const { runner, services, notes } = putRunner(place)
  if (services) {
    const enabled = spawnSync('sv-enable', ['otg-host'], { stdio: 'ignore' })
    spawnSync('sv', ['restart', 'otg-host'], { stdio: 'ignore' })
    if (enabled.status === 0) return { mode: 'termux-services', detail: `Serviço Termux ativo (sv status otg-host) + atalho ${runner}`, notes }
  }
  if (spawnSync('bash', [runner, 'restart'], { stdio: 'inherit' }).status !== 0) return { mode: 'runner-file', detail: `Comando gravado em ${runner}, mas o OTG não ligou`, notes: [...notes, `Aviso: o motivo está acima. Depois de resolver, rode: bash ${runner} restart`], failed: true }
  return { mode: place.envKind === 'termux' ? 'termux-runner' : 'runner', detail: `Iniciado via ${runner} (comandos: otg-host status | logs | restart | stop)`, notes }
}

/**
 * What an update leaves right on a machine installed by an older version, without starting or stopping anything: the service as it should be
 * and the permission to begin with the machine. What the owner wrote in the unit stays.
 */
export function refreshService(place: Place): { changed: boolean; notes: string[] } {
  const launcher = launcherIn(place.home), unitPath = unitFileIn(place.home), systemd = place.envKind === 'linux' ? systemdVersion() : undefined
  if (systemd !== undefined && existsSync(unitPath)) {
    putScript(launcher, renderNodeLauncher(place.nodeBin))
    const before = readFileSync(unitPath, 'utf8'), after = repairUnit(before, { systemd, launcher }), notes = linger() ? [] : [NO_LINGER(userInfo().username)]
    if (after === before) return { changed: false, notes }
    writeFileSync(unitPath, after, 'utf8')
    spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' })
    return { changed: true, notes }
  }
  const runner = runnerIn(place.home, place.env)
  if (!existsSync(runner)) return { changed: false, notes: [] }
  putScript(launcher, renderNodeLauncher(place.nodeBin))
  const before = readFileSync(runner, 'utf8'), pathEnv = /^export PATH="(.*):\$PATH"$/m.exec(before)?.[1] ?? place.pathEnv, repoDir = /^REPO_DIR="(.*)"$/m.exec(before)?.[1] ?? place.repoDir
  const { notes } = putRunner({ ...place, nodeBin: launcher, pathEnv, repoDir, configPath: /^CONFIG_PATH="(.*)"$/m.exec(before)?.[1] ?? place.configPath })
  return { changed: readFileSync(runner, 'utf8') !== before, notes }
}

function printHelp() {
  console.log(`Uso: otg setup [opções]             configura esta máquina
     otg setup local --help       põe tudo nesta máquina: painel, banco e máquina
     otg setup relay --help       instala o painel neste servidor
     otg setup admin --help       ativa a conta do administrador do painel
     otg setup hostinger --help   conecta a conta da Hostinger ao painel

Opções:
  --id <id>          ID único da máquina no relay (ex: vps-dev, notebook, celular)
  --name <nome>      Nome amigável exibido no app (ex: "Celular (Termux)")
  --relay <url>      Endereço do seu painel, com https:// (ex: https://otg.exemplo.com)
  --enroll-stdin     Lê da entrada o código de uso único que o painel mostra (ou env OTG_ENROLL_CODE)
  --token-stdin      Lê da entrada o token da máquina cadastrado no relay (se omitido, gera um novo)
  --helper <nível>   Permissão com root já aceita no instalador: none, read ou full
  --dir <pasta>      Pasta de projeto para expor (pode repetir; soma às que já estão configuradas)
  --port <porta>     Porta local loopback (padrão: a primeira livre a partir de 8788)
  --config <caminho> Caminho do host.json (padrão: ~/.config/project-otg/host.json)
  --database <arq>   Caminho do banco SQLite
  --prune            Tira da lista os projetos cuja pasta não existe mais (sem isso, eles são mantidos)
  --rotate-token     Gera um novo token mesmo se já existir configuração
  --no-service       Apenas grava o host.json sem instalar/iniciar o serviço
  --only-service     Só deixa em ordem o serviço que já existe, sem ligar nem parar nada

O setup não altera a configuração do Claude Code. No fim ele mostra os dois comandos que
ligam o OTG a um Claude aberto no terminal (hook-settings).`)
}

/** Another Linux user of this same machine may already have an OTG on the usual port. The tests start from another one, to not take the port of each other. */
async function freePort(first = Number(process.env.OTG_FIRST_PORT) || 8788): Promise<number> {
  for (let port = first; port < first + 50; port++) {
    const probe = createServer()
    const free = await new Promise<boolean>(done => { probe.once('error', () => done(false)); probe.listen(port, '127.0.0.1', () => done(true)) })
    await new Promise<void>(done => { if (free) probe.close(() => done()); else done() })
    if (free) return port
  }
  return first
}

/**
 * The folder of the program. Installed by a package, it is a link, which goes on being right after an update: "atual" for the machine and
 * "painel" for the panel, each with its own version when the same user has both.
 */
export function appFolder(link: 'atual' | 'painel' = 'atual'): string {
  const here = resolve(dirname(fileURLToPath(import.meta.url)), '..'), current = resolve(here, '../..', link)
  try { if (existsSync(join(here, 'VERSAO')) && realpathSync(current) === here) return current } catch { /* Not installed by a package. */ }
  return here
}

/** The official installers, one after the other. Tells which ones did not work. */
export function installAgents(names: string[]): string[] {
  const failed: string[] = []
  for (const name of names) {
    const installer = INSTALLERS[name as keyof typeof INSTALLERS]
    if (!installer) throw new Error('Não sei instalar o agente ' + name + '. Use claude, codex ou antigravity.')
    const [url, shell, env] = installer, folder = mkdtempSync(join(tmpdir(), 'otg-agente-')), script = join(folder, 'instalar.sh')
    try {
      const got = spawnSync('curl', ['-fsSL', '--proto', '=https', '--retry', '2', '-o', script, url], { stdio: ['ignore', 'inherit', 'inherit'] })
      const ran = got.status === 0 ? spawnSync(shell, [script], { env: { ...agentEnv(), ...env }, stdio: ['ignore', 'inherit', 'inherit'] }) : got
      if (ran.status !== 0) failed.push(name)
    } finally { rmSync(folder, { recursive: true, force: true }) }
  }
  return failed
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

/** own: what the setup of a panel in this same machine already knows, and never goes by the command line. */
export async function runSetup(argv: string[], own?: { token: string; panel: string }) {
  const options = parseSetupArgs(argv)
  if (options.help) {
    printHelp()
    return
  }

  if (process.env.OTG_HOST_TOKEN) throw new Error(ON_THE_LINE)
  const given = options.stdin ? readFileSync(0, 'utf8').split('\n')[0].trim() : ''
  if (options.stdin && !given) throw new Error('Faltou o código na entrada.')
  const enrollCode = options.stdin === 'enroll' ? given : process.env.OTG_ENROLL_CODE?.trim()
  const explicitToken = own?.token ?? (options.stdin === 'token' ? given : undefined)
  delete process.env.OTG_ENROLL_CODE

  const home = homedir()
  const envKind = detectEnvironment()
  const repoDir = options.appDir ? resolve(options.appDir) : appFolder(), nodeBin = resolve(options.node ?? process.env.OTG_NODE ?? process.execPath)
  const configPath = resolve(options.configPath ?? join(home, '.config', 'project-otg', 'host.json'))

  const { data: existing, from: restored } = savedConfig(configPath)
  if (options.onlyService) {
    if (typeof existing?.id !== 'string') throw new Error('Esta máquina ainda não tem o OTG configurado.')
    const { changed, notes } = refreshService({ envKind, hostId: existing.id, repoDir, nodeBin, configPath, pathEnv: buildEffectivePath(nodeBin), home, env: process.env })
    if (changed) console.log('O serviço do OTG foi atualizado para voltar sozinho com a máquina. Vale a partir da próxima vez que ele ligar.')
    for (const note of notes) console.log(note)
    return
  }

  const defaultId = envKind === 'termux' ? 'termux' : slugifyId(hostname(), 'host')
  const hostId = id(options.id ?? (typeof existing?.id === 'string' ? existing.id : defaultId), 'Máquina')
  const defaultName = envKind === 'termux' ? 'Celular (Termux)' : (hostname() || hostId)
  const hostName = options.name ?? (typeof existing?.name === 'string' ? existing.name : defaultName)
  const relayAddress = options.relay ?? existing?.relay?.url
  if (typeof relayAddress !== 'string') throw new Error('Faltou o endereço do painel. Use --relay https://otg.exemplo.com.')
  const relayUrl = publicUrl(relayAddress)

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
  const port = options.port ?? (typeof existing?.port === 'number' ? existing.port : await freePort())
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
    panel: own?.panel,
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
    const pathEnv = buildEffectivePath(nodeBin)
    const service = installService({
      envKind,
      hostId: config.id,
      repoDir,
      nodeBin,
      helper: options.helper,
      configPath,
      pathEnv,
      home,
      env: process.env,
    })
    console.log('')
    console.log(`  Serviço:  ${service.detail}`)
    for (const note of service.notes) console.log('  ' + note)
    if (service.failed) process.exitCode = 1
  }
  if (config.claudeHooks) {
    console.log('')
    for (const line of hookSteps(repoDir, configPath)) console.log('  ' + line)
  }
  console.log('')
}
