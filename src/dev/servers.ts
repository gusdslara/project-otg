import { chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { freemem, totalmem } from 'node:os'
import { join, sep } from 'node:path'
import type { MachineAlert, Text } from '../../shared/contract.ts'
import type { DevAccess, DevPolicy, DevServer } from '../../shared/dev.ts'
import { agentEnv } from '../agents.ts'
import { bootId } from '../always/boot.ts'
import { digest, HttpError } from '../common.ts'
import { mask } from '../kanban/text.ts'
import type { HostContext, ProjectPlace } from '../modules.ts'
import { refusal } from '../names/text.ts'
import { detect, nextLine, type Found } from './detect.ts'
import { answers, free, ownerOf, PORTS, portsOf, publishedBy, type Owner } from './ports.ts'
import { slugOf } from './slug.ts'
import { createUnits, Silent, type Seen, type Units } from './units.ts'

export const devTiming = {
  /** Between two looks at everything, and between two while one opens. */
  tickMs: 5000, probeMs: 400,
  /** How long a program has to answer. The first compilation of a large project is slow. */
  readyMs: 120_000,
  /** Before opening again one that fell, twice as long each time. */
  againMs: 3000, windowMs: 10 * 60_000,
  /** One that comes back by itself and does not fit now tries again after this. It did not fall. */
  waitMs: 60_000,
  /** Docker is asked less often than the system whether the port goes on being of the server. */
  dockerMs: 60_000,
  /** How long a project may be away, as in a disk that takes long to come, before its servers stop. One that was taken out of the panel does not wait. */
  goneMs: 60_000,
  /** With the session: after the last work and the last visit. */
  idleMs: 30 * 60_000,
}
/** Falls within the window before it stops trying, and how many run on one machine at most. */
export const FALLS = 5, MOST = 3
const MB = 1024 * 1024, LOG_MAX = 2 * MB, LOG_KEEP = MB / 4
/** The memory of the machine, in bytes. The tests say another. */
export const machineMemory = { read(): { total: number; available: number } {
  try {
    const text = readFileSync('/proc/meminfo', 'utf8'), value = (name: string) => Number(new RegExp('^' + name + ':\\s+(\\d+)', 'm').exec(text)?.[1]) * 1024
    if (value('MemAvailable') > 0) return { total: value('MemTotal'), available: value('MemAvailable') }
  } catch { /* Not Linux. */ }
  return { total: totalmem(), available: freemem() }
} }
/** What a server may take: a leak in one never takes the machine with it. */
export const serverMemory = (total: number) => Math.round(Math.max(768 * MB, Math.min(4096 * MB, total / 4)))
/** What has to be left for one more to open. */
const ROOM = 700 * MB
const mostFor = (total: number) => total < 3 * 1024 * MB ? 1 : total < 6 * 1024 * MB ? 2 : MOST

export interface Row {
  id: string; project: string; card: string | null; session: string | null; name: string; slug: string; cwd: string; command: string[]; port: number; prefix: string | null; local: boolean
  policy: DevPolicy; wanted: boolean; access: DevAccess; accessUntil: number | null; used: number | null; started: number | null; boot: string | null; failures: number; error: Text | null
}
/** What is known now, from memory. tries: the falls within the window; round: changes when somebody stops it, and what was opening gives up. */
type Live = { phase?: 'starting' | 'running' | 'failed'; tries: number[]; pids: number[]; round: number; /** Since when the program goes on and nobody answers at its port. */ lost?: number; /** When Docker was last asked. */ asked?: number; /** Whether somebody came in since it opened. Unknown after the OTG restarts. */ visited?: boolean; /** Next said in its log that it refuses the address. */ refused?: true; opening?: { round: number; began: boolean; work: Promise<void> }; stopping?: Promise<void>; again?: NodeJS.Timeout }

const KEEP = /^(HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TMPDIR|JAVA_HOME|ANDROID_HOME|ANDROID_SDK_ROOT|GOPATH|GOROOT|CARGO_HOME|RUSTUP_HOME|BUN_INSTALL|NVM_DIR|PNPM_HOME|DOCKER_HOST)$/
const TERMUX = /^(PREFIX|TERMUX_\w+|ANDROID_(ROOT|DATA)|LD_PRELOAD)$/
/** Only what a program needs to find itself: a key given to the OTG, or typed in the terminal it was started from, is not of the project. The .env of the project is read by the project. */
export function serverEnv(source: NodeJS.ProcessEnv, more: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(source)) if (value !== undefined && (KEEP.test(name) || (source.TERMUX_VERSION && TERMUX.test(name)))) env[name] = value
  return { ...env, PATH: agentEnv().PATH ?? '', TERM: 'dumb', NO_COLOR: '1', BROWSER: 'none', ...more }
}

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g
const clean = (line: string) => mask(line.replace(ANSI, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')).slice(0, 2000)
const reasonOf = (error: unknown) => clean(error instanceof Error ? error.message : 'falha desconhecida').slice(0, 300)

export const NO_COMMAND = 'Não achei como ligar este projeto. Diga o comando dele.'
const GONE = 'Este servidor não existe mais.'
const LATER = { most: 'O limite de servidores de dev ligados nesta máquina é {{n}}. O OTG tenta de novo a cada minuto.', memory: 'A memória livre desta máquina está curta para mais um servidor. O OTG tenta de novo a cada minuto.' }

/** The one place that says where the pages of dev live: the name, the door that answers to the web server, and whether it was seen working. */
export interface Zone { name: string; gate: number; ready: boolean; reason?: Text }

export function createServers(context: HostContext, units: Units = createUnits(context.db)) {
  const { db } = context, live = new Map<string, Live>(), logs = join(context.stateDir, 'dev'), since = Date.now()
  /** Two OTG of the same user, each with its own database, never stop the servers of each other. */
  const mark = digest(String(context.config.database ?? context.stateDir) + '\0' + String(context.config.id ?? '')).slice(0, 5)
  let closed = false, begun = false, swept = false, timer: NodeJS.Timeout | undefined, queue: Promise<unknown> = Promise.resolve(), creating: Promise<unknown> = Promise.resolve()

  const read = (row: Record<string, unknown>): Row => ({ ...row, command: JSON.parse(String(row.command)), local: row.local === 1, wanted: row.wanted === 1, accessUntil: row.access_until, error: row.error ? JSON.parse(String(row.error)) : null }) as unknown as Row
  const rows = () => db.prepare('SELECT * FROM dev_servers ORDER BY slug').all().map(read)
  const get = (id: string) => { const row = db.prepare('SELECT * FROM dev_servers WHERE id = ?').get(id); return row && read(row) }
  const COLUMNS = { slug: 'slug', card: 'card', cwd: 'cwd', command: 'command', prefix: 'prefix', local: 'local', policy: 'policy', wanted: 'wanted', access: 'access', accessUntil: 'access_until', used: 'used', started: 'started', boot: 'boot', failures: 'failures', error: 'error' } as const
  function change(id: string, patch: Partial<Pick<Row, keyof typeof COLUMNS>>) {
    const keys = (Object.keys(patch) as (keyof typeof COLUMNS)[]).filter(key => patch[key] !== undefined), value = (item: unknown) => typeof item === 'boolean' ? Number(item) : item === null || typeof item === 'number' || typeof item === 'string' ? item : JSON.stringify(item)
    if (keys.length) db.prepare('UPDATE dev_servers SET ' + keys.map(key => COLUMNS[key] + ' = ?').join(', ') + ' WHERE id = ?').run(...keys.map(key => value(patch[key])), id)
  }
  const liveOf = (id: string) => { let one = live.get(id); if (!one) live.set(id, one = { tries: [], pids: [], round: 0 }); return one }
  const tell = () => { if (!closed) context.publish('dev', {}) }
  /** Whether the project is in the panel now, and whether a person took it out. */
  const here = ({ project }: Pick<Row, 'project'>) => context.projects().some(({ id }) => id === project)
  const takenOut = ({ project }: Pick<Row, 'project'>) => Boolean(db.prepare('SELECT 1 FROM panel_projects WHERE id = ? AND hidden = 1').get(project))

  // ---- The address
  const ZONE = 'dev.zone'
  const zone = (): Zone | undefined => { try { return JSON.parse(String(db.prepare('SELECT value FROM settings WHERE name = ?').get(ZONE)?.value)) } catch { return undefined } }
  const hostOf = ({ slug }: Pick<Row, 'slug'>) => { const at = zone(); return at && slug + '.' + at.name }

  // ---- What each one says
  const logOf = (id: string) => join(logs, id + '.log')
  function lines(id: string, most = 200): string[] {
    let file: number
    try { file = openSync(logOf(id), 'r') } catch { return [] }
    try {
      const { size } = fstatSync(file), length = Math.min(size, LOG_KEEP), bytes = Buffer.alloc(length)
      readSync(file, bytes, 0, length, size - length)
      const all = bytes.toString('utf8').split(/\r?\n/)
      if (length < size) all.shift()
      if (all.at(-1) === '') all.pop()
      return all.slice(-most).map(clean)
    } finally { closeSync(file) }
  }
  /** Cut in place: who writes in it has it open, and goes on at the new end. */
  function trim(id: string) {
    try { if (statSync(logOf(id)).size > LOG_MAX) { const kept = lines(id, 2000).join('\n') + '\n'; truncateSync(logOf(id), 0); writeFileSync(logOf(id), kept, { flag: 'a' }) } } catch { /* Nothing was written yet. */ }
  }

  /** Whoever opens the page sees it whole, but it does not follow the code: only the log tells. */
  function notice(id: string) {
    const one = liveOf(id)
    if (!one.refused && lines(id, 2000).some(line => /Blocked cross-origin request to Next\.js dev resource/.test(line))) { one.refused = true; tell() }
  }

  function view(row: Row): DevServer {
    const { phase, refused } = liveOf(row.id), host = hostOf(row), lasting = row.access !== 'link' || Number(row.accessUntil) > Date.now()
    return {
      id: row.id, project: row.project, name: row.name, ...(row.card ? { card: row.card } : {}), ...(row.session ? { session: row.session } : {}), policy: row.policy, wanted: row.wanted, state: phase ?? 'stopped',
      ...(host ? { url: 'https://' + host } : {}), port: row.port, access: lasting ? row.access : 'team', ...(row.access === 'link' && lasting ? { accessUntil: row.accessUntil! } : {}), ...(row.used ? { usedAt: row.used } : {}),
      ...(row.error && phase !== 'running' ? { error: row.error } : {}), cwd: row.cwd, command: row.command, ...(row.prefix ? { prefix: row.prefix } : {}), ...(row.local ? { local: true as const } : {}),
      ...(host && refused && phase === 'running' && !row.local ? { needs: nextLine(host) } : {}),
    }
  }

  // ---- Starting and falling
  const busy = (except?: string) => [...live].filter(([id, { phase }]) => id !== except && (phase === 'starting' || phase === 'running')).length
  /** Why one more does not fit now. again: it is one that comes back by itself. */
  function full(except?: string, again = false): Text | undefined {
    const { total, available } = machineMemory.read(), most = mostFor(total)
    if (busy(except) >= most) return { text: again ? LATER.most : 'O limite de servidores de dev ligados nesta máquina é {{n}}. Pare um antes.', params: { n: most } }
    if (available < ROOM) return { text: again ? LATER.memory : 'A memória livre desta máquina está curta para mais um servidor.' }
  }
  /** Opens again after a while, if it is still wanted by then. */
  function retry(id: string, ms: number) {
    const one = liveOf(id)
    clearTimeout(one.again)
    one.again = setTimeout(() => { one.again = undefined; const row = get(id); if (closed || !row?.wanted || !here(row)) return; if (context.services.work?.quiet()) return retry(id, ms); void open(id) }, ms)
    one.again.unref()
  }
  const failed = (id: string, error: Text, failures: number) => { liveOf(id).phase = 'failed'; change(id, { error, failures }); tell() }
  /** What the one that runs the script says of its end, which is never the reason. */
  const RUNNER = /^\s*(error: script "|npm (error|ERR!)|\S*\s*ELIFECYCLE\b)/
  /** The line that says why, which is seldom the last one: after it come the stack and the version of the program. */
  const ended = (id: string): Text => { const said = lines(id, 40).filter(line => line.trim() && !RUNNER.test(line)), line = (said.findLast(line => /\b(error|erro|failed|falhou|cannot|not found)\b|\bE[A-Z]{5,}\b/i.test(line) && !/^\s+at /.test(line)) ?? said.at(-1))?.trim().slice(0, 300); return line ? { text: 'O programa terminou: {{line}}', params: { line } } : { text: 'O programa terminou sem dizer por quê.' } }
  const taken = ({ port }: Row): Text => ({ text: 'A porta {{port}} está ocupada por outro programa.', params: { port: String(port) } })

  const opened = ({ port }: Row): Text => ({ text: 'O programa abriu a porta {{port}} para a rede toda, e o OTG o parou: por ela qualquer um entraria sem passar pelo painel. Faça-o escutar só em 127.0.0.1, que o OTG informa na variável HOST.', params: { port: String(port) } })
  const mute = ({ port }: Row): Text => ({ text: 'O programa abriu, mas a porta {{port}} não respondeu.', params: { port: String(port) } })

  /** It ended or never answered. One turned on by hand shows why and stays; the others try again, and give up when it is no accident. */
  function fell(id: string, what: Text) {
    const row = get(id), one = liveOf(id)
    if (closed || !row) return
    if (!row.wanted) { one.phase = undefined; return tell() }
    one.tries = [...one.tries.filter(at => Date.now() - at < devTiming.windowMs), Date.now()]
    const count = one.tries.length
    if (row.policy === 'manual') return failed(id, what, count)
    if (count >= FALLS) return failed(id, what.params?.line ? { text: 'Caiu {{n}} vezes em 10 minutos e parei de tentar. O programa terminou: {{line}}', params: { n: count, line: what.params.line } } : { text: 'Caiu {{n}} vezes em 10 minutos e parei de tentar. O log diz mais.', params: { n: count } }, count)
    one.phase = 'starting'
    change(id, { error: what, failures: count })
    tell()
    retry(id, devTiming.againMs * 2 ** (count - 1))
  }

  async function ownerNow(row: Row, { pids }: Seen): Promise<Owner> {
    const owner = ownerOf(row.port, pids)
    return (owner === 'free' || owner === 'other') && row.command[0] === 'docker' ? await publishedBy(row.command, row.cwd, row.port) ?? owner : owner
  }
  /** The port has to be of a program of this server, and it has to answer: another program that took the port is not this address, and one that is open to the network never will be. */
  async function isReady(row: Row, seen: Seen): Promise<boolean | 'open'> {
    const owner = await ownerNow(row, seen)
    return owner === 'open' ? 'open' : owner !== 'free' && owner !== 'other' && await answers(row.port)
  }
  /** Waits for one that is already open. True when it answers, a text when it never will, and nothing when it is not wanted any more. */
  async function follow(id: string, round: number): Promise<true | 'open' | Text | undefined> {
    for (const began = performance.now(); ; await new Promise<void>(done => setTimeout(done, devTiming.probeMs))) {
      const row = get(id), late = performance.now() - began > devTiming.readyMs
      if (closed || !row?.wanted || liveOf(id).round !== round) return
      let seen: Seen | undefined
      try { seen = (await units.look([id])).get(id) } catch { if (late) return { text: 'O sistema não disse se o servidor abriu.' }; continue }
      if (!seen?.alive) return liveOf(id).round === round ? ended(id) : undefined
      liveOf(id).pids = seen.pids
      const ready = await isReady(row, seen)
      if (ready) return ready
      if (!late) continue
      if (ownerOf(row.port, seen.pids) === 'other') return taken(row)
      const other = portsOf(seen.pids)?.find(port => port !== row.port)
      return other ? { text: 'O programa abriu a porta {{other}}, e não a {{port}}. Ponha {port} no comando, ou faça o projeto ler a variável PORT.', params: { other: String(other), port: String(row.port) } }
        : mute(row)
    }
  }

  /** One at a time in the whole machine: two compilations together are what takes a small one down. */
  function open(id: string): Promise<void> {
    const one = liveOf(id), { round } = one
    one.phase = 'starting'
    one.lost = undefined
    clearTimeout(one.again); one.again = undefined
    if (one.opening?.round === round) return one.opening.work
    tell()
    const opening: NonNullable<Live['opening']> = { round, began: false, work: queue.then(async () => {
      await one.stopping
      const row = get(id), current = () => !closed && one.round === round
      if (!row?.wanted || !current()) return
      if (!here(row)) { one.phase = undefined; return tell() }
      opening.began = true
      const alone = row.policy !== 'manual'
      try {
        if (!(await units.look([id])).get(id)?.alive) {
          const reason = full(id, alone)
          // Right after the machine starts is when the memory is shortest: what comes back by itself waits for its turn.
          if (reason) { if (current()) { failed(id, reason, 0); if (alone) retry(id, devTiming.waitMs) } return }
          await units.stop(id)
          if (!await free(row.port)) return fell(id, taken(row))
          mkdirSync(logs, { recursive: true, mode: 0o700 })
          writeFileSync(logOf(id), '')
          one.refused = undefined
          one.visited = false
          chmodSync(logOf(id), 0o600)
          const host = hostOf(row)
          change(id, { started: Date.now(), boot: bootId() ?? null })
          await units.start({ id, name: row.slug, cwd: row.cwd, memory: serverMemory(machineMemory.read().total), log: logOf(id), args: row.command.map(word => word.replaceAll('{port}', String(row.port)).replaceAll('{host}', '127.0.0.1')),
            env: serverEnv(process.env, { PORT: String(row.port), HOST: '127.0.0.1', OTG_DEV: id, ...(host ? { __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: host, OTG_DEV_URL: 'https://' + host } : {}) }) })
        }
        const result = await follow(id, round)
        if (closed) return
        if (result === true && current()) { one.phase = 'running'; change(id, { error: null }); return tell() }
        await units.stop(id).catch(() => {})
        // Trying again would only open it to the network once more.
        if (result === 'open') { if (current()) failed(id, opened(row), 0) } else if (result && result !== true && current()) fell(id, result)
      } catch (error) {
        // Nobody knows whether it runs: it is not a fall, and nothing else is opened in its place.
        if (error instanceof Silent && alone) { if (current()) { failed(id, { text: error.message }, 0); retry(id, devTiming.waitMs) } } else if (current()) fell(id, (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? { text: 'Não achei o programa {{name}} nesta máquina.', params: { name: row.command[0]! } } : { text: 'O servidor não abriu: {{reason}}', params: { reason: reasonOf(error) } })
      }
    }).catch(error => { if (!closed) console.error('Servidores de dev:', reasonOf(error)) }).finally(() => { if (one.opening === opening) one.opening = undefined }) }
    one.opening = opening
    queue = opening.work
    return opening.work
  }

  const known = (id: string) => { const row = get(id); if (!row) throw new HttpError(404, GONE); return row }
  /** Turned on by a person or by an AI. It answers at once; the state goes on being told. */
  function up(id: string): DevServer {
    const row = known(id), one = liveOf(id)
    if (!here(row)) throw new HttpError(404, GONE)
    // While somebody else is still stopping it, the last one who asked is right: it opens as soon as it has left.
    if (!row.wanted || (one.phase !== 'starting' && one.phase !== 'running')) {
      const reason = full(id)
      if (reason) throw refusal(409, reason.text, reason.params ?? {})
      one.tries = []
      change(id, { wanted: true, error: null, failures: 0 })
      void open(id)
    }
    return view(get(id)!)
  }
  async function down(id: string): Promise<DevServer> {
    known(id)
    const one = liveOf(id), before = one.stopping, { opening } = one
    // Written first: whoever is opening it right now sees it and gives up.
    change(id, { wanted: false, error: null, failures: 0 })
    one.round++
    const { round } = one
    clearTimeout(one.again); one.again = undefined; one.tries = []; one.lost = undefined
    const work = (async () => { await before?.catch(() => {}); await units.stop(id); if (opening?.began) { await opening.work; await units.stop(id) } })()
    const quiet = work.catch(() => {})
    one.stopping = quiet
    try { await work } finally { if (one.stopping === quiet) one.stopping = undefined }
    if (one.round === round && !get(id)?.wanted) { one.phase = undefined; one.pids = [] }
    tell()
    return view(known(id))
  }
  async function restart(id: string): Promise<DevServer> { await down(id); return up(id) }
  /** Ends every connection that is open to it, which the door does not see any more, and opens it again. Answers when they have ended. */
  async function cut(id: string) {
    const one = liveOf(id)
    if (one.phase !== 'running' && !one.lost) return
    // Whoever may still come in is told that it is opening.
    one.phase = 'starting'
    tell()
    try { await down(id) } catch (error) { if (liveOf(id) === one && one.phase === 'starting') one.phase = 'running'; throw error }
    // Somebody may have turned it on again meanwhile.
    if (get(id)?.wanted === false) { change(id, { wanted: true }); if (!context.services.work?.quiet()) void open(id) }
  }
  async function remove(id: string) {
    if (!get(id)) return
    await down(id)
    db.prepare('DELETE FROM dev_servers WHERE id = ?').run(id)
    live.delete(id)
    rmSync(logOf(id), { force: true })
    tell()
  }

  // ---- Registering
  async function reserve(): Promise<number> {
    const used = new Set(rows().map(({ port }) => port)), many = PORTS.last - PORTS.first + 1, from = parseInt(mark, 16) % many
    // Each OTG of the machine begins at a place of its own: a port reserved by another one, whose server is off, looks free.
    for (let turn = 0; turn < many; turn++) { const port = PORTS.first + (from + turn) % many; if (!used.has(port) && await free(port)) return port }
    throw new HttpError(409, 'Não há porta livre para mais um servidor.')
  }
  /** The one that exists, or a new one: two requests at once end in the same. */
  function ensure({ project, name, card, cwd, command }: { project: ProjectPlace; name: string; card?: string; cwd?: string; command?: string[] }): Promise<Row> {
    const work = creating.catch(() => {}).then(async () => {
      const all = rows(), own = all.filter(row => row.project === project.id && row.name === name), found = own.find(row => card ? row.card : !row.card)
      if (found) return found
      // The one of a card runs what the project runs: a card changes the code, never the command.
      const words = command ?? own[0]?.command ?? foundIn(project)?.command
      if (!words) throw new HttpError(409, NO_COMMAND, { command: true })
      const base = (slugOf(project.name) || slugOf(project.id) || 'projeto') + (name === 'web' ? '' : '-' + slugOf(name)) + (card ? '-card' : '')
      let slug = base
      for (let turn = 2; all.some(row => row.slug === slug); turn++) slug = base + '-' + turn
      const id = mark + randomBytes(4).toString('hex'), port = await reserve()
      db.prepare('INSERT INTO dev_servers(id, project, card, name, slug, cwd, command, port, policy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, project.id, card ?? null, name, slug, cwd ?? project.path, JSON.stringify(words), port, 'manual')
      return get(id)!
    })
    creating = work
    return work
  }
  /** The server of one card, in its folder. The address is always the same for the project, and passes from a card to the next. */
  async function forCard(wanted: { project: ProjectPlace; card: string; cwd: string; name: string }): Promise<Row> {
    const row = await ensure(wanted), main = rows().find(item => item.project === row.project && item.name === row.name && !item.card)
    if (row.card === wanted.card && row.cwd === wanted.cwd) return row
    await down(row.id)
    change(row.id, { card: wanted.card, cwd: wanted.cwd, ...(main ? { command: main.command, local: main.local } : {}), access: 'team', accessUntil: null, used: null, policy: 'manual' })
    return get(row.id)!
  }

  async function configure({ id }: Pick<Row, 'id'>, patch: { command?: string[]; policy?: DevPolicy; prefix?: string | null; local?: boolean }): Promise<Row> {
    const before = known(id), { phase } = liveOf(id), on = phase === 'running' || phase === 'starting'
    change(id, patch)
    // "Always" said now is also now. The one that was already so and somebody stopped stays stopped.
    if (patch.policy === 'always' && before.policy !== 'always' && !on) up(id)
    else if (on && patch.command && JSON.stringify(patch.command) !== JSON.stringify(before.command)) await restart(id)
    tell()
    return get(id)!
  }

  // ---- What the OTG does by itself
  /** The last moment somebody worked in each project, and where it is happening now. */
  const worked = new Map<string, number>()
  let working: Set<string> | undefined
  function withSessions() {
    const on = new Set([...context.sessions().filter(({ running }) => running).map(({ project }) => project), ...(context.services.cards?.running() ?? []).flatMap(({ project }) => project ?? [])])
    const before = working, now = Date.now()
    working = on
    for (const project of on) worked.set(project, now)
    for (const row of rows()) if (row.policy === 'session') {
      const { phase } = liveOf(row.id)
      // At the first look nobody knows whether the work began now: only the one that was wanted comes back.
      if (on.has(row.project) && here(row) && (before ? !before.has(row.project) : row.wanted) && !phase && !context.services.work?.quiet()) {
        liveOf(row.id).tries = []
        change(row.id, { wanted: true, error: null, failures: 0 })
        void open(row.id)
      } else if (phase === 'running' && !on.has(row.project) && now - Math.max(worked.get(row.project) ?? 0, row.used ?? 0, row.started ?? 0, since) > devTiming.idleMs) void down(row.id).catch(() => {})
    }
  }
  /** Since when the project of each server is not here. */
  const away = new Map<string, number>()
  /** A server goes with what it belongs to: the folder of its card, or its project. */
  async function leave(row: Row) {
    if ((row.card && !existsSync(row.cwd)) || takenOut(row)) return remove(row.id)
    if (here(row)) return void away.delete(row.id)
    const since = away.get(row.id) ?? Date.now()
    away.set(row.id, since)
    // Nobody took the project out, so it may come back, and the server with it.
    if (Date.now() - since >= devTiming.goneMs && liveOf(row.id).phase) { const { wanted } = row; await down(row.id); change(row.id, { wanted }) }
  }
  /** What the policy says that is on whenever this machine is. */
  const comesBack = (row: Row) => row.wanted && (row.policy === 'always' || (row.policy === 'session' && row.boot === (bootId() ?? null)))
  /** The port goes on being of this server. Docker is asked only now and then, and at each look while something is wrong. */
  async function holds(row: Row, found: Seen): Promise<Owner> {
    const one = liveOf(row.id), owner = ownerOf(row.port, found.pids)
    if (row.command[0] === 'docker' && (owner === 'free' || owner === 'other')) {
      if (!one.lost && Date.now() - (one.asked ?? 0) < devTiming.dockerMs) return 'ours'
      one.asked = Date.now()
      return await publishedBy(row.command, row.cwd, row.port) ?? 'free'
    }
    if (owner !== 'other') return owner
    // A program that opens itself again has a new number since the list was read.
    const now = (await units.look([row.id])).get(row.id)
    return now?.alive ? ownerOf(row.port, now.pids) : 'free'
  }
  async function watch(row: Row, found: Seen | undefined) {
    const { id } = row, one = liveOf(id), { round } = one, stale = () => closed || one.round !== round || Boolean(one.stopping) || (one.phase !== 'running' && !one.lost)
    if (stale()) return
    if (!found?.alive) { await units.stop(id).catch(() => {}); if (!stale()) fell(id, ended(id)); one.lost = undefined; return }
    // Somebody asked it to stop, and at that moment the system did not obey.
    if (!row.wanted) return void await down(id)
    one.pids = found.pids
    const owner = await holds(row, found)
    if (stale()) return
    if (owner === 'open' || owner === 'other') {
      one.phase = 'starting'
      one.lost ??= Date.now()
      await units.stop(id)
      if (stale()) return
      one.lost = undefined
      return owner === 'open' ? failed(id, opened(row), 0) : fell(id, taken(row))
    }
    if (owner === 'free') {
      // One look may fall in the middle of a program that opens itself again.
      if (one.lost && one.phase === 'running') { one.phase = 'starting'; change(id, { error: mute(row) }); tell() }
      one.lost ??= Date.now()
      return
    }
    if (one.lost) { one.lost = undefined; if (one.phase === 'starting') { one.phase = 'running'; change(id, { error: null }); tell() } }
    notice(id)
    trim(id)
  }
  async function look() {
    for (const row of rows()) await leave(row).catch(told)
    for (const row of rows()) if (row.access === 'link' && Number(row.accessUntil) <= Date.now()) share(row.id, 'team', null)
    const watched = rows().filter(({ id }) => liveOf(id).phase === 'running' || liveOf(id).lost), seen = await units.look(watched.map(({ id }) => id))
    for (const row of watched) await watch(get(row.id) ?? row, seen.get(row.id)).catch(told)
    if (!context.services.work?.quiet()) for (const row of rows()) if (comesBack(row) && !liveOf(row.id).phase && here(row)) void open(row.id)
    withSessions()
    said = ''
  }
  let said = ''
  /** Once for each reason: the same one would come again at every look. */
  const told = (error: unknown) => { const reason = reasonOf(error); if (!closed && reason !== said) console.error('Servidores de dev:', said = reason) }
  /** First of all, what was on before: until the system says how it is, nothing is decided. */
  async function first() {
    if (!begun) { await restore(); begun = true }
    if (!swept) { await sweep(); swept = true }
  }
  function later() {
    if (closed) return
    timer = setTimeout(() => { void first().catch(told).then(() => begun ? look() : undefined).catch(told).finally(later) }, devTiming.tickMs)
    timer.unref()
  }

  /** The OTG began again. In the same start of the machine the servers never noticed; after a restart, only what the policy says comes back, one at a time. */
  async function restore() {
    const all = rows(), boot = bootId() ?? null, seen = await units.look(all.map(({ id }) => id))
    for (const row of all) {
      const one = liveOf(row.id), found = seen.get(row.id)
      if (one.phase || one.opening) continue
      if (found?.alive) {
        if (!row.wanted) await units.stop(row.id)
        else if (await isReady(row, found) === true) { one.pids = found.pids; one.phase = 'running' } else void open(row.id)
      } else if (row.wanted && row.policy === 'manual' && row.started && row.boot === boot) failed(row.id, row.error ?? ended(row.id), row.failures)
    }
    tell()
    for (const row of rows()) {
      if (closed || context.services.work?.quiet()) break
      if (!liveOf(row.id).phase && comesBack(row)) await open(row.id)
    }
  }
  /** Of a database that was put back from a copy, for example. */
  async function sweep() { for (const id of await units.list()) if (!closed && id.startsWith(mark) && !get(id)) await units.stop(id) }

  /** The servers that answer at the address of this one, with the ones that share it by a prefix. */
  const behind = (row: Row) => [row, ...rows().filter(item => item.id !== row.id && item.project === row.project && item.card === row.card && item.prefix)]
  function share(id: string, access: DevAccess, until: number | null): Row {
    const row = get(id)!, less = row.access === 'public' ? access !== 'public' : row.access === 'link' && access !== 'public'
    change(id, { access, accessUntil: until })
    tell()
    // Whoever came in by the access of before may still hold a connection, and the door only sees the ones that begin.
    if (less) for (const one of behind(row)) if (liveOf(one.id).visited ?? (one.used ?? 0) > (one.started ?? 0) - 60_000) void cut(one.id).catch(told)
    return get(id)!
  }

  const finds = new Map<string, { at: number; found?: Found }>()
  /** Read again only after a while: a machine may have dozens of projects. */
  function foundIn({ path }: Pick<ProjectPlace, 'path'>): Found | undefined {
    const before = finds.get(path)
    if (before && Date.now() - before.at < 15_000) return before.found
    const next: { at: number; found?: Found } = { at: Date.now() }
    try { next.found = detect(path) } catch { /* A folder that cannot be read has no command. */ }
    finds.set(path, next)
    return next.found
  }

  return {
    rows, get, view, up, down, restart, remove, ensure, forCard, configure, lines, zone, hostOf, foundIn, look, restore,
    list: () => rows().map(view), phase: (id: string) => liveOf(id).phase, pids: (id: string) => liveOf(id).pids, ownProcess: units.own,
    async removeCard(card: string) { for (const { id } of rows().filter(row => row.card === card)) await remove(id) },
    setZone(next: Zone | undefined) {
      if (next) db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)').run(ZONE, JSON.stringify(next))
      else db.prepare('DELETE FROM settings WHERE name = ?').run(ZONE)
      tell()
    },
    /** The program is told its name when it opens (Vite refuses the ones it does not know), so one that is on opens again. */
    async rename(id: string, slug: string) {
      const { phase } = liveOf(id)
      change(id, { slug })
      if (phase === 'running' || phase === 'starting') await restart(id)
      tell()
    },
    share, here,
    /** Ends what is open at the address of this server, for who may not be there any more. */
    async cut(id: string) { const row = get(id); if (row) await Promise.all(behind(row).map(one => cut(one.id))) },
    /** Somebody opened a page: it says that the server is in use. Written at most twice a minute. */
    used(row: Row) { liveOf(row.id).visited = true; const now = Date.now(); if (now - (row.used ?? 0) > 30_000) change(row.id, { used: now }) },
    /** The project of a folder, the innermost one. */
    projectAt(folder: string): ProjectPlace | undefined {
      let real: string
      try { real = realpathSync(folder) } catch { return }
      return context.projects().filter(({ path }) => real === path || real.startsWith(path + sep)).sort((a, b) => b.path.length - a.path.length)[0]
    },
    /** What stopped trying, for who watches the machine. */
    alerts: (): MachineAlert[] => rows().filter(row => { const { phase, lost } = liveOf(row.id); return row.wanted && row.policy !== 'manual' && (phase === 'failed' || (lost && Date.now() - lost > devTiming.readyMs) || (!begun && !phase && row.policy === 'always' && Date.now() - since > devTiming.waitMs)) }).map(row => ({ id: 'dev:' + row.id, level: 'warn', what: { text: 'O servidor de dev {{name}} parou e não voltou.', params: { name: row.slug } }, project: row.project })),
    start() { void first().catch(told).finally(later) },
    /** The servers go on: only who watches them leaves. */
    close() { closed = true; clearTimeout(timer); for (const { again } of live.values()) clearTimeout(again) },
  }
}
export type Servers = ReturnType<typeof createServers>
