import { sessionView, type SessionView } from '@/features/sessions/view'
import type { Pending } from '@/lib/types'
import type { Row } from '@/live/hooks'

/** Quem já terminou fica na sala por este tempo. Não há "tudo": o que é antigo está na Lista. */
export type Window = '30min' | '2h' | 'hoje'
export const WINDOWS: readonly Window[] = ['30min', '2h', 'hoje']
const HOUR = 3_600_000
/** Uma pergunta que ninguém respondeu em um dia já não é de agora. */
const PATIENCE = 24 * HOUR
export const since = (window: Window, now: number): number => window === '30min' ? now - HOUR / 2 : window === '2h' ? now - 2 * HOUR : new Date(now).setHours(0, 0, 0, 0)

/** typing e thinking: trabalhando. hand: chama a pessoa. waiting: parada na mesa. resting: terminou. */
export type Pose = 'typing' | 'thinking' | 'hand' | 'waiting' | 'resting'
export interface Someone { key: string; row: Row; view: SessionView; pose: Pose; /** Quando terminou ou parou. */ at?: number; /** Quanto trabalhou no último pedido, em ms. */ worked?: number }
export interface Desks { key: string; /** Nulo: as conversas sem projeto. */ project: string | null; pc: string; pcName: string; people: Someone[]; working: number; calling: number }
export interface Room { desks: Desks[]; resting: Someone[]; working: number; calling: number; stopped: number }

const poseOf = ({ situation, info }: SessionView, row: Row): Pose =>
  situation === 'working' ? row.activity?.phase === 'thinking' || row.activity?.phase === 'waiting' || row.activity?.phase === 'starting' ? 'thinking' : 'typing'
  : info.needsYou ? 'hand' : situation === 'done' ? 'resting' : 'waiting'

/** Quanto a IA trabalhou no último pedido. Menos de um segundo ou mais de um dia é conta que não fecha: um relógio errado, uma máquina antiga. */
export function workedOn(row: Pick<Row, 'askedAt'>, end: number | undefined): number | undefined {
  const time = row.askedAt && end ? end - row.askedAt : 0
  return time >= 1000 && time < PATIENCE ? time : undefined
}

/**
 * Quem está na sala agora. Quem trabalha ou espera a vez está sempre; quem chama a pessoa, por um dia; quem parou ou terminou,
 * só pelo tempo escolhido. Arquivada, dispensada e conversa que nunca trabalhou ficam na Lista.
 */
export function roomOf(rows: readonly Row[], { pending, offline, asleep, window, now }: {
  pending: ReadonlyMap<string, Pick<Pending, 'kind'>[]>; offline(pc: string): boolean; asleep?(pc: string): boolean; window: Window; now: number
}): Room {
  const from = since(window, now), groups = new Map<string, Desks>(), resting: Someone[] = []
  let working = 0, calling = 0, stopped = 0
  for (const row of rows) {
    if (row.archived || row.dismissed) continue
    const key = row.pc + '/' + row.id, view = sessionView(row, { pending: pending.get(key), offline: offline(row.pc), asleep: asleep?.(row.pc) })
    if (view.situation === 'idle') continue
    const pose = poseOf(view, row), live = view.situation === 'working' || view.situation === 'queued', at = live ? undefined : view.at
    if (!live && (at ?? 0) < (pose === 'hand' ? now - PATIENCE : from)) continue
    const one: Someone = { key, row, view, pose, at, worked: workedOn(row, at) }
    if (pose === 'resting') { resting.push(one); continue }
    const project = row.kind === 'general' ? null : row.project, place = row.pc + '/' + (project ?? '~')
    const desks = groups.get(place) ?? { key: place, project, pc: row.pc, pcName: row.pcName, people: [], working: 0, calling: 0 }
    groups.set(place, desks)
    desks.people.push(one)
    if (pose === 'hand') { calling++; desks.calling++ } else if (view.situation === 'working') { working++; desks.working++ } else stopped++
  }
  // A ordem das mesas não depende do que muda a cada segundo: ninguém troca de lugar enquanto a pessoa olha.
  const rank = (one: Someone) => one.pose === 'hand' ? 0 : one.view.situation === 'working' ? 1 : 2
  const first = (one: Someone) => one.row.started ?? one.row.askedAt ?? 0
  for (const desks of groups.values()) desks.people.sort((a, b) => rank(a) - rank(b) || first(a) - first(b) || a.key.localeCompare(b.key))
  return {
    desks: [...groups.values()].sort((a, b) => Number(b.calling > 0) - Number(a.calling > 0) || Number(b.working > 0) - Number(a.working > 0) || Number(a.project === null) - Number(b.project === null) || b.people.length - a.people.length || a.key.localeCompare(b.key)),
    resting: resting.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)), working, calling, stopped,
  }
}

export interface Look { skin: number; hair: number; cut: number; shirt: number; glasses: boolean }
/** A mesma conversa é sempre a mesma pessoa, em qualquer aparelho. */
export function lookOf(id: string): Look {
  let seed = 2166136261
  for (const letter of id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619)
  const pick = (many: number) => { seed = Math.imul(seed ^ (seed >>> 15), 2246822507); seed ^= seed >>> 13; return (seed >>> 0) % many }
  return { skin: pick(5) + 1, hair: pick(5) + 1, cut: pick(6), shirt: pick(5) + 1, glasses: pick(4) === 0 }
}
