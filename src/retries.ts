import { HttpError } from './common.ts'
import type { Situation } from './contract.ts'
import type { Store } from './store.ts'

/** Why a conversation goes on without anybody asking: the service fell, the AI had no answer from its own service, or its limit of use ended. "error" is a turn that ended with a failure of the program, where the owner wants the work finished, "silent" is the person who asked, for a turn that stopped giving signs, and "room" a turn paused on purpose, for the others or for the night. */
export type Cause = 'restart' | 'network' | 'limit' | 'silent' | 'room' | 'error'
/** A failure that comes back is not solved by insisting. */
const MOST_ERRORS = 2
export type Waiting = { cause: Cause; at: number; offline: boolean }

const CHECK = ' Antes de continuar, confira o que já foi feito: os arquivos, os efeitos fora deles (commit, push, publicação, migração, envio, comando que estava no meio) e se os servidores e as tarefas de fundo que você deixou ainda rodam. Não repita o que já teve efeito. Depois continue de onde parou.'
const NOT_ASKED = ' Foi uma queda, não um pedido da pessoa: ninguém interrompeu nem cancelou o trabalho, mesmo que o histórico diga isso.'
/** What the AI hears. Codex, after a fall, tells the model that the person interrupted the turn on purpose; this denies it. */
export const GO_ON: Record<Cause, string> = {
  restart: 'O serviço do OTG caiu e reiniciou no meio do turno anterior.' + NOT_ASKED + CHECK,
  network: 'A conexão com o serviço da IA caiu no meio do turno anterior.' + NOT_ASKED + CHECK,
  limit: 'O limite de uso da IA acabou no meio do turno anterior e já voltou.' + NOT_ASKED + CHECK,
  error: 'O turno anterior parou com um erro do programa.' + NOT_ASKED + CHECK + ' Se o mesmo passo causar o erro de novo, faça de outro jeito.',
  room: 'O turno anterior foi pausado no meio, de propósito, para dar lugar a outro trabalho ou poupar a máquina. Não foi um cancelamento: agora é a sua vez de novo.' + CHECK,
  silent: 'O turno anterior ficou muito tempo sem dar sinal e foi encerrado para continuar daqui.' + NOT_ASKED + CHECK,
}
/** What the person reads in the conversation. */
export const WENT_ON: Record<Cause, string> = {
  restart: 'O serviço do OTG reiniciou no meio do trabalho. A IA continuou de onde parou.',
  network: 'A IA tinha ficado sem rede. Ela continuou de onde parou.',
  limit: 'O limite de uso da IA voltou. Ela continuou de onde parou.',
  error: 'A IA tinha parado com um erro. Ela continuou de onde parou.',
  room: 'A pausa acabou. A IA continuou de onde parou.',
  silent: 'O turno estava sem sinal. A IA continuou de onde parou.',
}

/** "às 14:30", with the day when it is not today. */
export function whenOf(at: number): string {
  const date = new Date(at), hour = 'às ' + date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? hour : 'em ' + date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + hour
}

type Options = {
  store: Store
  /** Of each attempt in a row; the last one repeats. */
  waits: number[]
  /** Attempts in a row that led nowhere, before the person is asked. */
  most: number
  /** Between two looks at whether the service of the AI answers. */
  lookMs: number
  online: (session: string) => Promise<boolean | undefined>
  /** Makes the conversation go on. It throws when it could not even begin. */
  go: (session: string, cause: Cause) => Promise<void>
  giveUp: (session: string, cause: Cause, reason: string) => void
  /** While true nothing goes on, and the wait is not counted. */
  held?: (session: string) => boolean
}

/** The conversations that go on by themselves. The count and the time are kept, so another fall neither loses them nor starts them over. */
export function createRetries({ store, waits, most, lookMs, online, go, giveUp, held }: Options) {
  type Entry = Waiting & { timer?: NodeJS.Timeout; attempts: number; /** The person said "now": nobody looks at the network first. */ now?: boolean }
  const waiting = new Map<string, Entry>()
  let closed = false
  const countOf = (session: string) => store.retries().find(row => row.session === session)?.attempts ?? 0

  // In short steps: the machine may sleep, or its clock may be corrected, in the middle of a long wait.
  function arm(session: string, ms: number) {
    const entry = waiting.get(session)
    if (!entry || closed) return
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => { void fire(session, entry) }, Math.max(0, Math.min(ms, 30_000)))
    entry.timer.unref()
  }

  async function fire(session: string, entry: Entry) {
    const gone = () => closed || waiting.get(session) !== entry
    if (gone()) return
    if (entry.at > Date.now()) return arm(session, entry.at - Date.now())
    if (held?.(session)) return arm(session, lookMs)
    if (!entry.now) {
      const answers = await online(session).catch(() => undefined)
      if (gone()) return
      if (entry.offline !== (answers === false)) { entry.offline = answers === false; store.onSession(session) }
      // Nothing was tried, so this does not count as an attempt.
      if (entry.offline || held?.(session)) return arm(session, lookMs)
    }
    try {
      await go(session, entry.cause)
      if (waiting.get(session) === entry) waiting.delete(session)
      if (!closed && store.retries().some(row => row.session === session)) store.keepRetry(session, entry.attempts, null, entry.cause)
    } catch (error) {
      if (gone()) return
      const reason = error instanceof Error ? error.message : 'falha desconhecida'
      if (error instanceof HttpError && error.status === 409) stop(session, entry.cause, reason)
      else plan(session, entry.cause, 0, reason)
    }
  }

  function stop(session: string, cause: Cause, reason: string) {
    cancel(session)
    giveUp(session, cause, reason)
  }

  /** Goes on later. Each time in a row waits longer; "at" is the earliest, when it is known. False when the person has to decide. */
  function plan(session: string, cause: Cause, at = 0, reason = 'ela parou ' + most + ' vezes seguidas sem avançar'): boolean {
    const attempts = cause === 'silent' ? countOf(session) : countOf(session) + 1
    if (attempts > (cause === 'error' ? Math.min(MOST_ERRORS, most) : most)) { stop(session, cause, reason); return false }
    const next = cause === 'silent' ? Date.now() : Math.max(at, Date.now() + waits[Math.min(attempts, waits.length) - 1]!)
    clearTimeout(waiting.get(session)?.timer)
    waiting.set(session, { cause, at: next, offline: false, attempts, now: cause === 'silent' })
    store.keepRetry(session, attempts, next, cause)
    arm(session, next - Date.now())
    return true
  }

  /** Out of the way while something else tries to take its place. What is on record stays until that is, and calling the answer puts it back. */
  function hold(session: string): () => void {
    const entry = waiting.get(session)
    if (!entry) return () => {}
    clearTimeout(entry.timer)
    waiting.delete(session)
    return () => { if (closed || waiting.has(session)) return; waiting.set(session, { ...entry }); arm(session, entry.at - Date.now()) }
  }

  /** Somebody else took over, or the turn went forward: what comes next starts counting from zero. */
  function cancel(session: string): boolean {
    clearTimeout(waiting.get(session)?.timer)
    store.dropRetry(session)
    return waiting.delete(session)
  }

  return {
    plan, cancel, hold,
    /** What was already waiting when the service stopped keeps its time and its count. */
    restore(cut: Set<string>, still: (session: string) => boolean) {
      for (const { session, attempts, next, reason } of store.retries()) {
        if (cut.has(session)) continue
        if (next === null || !still(session)) { store.dropRetry(session); continue }
        const at = Math.max(next, Date.now() + waits[0]!)
        waiting.set(session, { cause: reason in GO_ON ? reason as Cause : 'restart', at, offline: false, attempts })
        arm(session, at - Date.now())
      }
    },
    /** Now, without waiting for the hour. */
    hurry(session: string): boolean {
      const entry = waiting.get(session)
      if (!entry) return false
      Object.assign(entry, { at: 0, now: true, offline: false })
      arm(session, 0)
      return true
    },
    of: (session: string): Waiting | undefined => { const entry = waiting.get(session); return entry && { cause: entry.cause, at: entry.at, offline: entry.offline } },
    sessions: () => [...waiting.keys()],
    close() { closed = true; for (const { timer } of waiting.values()) clearTimeout(timer) },
  }
}

/** The state every screen shows while a conversation waits to go on. A limit of use keeps its own, which the person may solve. */
export function waitingState({ cause, at, offline }: Waiting): { situation: Situation; text: string } | undefined {
  if (offline) return { situation: 'queued', text: 'Esperando a internet para continuar.' }
  if (cause === 'limit') return
  if (at - Date.now() <= 10_000) return { situation: 'working', text: cause === 'network' ? 'A IA ficou sem rede; continuando de onde parou.' : cause === 'error' ? 'A IA parou com um erro; continuando de onde parou.' : cause === 'silent' ? 'Continuando de onde parou.' : 'O serviço reiniciou; continuando de onde parou.' }
  return { situation: 'queued', text: (cause === 'network' ? 'O serviço da IA não respondeu.' : cause === 'error' ? 'A IA parou com um erro.' : 'O serviço reiniciou mais de uma vez.') + ' Continua sozinha ' + whenOf(at) + '.' }
}
