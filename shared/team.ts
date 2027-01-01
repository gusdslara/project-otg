/** Um pedido dividido em frentes: cada uma é uma conversa própria, com o seu worktree, nesta máquina ou em outra. */

/**
 * waiting: espera outras frentes. ready: nada a segura, e ela procura lugar; why diz por que ainda não começou. starting: o pedido de começar já
 * está escrito. running: a conversa existe e trabalha, espera a pessoa ou está pausada. failed: parou sem entregar. stopped: a pessoa parou.
 */
export const FRONT_STATES = ['waiting', 'ready', 'starting', 'running', 'done', 'failed', 'stopped', 'cancelled'] as const
export type FrontState = typeof FRONT_STATES[number]
export type FrontRole = 'work' | 'coordinator'
export const MAX_FRONTS = 20

/** Como uma frente está para quem olha: o estado com o que só se sabe juntando as outras. */
export type FrontLook = 'waiting' | 'blocked' | 'ready' | 'starting' | 'running' | 'asking' | 'paused' | 'done' | 'failed' | 'stopped' | 'cancelled'

export interface FrontView {
  id: string; title: string; role: FrontRole; state: FrontState
  /** A máquina em que está ou vai começar. here: a da conversa que dividiu o trabalho. null: o OTG ainda vai escolher. */
  machine: { id: string; name: string; here: boolean } | null
  /** A conversa dela, quando já começou, e o projeto na máquina em que está. */
  session: string | null; project: string | null
  agent: string; model: string | null; effort: string | null
  /** As frentes que ela espera, também as que já terminaram. */
  waits: string[]
  /** As que pararam e a impedem de começar, até alguém decidir. */
  blocked: string[]
  /** Por que ainda não começou, ou por que parou. */
  why: string | null
  /** O que faz agora, com as mesmas palavras da conversa. */
  text: string | null; situation: string | null; progress: number | null
  paused: boolean
  branch: string | null
  started: number | null; ended: number | null
  /** A primeira linha do que entregou. */
  result: string | null
}
export interface TeamView {
  id: string; title: string; created: number; ended: number | null
  /** Quantas frentes trabalham ao mesmo tempo, no máximo, na máquina desta conversa. */
  most: number
  fronts: FrontView[]
}
/** O que a conversa de uma frente diz de onde veio. */
export interface FrontOrigin { machine: string; machineName: string; session: string; title: string; front: string; team: string }

export type TeamInput = { session: string } & (
  /** Sem front: o trabalho inteiro. */
  | { action: 'pause' | 'continue' | 'stop'; front?: string }
  /** retry: outra conversa, do começo. without: quem a esperava começa sem ela. cancel: uma que não começou não começa mais, e quem a esperava segue sem ela. */
  | { action: 'retry' | 'without' | 'cancel'; front: string }
  /** Muda a ordem em que começam. Sem before: por último. */
  | { action: 'move'; front: string; before?: string })

export const isOver = (state: FrontState) => state === 'done' || state === 'failed' || state === 'stopped' || state === 'cancelled'
/** Parou sem entregar: quem a espera não começa às cegas. Dispensar uma tira a espera, e por isso ela deixa de impedir. */
export const stuck = (state: FrontState) => state === 'failed' || state === 'stopped'

export function lookOf(front: Pick<FrontView, 'state' | 'paused' | 'blocked' | 'situation'>): FrontLook {
  if (isOver(front.state)) return front.state
  if (front.blocked.length) return 'blocked'
  if (front.paused) return 'paused'
  if (front.state === 'running' && ['permission', 'question', 'blocked'].includes(front.situation ?? '')) return 'asking'
  return front.state as FrontLook
}

export interface TeamCount { total: number; over: number; running: number; waiting: number; asking: number; stuck: number }
export function countOf(team: Pick<TeamView, 'fronts'>): TeamCount {
  const count: TeamCount = { total: team.fronts.length, over: 0, running: 0, waiting: 0, asking: 0, stuck: 0 }
  for (const front of team.fronts) {
    const look = lookOf(front)
    if (look === 'done' || look === 'cancelled') count.over++
    else if (look === 'failed' || look === 'stopped' || look === 'blocked') count.stuck++
    else if (look === 'asking') count.asking++
    else if (look === 'running' || look === 'starting') count.running++
    else count.waiting++
  }
  return count
}

/** De quem ela ainda espera, junto por máquina: "2 em Produção e 1 em Dev". */
export function waitsByMachine(team: Pick<TeamView, 'fronts'>, front: Pick<FrontView, 'waits'>): { machine: FrontView['machine']; fronts: FrontView[] }[] {
  const groups = new Map<string, { machine: FrontView['machine']; fronts: FrontView[] }>()
  for (const id of front.waits) {
    const other = team.fronts.find(item => item.id === id)
    if (!other || other.state === 'done') continue
    const key = other.machine?.id ?? '', group = groups.get(key) ?? { machine: other.machine, fronts: [] }
    group.fronts.push(other)
    groups.set(key, group)
  }
  return [...groups.values()]
}
