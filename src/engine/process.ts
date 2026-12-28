import { spawn } from 'node:child_process'
import type { Step } from '../kanban/command.ts'
import { mask } from '../kanban/text.ts'
import { identify, type Identity } from '../processes.ts'
import type { Deployer } from './ports.ts'
import { createPublisher, type Ending } from './publication.ts'
import { testMemory, type Scope } from './scope.ts'

export type Outcome = { code: number | null; output: string; timedOut: boolean }
export type RunOptions = { cwd: string; env: Record<string, string | undefined>; timeoutMs: number; signal?: AbortSignal; keep?: number
  /** Runs each step in a unit of its own, with a limit of memory, where the system can. */
  scope?: Scope
  /** Who leads each step, to be found after a fall. */
  started?: (who: Identity) => void }
export type Runner = (steps: Step[], options: RunOptions) => Promise<Outcome>

/** Runs steps in order, without a shell. Stopping one ends its whole process group, including servers the tests left behind. */
export const runSteps: Runner = async (steps, options) => {
  const keep = options.keep ?? 64_000
  const deadline = Date.now() + options.timeoutMs
  let output = ''
  for (const step of steps) {
    const plain = { file: step.file, args: step.args, env: { ...options.env, ...step.env } as NodeJS.ProcessEnv }
    const scoped = await options.scope?.('teste', plain), launch = scoped ?? plain
    const outcome = await new Promise<Outcome>((resolve, reject) => {
      if (options.signal?.aborted) return reject(options.signal.reason)
      const child = spawn(launch.file, launch.args, { cwd: options.cwd, env: launch.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
      const who = child.pid && options.started ? identify(child.pid) : undefined
      if (who) options.started!(who)
      let timedOut = false
      let force: NodeJS.Timeout | undefined
      const kill = (signal: NodeJS.Signals) => { try { process.kill(-child.pid!, signal) } catch { /* Already gone. */ } }
      const stop = () => {
        if (!child.pid || force) return
        kill('SIGTERM')
        force = setTimeout(() => kill('SIGKILL'), 3000)
      }
      const timer = setTimeout(() => { timedOut = true; stop() }, Math.max(1, deadline - Date.now()))
      options.signal?.addEventListener('abort', stop, { once: true })
      const collect = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-keep) }
      child.stdout.on('data', collect)
      child.stderr.on('data', collect)
      const clear = () => { clearTimeout(timer); clearTimeout(force); options.signal?.removeEventListener('abort', stop) }
      child.on('error', error => {
        clear()
        resolve({ code: 127, output: output + '\nNão foi possível executar ' + step.file + ': ' + ((error as NodeJS.ErrnoException).code ?? 'erro'), timedOut: false })
      })
      child.on('exit', (code, ended) => {
        kill('SIGKILL')
        clear()
        if (scoped && !timedOut && !options.signal?.aborted && (code === 137 || ended === 'SIGKILL')) output += '\nO sistema encerrou os testes à força. Cada card pode usar até ' + (testMemory() / 1024 ** 3).toFixed(1).replace('.', ',') + ' GB de memória nos testes.'
        // Grandchildren may keep the pipes open; what was already read is enough.
        setImmediate(() => {
          child.stdout.destroy()
          child.stderr.destroy()
          if (options.signal?.aborted) reject(options.signal.reason)
          else resolve({ code, output, timedOut })
        })
      })
    })
    if (outcome.code !== 0) return outcome
  }
  return { code: 0, output, timedOut: false }
}

/** Publishes with the command configured in the project. This is the only step that receives the environment of the host. "folder" keeps what each publication said and how it ended. */
export function commandDeployer(options: { parse: (command: string) => Step[]; folder: string; env?: NodeJS.ProcessEnv; fetch?: typeof fetch; secrets?: string[]; scope?: Scope; pollMs?: number }): Deployer {
  const publisher = createPublisher(options)
  const told = (end: Exclude<Ending, string>) => ({ ok: end.code === 0, output: mask(end.output, options.secrets) })
  return {
    async publish({ cwd, command, sha, signal, started }) {
      const { run, go, cancel } = await publisher.prepare({ cwd, steps: options.parse(command), env: { ...(options.env ?? process.env), OTG_SHA: sha } })
      try { signal.throwIfAborted(); started(run) } catch (error) { cancel(); throw error }
      go()
      return this.rejoin!(run, signal)
    },
    async rejoin(run, signal) {
      const end = await publisher.follow(run, signal)
      return typeof end === 'string' ? end : told(end)
    },
    forget: publisher.forget,
    stop: run => publisher.stop(run),
    async healthy(url, signal) {
      try {
        const response = await (options.fetch ?? fetch)(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), redirect: 'follow', headers: { 'User-Agent': 'project-otg-health', 'Cache-Control': 'no-cache' } })
        await response.body?.cancel()
        return response.ok
      } catch { return false }
    },
  }
}
