import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { issueActivation } from '../access/accounts.ts'
import { createDirectory } from '../access/directory.ts'
import { digest, secret, type Data } from '../common.ts'
import { detectEnvironment, runSetup, savedConfig, slugifyId } from '../setup.ts'
import { portFrom, postgresPrograms, readDatabase, startPostgres, urlOf } from './postgres.ts'

/**
 * Everything in the same machine: the panel, its Postgres and the machine, without a domain and without Docker. There is one service, the one
 * of the machine. It opens the panel as a program of its own, with "painel" in host.json saying where the panel keeps what is its.
 */
const MAIN = fileURLToPath(new URL('../main.ts', import.meta.url)), DIST = fileURLToPath(new URL('../../webapp/dist/index.html', import.meta.url))
const programs = () => join(homedir(), '.local/share/otg')
export const panelFolder = (database: string) => join(dirname(database), 'painel')

/** The process of the panel: Postgres first, then what the relay needs to find it. Returns the file the relay starts with. */
export async function openPanel(folder: string): Promise<{ file: string; close(): Promise<void> }> {
  const postgres = await startPostgres(folder, await postgresPrograms(programs()), reason => { console.error('O Postgres do painel parou. ' + reason); process.exit(1) })
  const state = join(folder, 'estado')
  mkdirSync(state, { recursive: true, mode: 0o700 })
  Object.assign(process.env, { OTG_KANBAN_DATABASE_URL: postgres.url, OTG_STATE_DIR: state })
  return { file: join(folder, 'relay.json'), close: postgres.stop }
}

/** Keeps the panel up for as long as the service of the machine is. Without its parent the panel closes by itself. */
export function keepPanel(folder: string): { stop(): Promise<void> } {
  let child: ChildProcess | undefined, stopping = false, pause = 2000, timer: NodeJS.Timeout | undefined
  const open = () => {
    const began = Date.now()
    child = spawn(process.execPath, [MAIN, 'painel', folder], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
    child.once('error', error => console.error('O painel não abriu:', error.message))
    child.once('exit', () => {
      if (stopping) return
      if (Date.now() - began > 60_000) pause = 2000
      console.error(`O painel saiu. Volta em ${pause / 1000} s.`)
      timer = setTimeout(open, pause)
      pause = Math.min(60_000, pause * 2)
    })
  }
  open()
  return {
    async stop() {
      stopping = true
      clearTimeout(timer)
      const last = child
      if (!last || last.exitCode !== null || last.signalCode !== null) return
      const gone = new Promise<void>(done => last.once('exit', () => done()))
      last.kill('SIGTERM')
      await Promise.race([gone, wait(35_000)])
    },
  }
}

/** The address, with the code of the first account while there is none. */
export async function address(config: Data): Promise<{ url: string; pending: boolean }> {
  const directory = createDirectory({ databaseUrl: urlOf(readDatabase(config.painel)) }), base = String(config.relay.url).replace('127.0.0.1', 'localhost')
  try {
    await directory.open()
    await directory.refresh()
    return directory.pending() ? { url: base + '/#/ativar/' + (await issueActivation(directory)).code, pending: true } : { url: base, pending: false }
  } finally { await directory.close() }
}
export const isLocal = (config: Data | undefined): boolean => typeof config?.painel === 'string'
export const readHere = () => savedConfig(join(homedir(), '.config/project-otg/host.json')).data

/** Opens the browser of this machine, where there is one to open. In a WSL it is the one of Windows. */
export function openBrowser(url: string): boolean {
  const ways: [string, string[]][] = process.platform === 'darwin' ? [['open', [url]]] : [['termux-open-url', [url]], ['wslview', [url]], ...(process.env.WSL_DISTRO_NAME ? [['cmd.exe', ['/c', 'start', '', url]] as [string, string[]]] : []), ...(process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? [['xdg-open', [url]] as [string, string[]]] : [])]
  return ways.some(([file, args]) => spawnSync(file, args, { stdio: 'ignore', timeout: 10_000 }).status === 0)
}

const HELP = `Uso: otg setup local [opções]

Põe tudo nesta máquina: o painel, o banco e a máquina, sem domínio e sem Docker. Só esta máquina abre o painel, em http://localhost:8787.

  --port <porta>   a porta do painel (padrão: 8787, ou a primeira livre depois dela)
  --name <nome>    como esta máquina aparece
  --dir <pasta>    pasta de projeto para mostrar (pode repetir)
  --no-service     só grava a configuração, sem ligar
  --no-open        não abre o navegador no fim`

/** Ready means that the page opens: the migrations of the first time run before it. */
async function answering(url: string, ms = 180_000) {
  for (const until = Date.now() + ms; Date.now() < until;) { if (await fetch(url + '/health', { signal: AbortSignal.timeout(3000) }).then(answer => answer.ok, () => false)) return true; await wait(500) }
  return false
}

export async function runSetupLocal(args: string[]) {
  if (args.includes('--help')) return console.log(HELP)
  const rest: string[] = [], given: { port?: number; open: boolean; service: boolean; named: boolean } = { open: true, service: true, named: false }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--no-open') given.open = false
    else if (arg === '--no-service') { given.service = false; rest.push(arg) }
    else if (['--port', '--name', '--dir', '--app-dir', '--node', '--helper'].includes(arg)) {
      const value = args[++i]
      if (!value || value.startsWith('--')) throw new Error(`Faltou o valor para ${arg}.`)
      if (arg === '--port') given.port = Number(value); else rest.push(arg, value)
      if (arg === '--name') given.named = true
    } else throw new Error('Opção desconhecida: ' + arg)
  }
  if (given.port !== undefined && (!Number.isSafeInteger(given.port) || given.port < 1024 || given.port > 65_535)) throw new Error('A porta do painel vai de 1024 a 65535.')
  if (process.getuid?.() === 0) throw new Error('O OTG não roda como root: os agentes de IA teriam a máquina inteira. Entre com o seu usuário de sempre e rode de novo.')
  const old = readHere()
  if (old && !isLocal(old)) throw new Error(`Esta máquina já está ligada ao painel ${old.relay?.url ?? 'de outro servidor'}. Para pôr tudo aqui, desinstale antes, como docs/instalacao.md explica. Nada foi alterado.`)
  if (!existsSync(DIST)) buildConsole()
  await postgresPrograms(programs())

  const id = typeof old?.id === 'string' ? old.id : detectEnvironment() === 'termux' ? 'celular' : slugifyId(hostname(), 'esta-maquina')
  const database = typeof old?.database === 'string' ? old.database : join(homedir(), '.local/share/project-otg', id + '.sqlite'), folder = old?.painel ?? panelFolder(database), file = join(folder, 'relay.json')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const before: Data | undefined = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
  // With the panel already up its own port is busy, by itself.
  const port = given.port ?? before?.port ?? await portFrom(8787), token = typeof old?.relay?.token === 'string' ? old.relay.token : secret(), url = 'http://127.0.0.1:' + port
  writeFileSync(file, JSON.stringify({ wearphone: { enabled: false }, ...before, bind: '127.0.0.1', port, hosts: { ...before?.hosts, [id]: digest(token) } }, null, 2) + '\n', { mode: 0o600 })
  await runSetup(['--id', id, ...(given.named || old ? [] : ['--name', detectEnvironment() === 'termux' ? 'Este celular' : hostname() || 'Esta máquina']), '--relay', url, '--database', database, ...rest], { token, panel: resolve(folder) })
  if (!given.service || process.exitCode) return
  console.log('Ligando o painel. Na primeira vez leva até um minuto.')
  if (!await answering(url)) throw new Error('O painel não respondeu. Veja o motivo com "otg doctor" e rode este comando de novo.')
  const at = await address(readHere()!)
  console.log(`\nPronto. Abra no navegador desta máquina:\n\n  ${at.url}\n`)
  if (at.pending) console.log('O endereço leva o código da primeira conta, que vale 24 horas e uma vez. Para outro, rode: otg abrir')
  if (given.open) openBrowser(at.url)
}

/** From a clone there is no built console yet. */
function buildConsole() {
  const webapp = fileURLToPath(new URL('../../webapp/', import.meta.url))
  if (!existsSync(join(webapp, 'src'))) throw new Error('Esta instalação não traz o console. Rode o instalador de novo.')
  console.log('Montando o console, só na primeira vez…')
  for (const args of [['install', '--frozen-lockfile'], ['run', 'build']]) if (spawnSync('bun', args, { cwd: webapp, stdio: ['ignore', 'ignore', 'inherit'] }).status !== 0) throw new Error('O console não foi montado. Ele precisa do Bun (bun.sh). Instale-o e rode de novo.')
}

/** "otg abrir": where the panel of this machine is. For one that lives elsewhere, its address. */
export async function runOpen(args: string[]) {
  const config = readHere()
  if (!config) throw new Error('O OTG ainda não foi configurado nesta máquina. Rode: otg')
  const { url, pending } = isLocal(config) ? await address(config) : { url: String(config.relay?.url), pending: false }
  if (args.includes('--json')) return console.log(JSON.stringify({ url, pending }))
  console.log(url)
  if (!args.includes('--mostrar')) openBrowser(url)
}
