/** Recursos da máquina, prioridades e limites de ajudantes, na mesma forma no host, na simulação e no console. */

/** now: não espera e é a última a pausar. later: só começa com folga e é a primeira a pausar. night: só trabalha na janela da noite. */
export const PRIORITIES = ['now', 'normal', 'later', 'night'] as const
export type Priority = typeof PRIORITIES[number]
export const isPriority = (value: unknown): value is Priority => PRIORITIES.includes(value as Priority)

/** Por que uma conversa não está trabalhando agora. turn: há outras na frente. person: alguém pausou, e só alguém a retoma. */
export type HoldWhy = 'ram' | 'cpu' | 'disk' | 'turn' | 'night' | 'person'
/** started: o trabalho parou no meio e continua de onde estava. Sem isto, a mensagem espera na fila para começar. */
export interface Hold { why: HoldWhy; at: number; started: boolean }

export const HELPER_FAMILIES = ['fable', 'opus', 'sonnet', 'haiku', 'other'] as const
export type HelperFamily = typeof HELPER_FAMILIES[number]
export type HelperEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export interface ResourceRules {
  on: boolean
  /** [segura quem ainda não começou, pausa quem trabalha]. ram em % usada, cpu em carga por núcleo, disk em GB livres. */
  ram: [number, number]; cpu: [number, number]; disk: [number, number]
  /** Conversas trabalhando ao mesmo tempo; 0 é sem limite. */
  most: number
  /** Hora em que a noite começa e em que acaba, no relógio da máquina. */
  night: [number, number]
  /** Quantos subagentes a IA pode criar sozinha em cada pedido, por modelo, e até que esforço. Um número pedido pela pessoa vale no lugar disto. */
  helpers: Record<HelperFamily, number> & { effort: HelperEffort }
  /** Sub-sessões que a IA de uma conversa pode manter abertas sozinha. */
  children: number
  /** Com esta máquina cheia, um pedido novo vai para outra que tenha o mesmo projeto e folga. */
  move: boolean
}
export const RESOURCE_RULES: ResourceRules = {
  on: true, ram: [80, 90], cpu: [1.5, 3], disk: [5, 2], most: 0, night: [22, 7],
  helpers: { fable: 1, opus: 3, sonnet: 4, haiku: 4, other: 3, effort: 'medium' }, children: 3, move: true,
}

export type Level = 'ok' | 'tight' | 'critical'
/** O que a máquina tem agora. Ausente: ela não diz. */
export interface Readings { at: number; ram?: { used: number; total: number }; load?: { one: number; cores: number }; disk?: { free: number; total: number }; swap?: boolean }

export interface WorkItem {
  id: string; title: string; project: string | null; agent: string; card: boolean; parent: string | null
  state: 'working' | 'asking' | 'held'
  /** A que vale, e a que foi escolhida só para esta conversa; null segue o projeto. */
  priority: Priority; own: Priority | null
  progress: number | null; since: number; hold: Hold | null
  /** A IA termina o passo em que está e depois pausa. */
  pausing: boolean
  /** Memória em bytes e processador em % de um núcleo, com tudo o que a conversa abriu. */
  ram?: number; cpu?: number
}
export interface ResourcesReport {
  readings: Readings; level: Level; /** O que levou ao nível de agora. */ why: ('ram' | 'cpu' | 'disk')[]
  rules: ResourceRules; night: boolean
  /** Na ordem em que têm a vez. Só o que a pessoa alcança; others conta o resto. */
  items: WorkItem[]; others: number
  projects: { id: string; name: string; priority: Priority }[]
}
/** O resumo que vai no inventário e no evento "resources". */
export interface ResourcesBrief {
  level: Level; why: ('ram' | 'cpu' | 'disk')[]; held: number
  /** Um pedido novo esperaria: falta recurso, ou já há o máximo de conversas trabalhando. */
  full?: boolean
  /** O pedido novo pode ir para outra máquina. */
  move?: boolean
}

export type ResourcesInput =
  /** working: todas as que trabalham agora. null na prioridade: volta a seguir o projeto. */
  | { action: 'priority'; priority: Priority | null; sessions?: string[]; projects?: string[]; working?: boolean }
  | { action: 'pause'; sessions: string[] } | { action: 'continue'; sessions: string[] }
  | { action: 'rules'; rules: Partial<ResourceRules> }
