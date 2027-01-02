import { agentInCards, savedRun } from '@/features/chat/model'
import { RunPicker } from '@/features/chat/RunPicker'
import { cardAgents, resolveAgents } from '@/lib/agents'
import { useT } from '@/lib/i18n'
import type { AgentPick } from '@/lib/types'
import { useInventory } from '@/live/hooks'

/** null volta a usar o padrão do projeto. */
export const pickBody = (pick?: AgentPick) => pick ? { agent: pick.agent, model: pick.model || null, effort: ['low', 'medium', 'high', 'xhigh', 'max'].includes(pick.effort ?? '') ? pick.effort : null } : null

/**
 * Agente, modelo e esforço de um papel (programador ou revisor). inherits: vazio usa o padrão do projeto.
 * Quem não pode fazer o papel nesta máquina (Codex sem isolamento, agente sem login) aparece desligado, com o motivo na aba dele.
 */
export function AgentPicker({ label, role, value, onChange, host, repo, inherits, empty }: { label: string; role: 'coder' | 'reviewer'; value?: AgentPick; onChange(value: AgentPick | undefined): void; host?: string; /** Do projeto, para saber se é ele que escolhe o modelo. */ repo?: string; inherits?: boolean; /** O que vale sem escolha, quando não é o padrão do projeto. */ empty?: { text: string; hint: string } }) {
  const t = useT()
  const { data, isPending, error } = useInventory(host)
  const choices = cardAgents(resolveAgents(data), role), chosen = choices.find(item => item.agent.id === value?.agent)
  const agent = chosen && agentInCards(chosen.agent, repo ? data?.projects.find(p => p.repos?.includes(repo)) : undefined)
  // O que está salvo é o que o motor usa: aparece como está, mesmo fora da lista ou sem esforço.
  const run = agent && savedRun(agent, value!)
  return (
    <fieldset className="grid min-w-0 content-start gap-1"><legend className="mb-1 text-sm font-medium">{label}</legend>
      <RunPicker field free pc={host} loading={Boolean(host) && isPending && !error} agents={choices} agent={agent} run={run} onRun={pick => onChange({ ...value!, model: pick.model, effort: pick.effort || null })}
        onAgent={id => { const next = choices.find(item => item.agent.id === id)!.agent; onChange({ agent: next.id, model: next.defaultModel, effort: next.defaultEffort }) }}
        none={{ onPick: () => onChange(undefined), ...(empty ? { ...empty, tab: t('Padrão') } : inherits ? { text: t('Padrão do projeto'), tab: t('Padrão'), hint: t('Vale o que está nos ajustes do projeto. Escolha um agente para trocar só neste card.') } : { text: t('Escolher'), tab: t('Nenhum'), hint: t('Escolha um agente para este papel.') }) }} />
      {run?.model?.unlisted && !agent?.noModels ? <span className="text-xs text-muted">{t('{{model}} não está na lista do agente. Vale o que está salvo.', { model: run.model.label })}</span> : null}
      {chosen && !chosen.enabled ? <p className="text-xs text-danger">{t('{{name}} está escolhido, mas não pode ser usado: {{reason}}', { name: chosen.agent.name, reason: chosen.reason ?? '' })}</p> : null}
    </fieldset>
  )
}
