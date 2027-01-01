import { effortLabel, modelLabel } from '@/lib/agents'
import { compact } from '@/lib/format'
import { tr } from '@/lib/i18n'
import type { AgentInfo, AgentPick, Choice, Project, QueueItem, Session, Usage } from '@/lib/types'

/** effort vazio: o padrão do agente, ou um modelo sem ajuste de esforço. */
export interface Pick { model: string; effort: string }
export interface Run {
  /** Sem modelo: o histórico não diz qual foi, e a tela também diz isso. */
  model?: Choice; effort: string
  /** O de agora primeiro, depois os outros, na ordem do agente. */
  models: Choice[]
  /** O que vale se nada for escolhido. */
  base: { model?: Choice; effort: string }
  /** O modelo lembrado que o agente não tem mais: no lugar dele vai model. */
  gone?: string
}

/** O modelo na lista do agente, também quando o histórico traz o nome inteiro e a lista tem um nome curto. */
export const findModel = (agent: AgentInfo, id: string | null | undefined, label?: string | null) => !id ? undefined
  : agent.models.find(item => item.id === id) ?? agent.models.find(item => item.id !== 'default' && item.resolved === id) ?? agent.models.find(item => label && item.label === label)
export const effortsOf = (agent: AgentInfo, model: Choice | undefined): Choice[] =>
  model?.efforts ? model.efforts.map(id => agent.efforts.find(item => item.id === id) ?? { id, label: effortLabel(id) }) : agent.efforts
const ORDER = ['low', 'medium', 'high', 'xhigh', 'max']
/** O esforço que o modelo aceita, mais perto do que se queria e sem passar dele. */
export function fitEffort(agent: AgentInfo, model: Choice | undefined, wanted?: string | null): string {
  const list = effortsOf(agent, model).map(item => item.id)
  if (!list.length) return ''
  if (wanted && list.includes(wanted)) return wanted
  if (wanted) return list.findLast(id => ORDER.indexOf(id) < ORDER.indexOf(wanted)) ?? list[0]!
  return [model?.defaultEffort, agent.defaultEffort].find(id => id && list.includes(id)) ?? ''
}
/** "Padrão (Opus 5.6)": o padrão diz o que ele é hoje, quando o agente conta. */
export const nameOf = (model: Choice) => model.id === 'default' && model.resolved ? tr('Padrão ({{name}})', { name: modelLabel(model.resolved) }) : tr(model.label)
const usual = (agent: AgentInfo) => agent.models.find(item => item.id === 'default')
const withUsual = (agent: AgentInfo, change: (model: Choice) => Choice): AgentInfo => ({ ...agent, models: agent.models.map(item => item.id === 'default' ? change(item) : item) })
/** O agente como ele é neste projeto: se o repositório escolhe o modelo, o que a máquina disse do padrão não vale, e o nome não é dito. */
export const agentIn = (agent: AgentInfo, project: Project | undefined): AgentInfo => project?.ownDefault?.includes(agent.id) ? withUsual(agent, ({ id, label }) => ({ id, label })) : agent
/** O agente em um card, que não lê a configuração da pessoa. */
export const agentInCards = (agent: AgentInfo, project: Project | undefined): AgentInfo => agentIn(withUsual(agent, ({ cards, ...model }) => {
  if (!cards) return model
  const known = agent.models.find(item => item.id !== 'default' && item.resolved === cards)
  return { id: model.id, label: model.label, resolved: cards, ...(known?.efforts ? { efforts: known.efforts } : {}), ...(known?.contextWindow ? { contextWindow: known.contextWindow } : {}) }
}), project)

/**
 * Em uma conversa nova: a escolha de agora, a guardada ou a do agente. Um modelo guardado que saiu da lista cai no padrão, e gone diz qual era.
 * Enquanto o agente não disser a lista dele, o guardado continua valendo: não há como saber que saiu.
 */
export function newRun(agent: AgentInfo, wanted: Partial<Pick>): Run {
  const found = findModel(agent, wanted.model), lost = !found && wanted.model ? { id: wanted.model, label: modelLabel(wanted.model), unlisted: true } : undefined
  const kept = lost && agent.noModels ? lost : undefined
  const model = found ?? kept ?? agent.models.find(item => item.id === agent.defaultModel) ?? agent.models[0]
  const effort = fitEffort(agent, model, wanted.effort)
  return { model, effort, models: kept ? [kept, ...agent.models] : agent.models, base: { model, effort }, ...(lost && !kept ? { gone: lost.label } : {}) }
}

/**
 * O que está salvo em um projeto ou card, como está: é isso que o motor vai usar. Um modelo que saiu da lista, ou uma lista que ainda não chegou,
 * não vira o padrão, e esforço vazio é o do agente.
 */
export function savedRun(agent: AgentInfo, saved: AgentPick): Run {
  const id = saved.model || 'default', model = findModel(agent, id) ?? { id, label: modelLabel(id), unlisted: true }
  const effort = saved.effort ?? ''
  return { model, effort, models: agent.models.includes(model) ? agent.models : [model, ...agent.models], base: { model, effort } }
}

/**
 * Em uma conversa que já existe vale o que a última resposta usou de verdade, mesmo que tenha sido no terminal. Só enquanto uma resposta
 * está a caminho vale o que foi pedido para ela.
 */
export function sessionRun(agent: AgentInfo, session: Session, choice: Partial<Pick>, running: boolean): Run {
  const used = session.used ? findModel(agent, session.used.model, session.used.label) ?? { id: session.used.model, label: session.used.label ?? modelLabel(session.used.model), unlisted: true } : undefined
  const asked = session.model ? findModel(agent, session.model) ?? { id: session.model, label: modelLabel(session.model), unlisted: true } : undefined
  const model = (running ? asked : undefined) ?? used ?? asked ?? (session.external ? undefined : agent.models.find(item => item.id === 'default'))
  const base = { model, effort: (model === used && session.used ? session.used.effort ?? (asked?.id === used?.id ? session.effort : '') : session.effort) ?? '' }
  const now = choice.model ? { model: agent.models.find(item => item.id === choice.model) ?? base.model, effort: choice.effort ?? '' } : base
  return { ...now, base, models: [...(model ? [model] : []), ...agent.models.filter(item => item.id !== model?.id && (item.id !== 'default' || item.resolved))] }
}

/**
 * O que o envio leva. A máquina guarda o que foi pedido por último, e a tela mostra o que a última resposta usou: quando os dois diferem, vai o que
 * a tela mostra. {} quando são iguais; undefined quando não há como pedir o que é mostrado (o histórico não diz, ou o agente não tem mais o modelo).
 */
export function outgoing(agent: AgentInfo, session: Session, run: Run, chosen: boolean): { model?: string; effort?: string | null } | undefined {
  const { model, effort } = run, { used } = session
  if (!model) return
  const kept = session.model && session.model !== 'default' ? findModel(agent, session.model)?.id ?? session.model : undefined
  // Escolher o padrão em uma conversa que já usou um modelo é uma troca, mesmo quando a máquina nunca recebeu um nome.
  const same = kept ? kept === model.id : chosen ? model.id === 'default' && !used : model.id === 'default' || Boolean(used && usual(agent)?.resolved === used.model)
  if (same && (session.effort ?? '') === effort) return {}
  // O nome inteiro, e não um curto como "opus", que amanhã é outra versão. O Antigravity só aceita os nomes da lista dele.
  const exact = !chosen && used && findModel(agent, used.model, used.label)?.id === model.id && agent.id !== 'antigravity' ? used.model : model.id
  if (agent.id === 'antigravity' && !agent.models.includes(model)) return
  return { model: exact, effort: effort || null }
}
/** A última da fila diz o que a próxima mensagem vai seguir; sem fila, o que a máquina tem guardado. */
export const afterQueue = (session: Session, queue: QueueItem[], running: boolean): Session => { const last = running ? queue.findLast(item => item.run)?.run : undefined; return last ? { ...session, ...last } : session }
/** O modelo e o esforço de uma mensagem da fila, só quando não são os da resposta em andamento. */
export function queuedRun(agent: AgentInfo, session: Session, item: QueueItem): string | undefined {
  if (!item.run || (item.run.model === (session.model ?? null) && item.run.effort === (session.effort ?? null))) return
  const { model, effort } = savedRun(agent, { agent: agent.id, ...item.run })
  return [nameOf(model!), effort && effortLabel(effort)].filter(Boolean).join(' · ')
}

/** A última resposta veio de outro modelo que não o pedido: o agente trocou sozinho, ou não aceitou. */
export function strayed(agent: AgentInfo, session: Session): { asked: string; used: string } | undefined {
  const { used, model } = session
  // Um nome curto muda de versão com o tempo; a conversa de antes não foi desobedecida.
  if (!used || !model || used.model.includes(model) || Number(session.finished ?? 0) + 60_000 < used.at) return
  const asked = findModel(agent, model), found = findModel(agent, used.model, used.label)
  return !asked || (asked.id === 'default' && !asked.resolved) || asked.resolved === used.model || asked.id === found?.id || asked.label === used.label ? undefined : { asked: nameOf(asked), used: used.label ?? modelLabel(used.model) }
}

export interface Notice { text: string; warn?: boolean }
/** O que a troca muda, e só o que é verdade para este agente. */
export function changeNotices(agent: AgentInfo, run: Run, { running, usage, wanted }: { running: boolean; usage?: Usage; /** O esforço de antes de o modelo ser trocado. */ wanted?: string }): Notice[] {
  const { model, base } = run, other = model?.id !== base.model?.id
  if (!model || (!other && run.effort === base.effort)) return []
  if (agent.switching === 'none') return [{ text: tr('{{agent}} não troca o modelo de uma conversa em andamento. Comece uma nova com {{model}}.', { agent: agent.name, model: nameOf(model) }), warn: true }]
  const context = usage?.contextTokens, before = wanted ?? base.effort
  return [
    { text: running ? tr('Vale na próxima mensagem. A resposta em andamento segue como está.') : tr('Vale a partir da próxima mensagem.') },
    ...(context && model.contextWindow && context > model.contextWindow ? [{ warn: true, text: tr('A conversa tem {{context}} de contexto, e {{model}} aceita {{window}}. Ela não cabe inteira.', { context: compact(context), model: nameOf(model), window: compact(model.contextWindow) }) }] : []),
    // O cache do Claude é de cada modelo, e mudar o esforço invalida a parte das mensagens. Dos outros não há confirmação, então nada é dito.
    ...(agent.id === 'claude' && context ? [{ text: other ? tr('O contexto de {{context}} será lido de novo sem cache: a primeira resposta gasta mais.', { context: compact(context) }) : tr('Parte do contexto pode ser lida de novo sem cache.') }] : []),
    ...(before && before !== run.effort && other && !effortsOf(agent, model).some(item => item.id === before)
      ? [{ text: run.effort ? tr('{{model}} não aceita o esforço {{from}}: ficou em {{to}}.', { model: nameOf(model), from: effortLabel(before), to: effortLabel(run.effort) }) : tr('{{model}} não tem ajuste de esforço.', { model: nameOf(model) }) }] : []),
  ]
}
