import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { Text } from '../../shared/contract.ts'
import { agentEnv } from '../agents.ts'
import type { OpHandle } from './operation.ts'
import { places } from './places.ts'

/** Why an operation did not work, ready to be translated. */
export class OpError extends Error {
  text: Text
  constructor(text: string, params?: Text['params']) {
    super(text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params?.[name] ?? '')))
    this.text = params ? { text, params } : { text }
  }
}

const KEPT = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|PREFIX|TERMUX_\w+|ANDROID_\w+|XDG_\w+|DBUS_SESSION_BUS_ADDRESS|DOCKER_HOST|DOCKER_CONFIG|CODEX_HOME|CLAUDE_CONFIG_DIR|GH_CONFIG_DIR|GLAB_CONFIG_DIR|NVM_DIR|SDKMAN_DIR|RUSTUP_HOME|CARGO_HOME|BUN_INSTALL|MISE_\w+|https?_proxy|no_proxy|HTTPS?_PROXY|NO_PROXY|SSL_CERT_\w+|NODE_EXTRA_CA_CERTS)$/

/** Only what a command needs to find itself. Keys that the service may have in its environment stay out. */
export function cleanEnv(more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(agentEnv()).filter(([name]) => KEPT.test(name)))
  const parts = String(env.PATH ?? '').split(delimiter)
  for (const folder of ['/usr/sbin', '/sbin']) if (!parts.includes(folder) && !env.TERMUX_VERSION && !places.root) parts.push(folder)
  return { ...env, PATH: parts.filter(Boolean).join(delimiter), LC_ALL: 'C', ...more }
}

/** The path of a program, or undefined when it is not installed. */
export function which(name: string): string | undefined {
  for (const folder of String(cleanEnv().PATH).split(delimiter)) {
    const file = join(folder, name)
    try { accessSync(file, constants.X_OK); if (statSync(file).isFile()) return file } catch { /* Not in this folder. */ }
  }
}

export interface Ran { code: number; out: string; err: string }
/** Runs something short, without a shell, and never throws: a program that is missing or slow answers with code -1. */
export function run(file: string, args: string[], { input, timeout = 8000, env, cwd }: { input?: string; timeout?: number; env?: Record<string, string>; cwd?: string } = {}): Promise<Ran> {
  return new Promise(done => {
    const child = execFile(file, args, { env: cleanEnv(env), timeout, cwd, maxBuffer: 8 * 1024 * 1024 }, (error, out, err) => {
      const code = !error ? 0 : typeof error.code === 'number' ? error.code : -1
      done({ code, out: String(out), err: String(err) })
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input ?? '')
  })
}

export interface Command { file: string; args: string[]; env?: Record<string, string>; input?: string; cwd?: string
  /** What the plan shows when the arguments alone do not explain it. */
  shown?: string }
/** The exact command, as somebody would type it. */
export const written = ({ file, args, shown }: Command) => shown ?? [file, ...args].map(word => /^[\w@%+=:,./~-]+$/.test(word) ? word : "'" + word.replaceAll("'", "'\\''") + "'").join(' ')

/** Runs a step of a task and tells what it says. A command of root is never cut halfway: it cannot be stopped from here, and a package left half installed is worse. */
export async function follow(task: OpHandle, command: Command, { root = false, quiet = false }: { root?: boolean; quiet?: boolean } = {}): Promise<string> {
  const work = () => new Promise<string>((done, fail) => {
    if (task.signal.aborted) return fail(new OpError('Cancelada.'))
    const child = spawn(command.file, command.args, { env: cleanEnv(command.env), cwd: command.cwd, stdio: 'pipe', detached: !root })
    let said = '', last = ''
    const stop = () => { if (!root && child.pid) try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill() } }
    task.signal.addEventListener('abort', stop, { once: true })
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8')
      stream.on('data', (text: string) => { said = (said + text).slice(-200_000); if (text.trim()) last = text; if (!quiet) task.output(text) })
    }
    child.stdin.on('error', () => {})
    child.stdin.end(command.input ?? '')
    child.once('error', error => fail((error as NodeJS.ErrnoException).code === 'ENOENT' ? new OpError('Não achei o programa {{name}} nesta máquina.', { name: command.file }) : error))
    child.once('close', code => {
      task.signal.removeEventListener('abort', stop)
      if (code === 0) return done(said)
      const line = (quiet ? '' : last).trim().split(/[\r\n]+/).at(-1)?.trim().slice(0, 300)
      fail(line ? new OpError('{{line}}', { line: task.clean(line) }) : new OpError('{{name}} terminou com erro {{code}}.', { name: command.file.split('/').at(-1)!, code: code ?? -1 }))
    })
  })
  return root ? task.firm(work) : work()
}
