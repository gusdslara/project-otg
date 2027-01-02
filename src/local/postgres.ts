import { createHash, randomBytes } from 'node:crypto'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { arch, platform, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

/**
 * The Postgres of a panel without Docker. The version is fixed here, apart from the version of the OTG: a folder of data only opens with the
 * same major version, so changing the first number needs a way to take the data along, and never comes as part of an ordinary update.
 */
export const POSTGRES = '18.7.0-beta.19'
/** The same programs the tests use, from the registry of npm, with the sum the registry publishes written here. The "beta" is of the package, not of Postgres. */
const SUMS: Record<string, string> = {
  'linux-x64': 'sha512-AtioykrKVZ5N+LNJWnxt1GW3p7yol7/s5nfcvnIpYR6jlCk+c3hHyHgc2c4tK5yeXC/+0uS1Wt53giu22C2yOA==',
  'linux-arm64': 'sha512-8Vf8dz6zlaU6KkohjHbMWN4T7/ptHfRIcWP0kh7PTpnXUxAgPGOZAMvud9MFWloM9cEqpHkCYyhWTaXrQodaig==',
  'darwin-arm64': 'sha512-cUehAUPzwxweDYLrzYDvAQSV7Ie9+19RbT7m+jhOCQoykjjWFInPu0FB+58k/nlyQ8xIkjEzFg/OTMQg4wgRdw==',
  'darwin-x64': 'sha512-Je4cD+On7Pn78jsMMmtYifYr1GAx+VakJgrEuhjeePwWCFRm+p97UIIlQajBV+fbG2gLhLzp2YurJ8625LgB0w==',
}
const PROGRAMS = ['postgres', 'initdb']
const whole = (bin: string) => PROGRAMS.every(name => existsSync(join(bin, name)))
const musl = () => existsSync('/lib') && readdirSync('/lib').some(name => name.startsWith('ld-musl-'))

/** The Postgres of the system, for where there is no ready one: Termux and Alpine. */
function ofSystem(env: NodeJS.ProcessEnv): string | undefined {
  const folders = [...(env.PATH ?? '').split(':'), ...['/usr/libexec', '/usr/lib/postgresql'].flatMap(base => { try { return readdirSync(base).filter(name => /^(postgresql)?\d+$/.test(name)).sort().reverse().flatMap(name => [join(base, name, 'bin'), join(base, name)]) } catch { return [] } })]
  return folders.find(folder => folder && whole(folder))
}

/** Where the programs of Postgres are, downloading and checking them the first time. */
export async function postgresPrograms(base: string, { env = process.env, say = console.log }: { env?: NodeJS.ProcessEnv; say?: (text: string) => void } = {}): Promise<string> {
  const phone = Boolean(env.TERMUX_VERSION), kind = platform() + '-' + arch(), sum = phone || musl() ? undefined : SUMS[kind], place = join(base, 'postgres', POSTGRES)
  if (whole(join(place, 'bin'))) return join(place, 'bin')
  if (!sum) {
    const found = ofSystem(env)
    if (found) return found
    throw new Error('Falta o Postgres, onde o painel guarda contas e quadro. ' + (phone ? 'Rode: pkg install -y postgresql' : musl() ? 'Rode: apk add postgresql18' : 'Instale o postgresql do seu sistema') + '  e depois este comando de novo.')
  }
  say('Baixando o Postgres, só na primeira vez…')
  await fetchPostgres(kind, place)
  return join(place, 'bin')
}

export async function fetchPostgres(kind: string, place: string) {
  const url = `https://registry.npmjs.org/@embedded-postgres/${kind}/-/${kind}-${POSTGRES}.tgz`
  const answer = await fetch(url, { signal: AbortSignal.timeout(600_000) }).catch(() => undefined)
  if (!answer?.ok) throw new Error('O Postgres não baixou. Confira a internet e rode de novo.')
  const bytes = Buffer.from(await answer.arrayBuffer())
  if (!SUMS[kind] || 'sha512-' + createHash('sha512').update(bytes).digest('base64') !== SUMS[kind]) throw new Error('O Postgres baixado não é o que foi publicado: a soma não confere. Nada foi alterado.')
  unpack(bytes, place)
}

function unpack(bytes: Buffer, place: string) {
  mkdirSync(dirname(place), { recursive: true })
  const work = mkdtempSync(join(dirname(place), '.novo-'))
  try {
    writeFileSync(join(work, 'pacote.tgz'), bytes)
    if (spawnSync('tar', ['-xzf', 'pacote.tgz'], { cwd: work, stdio: 'ignore' }).status !== 0) throw new Error('O pacote do Postgres não abriu. Confira o espaço em disco.')
    const native = join(work, 'package/native')
    // npm packages have no links: the list of them comes beside.
    for (const { source, target } of JSON.parse(readFileSync(join(native, 'pg-symlinks.json'), 'utf8')) as { source: string; target: string }[]) {
      const at = join(work, 'package', target)
      if (!existsSync(at)) symlinkSync(source.split('/').at(-1)!, at)
    }
    // Only for who compiles against it.
    for (const name of readdirSync(join(native, 'lib'))) if (name.endsWith('.a')) rmSync(join(native, 'lib', name))
    rmSync(join(native, 'include'), { recursive: true, force: true })
    rmSync(place, { recursive: true, force: true })
    renameSync(native, place)
  } finally { rmSync(work, { recursive: true, force: true }) }
}

export interface Database { port: number; password: string }
const fileOf = (folder: string) => join(folder, 'banco.json'), dataOf = (folder: string) => join(folder, 'banco')
export const readDatabase = (folder: string): Database => JSON.parse(readFileSync(fileOf(folder), 'utf8'))
const save = (folder: string, value: Database) => { writeFileSync(fileOf(folder) + '.tmp', JSON.stringify(value) + '\n', { mode: 0o600 }); renameSync(fileOf(folder) + '.tmp', fileOf(folder)) }
export const urlOf = ({ port, password }: Database, name = 'otg') => `postgres://otg:${password}@127.0.0.1:${port}/${name}`

/** A port nobody uses now, from "first" on. */
export async function portFrom(first: number): Promise<number> {
  for (let port = first; port < first + 200; port++) {
    const probe = createServer(), free = await new Promise<boolean>(done => { probe.once('error', () => done(false)); probe.listen(port, '127.0.0.1', () => done(true)) })
    if (free) { await new Promise(done => probe.close(done)); return port }
  }
  throw new Error('Não achei uma porta livre nesta máquina.')
}

async function connect(url: string) {
  const { default: pg } = await import('pg'), client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 })
  client.on('error', () => {})
  await client.connect()
  return client
}
const answers = async (url: string) => { try { await (await connect(url)).end(); return true } catch { return false } }

/** Makes the folder of data once. Interrupted halfway, it begins again. */
function prepare(folder: string, bin: string) {
  const data = dataOf(folder)
  if (existsSync(join(data, 'PG_VERSION')) && existsSync(fileOf(folder))) return
  if (process.getuid?.() === 0) throw new Error('O Postgres não roda como root. Entre com o seu usuário de sempre e rode de novo.')
  // A finished folder whose password was lost is somebody's data: it is never thrown away here.
  if (existsSync(join(data, 'pronto'))) throw new Error(`O banco do painel existe em ${data}, mas falta ${fileOf(folder)}. Volte a cópia desse arquivo. Nada foi alterado.`)
  rmSync(data, { recursive: true, force: true })
  const password = randomBytes(24).toString('hex'), secret = join(mkdtempSync(join(tmpdir(), 'otg-banco-')), 'senha')
  try {
    writeFileSync(secret, password + '\n', { mode: 0o600 })
    const { status, stderr, error } = spawnSync(join(bin, 'initdb'), ['-D', data, '-U', 'otg', '--pwfile', secret, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C'], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
    if (status !== 0) { rmSync(data, { recursive: true, force: true }); throw new Error('O banco do painel não foi criado: ' + (error?.message ?? (reasonOf(String(stderr)) || 'sem motivo'))) }
  } finally { rmSync(dirname(secret), { recursive: true, force: true }) }
  save(folder, { port: 0, password })
  writeFileSync(join(data, 'pronto'), '')
}

/** Why a program of Postgres gave up. The last line is often the cleaning it does after that, which says nothing. */
export function reasonOf(said: string): string {
  const lines = said.split('\n').map(line => line.replace(/^.*?\d{4}-\d\d-\d\d .*?\] /, '').trim()).filter(line => line && !/^initdb: removing |^child process exited/.test(line))
  return lines.find(line => /^(FATAL|PANIC):|\berror:/i.test(line)) ?? lines.at(-1) ?? ''
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
/** Who has the folder open. After a crash or a restart of the machine, the number left behind may be of any other program. */
function owner(folder: string): number | undefined {
  const lock = join(dataOf(folder), 'postmaster.pid')
  let pid = 0
  try { pid = Number(readFileSync(lock, 'utf8').split('\n')[0]) } catch { return }
  if (pid > 1 && pid !== process.pid && alive(pid)) {
    let command = 'postgres'
    try { command = readFileSync(`/proc/${pid}/cmdline`, 'utf8') } catch { const said = spawnSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' }); if (said.status === 0) command = said.stdout }
    if (command.includes('postgres')) return pid
  }
  rmSync(lock, { force: true })
}

/**
 * Starts the Postgres of this panel, or goes on with the one a previous panel left when it was killed. It only answers this machine and asks
 * for the password also here: another user of the machine reaches the port too.
 */
export async function startPostgres(folder: string, bin: string, onExit: (reason: string) => void = () => {}): Promise<{ url: string; stop(): Promise<void> }> {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  prepare(folder, bin)
  const data = dataOf(folder), major = readFileSync(join(data, 'PG_VERSION'), 'utf8').trim()
  const own = /\d+/.exec(spawnSync(join(bin, 'postgres'), ['--version'], { encoding: 'utf8' }).stdout ?? '')?.[0]
  if (own !== major) throw new Error(`O banco do painel é do Postgres ${major}, e o que existe aqui é o ${own ?? 'desconhecido'}. Instale o ${major} de novo: os dados continuam em ${data}.`)
  let database = readDatabase(folder), child: ChildProcess | undefined, stopping = false, said = ''
  let pid = owner(folder)
  const ready = async (ms: number) => { for (const until = Date.now() + ms; Date.now() < until;) { if (await answers(urlOf(database, 'postgres'))) return true; if (child && child.exitCode !== null) return false; await wait(200) } return false }
  if (pid && !await ready(15_000)) throw new Error(`Um Postgres já usa ${data} (processo ${pid}) e não responde.`)
  for (let tries = 0; !pid; tries++) {
    // Between two starts another program may have taken the port.
    const port = await portFrom(database.port || 15_432)
    if (port !== database.port) save(folder, database = { ...database, port })
    said = ''
    const options = { listen_addresses: '127.0.0.1', port: String(port), unix_socket_directories: '', max_connections: '60', shared_buffers: '64MB', max_wal_size: '256MB', logging_collector: 'off', log_min_messages: 'warning' }
    child = spawn(join(bin, 'postgres'), ['-D', data, ...Object.entries(options).flatMap(([name, value]) => ['-c', name + '=' + value])], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, LC_ALL: 'C' } })
    child.stderr!.setEncoding('utf8').on('data', text => { said = (said + text).slice(-2000) })
    child.once('error', error => { said = error.message })
    if (await ready(60_000)) { pid = child.pid; break }
    child.kill('SIGQUIT')
    if (tries === 2) throw new Error('O Postgres do painel não ligou: ' + (reasonOf(said) || 'sem motivo'))
  }
  child?.once('exit', () => { if (!stopping) onExit(reasonOf(said)) })
  const admin = await connect(urlOf(database, 'postgres'))
  try { if (!(await admin.query("select 1 from pg_database where datname = 'otg'")).rowCount) await admin.query('create database otg') } finally { await admin.end() }
  return {
    url: urlOf(database),
    /** Ends the connections and closes the folder whole, so it can be copied. */
    async stop() {
      stopping = true
      for (const [signal, ms] of [['SIGINT', 20_000], ['SIGQUIT', 5000], ['SIGKILL', 1000]] as const) {
        try { process.kill(pid!, signal) } catch { return }
        for (const until = Date.now() + ms; Date.now() < until;) { if (child ? child.exitCode !== null || child.signalCode !== null : !alive(pid!)) return; await wait(50) }
      }
    },
  }
}
