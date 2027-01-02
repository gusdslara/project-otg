import { sessionView, type SessionView } from '@/features/sessions/view'
import { cardSituation } from '@/lib/situations'
import type { Card, Pending } from '@/lib/types'
import type { Row } from '@/live/hooks'
import type { Readings, WorkItem } from '../../../../shared/resources'
import { cpuShare } from '../resources/data'

/** Quem já terminou fica no escritório por este tempo. Não há "tudo": o que é antigo está na Lista. */
export type Window = '30min' | '2h' | 'hoje'
export const WINDOWS: readonly Window[] = ['30min', '2h', 'hoje']
const HOUR = 3_600_000
/** Uma pergunta que ninguém respondeu em um dia já não é de agora. */
const PATIENCE = 24 * HOUR
/** "Hoje" nunca mostra menos do que "2 horas": logo depois da meia-noite, quem acabou de terminar continua na tela. */
export const since = (window: Window, now: number): number => window === '30min' ? now - HOUR / 2 : window === '2h' ? now - 2 * HOUR : Math.min(new Date(now).setHours(0, 0, 0, 0), now - 2 * HOUR)

/** typing e thinking: trabalhando. hand: chama a pessoa. waiting: parada na mesa. resting: terminou. */
export type Pose = 'typing' | 'thinking' | 'hand' | 'waiting' | 'resting'
/** lead: abriu as outras do cubículo. sub: foi aberta por outra conversa. solo: está no projeto, sem equipe. */
export type Role = 'lead' | 'sub' | 'solo'
export interface Someone { key: string; row: Row; view: SessionView; pose: Pose; role: Role; /** Quando terminou ou parou. */ at?: number; /** Quanto trabalhou no último pedido, em ms. */ worked?: number }
/** Um cubículo: quem lidera e quem ela abriu, direto ou por outra do mesmo cubículo. lead é nulo quando a líder não está nesta sala (arquivada, antiga ou de outro projeto). */
export interface Team { key: string; leadId: string; lead: Someone | null; subs: Someone[] }
export interface Desks { key: string; /** Nulo: as conversas sem projeto. */ project: string | null; pc: string; pcName: string; people: Someone[]; /** Os cubículos e, em solo, quem está no projeto sem ser de nenhum. */ teams: Team[]; solo: Someone[]; working: number; calling: number }
export interface Room { desks: Desks[]; resting: Someone[]; working: number; calling: number; stopped: number }

const poseOf = ({ situation, info }: SessionView, row: Row): Pose =>
  situation === 'working' ? row.activity?.phase === 'thinking' || row.activity?.phase === 'waiting' || row.activity?.phase === 'starting' ? 'thinking' : 'typing'
  : info.needsYou ? 'hand' : situation === 'done' ? 'resting' : 'waiting'

/** Quanto a IA trabalhou no último pedido. Menos de um segundo ou mais de um dia é conta que não fecha: um relógio errado, uma máquina antiga. */
export function workedOn(row: Pick<Row, 'askedAt'>, end: number | undefined): number | undefined {
  const time = row.askedAt && end ? end - row.askedAt : 0
  return time >= 1000 && time < PATIENCE ? time : undefined
}

const placeOf = (row: Row) => row.pc + '/' + (row.kind === 'general' ? '~' : row.project)

/** Separa a sala em cubículos. Um parentesco em círculo não faz equipe: ninguém some nem aparece duas vezes. */
function teamsOf(desks: Desks) {
  const here = new Map(desks.people.map(one => [one.row.id, one])), teams = new Map<string, Team>()
  const leadOf = (one: Someone): { id: string; lead: Someone | null } => {
    const seen = new Set([one.row.id])
    for (let at = one; ;) {
      const id = at.row.parent
      if (!id) return { id: at.row.id, lead: at }
      const up = here.get(id)
      if (!up) return { id, lead: null }
      if (seen.has(id)) return { id: one.row.id, lead: one }
      seen.add(id); at = up
    }
  }
  for (const one of desks.people) {
    const { id, lead } = leadOf(one)
    if (lead === one) continue
    const team = teams.get(id) ?? { key: desks.key + '/' + id, leadId: id, lead, subs: [] }
    teams.set(id, team); team.subs.push(one); one.role = 'sub'
  }
  for (const team of teams.values()) if (team.lead) team.lead.role = 'lead'
  desks.teams = [...teams.values()]
  desks.solo = desks.people.filter(one => one.role === 'solo')
}

/**
 * Quem está no escritório agora. Quem trabalha ou espera a vez está sempre; quem chama a pessoa, por um dia; quem parou ou terminou,
 * só pelo tempo escolhido. Arquivada, dispensada e conversa que nunca trabalhou ficam na Lista. Quem terminou e ainda tem uma
 * conversa aberta por ela na mesa continua no cubículo, como líder: a equipe não se separa.
 */
export function roomOf(rows: readonly Row[], { pending, offline, asleep, window, now }: {
  pending: ReadonlyMap<string, Pick<Pending, 'kind'>[]>; offline(pc: string): boolean; asleep?(pc: string): boolean; window: Window; now: number
}): Room {
  const from = since(window, now), groups = new Map<string, Desks>(), ended = new Map<string, Someone>()
  let working = 0, calling = 0, stopped = 0
  const sit = (one: Someone) => {
    const { row } = one, place = placeOf(row)
    const desks = groups.get(place) ?? { key: place, project: row.kind === 'general' ? null : row.project, pc: row.pc, pcName: row.pcName, people: [], teams: [], solo: [], working: 0, calling: 0 }
    groups.set(place, desks)
    desks.people.push(one)
  }
  for (const row of rows) {
    if (row.archived || row.dismissed) continue
    const key = row.pc + '/' + row.id, view = sessionView(row, { pending: pending.get(key), offline: offline(row.pc), asleep: asleep?.(row.pc) })
    if (view.situation === 'idle') continue
    const pose = poseOf(view, row), live = view.situation === 'working' || view.situation === 'queued', at = live ? undefined : view.at
    if (!live && (at ?? 0) < (pose === 'hand' ? now - PATIENCE : from)) continue
    const one: Someone = { key, row, view, pose, role: 'solo', at, worked: workedOn(row, at) }
    if (pose === 'resting') { ended.set(key, one); continue }
    sit(one)
    const desks = groups.get(placeOf(row))!
    if (pose === 'hand') { calling++; desks.calling++ } else if (view.situation === 'working') { working++; desks.working++ } else stopped++
  }
  // A líder que terminou fica com a equipe enquanto alguém dela está na mesa; a líder dela também, e assim por diante.
  for (const desks of groups.values()) for (const one of desks.people) {
    const lead = one.row.parent ? ended.get(one.row.pc + '/' + one.row.parent) : undefined
    if (lead && placeOf(lead.row) === desks.key) { ended.delete(lead.key); desks.people.push(lead) }
  }
  const resting = [...ended.values()]
  // A ordem das mesas não depende do que muda a cada segundo: ninguém troca de lugar enquanto a pessoa olha.
  const rank = (one: Someone) => one.pose === 'hand' ? 0 : one.view.situation === 'working' ? 1 : 2
  const first = (one: Someone) => one.row.started ?? one.row.askedAt ?? 0
  for (const desks of groups.values()) { desks.people.sort((a, b) => rank(a) - rank(b) || first(a) - first(b) || a.key.localeCompare(b.key)); teamsOf(desks) }
  return {
    desks: [...groups.values()].sort((a, b) => Number(b.calling > 0) - Number(a.calling > 0) || Number(b.working > 0) - Number(a.working > 0) || Number(a.project === null) - Number(b.project === null) || b.people.length - a.people.length || a.key.localeCompare(b.key)),
    resting: resting.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)), working, calling, stopped,
  }
}

/** Uma máquina no escritório: os projetos com alguém trabalhando nela e quem terminou ali. */
export interface Floor { pc: string; desks: Desks[]; resting: Someone[]; people: number; working: number; calling: number }
/** O escritório por máquina, na ordem recebida: primeiro as que têm alguém, para quem trabalha não ficar embaixo de uma parada. */
export function floorsOf(room: Room, pcs: readonly string[]): Floor[] {
  const floors = pcs.map((pc): Floor => {
    const desks = room.desks.filter(item => item.pc === pc), sum = (of: (item: Desks) => number) => desks.reduce((all, item) => all + of(item), 0)
    return { pc, desks, resting: room.resting.filter(one => one.row.pc === pc), people: sum(item => item.people.length), working: sum(item => item.working), calling: sum(item => item.calling) }
  })
  return [...floors.filter(item => item.people), ...floors.filter(item => !item.people)]
}

/** Memória em bytes e processador em % da máquina inteira. Ausente: a máquina não diz. */
export interface Use { ram?: number; cpu?: number }
export const add = (a: Use | undefined, b: Use | undefined): Use => {
  const sum = (field: 'ram' | 'cpu') => a?.[field] === undefined && b?.[field] === undefined ? {} : { [field]: (a?.[field] ?? 0) + (b?.[field] ?? 0) }
  return { ...sum('ram'), ...sum('cpu') }
}
/** Quanto cada conversa usa, com tudo o que ela abriu, e a soma por projeto. A chave "~" são as conversas sem projeto. */
export function agentUse(items: readonly WorkItem[], readings: Readings): { sessions: Map<string, Use>; projects: Map<string, Use> } {
  const sessions = new Map<string, Use>(), projects = new Map<string, Use>()
  for (const item of items) {
    const use = add({ ram: item.ram, cpu: cpuShare(item.cpu, readings) }, undefined), key = item.project ?? '~'
    sessions.set(item.id, use); projects.set(key, add(projects.get(key), use))
  }
  return { sessions, projects }
}

const COLUMN: Partial<Record<Card['column'], number>> = { review: 0, coding: 1, ready: 2 }, WISH = { high: 0, normal: 1, low: 2 }
/** Os cards que esperam uma IA nesta máquina, na ordem em que o quadro os entrega: a mesma de candidates() em src/kanban/repository.ts. O card de uma conversa não entra: quem espera é a conversa. */
export const cardQueue = (cards: readonly Card[], pc: string): Card[] => cards
  .filter(card => card.project.host === pc && card.origin !== 'session' && !card.archivedAt && cardSituation(card) === 'queued')
  .sort((a, b) => (COLUMN[a.column] ?? 3) - (COLUMN[b.column] ?? 3) || WISH[a.priority] - WISH[b.priority] || a.position - b.position || a.number - b.number)

export interface Look { skin: number; hair: number; cut: number; shirt: number; glasses: boolean }
/** A mesma conversa é sempre a mesma pessoa, em qualquer aparelho. */
export function lookOf(id: string): Look {
  let seed = 2166136261
  for (const letter of id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619)
  const pick = (many: number) => { seed = Math.imul(seed ^ (seed >>> 15), 2246822507); seed ^= seed >>> 13; return (seed >>> 0) % many }
  return { skin: pick(5) + 1, hair: pick(5) + 1, cut: pick(6), shirt: pick(5) + 1, glasses: pick(4) === 0 }
}
