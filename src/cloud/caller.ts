import { setTimeout as sleep } from 'node:timers/promises'
import { mask } from '../kanban/text.ts'
import type { CloudProblem } from '../../shared/cloud.ts'
import { CloudFailure } from './driver.ts'

/** The tests move these. */
export const cloudClock = { now: () => performance.now(), /** Whoever waits for its turn does not keep the relay from ending. */ sleep: (ms: number): Promise<unknown> => sleep(ms, undefined, { ref: false }) }
export const cloudTiming = { timeoutMs: 15_000, tries: 3, retryMs: 500, /** The longest a request of ours waits for its turn or for the provider. */ waitMs: 20_000 }

/** A reading may be done again. An action is sent once, whatever happens: a second one could turn off what somebody has just turned on. */
export type CallKind = 'read' | 'act'
export type Answer = { status: number; headers: Headers; text: string }

/** The use whose limit is apart at the provider: when it asks for silence there, machines still turn on and off. */
export const COST = 'cost'
const MINUTE = 60_000, MAX_BYTES = 8 * 1024 * 1024

/**
 * The limit of one credential, shared by everything that uses it. Readings leave some room, so that turning on or off never waits behind them.
 * shares: the most that one kind of use may take of it.
 */
export function createLimiter(perMinute: number, shares: Record<string, number> = {}) {
  const calls: { at: number; use: string }[] = []
  const resting = new Map<string, number>()
  function left(kind: CallKind, use: string, now: number): number {
    while (calls.length && calls[0].at <= now - MINUTE) calls.shift()
    const free = (list: typeof calls, limit: number) => list.length < limit ? 0 : list[list.length - limit].at + MINUTE - now
    return Math.max((resting.get('') ?? 0) - now, (resting.get(use) ?? 0) - now, free(calls, kind === 'act' ? perMinute : Math.max(1, perMinute - 5)), shares[use] ? free(calls.filter(call => call.use === use), shares[use]) : 0)
  }
  return {
    async take(kind: CallKind, use = ''): Promise<void> {
      const began = cloudClock.now()
      for (;;) {
        const now = cloudClock.now(), wait = left(kind, use, now)
        if (wait <= 0) { calls.push({ at: now, use }); return }
        if (now - began + wait > cloudTiming.waitMs) throw new CloudFailure('too-many', undefined, { retryAfter: Math.ceil(wait / 1000) })
        await cloudClock.sleep(wait)
      }
    },
    /** The provider asked for silence. Insisting is what makes some of them close the door for the whole address. Without a use, it is for all of them. */
    rest(ms: number, use = '') { resting.set(use, Math.max(resting.get(use) ?? 0, cloudClock.now() + ms)) },
  }
}
export type Limiter = ReturnType<typeof createLimiter>

const waitOf = (headers: Headers): number | undefined => {
  const value = headers.get('retry-after')
  if (!value) return undefined
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}

async function textOf(response: Response): Promise<string> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.length
    if (size > MAX_BYTES) throw new CloudFailure('unreachable', 'A resposta passou de 8 MB.')
    parts.push(Buffer.from(part))
  }
  return Buffer.concat(parts).toString('utf8')
}

/** What the status alone says, for an error the provider did not explain in a way we know. */
const byStatus = (status: number): CloudProblem => status === 401 ? 'credential' : status === 403 ? 'denied' : status === 404 ? 'not-found' : status === 429 ? 'too-many' : status >= 500 ? 'unreachable' : 'wrong-state'

/** Sends what a connector asked, already checked against its closed list. `told` reads the error of the provider; without a problem in it, the status decides. */
export function createSender({ limiter, secrets, told }: { limiter: Limiter; secrets: () => string[]; told: (answer: Answer) => { problem?: CloudProblem; said?: string; tag?: string; /** In ms, for who says it in a header of its own. */ wait?: number } }) {
  const hidden = (text: string | undefined) => text ? mask(text, secrets()).slice(0, 500) : undefined

  async function once(request: Request, use?: string): Promise<Answer> {
    let response: Response
    // A redirect would take the credential to an address that is not in the list.
    try { response = await fetch(request, { redirect: 'error', signal: AbortSignal.timeout(cloudTiming.timeoutMs) }) } catch { throw new CloudFailure('unreachable') }
    const answer = { status: response.status, headers: response.headers, text: await textOf(response).catch(error => { throw error instanceof CloudFailure ? error : new CloudFailure('unreachable') }) }
    if (response.ok) return answer
    const { problem = byStatus(answer.status), said, tag, wait = waitOf(answer.headers) } = told(answer)
    if (problem === 'too-many') limiter.rest(wait ?? cloudTiming.retryMs * 4, use === COST ? COST : '')
    throw new CloudFailure(problem, hidden(said), { code: answer.status, tag, ...(wait ? { retryAfter: Math.ceil(wait / 1000) } : {}) })
  }

  return async function send(kind: CallKind, build: () => Request | Promise<Request>, use?: string): Promise<Answer> {
    for (let attempt = 1; ; attempt++) {
      await limiter.take(kind, use)
      try { return await once(await build(), use) } catch (error) {
        if (!(error instanceof CloudFailure)) throw error
        const again = kind === 'read' && attempt < cloudTiming.tries && ['too-many', 'unreachable'].includes(error.problem)
        const wait = Math.max((error.retryAfter ?? 0) * 1000, cloudTiming.retryMs * 2 ** attempt * (0.5 + Math.random() / 2))
        if (!again || wait > cloudTiming.waitMs) throw error
        await cloudClock.sleep(wait)
      }
    }
  }
}

/** Answers are JSON. One that is not says that it was not the provider who answered. */
export function parsed(text: string): any {
  if (!text.trim()) return {}
  try { return JSON.parse(text) } catch { throw new CloudFailure('unreachable', 'A resposta não é JSON.') }
}
