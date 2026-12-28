import type { Turn } from './ports.ts'

const QUOTA = /limite de uso|usage limit|rate limit|hit your limit|too many requests|\bquota\b|\bcota\b/i
const TOO_LONG = /conversa passou do limite de tokens|prompt is too long/i
/** The agent only ran out of room for one answer; asking it to go on is enough. */
const GO_ON = /limite de tokens da resposta|parou no limite de tokens|limite de passos/i
const MARGIN = 60_000
const RETRY = 30 * 60_000

/** When a usage limit ends, read from "Limite de uso até 14:30" or "até 25/12 às 09:00". Without a time, half an hour from now. */
export function quotaEnd(reason: string, now: number): number {
  const found = /até (?:(\d{2})\/(\d{2}) às )?(\d{2}):(\d{2})/.exec(reason)
  if (!found) return now + RETRY
  const [, day, month, hour, minute] = found
  const at = new Date(now)
  if (day) at.setMonth(Number(month) - 1, Number(day))
  at.setHours(Number(hour), Number(minute), 0, 0)
  if (day && at.getTime() < now - 180 * 24 * 3_600_000) at.setFullYear(at.getFullYear() + 1)
  else if (!day && at.getTime() <= now) at.setDate(at.getDate() + 1)
  return Math.max(at.getTime(), now) + MARGIN
}

/** When the turn may be tried again, if what stopped it was a limit of use. */
export const quotaOf = (reason: string, now: number) => QUOTA.test(reason) ? quotaEnd(reason, now) : undefined

export type Halt = { hold: 'interrupted' | 'quota' | 'other'; flag: 'paused' | 'needs_you'; reason: string; retryAt?: number }

/** What a turn that ended badly asks of the owner, or null when the engine may simply ask the agent to go on. */
export function halted(turn: Turn, now: number): Halt | null {
  if (turn.state === 'interrupted' && turn.stoppedBy === 'user') return { hold: 'interrupted', flag: 'paused', reason: 'Você interrompeu a IA. Escreva o que mudar ou retome.' }
  if (turn.state !== 'blocked') return null
  const reason = turn.reason || 'A IA ficou impedida de continuar.'
  if (QUOTA.test(reason)) {
    const retryAt = quotaEnd(reason, now)
    const hour = new Date(retryAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    return { hold: 'quota', flag: 'needs_you', reason: /até /.test(reason) ? reason : reason.replace(/\.?$/, '. Nova tentativa às ' + hour + '.'), retryAt }
  }
  return GO_ON.test(reason) || TOO_LONG.test(reason) ? null : { hold: 'other', flag: 'needs_you', reason }
}

/** The conversation itself is over: the work goes on in another one. */
export const outgrown = (turn: Turn) => turn.state === 'missing' || (turn.state === 'blocked' && TOO_LONG.test(turn.reason ?? ''))
