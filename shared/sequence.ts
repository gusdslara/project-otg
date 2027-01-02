/**
 * A fila de cards: um card pode vir depois de outro e só começa quando o de antes foi concluído. Quem decide é o relay, ao reservar
 * (claimable, em src/kanban/domain.ts): a máquina, nova ou antiga, só recebe o que já pode começar.
 */
/** Os estados de shared/situations.json. */
export type Situation = 'permission' | 'question' | 'blocked' | 'error' | 'publish' | 'review' | 'interrupted' | 'offline' | 'working' | 'queued' | 'paused' | 'done' | 'delivered' | 'idle'

/**
 * O card que vem antes, em card.after. Os arquivados sem concluir são pulados: vale o primeiro da sequência que ainda conta. title e project
 * são null para quem não alcança o projeto dele. Falta num relay antigo; é null sem ninguém antes e depois que o card começa.
 */
export interface CardBefore {
  id: string; number: number; title: string | null; column: 'ideas' | 'todo' | 'coding' | 'ready' | 'review' | 'delivered'; situation: Situation
  project: { id: string; name: string; host: string; path: string } | null
}
/**
 * Em card.release, só em A fazer. turn: começa sozinho quando chega a vez; now: a pessoa mandou começar já, sem esperar o limite de uso passar;
 * null: espera alguém liberar, que é como ficaram os que já estavam em A fazer antes de mover para lá passar a liberar.
 */
export type CardRelease = 'turn' | 'now' | null

/** Só Concluído solta quem vem depois. */
export const holdsNext = (before: Pick<CardBefore, 'column'> | null | undefined): boolean => Boolean(before) && before!.column !== 'delivered'

const YOU = 'Espera o card #{{number}}, que precisa de você.', STOPPED = 'Espera o card #{{number}}, que está parado.', GOING = 'Espera o card #{{number}}, que está em andamento.'
const WAITS: Record<Situation, string> = {
  working: GOING, delivered: GOING, queued: 'Espera o card #{{number}}, que está na fila.', permission: YOU, question: YOU, blocked: YOU, publish: YOU, review: YOU,
  error: 'Espera o card #{{number}}, que falhou.', interrupted: STOPPED, paused: STOPPED, offline: 'Espera o card #{{number}}, que está sem conexão com a máquina.',
  done: 'Espera o card #{{number}}, que espera você concluir.', idle: 'Espera o card #{{number}}, que ainda não foi liberado.',
}
const IDEA = 'Espera o card #{{number}}, que ainda está em Ideias.'
/** Por qual card se espera, e por que ele não terminou. É a chave da tradução, com {{number}}. */
export const waitText = ({ column, situation }: Pick<CardBefore, 'column' | 'situation'>): string => column === 'ideas' ? IDEA : WAITS[situation] ?? GOING
/** Todos os textos, para a conferência das traduções. */
export const WAIT_TEXTS: readonly string[] = [...new Set([IDEA, ...Object.values(WAITS)])]
