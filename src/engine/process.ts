import { spawn } from 'node:child_process'
import type { Step } from '../kanban/command.ts'
import { mask } from '../kanban/text.ts'
import type { Deployer } from './ports.ts'

export type Outcome = { code: number | null; output: string; timedOut: boolean }
export type RunOptions = { cwd: string; env: Record<string, string | undefined>; timeoutMs: number; signal?: AbortSignal; keep?: number }
export type Runner = (steps: Step[], options: RunOptions) => Promise<Outcome>

/** Runs steps in order, without a shell. Stopping one ends its whole process group, including servers the tests left behind. */
export const runSteps: Runner = async (steps, options) => {
  const keep = options.keep ?? 64_000
  const deadline = Date.now() + options.timeoutMs
  let output = ''
  for (const step of steps) {
    const outcome = await new Promise<Outcome>((resolve, reject) => {
      if (options.signal?.aborted) return reject(options.signal.reason)
      const child = spawn(step.file, step.args, { cwd: options.cwd, env: { ...options.env, ...step.env } as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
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
      child.on('exit', code => {
        kill('SIGKILL')
        clear()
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

/** Publishes with the command configured in the project. This is the only step that receives the environment of the host. */
export function commandDeployer(options: { parse: (command: string) => Step[]; env?: NodeJS.ProcessEnv; timeoutMs?: number; fetch?: typeof fetch; secrets?: string[] }): Deployer {
  return {
    async publish({ cwd, command, sha, signal }) {
      const outcome = await runSteps(options.parse(command), { cwd, env: { ...(options.env ?? process.env), OTG_SHA: sha }, timeoutMs: options.timeoutMs ?? 30 * 60_000, signal })
      return { ok: outcome.code === 0, output: mask((outcome.timedOut ? 'Tempo esgotado.\n' : '') + outcome.output, options.secrets) }
    },
    async healthy(url, signal) {
      try {
        const response = await (options.fetch ?? fetch)(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), redirect: 'follow', headers: { 'User-Agent': 'project-otg-health', 'Cache-Control': 'no-cache' } })
        await response.body?.cancel()
        return response.ok
      } catch { return false }
    },
  }
}
