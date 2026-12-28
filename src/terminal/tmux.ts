import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { digest, HttpError, type Data } from '../common.ts'
import { agentEnv } from '../agents.ts'

const exec = promisify(execFile)
export const SESSION = /^otg-[a-f0-9]{12}$/
/** How many terminals one person keeps open, and how many the machine holds for everybody. */
export const PER_PERSON = 12, PER_MACHINE = 24
/** Lines of history that come with a snapshot. */
const HISTORY = 2000
/**
 * What goes to the screens at each turn, and how much may wait. Above that it is a flood nobody reads as it passes, and what is typed
 * would wait behind it: the text is dropped for a moment and the screen as it ended up goes in one piece, in the place of what was lost.
 */
const TICK_MS = 30, CHUNK = 32 * 1024, HIGH = 256 * 1024, SKIP_MS = 300
/** If this service itself stops reading for this many seconds, tmux stops sending instead of holding the program, and says so. */
const PAUSE_AFTER = 5

/** Undoes tmux control mode escaping: control bytes and backslashes arrive as three octal digits. */
export function unescapeOutput(line: Buffer): Buffer {
  const result = Buffer.alloc(line.length)
  let size = 0
  for (let i = 0; i < line.length; i++) {
    if (line[i] === 0x5c && i + 3 < line.length + 0 && /^[0-7]{3}$/.test(line.toString('latin1', i + 1, i + 4))) {
      result[size++] = parseInt(line.toString('latin1', i + 1, i + 4), 8)
      i += 3
    } else result[size++] = line[i]
  }
  return result.subarray(0, size)
}

const DROPPED = new Set([0, 1, 2, 52]), TITLE_LIMIT = 4096, CLIPBOARD_LIMIT = 128 * 1024
/**
 * Takes out of the output what a program has no business doing to the screen of somebody else: writing to the clipboard (OSC 52)
 * and changing the title of the window (OSC 0, 1 and 2). It keeps its place between calls, because a sequence may come in pieces.
 * It ends where tmux ends it: at BEL, at CAN or SUB, and at any ESC, which starts another sequence. A title cut in the middle, as in
 * the end of a damaged file, does not hide what comes after it.
 */
export function createOscFilter(): ((data: Buffer) => Buffer) & { reset(): void } {
  // 0 text, 1 after ESC, 2 reading the number, 3 dropping, 4 dropping and after ESC.
  let state = 0, held: number[] = [], left = 0
  const filter = (data: Buffer) => {
    const out = Buffer.alloc(data.length + held.length + 1)
    let size = 0
    const release = () => { for (const byte of held) out[size++] = byte; held = [] }
    for (const byte of data) {
      if (state === 4) {
        if (byte === 0x5c) { state = 0; continue }
        // It was not the end mark: the sequence is over anyway, and this ESC is of the next one.
        state = 1; held = [0x1b]
      }
      if (state === 0) { if (byte === 0x1b) { state = 1; held = [byte] } else out[size++] = byte; continue }
      if (state === 1) {
        if (byte === 0x5d) { state = 2; held.push(byte) }
        else if (byte === 0x1b) { release(); held = [byte] }
        else { release(); out[size++] = byte; state = 0 }
        continue
      }
      if (state === 2) {
        if (byte >= 0x30 && byte <= 0x39 && held.length < 8) { held.push(byte); continue }
        const digits = held.slice(2), ends = byte === 0x3b || byte === 0x07 || byte === 0x1b
        if (digits.length && ends && DROPPED.has(Number(String.fromCharCode(...digits)))) {
          left = Number(String.fromCharCode(...digits)) === 52 ? CLIPBOARD_LIMIT : TITLE_LIMIT
          held = []
          state = byte === 0x07 ? 0 : byte === 0x1b ? 4 : 3
        } else if (byte === 0x1b) { release(); held = [byte]; state = 1 }
        else { release(); out[size++] = byte; state = 0 }
        continue
      }
      // A sequence that never ends does not swallow the terminal for good.
      if (byte === 0x1b) state = 4
      else if (byte === 0x07 || byte === 0x18 || byte === 0x1a) state = 0
      else if (--left < 0) { state = 0; out[size++] = byte }
    }
    return out.subarray(0, size)
  }
  return Object.assign(filter, { reset() { state = 0; held = [] } })
}

/**
 * What runs in a terminal, without the two variables with which tmux tells where it is: with them, "tmux ls" and "tmux kill-server"
 * typed by one person would reach the terminals of everybody on this machine. The shell is the one tmux would choose, as a login shell.
 */
const OUTSIDE = ['env', '-u', 'TMUX', '-u', 'TMUX_PANE']
function shell(): string[] {
  const own = () => { try { return userInfo().shell } catch { return null } }
  return [[process.env.SHELL, own()].find(path => path?.startsWith('/')) ?? '/bin/sh', '-l']
}
/** ssh ends with 255 when it could not get in or lost the way: what it said stays on the screen until a key, instead of the terminal vanishing. */
const HOLD = 'say=$1; shift; "$@"; code=$?; if [ "$code" = 255 ]; then printf "\\r\\n%s" "$say"; read -r _; fi; exit "$code"'
/** A terminal that the machine took with it when it restarted: says so and starts again. "key" is for what should not begin by itself, such as a connection to another machine. */
const again = (say: string, key: string | undefined, command: string[]) => ['sh', '-c', 'printf "%s\\r\\n\\r\\n" "$1"; if [ -n "$2" ]; then printf "%s" "$2"; read -r _; fi; shift 2; exec "$@"', 'otg', say, key ?? '', ...command]
export const holding = (say: string, command: string[]) => ['sh', '-c', HOLD, 'otg', say, ...command]

const dimension = (value: unknown, fallback: number, max: number) => {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || (value as number) < 2 || (value as number) > max) throw new HttpError(400, 'Tamanho de terminal inválido.')
  return value as number
}
export const sizeOf = (data: Data) => ({ cols: dimension(data.cols, 100, 500), rows: dimension(data.rows, 30, 300) })

/** The folder of the socket: only this user gets in, so another account of the machine cannot attach to the terminals. */
export function socketFolder(wanted: string): string {
  // A unix socket has about 100 characters for its path, and the temporary folder of a session may be a long one too.
  const own = 'otg-' + (process.getuid?.() ?? 0) + '-' + digest(wanted).slice(0, 12)
  const folder = [wanted, join(tmpdir(), own)].find(path => join(path, 'tmux.sock').length <= 100) ?? join('/tmp', own)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const found = lstatSync(folder)
  if (!found.isDirectory() || (process.getuid && found.uid !== process.getuid())) throw new HttpError(503, 'A pasta dos terminais desta máquina não é deste usuário.')
  chmodSync(folder, 0o700)
  return folder
}

const NOTHING = Buffer.alloc(0)
type Block = (lines: Buffer[], ok: boolean) => void
type Snapshot = { offset: number; data: string; epoch: string; cols: number; rows: number; screen?: string; turn: number }
type Client = { child: ChildProcessWithoutNullStreams; offset: number; run(line: string, done?: Block): void; snapshot(): Promise<Snapshot>; resize(size: { cols: number; rows: number }, screen: string): number; leave(screen: string): void }
export type Seen = { id: string; created: number; cwd: string; command: string; start: string; pid?: number; legacy: boolean }

/**
 * Terminals live in a tmux server of this host alone, so they outlast the browser, the phone and a restart of this service.
 * "legacy" is the server that the versions before this one shared by every host of the same Linux user: what is open there is still
 * reached, nothing new goes there, and it is never ended from here.
 */
export function createTerminals(publish: (type: string, data: Data) => void, options: { dir: string; legacy?: string | false }) {
  const clients = new Map<string, Client>()
  const old = new Set<string>()
  let listed = false, folder: string | undefined, stopped = false
  /**
   * The count of what each terminal said starts again with this service, and with each connection to tmux. The epoch goes with it, so a
   * screen that was open knows that its place in the count means nothing now, and asks for the whole screen.
   */
  const boot = randomBytes(6).toString('hex'), times = new Map<string, number>()
  const epochOf = (id: string) => boot + '.' + (times.get(id) ?? 0)
  // A service may have no language set. The programs of the terminal would then break every accent.
  const env = () => { const base = agentEnv(); return { ...base, ...(base.LC_ALL || base.LC_CTYPE || base.LANG ? {} : { LANG: 'C.UTF-8' }), TERM: 'xterm-256color', TMUX: undefined } }
  // Without "-u" and outside UTF-8, tmux writes "_" in the place of the tabs and of the accents of its lists.
  // A list still on its way when the service stops makes no folder: the one of the state may be gone by then.
  const own = () => ['-u', '-S', join(stopped ? folder ?? options.dir : folder ??= socketFolder(options.dir), 'tmux.sock')]
  const legacy = () => options.legacy ? ['-u', '-L', options.legacy] : undefined
  const server = (id: string) => (old.has(id) && legacy()) || own()
  const tmux = async (id: string, ...args: string[]) => {
    try { return (await exec('tmux', [...server(id), ...args], { env: env(), timeout: 8000, maxBuffer: 8 * 1024 * 1024 })).stdout }
    catch (error) {
      if ((error as Data).code === 'ENOENT') throw new HttpError(503, 'Instale o tmux na máquina para usar o terminal.')
      throw new HttpError(409, 'O terminal não está mais aberto.')
    }
  }
  const known = async (value: unknown) => {
    if (typeof value !== 'string' || !SESSION.test(value)) throw new HttpError(400, 'Terminal inválido.')
    if (!listed) await sessions()
    return value
  }

  function attach(id: string): Client {
    const existing = clients.get(id)
    if (existing) return existing
    const child = spawn('tmux', [...server(id), '-C', 'attach-session', '-t', '=' + id], { env: env(), stdio: 'pipe' })
    const asked: (Block | undefined)[] = []
    const clean = createOscFilter(), epoch = epochOf(id)
    // Whose size stands: a terminal has one size, and more than one screen may show it. "turn" puts the changes in order.
    let holder: { screen: string } | undefined, turn = 0
    let rest: Buffer = Buffer.alloc(0), waiting: Buffer[] = [], size = 0, timer: NodeJS.Timeout | undefined, skipping: NodeJS.Timeout | boolean = false
    let block: { number: string; mine: boolean; lines: Buffer[] } | undefined

    const send = (data: Buffer, more: Data = {}) => {
      publish('terminal', { id, epoch, offset: client.offset, data: data.toString('base64'), ...more })
      client.offset += data.length
    }
    /** "all" is for what must leave before something that comes after it in the same stream. */
    const flush = (all = false) => {
      clearTimeout(timer)
      timer = undefined
      while (size) {
        const joined = waiting.length === 1 ? waiting[0] : Buffer.concat(waiting), part = joined.subarray(0, all ? joined.length : CHUNK)
        waiting = part.length < joined.length ? [joined.subarray(part.length)] : []
        size -= part.length
        send(part)
        if (!all) break
      }
      if (size) timer = setTimeout(flush, TICK_MS)
    }
    const output = (data: Buffer) => {
      const text = clean(unescapeOutput(data))
      if (!text.length || skipping) return
      waiting.push(text); size += text.length
      timer ??= setTimeout(flush, TICK_MS)
      if (size > HIGH) skipping = setTimeout(retake, SKIP_MS)
    }
    const run = (line: string, done?: Block) => { if (child.stdin.writable) { asked.push(done); child.stdin.write(line + '\n') } else done?.([], false) }
    /** The screen as tmux has it, asked in the same stream of the output: what came before is in it, what comes after is not. */
    const capture = <T>(use: (screen: Buffer, cols: number, rows: number) => T) => new Promise<T>((resolve, reject) => {
      const target = '=' + id + ':', gone = () => reject(new HttpError(409, 'O terminal não está mais aberto.'))
      const limit = setTimeout(gone, 8000)
      let state = ['0', '0', '0', '0', '0', '0', '0']
      run("display-message -p -t " + target + " '#{cursor_x} #{cursor_y} #{history_size} #{alternate_on} #{keypad_cursor_flag} #{window_width} #{window_height}'", (lines, ok) => { if (ok && lines[0]) state = lines[0].toString().split(' ') })
      run('capture-pane -p -e -S -' + HISTORY + ' -t ' + target, (lines, ok) => {
        clearTimeout(limit)
        if (!ok) return gone()
        const [x, y, history, alternate, keypad, cols, rows] = state.map(Number)
        // tmux leaves out the empty lines at the end: the cursor is put back where it was, counting from the last line written.
        const last = Math.max(lines.length - Math.min(history || 0, HISTORY) - 1, 0), move = (y || 0) - last
        // The screen is whole: what was being dropped before it is not waited for any more.
        clean.reset()
        // "use" runs here, before the next line of the stream is read.
        resolve(use(Buffer.concat([
          Buffer.from(alternate ? '\x1b[?1049h' : ''), Buffer.from(lines.map(line => line.toString('latin1')).join('\r\n'), 'latin1'),
          Buffer.from((move > 0 ? '\n'.repeat(move) : move < 0 ? '\x1b[' + -move + 'A' : '') + '\x1b[' + ((x || 0) + 1) + 'G' + (keypad ? '\x1b[?1h' : '')),
        ]), cols, rows))
      })
    })
    /** Sends the screen in the place of what was not sent. Until it is taken, what the terminal says is left out: it will be in it. */
    const retake = () => {
      clearTimeout(skipping as NodeJS.Timeout)
      skipping = true
      waiting = []; size = 0
      // The jump in the count makes a screen that does not know "snapshot" ask for one.
      const resume = (screen?: Buffer) => { skipping = false; client.offset += 1; if (screen) send(screen, { snapshot: true }) }
      void capture(resume).catch(() => resume())
    }
    const paused = (pane: string) => { retake(); run("refresh-client -A '" + pane + ":continue'") }
    const line = (data: Buffer) => {
      const head = data.toString('latin1', 0, 18)
      if (block) {
        const end = /^%(end|error) \d+ (\d+) /.exec(data.toString('latin1', 0, 60))
        if (!end || end[2] !== block.number) { block.lines.push(data); return }
        const { mine, lines } = block
        block = undefined
        if (mine) asked.shift()?.(lines, end[1] === 'end')
        return
      }
      if (head.startsWith('%begin ')) {
        const [, , number, flags] = data.toString('latin1').split(' ')
        block = { number, mine: flags?.trim() === '1', lines: [] }
      } else if (head.startsWith('%output ')) {
        const start = data.indexOf(32, 8)
        if (start > 0) output(data.subarray(start + 1))
      } else if (head.startsWith('%extended-output ')) {
        const start = data.indexOf(' : ')
        if (start > 0) output(data.subarray(start + 3))
      } else if (head.startsWith('%pause ')) paused(data.toString('latin1', 7).trim())
    }
    const client: Client = {
      child, offset: 0, run,
      // What is waiting came before the snapshot: it leaves first, so the count of the answer is the one right after the screen.
      snapshot: () => capture((screen, cols, rows) => { flush(true); return { offset: client.offset, data: screen.toString('base64'), epoch, cols, rows, turn, ...(holder && { screen: holder.screen }) } }),
      resize({ cols, rows }, screen) {
        const mine = ++turn
        holder = { screen }
        // Told after tmux accepted it: what was written for the old size has already left.
        run('refresh-client -C ' + cols + 'x' + rows, (_, ok) => { if (ok && mine === turn) { flush(true); send(NOTHING, { cols, rows, screen, turn }) } })
        return mine
      },
      leave(screen) {
        if (holder?.screen !== screen) return
        holder = undefined
        send(NOTHING, { free: true, turn: ++turn })
      },
    }
    clients.set(id, client)
    child.stdout.on('data', (chunk: Buffer) => {
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk
      let from = 0
      for (let end = rest.indexOf(10, from); end >= 0; end = rest.indexOf(10, from)) { line(rest.subarray(from, end)); from = end + 1 }
      rest = rest.subarray(from)
    })
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', () => clients.delete(id))
    child.on('exit', () => {
      clearTimeout(timer); clearTimeout(skipping as NodeJS.Timeout)
      flush(true)
      for (const done of asked.splice(0)) done?.([], false)
      if (clients.get(id) === client) { clients.delete(id); times.set(id, (times.get(id) ?? 0) + 1) }
      void exec('tmux', [...server(id), 'has-session', '-t', '=' + id], { env: env() }).catch(() => publish('terminal.closed', { id }))
    })
    run('refresh-client -f pause-after=' + PAUSE_AFTER)
    return client
  }

  /** "sure" is false when tmux did not answer: nothing can be said about what is open. "missing": there is no tmux in this machine to answer. */
  async function sessions(): Promise<{ items: Seen[]; sure: boolean; missing: boolean }> {
    let sure = !stopped, missing = false
    const read = async (args: string[], old: boolean): Promise<Seen[]> => {
      const output = await exec('tmux', [...args, 'list-sessions', '-F', '#{session_name}\t#{session_created}\t#{pane_current_path}\t#{pane_current_command}\t#{session_path}\t#{pane_pid}'], { env: env(), timeout: 5000 })
        .then(result => result.stdout, error => {
          // Without a server there is no terminal at all, and that is an answer.
          if (!/no server running|No such file or directory|error connecting/i.test(String((error as Data).stderr))) sure = false
          if ((error as Data).code === 'ENOENT') missing = true
          return ''
        })
      return output.split('\n').map(row => row.split('\t')).filter(row => SESSION.test(row[0]))
        .map(([id, created, cwd, command, start, pid]) => ({ id, created: Number(created) * 1000, cwd, command, start, ...(Number(pid) > 0 ? { pid: Number(pid) } : {}), legacy: old }))
    }
    const found = await read(own(), false), mine = new Set(found.map(item => item.id))
    const before = legacy() ? (await read(legacy()!, true)).filter(item => !mine.has(item.id)) : []
    if (sure) { old.clear(); listed = true }
    for (const item of before) old.add(item.id)
    return { items: [...found, ...before], sure, missing }
  }

  /** "command" is an argument list that tmux runs as it is, without a shell: nothing of the request is ever a command. */
  async function create({ cols, rows }: { cols: number; rows: number }, cwd: string, command: string[] = [], back?: { id: string; say: string; key?: string }): Promise<string> {
    const id = back?.id ?? 'otg-' + randomBytes(6).toString('hex'), run = command.length ? command : shell()
    // The clipboard and the name of the window are not of the programs that run here.
    const args = [...own(), '-f', '/dev/null', 'new-session', '-d', '-s', id, '-c', cwd, '-x', String(cols), '-y', String(rows), ...OUTSIDE, ...(back ? again(back.say, back.key, run) : run),
      ';', 'set-option', '-s', 'set-clipboard', 'off', ';', 'set-option', '-g', 'allow-rename', 'off', ';', 'set-option', '-g', 'set-titles', 'off']
    // A separate scope keeps systemd from ending the terminals together with the OTG service.
    await exec('systemd-run', ['--user', '--scope', '--quiet', '--collect', 'tmux', ...args], { env: env(), timeout: 8000 })
      .catch(() => tmux(id, ...args.slice(own().length)))
    // It may have been in the server of an older version. The new one never is.
    if (back) old.delete(id)
    return id
  }

  async function snapshot(value: unknown) {
    const id = await known(value)
    await tmux(id, 'has-session', '-t', '=' + id)
    return { id, ...await attach(id).snapshot() }
  }

  async function close(value: unknown) {
    const id = await known(value)
    await tmux(id, 'kill-session', '-t', '=' + id)
    // With nobody attached there is no one to tell that it ended.
    if (!clients.has(id)) publish('terminal.closed', { id })
  }

  /** "screen" is one place where the terminal is shown. The last one that asked decides the size, and the others are told; one that leaves frees it. */
  async function resize(value: unknown, data: Data) {
    const id = await known(value), size = sizeOf(data), screen = data.screen ?? ''
    if (typeof screen !== 'string' || !/^[\w-]{0,40}$/.test(screen)) throw new HttpError(400, 'Tela de terminal inválida.')
    if (data.leave === true) { clients.get(id)?.leave(screen); return {} }
    return { turn: attach(id).resize(size, screen) }
  }

  /** After this service started again, tells the screens that were open that the count is another one, even if the terminal is quiet. */
  const announce = (ids: string[]) => { for (const id of ids) if (!clients.has(id)) publish('terminal', { id, epoch: epochOf(id), offset: 0, data: '' }) }

  async function input(value: unknown, data: unknown) {
    const id = await known(value)
    if (typeof data !== 'string' || data.length > 90_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new HttpError(400, 'Entrada inválida.')
    const bytes = Buffer.from(data, 'base64'), client = attach(id)
    for (let at = 0; at < bytes.length; at += 400) {
      client.run('send-keys -t =' + id + ': -H ' + [...bytes.subarray(at, at + 400)].map(byte => byte.toString(16).padStart(2, '0')).join(' '))
    }
  }

  return { sessions, create, snapshot, close, resize, input, announce, folder: () => folder ??= socketFolder(options.dir), stop: () => { stopped = true; for (const { child } of clients.values()) child.kill(); clients.clear() } }
}
