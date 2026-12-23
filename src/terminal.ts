import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpError, string, type Data } from './common.ts'
import { agentEnv } from './agents.ts'

const exec = promisify(execFile)
const SESSION = /^otg-[a-f0-9]{12}$/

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

const dimension = (value: unknown, fallback: number, max: number) => {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || (value as number) < 2 || (value as number) > max) throw new HttpError(400, 'Tamanho de terminal inválido.')
  return value as number
}

type Client = { child: ChildProcessWithoutNullStreams; offset: number }

/** Terminals live in their own tmux server, so they outlast the browser, the phone and a restart of this service. */
export function createTerminals(publish: (type: string, data: Data) => void, socket = 'otg') {
  const clients = new Map<string, Client>()
  const env = () => ({ ...agentEnv(), TERM: 'xterm-256color', TMUX: undefined })
  const tmux = async (...args: string[]) => {
    try { return (await exec('tmux', ['-L', socket, ...args], { env: env(), timeout: 8000, maxBuffer: 8 * 1024 * 1024 })).stdout }
    catch (error) {
      if ((error as Data).code === 'ENOENT') throw new HttpError(503, 'Instale o tmux no PC para usar o terminal.')
      throw new HttpError(409, 'O terminal não está mais aberto.')
    }
  }
  const known = (value: unknown) => {
    const id = string(value, 'Terminal', 40)
    if (!SESSION.test(id)) throw new HttpError(400, 'Terminal inválido.')
    return id
  }

  function attach(id: string): Client {
    const existing = clients.get(id)
    if (existing) return existing
    const child = spawn('tmux', ['-L', socket, '-C', 'attach-session', '-t', '=' + id], { env: env(), stdio: 'pipe' })
    const client: Client = { child, offset: 0 }
    clients.set(id, client)
    let rest = Buffer.alloc(0)
    let waiting: Buffer[] = []
    let timer: NodeJS.Timeout | undefined
    const flush = () => {
      timer = undefined
      const data = Buffer.concat(waiting)
      waiting = []
      if (!data.length) return
      publish('terminal', { id, offset: client.offset, data: data.toString('base64') })
      client.offset += data.length
    }
    child.stdout.on('data', (chunk: Buffer) => {
      rest = Buffer.concat([rest, chunk])
      for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
        const line = rest.subarray(0, end)
        rest = rest.subarray(end + 1)
        if (line.toString('latin1', 0, 8) !== '%output ') continue
        const start = line.indexOf(32, 8)
        if (start > 0) waiting.push(unescapeOutput(line.subarray(start + 1)))
      }
      timer ??= setTimeout(flush, 30)
    })
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', () => clients.delete(id))
    child.on('exit', () => {
      flush()
      clients.delete(id)
      void exec('tmux', ['-L', socket, 'has-session', '-t', '=' + id], { env: env() }).catch(() => publish('terminal.closed', { id }))
    })
    return client
  }

  async function list() {
    const output = await exec('tmux', ['-L', socket, 'list-sessions', '-F', '#{session_name}\t#{session_created}\t#{pane_current_path}\t#{pane_current_command}'], { env: env(), timeout: 5000 })
      .then(result => result.stdout, () => '')
    return output.split('\n').map(line => line.split('\t')).filter(row => SESSION.test(row[0]))
      .map(([id, created, cwd, command]) => ({ id, created: Number(created) * 1000, cwd, command }))
  }

  async function open(data: Data, cwd: string) {
    if (data.id !== undefined) {
      const id = known(data.id)
      await tmux('has-session', '-t', '=' + id)
      return snapshot(id)
    }
    if ((await list()).length >= 12) throw new HttpError(429, 'Feche um terminal antes de abrir outro.')
    const id = 'otg-' + randomBytes(6).toString('hex')
    const args = ['-L', socket, '-f', '/dev/null', 'new-session', '-d', '-s', id, '-c', cwd,
      '-x', String(dimension(data.cols, 100, 500)), '-y', String(dimension(data.rows, 30, 300))]
    // A separate scope keeps systemd from ending the terminals together with the OTG service.
    await exec('systemd-run', ['--user', '--scope', '--quiet', '--collect', 'tmux', ...args], { env: env(), timeout: 8000 })
      .catch(() => tmux(...args.slice(2)))
    return snapshot(id)
  }

  async function snapshot(id: string) {
    const client = attach(id)
    const screen = await tmux('capture-pane', '-p', '-e', '-J', '-S', '-2000', '-t', '=' + id + ':')
    return { id, offset: client.offset, data: Buffer.from(screen.replace(/\n$/, '').replaceAll('\n', '\r\n')).toString('base64') }
  }

  async function action(data: Data, cwd: () => string): Promise<Data> {
    if (data.action === 'list') return { items: await list() }
    if (data.action === 'open') return open(data, data.id === undefined ? cwd() : '')
    const id = known(data.id)
    if (data.action === 'snapshot') return snapshot(id)
    if (data.action === 'close') { await tmux('kill-session', '-t', '=' + id); return { ok: true } }
    if (data.action === 'resize') {
      const cols = dimension(data.cols, 100, 500), rows = dimension(data.rows, 30, 300)
      attach(id).child.stdin.write(`refresh-client -C ${cols}x${rows}\n`)
      return { ok: true }
    }
    if (data.action === 'input') {
      if (typeof data.data !== 'string' || data.data.length > 90_000) throw new HttpError(400, 'Entrada inválida.')
      const bytes = Buffer.from(data.data, 'base64')
      const { child } = attach(id)
      for (let at = 0; at < bytes.length; at += 400) {
        child.stdin.write(`send-keys -t =${id}: -H ${[...bytes.subarray(at, at + 400)].map(byte => byte.toString(16).padStart(2, '0')).join(' ')}\n`)
      }
      return { ok: true }
    }
    throw new HttpError(400, 'Ação de terminal desconhecida.')
  }

  return { action, close: () => { for (const { child } of clients.values()) child.kill(); clients.clear() } }
}
