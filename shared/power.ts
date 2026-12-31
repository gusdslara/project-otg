/** Ligar, parar, reiniciar e deixar parar sozinha: o que a tela vê e o que ela pede. Só tipos, e as rotas que vieram depois do contrato. */
import type { MachineRole, Ready, Rule, Text, Unit } from './contract.ts'
import type { CloudProvider, CloudState } from './cloud.ts'
import type { Busy } from './work.ts'

export type PowerAction = 'start' | 'stop' | 'restart'
/** Montado pelo relay e cortado por papel: sem machines.view só vão state, at e flow. */
export interface PowerView {
  /** Ausente: sem conta ligada. */
  provider?: CloudProvider
  /** at: hora da leitura. */
  state: CloudState; at: number
  flow?: { action: PowerAction; step: 'preparing' | 'asked' | 'machine' | 'otg' | 'back' | 'late' | 'refused'; since: number; why?: Text }
  /** Quem parou: uma pessoa, a regra, ou alguém por fora do OTG. */
  stoppedBy?: { kind: 'person' | 'idle' | 'outside'; name?: string; at: number }
  /** Desligado vem com o motivo. */
  can: Record<PowerAction | 'log', Ready>
  billing: 'stops' | 'partly' | 'continues' | 'unknown'; ip: 'keeps' | 'changes' | 'unknown'
  /**
   * A parada sozinha. until: em watching, quando a observação já tem dias para se ler; em idle, quando vem o aviso; em warning, quando ela para.
   * since: desde quando nada a segura. fix: o que fazer para liberar, só em blocked, com a chave do motivo em block.
   */
  idle?: { phase: 'off' | 'watching' | 'busy' | 'idle' | 'warning' | 'blocked'; until?: number; since?: number; why?: Text; fix?: Text; block?: PowerBlock
    /** O aviso é do horário de ficar desligada, até quando ele vai. */
    asleep?: number }
  /** Já cortado pelo alcance. */
  holding?: Text[]
  /** O OTG dela é de uma versão que não recebe pedidos guardados: a tela não oferece guardar. */
  old?: true
}
/** O que impede a parada sozinha, faça a máquina o que fizer. Cada um vem com a frase e com o que libera. */
export const POWER_BLOCKS = ['phone', 'provider', 'panel', 'locked', 'key', 'unproved', 'expiring', 'address', 'silent', 'old', 'other'] as const
export type PowerBlock = (typeof POWER_BLOCKS)[number]
/**
 * hours e startAt são horas da parede no fuso zone; days, de 0 (domingo) a 6. hours: quando ela pode parar; sem ele, a qualquer hora. Uma faixa que passa
 * da meia-noite é do dia em que começa. observing: só anota quando teria parado, e continua assim até alguém mandar começar.
 * mode: a parada por falta de uso. sleep: o horário de ficar desligada, que vale com ela ou sem ela.
 * cards: o que fazer com um card solto para ela parada. schedule: liga sozinha, fora do horário em que pode parar. backForLimit: parar com um card à espera do limite da IA, e voltar na hora.
 */
export interface PowerRule {
  mode: 'never' | 'idle'; afterMin: number; warnMin: number; graceMin: number; zone: string
  hours?: { days: number[]; from: string; to: string }[]; startAt?: { days: number[]; at: string }[]
  observing?: { until: number }; startsPerDay: number; cards: 'never' | 'ask' | 'schedule'; backForLimit: boolean
  /** Por quantas horas, até 12, um card à espera de uma pessoa segura a máquina. */
  personHours: number
  sleep?: PowerSleep
}
/**
 * Chegou from, ela desliga, com aviso antes, e nada a liga sozinho até to: só uma pessoa, um pedido dela ou uma hora marcada. Desligado (on: false), guarda as horas escolhidas.
 * busy: o que fazer com o que está rodando. wait: desliga quando terminar. force: interrompe na hora, menos uma publicação; o que parou segue quando ela voltar.
 */
export interface PowerSleep { on: boolean; days: number[]; from: string; to: string; busy: 'wait' | 'force' }
/** GET machines/:id/power. */
export interface PowerReport { power: PowerView; rule: PowerRule | null; busy: Busy[]; actions: PowerEntry[]; production: boolean; wouldStop?: { at: number; until?: number; why: Text }[]
  /** Pedidos de "Manter ligada" e "Hoje não" feitos no painel. can: esta pessoa pode cancelar. Os do terminal vêm em busy, com id, e se cancelam pela mesma rota. */
  holds?: (PowerHold & { kind: 'hold' | 'today'; can: boolean })[]
  /**
   * Só onde o provedor deixa de cobrar. hours: dos últimos 30 dias, somadas de wouldStop, ou das paradas de verdade. cents: só para quem administra, com o custo
   * medido do mês ou, sem ele, com a parte do valor mensal escrito no Financeiro. É um teto ("até"), porque disco e IP fixo continuam cobrados e vêm na mesma conta.
   */
  savings?: { hours: number; cents?: number; currency?: string }
  /** Uma sugestão sobre a regra, como aumentar o tempo. */
  advice?: Text }
/** Uma ação de antes, para "últimas ações". */
export interface PowerEntry { id: string; action: PowerAction; at: number; endedAt?: number; by: { kind: 'person' | 'idle' | 'schedule' | 'wake'; name?: string }; state: 'running' | 'done' | 'failed' | 'late'; why?: Text }
/** Muda nada: diz qual máquina para segundo o provedor e tudo o que para com ela. Vale 5 min e um uso. */
export interface PowerPlan {
  id: string; action: Exclude<PowerAction, 'start'>; machine: string; expiresAt: number; via: 'system' | 'provider'
  target: { name: string; ip: string | null; region: string | null; account: string | null } | null
  busy: Busy[]; others: number; people: { id: string; name: string }[]; sites: string[]; names: string[]
  notes: Text[]; confirm?: string; blocked?: Text
}
export type PowerPlanInput = { action: Exclude<PowerAction, 'start'> }
/** when idle: "Esperar terminarem", por até 4 h. */
export interface PowerRunInput { plan: string; when: 'now' | 'idle'; confirm?: string }
/** Adiar, hoje não, manter ligada até uma hora, ou cancelar um destes. */
export type PowerHoldInput = { action: 'hold'; until: number | null; note?: string } | { action: 'today' } | { action: 'cancel'; id: string }
export interface PowerHold { id: string; until: number | null; by: { id: string; name: string } | null; at: number; note?: string }
/**
 * Produção só sai de "nunca parar" com o nome digitado. Sem o nome a resposta é 409 com { confirm, down }: o nome e o que sai do ar junto.
 * Uma regra nova só observa, a não ser que venha com observe false: a pessoa ligou a chave, e ela vale já. observe false, numa que observa: começar a parar.
 */
export type PowerRuleInput = Partial<Omit<PowerRule, 'observing'>> & { observe?: boolean; confirm?: string }

export interface WakeCall { route: 'POST start' | 'POST message' | 'POST card'; body: Record<string, unknown>; id: string }
/**
 * Um pedido guardado para quando a máquina voltar. start: também a liga, e aí a rota exige machines.power e a senha da última hora; vale 30 min.
 * ask: "Pedir para ligar", que avisa quem administra; pode vir sem call. Sem start, vale untilMs, de até 12 h. O corpo de POST card é { card }.
 * call.id é a chave de repetição: o mesmo pedido de novo devolve o que já está guardado.
 */
export interface WakeInput { start: boolean; ask?: boolean; call?: WakeCall; untilMs?: number }
/** Só de quem pediu. maybe: pode ter sido entregue, e não se manda de novo. call: o texto de volta, enquanto não foi entregue. */
export interface WakeJob { id: string; at: number; expiresAt: number; by: { id: string; name: string }; kind: 'session' | 'message' | 'card' | 'start'; title: string; state: 'waiting' | 'starting' | 'delivering' | 'done' | 'maybe' | 'failed' | 'expired' | 'cancelled'; why?: Text; session?: string; call?: WakeCall }

/**
 * GET machines/:id/last: o último retrato, com a máquina parada. Só títulos e estados, nunca mensagem.
 * projects e agents: para começar uma conversa que ela vai receber ao voltar. agents vem como no inventário, e vazio para quem não manda pedidos.
 */
export interface LastSeen { at: number; role: MachineRole; sessions: LastSession[]; units: Pick<Unit, 'id' | 'kind' | 'name' | 'brand' | 'project' | 'state' | 'urls'>[]; sites: string[]; projects: { id: string; name: string }[]; agents: Record<string, unknown>[] }
export interface LastSession { id: string; title: string; project: string | null; agent: string; state: string; updatedAt: number }

/**
 * Depois de /v1/, como RELAY_ROUTES. São da própria pessoa, sem máquina: o que ela pediu e não foi entregue numa máquina que ela não alcança mais.
 * GET responde { items: WakeJob[] }, sem dizer qual máquina era; DELETE apaga um deles, já terminado.
 */
export const POWER_ROUTES = {
  'GET wake': { can: null, account: true },
  'DELETE wake/:job': { can: null, account: true },
} satisfies Record<string, Rule>
