/**
 * Uso dos modelos: o que o host conta e o que o console mostra. Só tipos e contas pequenas; não importa nada além do contrato.
 * Vai em `GET sessions/usage` (que cabe em 'GET sessions/:id': nenhuma conversa tem esse id) e em `GET sessions/:id?usage=1`.
 * O que o agente não informa fica ausente ou null, com o motivo. Nunca é zero.
 */
import type { Text } from './contract.ts'

/** input é só o que não veio do cache. O que o modelo leu é input + cacheRead + cacheWrite. */
export interface Tokens { input: number; cacheRead: number; cacheWrite: number; output: number; calls: number }
export const NO_TOKENS: Tokens = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, calls: 0 }
export const addTokens = (a: Tokens, b: Tokens): Tokens => ({ input: a.input + b.input, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, output: a.output + b.output, calls: a.calls + b.calls })
export const allTokens = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output

export type Period = 'today' | 'week' | 'month'
export const PERIODS: readonly Period[] = ['today', 'week', 'month']
/** Uma linha por agente, modelo e projeto: a tela soma como precisar. model null: o histórico não diz qual foi. */
export interface UsageRow { agent: string; model: string | null; label: string | null; project: string; today: Tokens; week: Tokens; month: Tokens }

/** Uma janela do plano. used vai de 0 a 100; null quando o agente só diz que ela existe. */
export interface PlanLimit { id: string; window: '5h' | 'week' | 'other'; /** Quando o limite é só de alguns modelos: "Fable", "Gemini Models". */ scope?: string; used: number | null; resetsAt?: number }
export interface AgentUsage {
  agent: string
  /** Por que não há contagem deste agente nesta máquina. Sem isto, as linhas dele são o que o histórico tem. */
  missing?: Text
  /** null: não informado, com o motivo em limitsWhy. */
  limits: PlanLimit[] | null; limitsWhy?: Text; limitsAt?: number
}
export interface UsageReport {
  at: number
  /** Ainda há histórico para ler: os totais vão crescer. */
  reading: { done: number; total: number } | null
  /** false: a pessoa vê só o uso dos projetos dela, e não os limites da conta. */
  whole: boolean
  agents: AgentUsage[]; rows: UsageRow[]
  /** Nome de cada projeto que aparece em rows. */
  projects: { id: string; name: string }[]
}

/** O que foi usado de verdade na última resposta da conversa, lido do histórico. */
export interface UsedModel { model: string; label: string | null; effort: string | null; at: number }
/** O uso de uma conversa. inputTokens é tudo o que o modelo leu, com o cache dentro; os dois do cache são partes dele. */
export interface SessionUsage {
  contextTokens?: number; contextWindow?: number; inputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number; outputTokens?: number
  /** Última vez que o contexto foi compactado por aqui. */
  compactedAt?: number
  /** null ou ausente: o agente não informa. */
  costUsd?: number | null
}
export interface UsageTurn { at: number; models: { model: string | null; label: string | null; effort: string | null }[]; tokens: Tokens; helpers: Tokens }
export interface SessionUsageDetail {
  usage: SessionUsage; used: UsedModel | null
  /** Os mais novos primeiro, no máximo 50. */
  turns: UsageTurn[]; turnsTotal: number
  models: { model: string | null; label: string | null; tokens: Tokens }[]
  why?: Text
}

/** Do que o contexto da conversa é feito. "system": instruções e ferramentas do agente. */
export interface ContextPart { id: 'messages' | 'system' | 'mcp' | 'memory' | 'skills'; tokens: number; /** Os maiores. Em "messages" o nome é user, assistant, calls ou results. */ items?: { name: string; tokens: number }[] }
export interface SessionContext {
  /** O agente conta do que o contexto é feito. */
  known: boolean; why?: Text
  total: number; window: number; parts: ContextPart[]
  /** Tokens de ferramentas que só entram quando a IA precisa delas. */
  later?: number
  /** Quando compacta sozinho, em tokens; null: o agente não diz. */
  auto: number | 'off' | null
  compactedAt?: number
  /** O que a pessoa escolheu nesta conversa; null: o padrão do agente. */
  chosen: number | 'off' | null
  /** keep: aceita dizer o que guardar. at: menor e maior ponto. off: aceita nunca compactar sozinho. */
  can: { now: boolean; keep: boolean; at?: { min: number; max: number }; off: boolean; why?: Text }
}
