import { addTokens, allTokens, NO_TOKENS, type AgentUsage, type Period, type PlanLimit, type Tokens, type UsageReport } from '../../../../shared/usage'
import { agentNames, modelLabel } from '@/lib/agents'
import { msg, tr } from '@/lib/i18n'

/** O que uma máquina respondeu. */
export interface MachineReport { pc: string; name: string; report: UsageReport }
export type GroupBy = 'model' | 'machine' | 'project'
export interface Total { key: string; name: string; agent?: string; tokens: Tokens }

/** Soma as linhas de todas as máquinas, do maior para o menor. O mesmo projeto em duas máquinas é um só. */
export function totals(reports: MachineReport[], period: Period, by: GroupBy, project?: string): Total[] {
  const found = new Map<string, Total>()
  for (const { pc, name, report } of reports) {
    const names = new Map(report.projects.map(item => [item.id, item.name]))
    for (const row of report.rows) {
      if (project !== undefined && row.project !== project) continue
      if (!row[period].calls) continue
      const place = names.get(row.project) ?? row.project
      const label = row.label ?? (row.model ? modelLabel(row.model) : tr('Modelo não informado'))
      const [key, title] = by === 'machine' ? [pc, name] : by === 'project' ? [place, place] : [row.agent + '/' + label, label]
      const item = found.get(key) ?? { key, name: title, ...(by === 'model' ? { agent: row.agent } : {}), tokens: NO_TOKENS }
      found.set(key, { ...item, tokens: addTokens(item.tokens, row[period]) })
    }
  }
  return [...found.values()].sort((a, b) => allTokens(b.tokens) - allTokens(a.tokens))
}
export const sum = (list: { tokens: Tokens }[]) => list.reduce((all, item) => addTokens(all, item.tokens), NO_TOKENS)

export interface AgentLimits { agent: string; name: string; limits: PlanLimit[]; /** De quais máquinas, quando elas usam contas diferentes. */ where?: string; why?: AgentUsage['limitsWhy']; at?: number }
const SAME = 5 * 60_000
/**
 * Os limites são da conta, e não da máquina: a mesma conta em duas máquinas aparece uma vez, com a leitura mais nova. Contas são
 * reconhecidas como a mesma quando as janelas delas renovam na mesma hora.
 */
export function limitsOf(reports: MachineReport[]): AgentLimits[] {
  const groups = new Map<string, { entry: AgentUsage; names: string[] }[]>()
  for (const { name, report } of reports) for (const entry of report.agents) {
    const list = groups.get(entry.agent) ?? groups.set(entry.agent, []).get(entry.agent)!
    const same = entry.limits && list.find(item => item.entry.limits?.some(a => a.resetsAt && entry.limits!.some(b => b.id === a.id && b.resetsAt && Math.abs(b.resetsAt - a.resetsAt!) < SAME)))
    if (!same) list.push({ entry, names: [name] })
    else { same.names.push(name); if ((entry.limitsAt ?? 0) > (same.entry.limitsAt ?? 0)) same.entry = entry }
  }
  return [...groups].flatMap(([agent, list]) => {
    const told = list.filter(item => item.entry.limits?.length)
    // Uma máquina sem o agente não esconde o que a outra disse.
    return (told.length ? told : list.slice(0, 1)).map(({ entry, names }): AgentLimits => ({
      agent, name: agentNames[agent] ?? agent, limits: entry.limits ?? [], ...(told.length > 1 ? { where: names.join(', ') } : {}), ...(entry.limitsWhy ? { why: entry.limitsWhy } : {}), ...(entry.limitsAt ? { at: entry.limitsAt } : {}),
    }))
  })
}
/** As contas de cada agente juntas, na ordem em que vieram. */
export const byAgent = (list: AgentLimits[]): AgentLimits[][] => [...new Set(list.map(item => item.agent))].map(agent => list.filter(item => item.agent === agent))
const NO_LIMITS = msg('O Codex não informou os limites desta conta.')
/** O Codex só ocupa lugar com a conta conectada: ou ele disse os limites, ou respondeu que esta conta não os tem. */
export const connected = (list: AgentLimits[]): AgentLimits[] => list.filter(item => item.agent !== 'codex' || item.limits.length > 0 || item.why?.text === NO_LIMITS)
/** O mais apertado de cada janela: é o que para o trabalho primeiro. */
export function tightest(limits: PlanLimit[]): PlanLimit[] {
  return (['5h', 'week', 'other'] as const).flatMap(window => { const list = limits.filter(item => item.window === window); return list.length ? [list.reduce((a, b) => (b.used ?? -1) > (a.used ?? -1) ? b : a)] : [] })
}
/**
 * As cotas separadas de um mesmo plano, cada uma com as janelas dela: no Antigravity, "Gemini Models" e "Claude and GPT models" acabam
 * em horas diferentes, e a mais apertada sozinha esconderia a outra. null quando o plano tem uma cota só, mesmo com janelas por modelo.
 */
export function quotas(limits: PlanLimit[]): { scope: string; limits: PlanLimit[] }[] | null {
  if (!limits.length || limits.some(item => !item.scope)) return null
  const found = new Map<string, PlanLimit[]>()
  for (const item of limits) found.set(item.scope!, [...found.get(item.scope!) ?? [], item])
  return found.size > 1 ? [...found].map(([scope, list]) => ({ scope, limits: tightest(list) })) : null
}
/** Uma janela que já renovou desde a leitura não vale mais. */
export const stale = (limit: PlanLimit, now = Date.now()) => limit.resetsAt !== undefined && limit.resetsAt < now
/** O limite mais apertado de um agente entre todas as contas dele, um por cota quando ele tem cotas separadas. */
export function brief(accounts: AgentLimits[]): { scope: string; most?: PlanLimit }[] {
  const scopes = new Map<string, PlanLimit[]>()
  for (const { limits } of accounts) for (const group of quotas(limits) ?? [{ scope: '', limits }]) scopes.set(group.scope, [...scopes.get(group.scope) ?? [], ...group.limits])
  if (scopes.size > 1) scopes.delete('')
  return [...scopes].map(([scope, limits]) => ({ scope, most: limits.filter(limit => limit.used !== null && !stale(limit)).sort((a, b) => b.used! - a.used!)[0] }))
}
