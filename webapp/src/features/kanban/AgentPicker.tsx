import { Field, Select } from '@/components/ui/basics'
import { agentInCards, savedRun } from '@/features/chat/model'
import { RunMenu } from '@/features/chat/RunMenu'
import { cardAgents, resolveAgents } from '@/lib/agents'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import type { AgentPick } from '@/lib/types'
import { useInventory } from '@/live/hooks'

/** null volta a usar o padrão do projeto. */
export const pickBody = (pick?: AgentPick) => pick ? { agent: pick.agent, model: pick.model || null, effort: ['low', 'medium', 'high', 'xhigh', 'max'].includes(pick.effort ?? '') ? pick.effort : null } : null

/**
 * Agente, modelo e esforço de um papel (programador ou revisor). Vazio usa o padrão do projeto.
 * Quem não pode fazer o papel nesta máquina (Codex sem isolamento, agente sem login) aparece desligado, com o motivo embaixo.
 */
export function AgentPicker({ label, role, value, onChange, host, repo, fallback }: { label: string; role: 'coder' | 'reviewer'; value?: AgentPick; onChange(value: AgentPick | undefined): void; host?: string; /** Do projeto, para saber se é ele que escolhe o modelo. */ repo?: string; fallback: string }) {
  const t = useT()
  const { data } = useInventory(host)
  const choices = cardAgents(resolveAgents(data), role)
  const known = choices.find(c => c.agent.id === value?.agent)?.agent
  const agent = known && agentInCards(known, repo ? data?.projects.find(p => p.repos?.includes(repo)) : undefined)
  // O que está salvo é o que o motor usa: aparece como está, mesmo fora da lista ou sem esforço.
  const run = agent && savedRun(agent, value!)
  const off = choices.filter(c => !c.enabled)
  return (
    <fieldset className="grid min-w-0 gap-2 sm:grid-cols-3"><legend className="mb-1 text-sm font-medium">{label}</legend>
      <Field label={t('Agente')}><Select value={value?.agent ?? ''} onChange={event => {
        const next = choices.find(c => c.agent.id === event.target.value)?.agent
        onChange(next ? { agent: next.id, model: next.defaultModel, effort: next.defaultEffort } : undefined)
      }}><option value="">{fallback}</option>{choices.map(c => <option key={c.agent.id} value={c.agent.id} disabled={!c.enabled}>{c.enabled ? c.agent.name : t('{{name}} (indisponível)', { name: c.agent.name })}</option>)}</Select></Field>
      <div className="grid min-w-0 content-start gap-1 text-sm text-muted sm:col-span-2"><span className="font-medium">{t('Modelo e esforço')}</span>
        {agent && run ? <div className="field flex min-w-0 items-center px-0"><RunMenu agent={agent} run={run} free onChange={pick => onChange({ ...value!, model: pick.model, effort: pick.effort || null })} /></div> : <span className="field flex items-center">{t('Padrão')}</span>}
        {run?.model?.unlisted && !agent?.noModels ? <span className="text-xs">{t('{{model}} não está na lista do agente. Vale o que está salvo.', { model: run.model.label })}</span> : null}</div>
      {off.length ? <ul aria-label={t('{{role}}: indisponíveis', { role: label })} className="grid gap-0.5 text-xs text-muted sm:col-span-3">{off.map(c => (
        <li key={c.agent.id} className={c.agent.id === value?.agent ? 'text-danger' : undefined}><strong className="font-medium">{c.agent.name}</strong> {c.agent.id === value?.agent ? t('está escolhido, mas não pode ser usado') : t('indisponível')}: {heard(c.reason ?? '')}</li>
      ))}</ul> : null}
    </fieldset>
  )
}
