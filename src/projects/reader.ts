import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import type { Tech } from '../../shared/contract.ts'
import { digest } from '../common.ts'
import { detectTest } from '../engine/discover.ts'
import { OpError } from '../system/exec.ts'
import { cluesOf, type Clues } from './clues.ts'
import { readProject, repoOf } from './files.ts'
import { MATTERS, packagesOf, type Packages } from './packages.ts'
import { stackOf } from './stack.ts'

/**
 * The files of a project are written by anybody, and reading them can take long. It is done apart from the service, one project at a
 * time and with a limit of time and memory: what is too heavy stops there, and no session, terminal or question waits for it.
 */

/** What the folder of a project says. The versions only come when something changed since the mark that was given. */
export interface Said { mark: string; repo?: string; canTest: boolean; stack?: Tech[]; packages?: number; /** The file that asks for something, when no version is known for sure. */ manifest?: string }
type Work = { id: number; path: string } & ({ what: 'look'; mark?: string } | { what: 'packages' } | { what: 'clues' })
type Answer = { id: number; value?: unknown; error?: string }

export const reading = { limitMs: 8000, idleMs: 60_000, memoryMb: 512 }
export const TOO_HEAVY = 'Não consegui ler os arquivos de dependências deste projeto: são grandes demais ou estão danificados.'

function answer(work: Work): Said | Clues | (Packages & { mark: string }) {
  if (work.what === 'clues') return cluesOf(work.path)
  const files = readProject(work.path), mark = digest(files.mark(MATTERS))
  if (work.what === 'packages') return { ...packagesOf(files), asked: [], mark }
  const repo = repoOf(work.path), base = { mark, ...(repo ? { repo } : {}), canTest: detectTest(work.path) !== null }
  if (work.mark === mark) return base
  const found = packagesOf(files), manifest = found.packages.length ? undefined : found.asked[0]?.from
  return { ...base, stack: stackOf(files, found), packages: found.packages.length, ...(manifest ? { manifest } : {}) }
}
if (!isMainThread && workerData === 'otg-projects') parentPort!.on('message', (work: Work) => {
  let said: Answer
  try { said = { id: work.id, value: answer(work) } } catch (error) { said = { id: work.id, error: error instanceof Error ? error.message.slice(0, 200) : 'falha desconhecida' } }
  parentPort!.postMessage(said)
})

export function createReader() {
  let worker: Worker | undefined, idle: NodeJS.Timeout | undefined, line: Promise<unknown> = Promise.resolve(), closed = false
  let now: { id: number; path: string; done(value: any): void; fail(error: Error): void; timer: NodeJS.Timeout } | undefined, count = 0
  const stop = () => { clearTimeout(idle); const old = worker; worker = undefined; void old?.terminate() }
  function end(why: string | undefined, value?: unknown) {
    const work = now
    if (!work) return
    now = undefined
    clearTimeout(work.timer)
    if (why === undefined) return work.done(value)
    if (!closed) console.error('Projetos: ' + why + ' ao ler ' + work.path)
    work.fail(new OpError(TOO_HEAVY))
  }
  function start(): Worker {
    const mine = new Worker(new URL(import.meta.url), { workerData: 'otg-projects', resourceLimits: { maxOldGenerationSizeMb: reading.memoryMb } })
    // Out of memory and out of time are the same thing for who asked.
    const lost = (why: string) => { if (worker === mine) { worker = undefined; end(why) } }
    mine.on('message', (said: Answer) => { if (said.id === now?.id) { idle = setTimeout(stop, reading.idleMs).unref(); end(said.error, said.value) } })
    mine.on('error', error => lost(error instanceof Error ? error.message.slice(0, 200) : 'falha'))
    mine.on('exit', () => lost('leitura interrompida'))
    mine.unref()
    return mine
  }
  const next = <T>(work: Record<string, unknown> & { path: string }): Promise<T> => {
    const mine = line.then(() => new Promise<T>((done, fail) => {
      if (closed) return fail(new OpError('Cancelada.'))
      clearTimeout(idle)
      const id = ++count
      now = { id, path: work.path, done, fail, timer: setTimeout(() => { stop(); end('tempo esgotado') }, reading.limitMs) }
      worker ??= start()
      worker.postMessage({ ...work, id })
    }))
    line = mine.catch(() => {})
    return mine
  }
  return {
    look: (path: string, mark?: string) => next<Said>({ what: 'look', path, mark }),
    packages: (path: string) => next<Packages & { mark: string }>({ what: 'packages', path }),
    clues: (path: string) => next<Clues>({ what: 'clues', path }),
    close() { closed = true; stop(); end('leitura interrompida') },
  }
}
