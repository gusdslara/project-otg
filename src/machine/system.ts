import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { stat, statfs } from 'node:fs/promises'
import { request, type IncomingMessage } from 'node:http'
import { availableParallelism, cpus, freemem, homedir, loadavg, networkInterfaces, platform, totalmem, userInfo } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Known, Text } from '../../shared/contract.ts'

export type Ran = { code: number | null; out: string; err: string }
export type Got = { status: number; type: string; body: Buffer }
/** A Unix socket or an address of this machine. */
export type Door = { socketPath: string } | { host: string; port: number }
export type Disk = { used: number; total: number }

/** Everything this module takes from the machine comes through here, so the tests give recorded samples in place of the real one. */
export interface System {
  platform: string
  env: Record<string, string | undefined>
  home: string
  now(): number
  /** Only files of /proc, /sys, /etc, /run and /var. Undefined when it is not there or is not allowed. */
  read(path: string): string | undefined
  list(path: string): string[]
  link(path: string): string | undefined
  /** Why a file could not be read. */
  missing(path: string): 'denied' | 'unsupported'
  /** Only of a folder: one file of the outside, put inside a container, is not a disk. */
  disk(path: string): Promise<Disk>
  /** Never throws and never goes through a shell. The code is null when the program does not exist or took too long, and then what it started ends too. */
  run(file: string, args: string[], limits?: { ms?: number; bytes?: number }): Promise<Ran>
  has(program: string): boolean
  ask(door: Door, path: string, options?: { method?: string; body?: unknown; ms?: number }): Promise<Got>
  /** Calls back at each piece that arrives, until the other side ends. */
  follow(door: Door, path: string, heard: () => void): Promise<void>
  os: { cores(): number; load(): number[]; memory(): { free: number; total: number }; times(): { idle: number; total: number }; interfaces(): ReturnType<typeof networkInterfaces>; uid(): number; user(): string }
  close(): void
}

export const known = <T>(value: T, at: number): Known<T> => ({ value, at })
export const lacking = (unknown: 'unsupported' | 'denied' | 'error' | 'pending', text?: string): { unknown: typeof unknown; why?: Text } => ({ unknown, ...(text ? { why: { text } } : {}) })
export const valueOf = <T>(item: Known<T> | undefined): T | undefined => item && 'value' in item ? item.value : undefined

export function createSystem(own: Partial<System> & { root?: string } = {}): System {
  const { root = '', ...given } = own
  const env = given.env ?? process.env, ending = new AbortController(), running = new Set<() => void>()
  const at = (path: string) => /^\/(proc|sys|etc|run|var)(\/|$)/.test(path) ? root + path : path
  const read = (path: string) => { try { return readFileSync(at(path), 'utf8') } catch { return undefined } }
  let counted: { at: number; cores: number } | undefined
  /** All that the machine has, as /proc/loadavg and /proc/stat count it. "availableParallelism" gives only the part that the service may use. */
  function cores(): number {
    if (!counted || performance.now() - counted.at > 60_000) counted = { at: performance.now(), cores: (read('/proc/stat')?.match(/^cpu\d+ /gm) ?? cpus()).length || availableParallelism() }
    return counted.cores
  }
  const uid = () => { try { return userInfo().uid } catch { return -1 } }
  // Fixed language and time zone, so what is read from the answers does not change with the settings of the person.
  const quiet = () => ({ ...env, LC_ALL: 'C', LANG: 'C', TZ: 'UTC', ...(env.XDG_RUNTIME_DIR ? {} : { XDG_RUNTIME_DIR: '/run/user/' + uid() }) }) as NodeJS.ProcessEnv

  function open(door: Door, path: string, method: string, body: unknown, answered: (answer: IncomingMessage) => void, failed: (error: Error) => void, ms?: number) {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const sent = request({ ...door, path, method, signal: ending.signal, ...(ms ? { timeout: ms } : {}), agent: false,
      headers: { Host: 'host' in door ? door.host + ':' + door.port : 'localhost', ...(text ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } : {}) } }, answered)
    sent.on('error', failed)
    sent.on('timeout', () => sent.destroy(new Error('Tempo esgotado.')))
    // Without a limit of time it is only listening, and that never keeps the service alive by itself.
    if (!ms) sent.on('socket', socket => { socket.unref() })
    sent.end(text)
    return sent
  }

  return {
    platform: platform(), env, home: homedir(), now: Date.now,
    read,
    list(path) { try { return readdirSync(at(path)) } catch { return [] } },
    link(path) { try { return readlinkSync(at(path)) } catch { return undefined } },
    missing(path) { try { readFileSync(at(path)); return 'denied' } catch (error) { return ['EACCES', 'EPERM'].includes(String((error as NodeJS.ErrnoException).code)) ? 'denied' : 'unsupported' } },
    async disk(path) {
      if (!(await stat(path)).isDirectory()) throw new Error('Não é uma pasta.')
      const { bsize, blocks, bfree, bavail } = await statfs(path)
      // The same count of "df": what is kept for root is neither used nor available.
      return { used: (blocks - bfree) * bsize, total: (blocks - bfree + bavail) * bsize }
    },
    run: (file, args, { ms = 8000, bytes = 32 * 1024 * 1024 } = {}) => new Promise(resolve => {
      if (ending.signal.aborted) return resolve({ code: null, out: '', err: '' })
      // In a group of its own: a script that hangs is stopped together with the program it called.
      const child = spawn(file, args, { env: quiet(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] }), out: Buffer[] = [], err: Buffer[] = []
      let size = 0
      const end = (code: number | null) => { clearTimeout(timer); running.delete(stop); resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }) }
      const stop = () => { try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') } child.stdout.destroy(); child.stderr.destroy(); end(null) }
      const timer = setTimeout(stop, ms)
      running.add(stop)
      for (const [stream, parts] of [[child.stdout, out], [child.stderr, err]] as const) stream.on('data', (part: Buffer) => { size += part.length; parts.push(part); if (size > bytes) stop() })
      child.on('error', () => end(null))
      child.on('close', end)
    }),
    has: program => String(env.PATH ?? '').split(delimiter).some(folder => folder && existsSync(join(folder, program))),
    ask: (door, path, { method = 'GET', body, ms = 5000 } = {}) => new Promise((resolve, reject) => {
      open(door, path, method, body, answer => {
        const parts: Buffer[] = []
        let size = 0
        answer.on('data', (part: Buffer) => { size += part.length; if (size > 64 * 1024 * 1024) answer.destroy(new Error('Resposta grande demais.')); else parts.push(part) })
        answer.on('error', reject)
        answer.on('end', () => resolve({ status: answer.statusCode ?? 0, type: String(answer.headers['content-type'] ?? ''), body: Buffer.concat(parts) }))
      }, reject, ms)
    }),
    follow: (door, path, heard) => new Promise((resolve, reject) => {
      open(door, path, 'GET', undefined, answer => {
        if (answer.statusCode !== 200) { answer.resume(); reject(new Error('Sem acompanhamento: ' + answer.statusCode)); return }
        answer.on('data', heard)
        answer.on('error', reject)
        answer.on('end', resolve)
      }, reject)
    }),
    os: {
      cores, load: loadavg, memory: () => ({ free: freemem(), total: totalmem() }), interfaces: networkInterfaces, uid, user: () => { try { return userInfo().username } catch { return '' } },
      times: () => cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, total: sum.total + Object.values(times).reduce((all, value) => all + value, 0) }), { idle: 0, total: 0 }),
    },
    close() { ending.abort(); for (const stop of [...running]) stop() },
    ...given,
  }
}

/** Several things at a time, but not all of them. */
export async function each<T, R>(items: T[], at: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(at, items.length) }, async () => { while (next < items.length) { const index = next++; results[index] = await work(items[index]) } }))
  return results
}
