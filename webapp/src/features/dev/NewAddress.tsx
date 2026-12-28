import { Play, Plus } from 'lucide-react'
import { useState } from 'react'
import { Copy } from '@/components/Copy'
import { Origin } from '@/components/Origin'
import { Field, Hint, Input, Select, Tabs } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { offText } from '@/features/cloud/moment'
import { useBoard } from '@/features/kanban/api'
import { opsLock } from '@/features/machines/UnitRow'
import type { ProjectView } from '@/features/projects/ProjectRow'
import { useMachineProjects } from '@/features/projects/useProjects'
import { openDialog } from '@/features/shell/feedback'
import { machinePath } from '@/features/shell/nav'
import { said } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { useFleet } from '@/live/hooks'
import { useMachine, useMachines } from '@/live/machines'
import { bare, fullName, isOn, labelOf, onBoard, serversOf, useDev, useNames, written, zoneOf, type NamesPlanInput } from './data'
import { OpenAddress } from './OpenAddress'
import { usePlan } from './PlanDialog'
import { SettingsDialog } from './ServerDialogs'
import { ServerState, useSwitch } from './ServerRow'

type Kind = 'dev' | 'live'
type Made = { input: NamesPlanInput; pc: string }

/** "Criar endereço": o de dev, que já existe e só abre com o servidor ligado, ou o de produção, que é um registro novo no DNS. */
export function useNewAddress() {
  const plan = usePlan()
  return async (pc: string, project?: string, kind: Kind = 'dev') => {
    const made = await openDialog<Made | null>(null, (finish, cancel) => <NewAddress pc={pc} initial={project} kind={kind} finish={finish} cancel={cancel} />)
    if (made) await plan(made.input, { verb: tr('Criar endereço'), done: tr('Endereço criado. Pode levar alguns minutos para abrir em todo lugar.'), pc: made.pc })
  }
}

function NewAddress({ pc, initial, kind: first, finish, cancel }: { pc: string; initial?: string; kind: Kind; finish(made: Made): void; cancel(): void }) {
  const t = useT()
  const [kind, setKind] = useState<Kind>(first)
  const { projects } = useMachineProjects(pc, useFleet(true))
  const [id, setId] = useState(initial ?? projects[0]?.id ?? '')
  const project = projects.find(item => item.id === id)
  return (
    <Dialog wide title={t('Criar endereço')} onClose={cancel}>
      <div className="grid gap-4 text-sm">
        {initial ? null : <Field label={t('Projeto')}><Select value={id} onChange={event => setId(event.target.value)}>{projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>}
        <Tabs<Kind> label={t('Para quê')} value={kind} onChange={setKind} items={[{ id: 'dev', label: t('Dev') }, { id: 'live', label: t('Produção') }]} />
        {!project ? <Hint>{t('Nenhum projeto nesta máquina.')}</Hint> : kind === 'dev' ? <Dev key={id} pc={pc} project={project} finish={finish} /> : <Live key={id} project={project} finish={finish} />}
      </div>
    </Dialog>
  )
}

function Dev({ pc, project, finish }: { pc: string; project: ProjectView; finish(made: Made): void }) {
  const t = useT()
  const machine = useMachine(pc)
  const { data } = useDev(pc)
  const names = useNames().data
  const { busy, run } = useSwitch(pc)
  const servers = serversOf(data?.items, project.id).filter(server => !server.card), found = data?.found?.find(item => item.project === project.id)
  const lock = opsLock(machine), runs = machine.can.includes('runtime.run'), manage = machine.can.includes('projects.manage')
  // Sem um registro para todos, cada nome precisa do seu.
  const place = names?.places.find(item => item.machine === pc && item.dev && item.wildcard === false)
  const zone = zoneOf(place?.dev, names?.zones ?? [])
  const lacks = (url: string | undefined) => { const host = url && bare(url); return zone && host && !names!.records.some(item => fullName(item) === host) ? host.slice(0, -zone.length - 1) : undefined }
  const more = () => void openDialog(null, (_finish, cancel) => <SettingsDialog pc={pc} project={project.id} command={servers.length ? undefined : found?.command} onClose={cancel} />)
  return (
    <>
      <div className="grid gap-1"><span className="text-[0.8rem] text-muted">{t('Abre o que roda em')}</span><Origin pc={pc} /></div>
      <p className="text-muted">{t('Cada servidor de dev tem um endereço fixo, com https. Ele só abre para quem entra no OTG, e enquanto o servidor estiver ligado.')}</p>
      {machine.state !== 'online' ? <Hint>{offText(machine)}</Hint> : !data?.zone ? <NoZone pc={pc} /> : data.zone.ready ? null : <p className="rounded-lg bg-warn-soft px-3 py-2">{data.zone.reason ? said(data.zone.reason) : t('Os endereços desta máquina ainda não respondem.')}</p>}
      {servers.length ? <ul className="divide-y border-y">{servers.map(server => {
        const missing = lacks(server.url)
        return (
          <li key={server.id} className="grid gap-1.5 py-2.5"><span className="flex flex-wrap items-center gap-x-3 gap-y-1"><strong className="font-medium">{server.name}</strong><ServerState server={server} /></span>
            {server.url ? <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><Copy value={server.url} className="flex-1 basis-40 font-mono text-[0.8rem]"><span className="min-w-0 [overflow-wrap:anywhere]">{bare(server.url)}</span></Copy>
              {missing && zone ? <Button size="sm" variant="tonal" icon={Plus} onClick={() => finish({ pc, input: { action: 'create', name: missing, zone, machine: pc } })}>{t('Criar no DNS')}</Button> : isOn(server) ? <OpenAddress pc={pc} server={server} /> : null}</span> : null}
          </li>
        )
      })}</ul> : found ? <div className="grid gap-2 rounded-xl border p-3"><span className="text-muted">{t('Comando achado no projeto')}</span><code className="font-mono text-[0.8rem] [overflow-wrap:anywhere]">{written(found.command)}</code></div> : <Hint>{t('Este projeto ainda não tem servidor de dev, e o OTG não achou o comando.')}</Hint>}
      <div className="flex flex-wrap justify-end gap-2">
        {manage && machine.state === 'online' ? <Button icon={!servers.length && found ? undefined : Plus} disabled={Boolean(lock)} title={lock} onClick={more}>{servers.length ? t('Outro servidor') : found ? t('Mudar o comando') : t('Informar o comando')}</Button> : null}
        {!servers.length && found && runs ? <Button variant="primary" icon={Play} busy={Boolean(busy)} disabled={Boolean(lock)} title={lock} onClick={() => void run('up', { action: 'up', project: project.id, name: found.name })}>{t('Ligar')}</Button> : null}
      </div>
    </>
  )
}

/** A máquina ainda não responde por nenhum endereço de dev. Quem administra prepara na aba Rede. */
export function NoZone({ pc }: { pc: string }) {
  const t = useT()
  const names = useNames()
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
      <p className="min-w-0 flex-1 basis-52">{names.data ? t('Esta máquina ainda não tem endereços de dev. Prepare uma vez, e todo servidor ganha o seu.') : t('Esta máquina ainda não tem endereços de dev. Um administrador prepara na aba Rede dela.')}</p>
      {names.data ? <LinkButton size="sm" href={'#' + machinePath(pc, 'rede')}>{t('Preparar')}</LinkButton> : null}
    </div>
  )
}

function Live({ project, finish }: { project: ProjectView; finish(made: Made): void }) {
  const t = useT()
  const names = useNames()
  const board = useBoard().data
  const { machines } = useMachines()
  const places = machines.filter(machine => machine.role !== 'phone')
  // Onde ele já está no ar vem primeiro; depois, uma máquina de deploy; a de desenvolvimento só se for a única.
  const [machine, setMachine] = useState(() => (places.find(item => item.role === 'deploy' && project.links?.some(link => link.machine === item.id)) ?? places.find(item => item.role === 'deploy') ?? places.find(item => item.id === project.machine))?.id ?? project.machine)
  const [name, setName] = useState(() => labelOf(project.name)), [zone, setZone] = useState('')
  const zones = names.data?.zones ?? [], domain = zone || zones.find(item => item.ready)?.name || ''
  const full = fullName({ name: name || '@', zone: domain }), chosen = places.find(item => item.id === machine)
  if (names.error || !names.data) return <Hint>{names.error ? t('O caderno de nomes não respondeu. Tente de novo em um minuto.') : names.isLoading ? t('Carregando') : t('Só um administrador cria endereço de produção.')}</Hint>
  if (!zones.length) return <Hint>{t('Nenhum domínio conectado ao painel. Salve o token da Hostinger na aba Rede de uma máquina, em Credenciais DNS: ele fica guardado no painel.')}</Hint>
  const kanban = onBoard(board, project)?.id, valid = Boolean(domain) && /^(@|[a-z0-9]([a-z0-9.-]*[a-z0-9])?)$/.test(name)
  return (
    <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (valid) finish({ pc: machine, input: { action: 'create', name, zone: domain, machine, ...(kanban ? { project: kanban } : {}) } }) }}>
      <p className="text-muted">{t('Um registro novo no DNS, aberto para qualquer pessoa. O que responde nele é a publicação do projeto, e não o servidor de dev.')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Nome')} hint={t('@ usa o domínio puro')}><Input required autoCapitalize="none" spellCheck={false} value={name} aria-invalid={Boolean(name) && !valid} onChange={event => setName(event.target.value.trim().toLowerCase())} /></Field>
        <Field label={t('Domínio')}><Select value={domain} onChange={event => setZone(event.target.value)}>{zones.map(item => <option key={item.name} value={item.name} disabled={!item.ready}>{item.name}</option>)}</Select></Field>
      </div>
      <Field label={t('Máquina de destino')}><Select value={machine} onChange={event => setMachine(event.target.value)}>{places.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
      {chosen && chosen.role !== 'deploy' ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2">{t('Esta não é uma máquina de deploy. O endereço para de abrir quando ela desligar.')}</p> : null}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-2 px-3 py-2"><span className="font-mono text-[0.8rem] [overflow-wrap:anywhere]">{full}</span><span className="text-muted">{t('vai abrir')}</span>{chosen ? <Origin machine={chosen} /> : null}</p>
      <Button type="submit" variant="primary" className="justify-self-end" disabled={!valid}>{t('Ver o que muda')}</Button>
    </form>
  )
}
