import { Field, Select } from '@/components/ui/basics'
import { cardAgents, pickChoice, resolveAgents } from '@/lib/agents'
import type { AgentPick } from '@/lib/types'
import { useInventory } from '@/live/hooks'

/** null volta a usar o padrão do projeto. */
export const pickBody = (pick?: AgentPick) => pick ? { agent: pick.agent, model: pick.model || null, effort: ['low', 'medium', 'high', 'xhigh', 'max'].includes(pick.effort ?? '') ? pick.effort : null } : null

/**
 * Agente, modelo e esforço de um papel (programador ou revisor). Vazio usa o padrão do projeto.
 * Quem não pode fazer o papel neste PC (Codex sem isolamento, agente sem login) aparece desligado, com o motivo embaixo.
 */
export function AgentPicker({ label, role, value, onChange, host, fallback }: { label: string; role: 'coder' | 'reviewer'; value?: AgentPick; onChange(value: AgentPick | undefined): void; host?: string; fallback: string }) {
  const { data } = useInventory(host)
  const choices = cardAgents(resolveAgents(data), role)
  const agent = choices.find(c => c.agent.id === value?.agent)?.agent
  const off = choices.filter(c => !c.enabled)
  return (
    <fieldset className="grid min-w-0 gap-2 sm:grid-cols-3"><legend className="mb-1 text-sm font-medium">{label}</legend>
      <Field label="Agente"><Select value={value?.agent ?? ''} onChange={event => {
        const next = choices.find(c => c.agent.id === event.target.value)?.agent
        onChange(next ? { agent: next.id, model: next.defaultModel, effort: next.defaultEffort } : undefined)
      }}><option value="">{fallback}</option>{choices.map(c => <option key={c.agent.id} value={c.agent.id} disabled={!c.enabled}>{c.agent.name + (c.enabled ? '' : ' (indisponível)')}</option>)}</Select></Field>
      <Field label="Modelo"><Select disabled={!agent} value={agent ? pickChoice(agent.models, value?.model, agent.defaultModel) : ''} onChange={event => onChange({ ...value!, model: event.target.value })}>{agent ? agent.models.map(m => <option key={m.id} value={m.id}>{m.label}</option>) : <option value="">Padrão</option>}</Select></Field>
      <Field label="Esforço"><Select disabled={!agent} value={agent ? pickChoice(agent.efforts, value?.effort, agent.defaultEffort) : ''} onChange={event => onChange({ ...value!, effort: event.target.value })}>{agent ? agent.efforts.map(e => <option key={e.id} value={e.id}>{e.label}</option>) : <option value="">Padrão</option>}</Select></Field>
      {off.length ? <ul aria-label={'Indisponíveis em ' + label.toLowerCase()} className="grid gap-0.5 text-xs text-muted sm:col-span-3">{off.map(c => (
        <li key={c.agent.id} className={c.agent.id === value?.agent ? 'text-danger' : undefined}><strong className="font-medium">{c.agent.name}</strong>{c.agent.id === value?.agent ? ' está escolhido, mas não pode ser usado' : ' indisponível'}: {c.reason}</li>
      ))}</ul> : null}
    </fieldset>
  )
}
