import { Field, Select } from '@/components/ui/basics'
import { kanbanAgents, pickChoice, resolveAgents } from '@/lib/agents'
import type { AgentPick } from '@/lib/types'
import { useInventory } from '@/live/hooks'

/** null volta a usar o padrão do projeto. */
export const pickBody = (pick?: AgentPick) => pick ? { agent: pick.agent, model: pick.model || null, effort: ['low', 'medium', 'high', 'xhigh', 'max'].includes(pick.effort ?? '') ? pick.effort : null } : null

/** Agente, modelo e esforço de um papel (programador ou revisor). Vazio usa o padrão do projeto. */
export function AgentPicker({ label, value, onChange, host, fallback }: { label: string; value?: AgentPick; onChange(value: AgentPick | undefined): void; host?: string; fallback: string }) {
  const { data } = useInventory(host)
  const agents = resolveAgents(data).filter(a => kanbanAgents.includes(a.id))
  const agent = agents.find(a => a.id === value?.agent)
  return (
    <fieldset className="grid min-w-0 gap-2 sm:grid-cols-3"><legend className="mb-1 text-sm font-medium">{label}</legend>
      <Field label="Agente"><Select value={value?.agent ?? ''} onChange={event => {
        const next = agents.find(a => a.id === event.target.value)
        onChange(next ? { agent: next.id, model: next.defaultModel, effort: next.defaultEffort } : undefined)
      }}><option value="">{fallback}</option>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
      <Field label="Modelo"><Select disabled={!agent} value={agent ? pickChoice(agent.models, value?.model, agent.defaultModel) : ''} onChange={event => onChange({ ...value!, model: event.target.value })}>{agent ? agent.models.map(m => <option key={m.id} value={m.id}>{m.label}</option>) : <option value="">Padrão</option>}</Select></Field>
      <Field label="Esforço"><Select disabled={!agent} value={agent ? pickChoice(agent.efforts, value?.effort, agent.defaultEffort) : ''} onChange={event => onChange({ ...value!, effort: event.target.value })}>{agent ? agent.efforts.map(e => <option key={e.id} value={e.id}>{e.label}</option>) : <option value="">Padrão</option>}</Select></Field>
    </fieldset>
  )
}
