import { ChevronDown, Gauge, Hand, ListChecks, PencilLine, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu'
import { agentChoice, modes, modesFor } from '@/lib/agents'
import type { AgentInfo, Mode } from '@/lib/types'

const pill = 'max-w-full border-transparent bg-transparent text-muted hover:text-ink pointer-coarse:px-2.5'
const Chevron = () => <ChevronDown className="size-3.5! opacity-70" aria-hidden />

export function AgentMenu({ agents, value, onChange }: { agents: AgentInfo[]; value: string; onChange(id: string): void }) {
  return (
    <Menu align="start" label="Agente" trigger={<Button size="sm" className={pill} aria-label={'Agente: ' + (agents.find(a => a.id === value)?.name ?? value)}>{agents.find(a => a.id === value)?.name}<Chevron /></Button>}>
      {agents.map(agentChoice).map(({ agent: a, enabled, reason }) => <MenuItem key={a.id} checked={a.id === value} disabled={!enabled} hint={enabled ? (a.version ? 'v' + a.version.replace(/^v/i, '') : undefined) : reason} onSelect={() => onChange(a.id)}>{a.name}</MenuItem>)}
    </Menu>
  )
}

export function RunMenu({ agent, model, effort, onModel, onEffort, note }: { agent: AgentInfo; model: string; effort: string; onModel(id: string): void; onEffort(id: string): void; note?: string }) {
  const modelName = agent.models.find(m => m.id === model)?.label ?? 'Modelo'
  const effortName = agent.efforts.find(e => e.id === effort)?.label
  return (
    <Menu align="start" label="Modelo e esforço" trigger={<Button size="sm" className={pill} aria-label={'Modelo: ' + modelName + (effortName ? ', esforço ' + effortName : '')}><Gauge aria-hidden /><span className="truncate">{modelName.replace(' (mais recente)', '')}{effortName ? ' · ' + effortName : ''}</span><Chevron /></Button>}>
      {agent.models.length ? <><MenuLabel>Modelo</MenuLabel>{agent.models.map(m => <MenuItem key={m.id} checked={m.id === model} onSelect={() => onModel(m.id)}>{m.label}</MenuItem>)}</> : null}
      {agent.efforts.length ? <><MenuSeparator /><MenuLabel>Esforço</MenuLabel>{agent.efforts.map(e => <MenuItem key={e.id} checked={e.id === effort} onSelect={() => onEffort(e.id)}>{e.label}</MenuItem>)}</> : null}
      {note ? <MenuLabel>{note}</MenuLabel> : null}
    </Menu>
  )
}

const modeIcon = { default: Hand, acceptEdits: PencilLine, plan: ListChecks, auto: Zap }
/** Só os modos que o agente aceita neste PC (capabilities.modes). */
export function ModeMenu({ agent, value, onChange }: { agent: AgentInfo; value: Mode; onChange(mode: Mode): void }) {
  const current = modes.find(m => m.id === value) ?? modes[0]
  const Icon = modeIcon[current.id]
  return (
    <Menu align="start" label="Modo de permissão" trigger={<Button size="sm" className={pill} aria-label={'Modo: ' + current.label}><Icon aria-hidden /><span className="truncate">{current.label}</span><Chevron /></Button>}>
      {modesFor(agent).map(m => <MenuItem key={m.id} checked={m.id === value} hint={m.hint} onSelect={() => onChange(m.id)}>{m.label}</MenuItem>)}
    </Menu>
  )
}
