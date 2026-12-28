import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { Step } from '../kanban/command.ts'
import { HOST_MARK, TEST_MARK } from '../orphans.ts'
import { carrying, identify, living, sameBoot, signalTo, type Identity } from '../processes.ts'
import type { Scope } from './scope.ts'

/** What the diary needs to find a publication again after a fall. */
export type Publication = Identity & { id: string; unit: string | null }
export type Ending = { code: number | null; output: string } | 'lost' | 'never'

const MARK = 'OTG_PUBLICATION'
const EXECUTOR = fileURLToPath(new URL('./executor.ts', import.meta.url))
const TAIL = 64_000
const OLD = 14 * 86_400_000

/**
 * Publications run in a program of their own, which goes on when the OTG ends for any reason. The OTG only follows them, by the files in
 * the folder of each one, and never ends one by itself.
 */
export function createPublisher({ folder, scope, pollMs = 500 }: { folder: string; scope?: Scope; pollMs?: number }) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const place = (id: string) => join(folder, /^[0-9a-f]{16}$/.test(id) ? id : 'invalida')
  const read = (id: string, name: string) => { try { return readFileSync(join(place(id), name), 'utf8') } catch { return undefined } }
  const json = (id: string, name: string) => { try { return JSON.parse(read(id, name) ?? '') } catch { return undefined } }

  // The ones whose end somebody read are removed at once. These are of cards that nobody took further.
  for (const id of readdirSync(folder)) try { if (existsSync(join(place(id), 'fim')) && Date.now() - statSync(join(place(id), 'fim')).mtimeMs > OLD) rmSync(place(id), { recursive: true, force: true }) } catch { /* Not one of ours. */ }

  /** The end of what the command said. */
  function output(id: string): string {
    try {
      const path = join(place(id), 'saida'), { size } = statSync(path), file = openSync(path, 'r')
      try { const tail = Buffer.alloc(Math.min(size, TAIL)); return tail.subarray(0, readSync(file, tail, 0, tail.length, size - tail.length)).toString() } finally { closeSync(file) }
    } catch { return '' }
  }
  function ending(id: string): Ending | undefined {
    const end = json(id, 'fim')
    return !end ? undefined : end.never ? 'never' : { code: end.stopped ? null : end.code, output: output(id) }
  }
  /** Also when only the command itself is left: without its executor nobody will write how it ended, but it still works. */
  const alive = (run: Publication) => living(run) || (sameBoot(run) && carrying(MARK, run.id).length > 0)

  return {
    alive,
    /** Everything ready and nothing done yet. "go" makes it begin; without it, or if this process dies before, nothing ever runs. */
    async prepare({ cwd, steps, env }: { cwd: string; steps: Step[]; env: NodeJS.ProcessEnv }): Promise<{ run: Publication; go: () => void; cancel: () => void }> {
      const id = randomBytes(8).toString('hex')
      mkdirSync(place(id), { mode: 0o700 })
      const clean: NodeJS.ProcessEnv = { ...env, [MARK]: id }
      for (const name of [HOST_MARK, TEST_MARK]) delete clean[name]
      const plain = { file: process.execPath, args: [EXECUTOR, place(id)], env: clean }
      const wrapped = await scope?.('publicacao', plain)
      try {
        for (const launch of wrapped ? [wrapped, plain] : [plain]) {
          writeFileSync(join(place(id), 'plano'), JSON.stringify({ cwd, steps }), { mode: 0o600 })
          const out = openSync(join(place(id), 'saida'), 'a', 0o600)
          let child: ChildProcess, over = false
          try { child = spawn(launch.file, launch.args, { cwd: folder, env: launch.env, detached: true, stdio: ['pipe', out, out] }) } finally { closeSync(out) }
          child.on('error', () => { over = true })
          child.on('exit', () => { over = true })
          child.stdin!.on('error', () => {})
          for (const until = Date.now() + 20_000; !over && !existsSync(join(place(id), 'pronto')) && Date.now() < until;) await wait(20)
          const who = identify(Number(json(id, 'pronto')?.pid))
          if (who) {
            child.unref()
            return { run: { ...who, id, unit: 'unit' in launch ? String(launch.unit) : null }, go: () => { child.stdin!.end('vai\n') }, cancel: () => { child.stdin!.destroy() } }
          }
          // Closed without the word: whatever is still coming up does nothing.
          child.stdin!.destroy()
        }
        throw new Error('O executor da publicação não abriu. ' + output(id).trim().slice(-300))
      } catch (error) { rmSync(place(id), { recursive: true, force: true }); throw error }
    },
    /** Waits for the end. Giving up on the wait does nothing to the publication. */
    async follow(run: Publication, signal: AbortSignal): Promise<Ending> {
      for (;;) {
        signal.throwIfAborted()
        const working = alive(run), end = ending(run.id)
        // In this order: what ended between the two looks has already written its result.
        if (end) return end
        if (!working) return 'lost'
        await wait(pollMs, undefined, { signal }).catch(() => {})
      }
    },
    output,
    /** Only a person asks for this, warned that it may stay halfway. */
    async stop(run: Publication, patience = 10_000) {
      // Before anything is ended: a step that closes well when asked to must not be taken as done, nor call the next one.
      try { writeFileSync(join(place(run.id), 'parar'), '', { mode: 0o600 }) } catch { /* Its folder is gone, and so is it. */ }
      const all = () => { const led = living(run); return { led, rest: sameBoot(run) ? carrying(MARK, run.id).filter(who => who.pid !== run.pid) : [] } }
      for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
        // The executor ignores the first one, to tell how the command ended.
        if (!signalTo(run, signal, true)) signalTo(run, signal)
        const asked = new Set<string>()
        for (const until = Date.now() + patience; Date.now() < until; await wait(50)) {
          const { led, rest } = all()
          if (!led && !rest.length) return
          // One that was just being opened is asked too.
          for (const who of rest) if (!asked.has(who.pid + ' ' + who.start)) { asked.add(who.pid + ' ' + who.start); signalTo(who, signal) }
        }
      }
    },
    forget(run: Publication) { rmSync(place(run.id), { recursive: true, force: true }) },
  }
}
export type Publisher = ReturnType<typeof createPublisher>

/** The publications of this folder that still run, whoever began them. It throws when the folder cannot be read. */
export function publicationsIn(folder: string): { id: string; since: number }[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter(id => /^[0-9a-f]{16}$/.test(id) && !existsSync(join(folder, id, 'fim')) && carrying(MARK, id).length > 0).map(id => ({ id, since: statSync(join(folder, id)).ctimeMs }))
}
