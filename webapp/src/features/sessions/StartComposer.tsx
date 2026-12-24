import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Field, Select } from '@/components/ui/basics'
import { Composer } from '@/features/chat/Composer'
import { AgentMenu, ModeMenu, RunMenu } from '@/features/chat/RunMenu'
import { request } from '@/lib/api'
import { initialAgent, pickChoice, resolveAgents, modesFor } from '@/lib/agents'
import { saved } from '@/lib/store'
import type { Mode, Session } from '@/lib/types'
import { pcFilter, useDevice, useFleet } from '@/live/hooks'
import { keys } from '@/live/live'

/** Escolhe projeto, agente, modelo, esforço e modo, e começa uma conversa em qualquer PC. */
export function StartComposer({ pc: wantedPc, project: wantedProject, agent: wantedAgent, text, files, autoFocus, onStarted }: {
  pc?: string; project?: string; agent?: string; text?: string; files?: File[]; autoFocus?: boolean; onStarted(pc: string, id: string): void
}) {
  const fleet = useFleet(true)
  const queries = useQueryClient()
  const [target, setTarget] = useState(() => wantedProject ? (wantedPc ?? '') + '|' + wantedProject : '')
  const [agentChoice, setAgent] = useState(wantedAgent)
  const [model, setModel] = useState<string>()
  const [effort, setEffort] = useState<string>()
  const [chosenMode, setMode] = useState<Mode>('default')

  const projects = [...fleet.projects].sort((a, b) => a.name.localeCompare(b.name))
  const preferred = [target, saved.get('otg-last-target') ?? ''].map(key => projects.find(p => p.pc + '|' + p.id === key || (key.startsWith('|') && key.slice(1) === p.id))).find(Boolean)
  const project = preferred ?? projects.find(p => p.pc === pcFilter.get()) ?? projects[0]
  const device = useDevice(project?.pc)
  const agents = resolveAgents(project && fleet.inventories.get(project.pc))
  const agent = agents.find(a => a.id === initialAgent(agents, agentChoice ?? saved.get('otg-agent') ?? 'claude'))
  const modelId = agent ? pickChoice(agent.models, model, saved.get('otg-model/' + agent.id), agent.defaultModel) : ''
  const effortId = agent ? pickChoice(agent.efforts, effort, saved.get('otg-effort/' + agent.id), agent.defaultEffort) : ''
  const mode = modesFor(agent?.id ?? '').some(m => m.id === chosenMode) ? chosenMode : 'default'
  const blocked = !project ? (fleet.loading ? 'Carregando projetos…' : 'Nenhum projeto disponível: confira se há um PC online.') : !agents.some(a => a.available) ? 'Nenhum agente instalado neste PC.' : undefined

  return (
    <div className="grid gap-3">
      <Field label="Projeto">
        <Select value={project ? project.pc + '|' + project.id : ''} disabled={!project} onChange={event => { setTarget(event.target.value); saved.set('otg-last-target', event.target.value) }}>
          {fleet.devices.map(d => {
            const own = projects.filter(p => p.pc === d.id)
            const name = fleet.inventories.get(d.id)?.machine.name ?? d.name
            return own.length ? <optgroup key={d.id} label={name}>{own.map(p => <option key={p.id} value={p.pc + '|' + p.id}>{p.name}{fleet.devices.length > 1 ? ' · ' + name : ''}</option>)}</optgroup> : null
          })}
        </Select>
      </Field>
      <Composer key={text ?? ''} draftKey={autoFocus ? 'otg-new-draft' : 'otg-quick-draft'} initialText={text} initialFiles={files} device={device} target={project ? { project: project.id } : undefined} commands={agent?.commands} autoFocus={autoFocus} minRows={3}
        placeholder="O que vamos construir agora? Descreva a tarefa, bug ou feature…" label="O que vamos construir agora?" sendLabel="Iniciar conversa" sendWith="ctrl" blocked={blocked}
        controls={agent ? <>
          <AgentMenu agents={agents} value={agent.id} onChange={id => { setAgent(id); setModel(undefined); setEffort(undefined); saved.set('otg-agent', id) }} />
          <RunMenu agent={agent} model={modelId} effort={effortId} onModel={id => { setModel(id); saved.set('otg-model/' + agent.id, id) }} onEffort={id => { setEffort(id); saved.set('otg-effort/' + agent.id, id) }} />
          <ModeMenu agent={agent.id} value={mode} onChange={setMode} />
        </> : null}
        onSend={async ({ text: prompt, attachments }) => {
          const result = await request<{ session: Session }>(device!, 'start', {
            project: project!.id, agent: agent!.id, text: prompt, model: modelId || undefined, effort: effortId || undefined,
            ...(mode === 'default' ? {} : { mode }), ...(attachments.length ? { attachments: attachments.map(a => a.id) } : {}),
          })
          saved.set('otg-last-target', project!.pc + '|' + project!.id)
          void queries.invalidateQueries({ queryKey: keys.inventory(device!.id) })
          onStarted(device!.id, result.session.id)
        }} />
    </div>
  )
}
