import { Coffee, Crown, Gauge, ListOrdered } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { Plate } from '@/components/Brand'
import { cardPath } from '@/components/CardLink'
import { Bar } from '@/components/Meter'
import { MachineGlyph, machineRoles } from '@/components/Origin'
import { Badge, Elapsed } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { isAway } from '@/features/cloud/moment'
import { useCardState } from '@/features/kanban/away'
import { MachineGap, MachineMeters, Quiet } from '@/features/machines/MachineBlock'
import { ProjectState, type ProjectView } from '@/features/projects/ProjectRow'
import { useMachineProjects } from '@/features/projects/useProjects'
import { holdNames, queueOf, useResources } from '@/features/resources/data'
import { PriorityMark } from '@/features/resources/Priority'
import { resourceNames } from '@/features/resources/TightLine'
import { chatPath, machinePath } from '@/features/shell/nav'
import { openSheet, sheetLink } from '@/features/shell/sheets'
import { bytes, percent } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { known } from '@/lib/measures'
import type { Card, Pending } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useParentTitle, type Fleet } from '@/live/hooks'
import { useProjectUsage, type MachineView } from '@/live/machines'
import type { ResourcesBrief, ResourcesReport, WorkItem } from '../../../../shared/resources'
import { add, agentUse, type Desks, type Floor, type Someone, type Team, type Use } from './room'
import { Seat, spentText } from './Seat'

/** Mais que isto de uma vez vira multidão: o resto abre com um toque. */
const CROWD = 12, FEW = 6
/** Os agentes lado a lado onde cabem uns 17rem para cada um; sozinho, ele usa a largura toda. */
const GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-1'

/** Folga, aperto ou limite, com o que falta: abre a vez e os recursos desta máquina. */
function Load({ pc, name, brief }: { pc: string; name: string; brief: ResourcesBrief }) {
  const t = useT(), what = brief.why.map(item => t(resourceNames[item])).join(', ')
  const said = brief.level === 'critical' ? t('No limite: {{what}}', { what }) : brief.level === 'tight' ? t('Apertada: {{what}}', { what }) : t('Com folga')
  return <Button size="sm" icon={Gauge} data-tone={brief.level === 'critical' ? 'danger' : brief.level === 'tight' ? 'warn' : 'ok'} aria-label={t('Vez e recursos de {{machine}}: {{state}}', { machine: name, state: said })} onClick={() => openSheet('recursos', pc)} className="border-tone bg-tone-soft text-tone-ink">{said}</Button>
}

/** Quanto do projeto pesa na máquina: uma barra por recurso, e de quem é cada parte quando há agentes e serviços. */
function Spent({ agents, services, ramTotal }: { agents?: Use; services?: Use; ramTotal?: number }) {
  const t = useT(), all = add(agents, services)
  if (all.cpu === undefined && all.ram === undefined) return null
  const parts = [[t('agentes'), agents], [t('serviços'), services]] as const, both = parts.every(([, use]) => spentText(use).length)
  const line = (label: string, value: string, share: number | undefined) => <div className="grid min-w-0 gap-1"><p className="flex flex-wrap justify-between gap-x-2 text-xs"><span className="text-muted">{label}</span><span className="font-medium tabular-nums">{value}</span></p>{share === undefined ? null : <Bar percent={share} className="h-1" />}</div>
  return (
    <div data-spent data-tone="busy" className="grid gap-1.5">
      <div className="grid grid-cols-2 gap-3">
        {all.cpu === undefined ? null : line(t('CPU'), percent(all.cpu), all.cpu)}
        {all.ram === undefined ? null : line(t('RAM'), bytes(all.ram), ramTotal ? all.ram / ramTotal * 100 : undefined)}
      </div>
      {both ? <p className="flex flex-wrap gap-x-3 text-xs text-muted">{parts.map(([label, use]) => <span key={label}>{label}: {spentText(use).join(' · ')}</span>)}</p> : null}
    </div>
  )
}

/** A equipe: a líder primeiro, com quem ela abriu ao lado. Quando a líder não está no escritório, o título ainda diz quem é e leva até ela. */
function Cubicle({ team, children }: { team: Team; children: ReactNode }) {
  const t = useT(), [pc] = team.key.split('/'), kept = useParentTitle(pc!, team.leadId), title = team.lead?.row.title ?? kept
  const label = title ? t('Equipe de {{title}}', { title }) : t('Equipe')
  return (
    <section aria-label={label} data-team={team.leadId} className="min-w-0 rounded-xl border border-line-strong">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 pt-2 text-xs">
        <h4 className="flex min-w-0 items-start gap-1.5 text-xs font-semibold"><Crown className="mt-px size-3.5 shrink-0 text-accent" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{label}</span></h4>
        <span className="text-muted">{t('{{count}} subagentes', { count: team.subs.length })}</span>
        {team.lead ? null : kept ? <Link to={chatPath(pc!, team.leadId)} className="hit ml-auto font-medium text-accent hover:underline">{t('Abrir a líder')}</Link> : <span className="ml-auto text-muted">{t('A líder não está mais na lista')}</span>}
      </div>
      <ul className={cn(GRID, 'p-1')}>{children}</ul>
    </section>
  )
}

function ProjectDesk({ desks, name, agents, services, ramTotal, seat }: { desks: Desks; name: string; agents?: Use; services?: Use; ramTotal?: number; seat(one: Someone): ReactNode }) {
  const t = useT(), location = useLocation(), [all, setAll] = useState(false), shown = all ? desks.solo : desks.solo.slice(0, CROWD), wide = Math.min(desks.people.length, 4)
  return (
    <section aria-label={name} data-desk={desks.key} className="grid min-w-0 content-start gap-2.5 rounded-xl border bg-surface p-3" style={{ flex: `${wide} 1 ${wide * 17}rem` }}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]">{desks.project === null ? name : <Link {...sheetLink(location, 'projeto', desks.pc + '/' + desks.project)} className="hit hover:underline">{name}</Link>}</h3>
        {desks.calling ? <Badge tone="warn">{t('{{count}} esperam você', { count: desks.calling })}</Badge> : null}{desks.working ? <Badge tone="busy">{t('{{count}} trabalhando', { count: desks.working })}</Badge> : null}
      </div>
      <Spent agents={agents} services={services} ramTotal={ramTotal} />
      {desks.teams.map(team => <Cubicle key={team.key} team={team}>{[...(team.lead ? [team.lead] : []), ...team.subs].map(seat)}</Cubicle>)}
      {shown.length ? <section aria-label={desks.teams.length ? t('No mesmo projeto, sem equipe') : undefined} className="min-w-0">
        {desks.teams.length ? <h4 className="px-2 pb-1 text-xs font-medium text-muted">{t('No mesmo projeto, sem equipe')}</h4> : null}
        <ul className={GRID}>{shown.map(seat)}</ul>
        {desks.solo.length > shown.length ? <Button size="sm" className="mt-2" onClick={() => setAll(true)}>{t('Mostrar mais {{count}}', { count: desks.solo.length - shown.length })}</Button> : null}
      </section> : null}
    </section>
  )
}

const Place = ({ at, children }: { at: number; children: ReactNode }) => <li className="flex min-w-0 items-start gap-2.5"><span aria-hidden className="mt-px grid size-6 shrink-0 place-items-center rounded-full bg-surface-2 font-mono text-xs font-semibold">{at}</span><div className="grid min-w-0 flex-1 gap-0.5">{children}</div></li>
const TITLE = 'hit w-fit max-w-full text-[0.84rem] font-medium leading-snug [overflow-wrap:anywhere] hover:underline'
function HeldRow({ pc, item, at, project }: { pc: string; item: WorkItem; at: number; project: string }) {
  const t = useT()
  return <Place at={at}><Link to={chatPath(pc, item.id)} className={TITLE}>{item.title}</Link>
    <p className="flex flex-wrap gap-x-2 text-xs text-muted"><span className="[overflow-wrap:anywhere]">{project}</span><span>{item.hold!.started ? t('Pausada') + ' · ' : ''}{t(holdNames[item.hold!.why])}</span><Elapsed since={item.hold!.at} skew={liveFor(pc)?.skew} /><PriorityMark value={item.priority} /></p></Place>
}
function CardRow({ card, at }: { card: Card; at: number }) {
  const { text } = useCardState(card)
  return <Place at={at}><Link to={cardPath(card.id)} className={TITLE}>{card.title}</Link><p className="flex flex-wrap gap-x-2 text-xs text-muted"><span className="[overflow-wrap:anywhere]">{card.project.name}</span><span className="font-mono">#{card.number}</span>{text ? <span className="[overflow-wrap:anywhere]">{text}</span> : null}</p></Place>
}
/** Quem espera, na ordem em que vai: as conversas que a máquina segurou e os cards que esperam uma IA. */
function Queue({ pc, held, cards, nameOf }: { pc: string; held: WorkItem[]; cards: Card[]; nameOf(project: string | null): string }) {
  const t = useT(), [all, setAll] = useState(false), few = <T,>(list: T[]) => all ? list : list.slice(0, FEW), rest = held.length + cards.length - few(held).length - few(cards).length
  return (
    <section aria-label={t('Fila')} className="grid min-w-0 content-start gap-3 rounded-xl border border-dashed border-line-strong bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2"><h3 className="flex flex-1 items-center gap-2 text-sm font-semibold"><ListOrdered className="size-4 text-muted" aria-hidden />{t('Fila')}<span className="font-mono text-[0.8rem] font-normal text-muted">{held.length + cards.length}</span></h3>{held.length ? <Button size="sm" variant="ghost" onClick={() => openSheet('recursos', pc)}>{t('Mudar a ordem')}</Button> : null}</div>
      {held.length ? <ol aria-label={t('Conversas na fila')} className="grid gap-2.5">{few(held).map((item, index) => <HeldRow key={item.id} pc={pc} item={item} at={index + 1} project={nameOf(item.project)} />)}</ol> : null}
      {cards.length ? <div className="grid gap-2"><h4 className="text-xs font-medium text-muted">{t('Cards que esperam uma IA')}</h4><ol aria-label={t('Cards que esperam uma IA')} className="grid gap-2.5">{few(cards).map((card, index) => <CardRow key={card.id} card={card} at={index + 1} />)}</ol></div> : null}
      {rest ? <Button size="sm" onClick={() => setAll(true)}>{t('Mostrar mais {{count}}', { count: rest })}</Button> : null}
    </section>
  )
}

/** Os projetos que rodam nesta máquina sem nenhum agente agora: o que caiu primeiro, depois quem usa mais memória. */
function Running({ projects, spentBy }: { projects: ProjectView[]; spentBy(project: ProjectView): Use | undefined }) {
  const t = useT(), location = useLocation(), [all, setAll] = useState(false)
  if (!projects.length) return null
  const sorted = [...projects].sort((a, b) => Number(b.state === 'failed') - Number(a.state === 'failed') || (spentBy(b)?.ram ?? 0) - (spentBy(a)?.ram ?? 0) || a.name.localeCompare(b.name)), shown = all ? sorted : sorted.slice(0, CROWD)
  return (
    <section aria-label={t('Rodando sem agentes')} className="grid min-w-0 gap-1.5">
      <h3 className="text-[0.8rem] font-medium text-muted">{t('Rodando sem agentes')}</h3>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2">{shown.map(project => (
        <li key={project.id} className="grid min-w-0 content-start gap-0.5 rounded-xl border bg-surface px-3 py-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2"><Link {...sheetLink(location, 'projeto', project.machine + '/' + project.id)} className="hit min-w-0 text-[0.84rem] font-medium [overflow-wrap:anywhere] hover:underline">{project.name}</Link><ProjectState state={project.state!} /></div>
          <p className="text-xs tabular-nums text-muted empty:hidden">{spentText(spentBy(project)).join(' · ')}</p>
        </li>))}</ul>
      {sorted.length > shown.length ? <Button size="sm" className="w-fit" onClick={() => setAll(true)}>{t('Mostrar mais {{count}}', { count: sorted.length - shown.length })}</Button> : null}
    </section>
  )
}

const nothing: ResourcesReport['items'] = []
/** Uma máquina no escritório: quão pesada ela está, quem trabalha em cada projeto dela e quanto cada um usa, a fila, o que roda sem agentes e quem terminou. */
export function MachineRoom({ machine, floor, fleet, asked, cards, nameOf, now }: { machine: MachineView; floor: Floor; fleet: Fleet; asked: ReadonlyMap<string, Pick<Pending, 'kind'>[]>; cards: Card[]; nameOf(pc: string, project: string | null): string; now: number }) {
  const t = useT(), pc = machine.id, inventory = fleet.inventories.get(pc), offline = fleet.offline.has(pc), on = machine.state === 'online' && !isAway(machine)
  const brief = on ? inventory?.resources : undefined, { data } = useResources(brief ? pc : ''), report = brief ? data : undefined
  const view = machine.can.includes('machines.view'), role = machineRoles[machine.role] ?? machineRoles.other
  const use = useMemo(() => report && agentUse(report.items, report.readings), [report]), held = queueOf(report?.items ?? nothing)
  const { projects } = useMachineProjects(pc, fleet), live = useProjectUsage(pc), byId = new Map(projects.map(project => [project.id, project]))
  const servicesOf = (id: string): Use | undefined => {
    const project = byId.get(id)
    if (!on || !project?.state || project.state === 'stopped') return
    const usage = { ...project.usage, ...live?.[id] }, cpu = known(usage.cpu), ram = known(usage.ram)?.used
    return { ...(cpu === undefined ? {} : { cpu }), ...(ram === undefined ? {} : { ram }) }
  }
  const manned = new Set(floor.desks.map(desks => desks.project)), alone = on ? projects.filter(project => !project.root && project.state && project.state !== 'stopped' && !manned.has(project.id)) : []
  const seat = (one: Someone) => <Seat key={one.key} one={one} asked={asked.get(one.key)} offline={offline} now={now} use={use?.sessions.get(one.row.id)} />
  const waiting = held.length + cards.length, [every, setEvery] = useState(false), rested = every ? floor.resting : floor.resting.slice(0, CROWD)
  return (
    <section aria-label={machine.name} data-floor={pc} className={cn('@container/machine grid min-w-0 content-start gap-3 rounded-2xl border bg-side p-3 sm:p-4', floor.people > 2 || waiting ? 'basis-full' : 'grow basis-full @min-[68rem]/page:basis-[30rem]')}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-2.5"><Plate id={machine.os?.id ?? (machine.role === 'phone' ? 'android' : 'linux')} name={machine.os?.name} />
          <div className="min-w-0"><h2 className="text-base leading-snug [overflow-wrap:anywhere]">{view ? <Link to={machinePath(pc)} className="hit hover:underline">{machine.name}</Link> : machine.name}</h2><p className="flex items-center gap-1.5 text-xs text-muted"><MachineGlyph machine={machine} className="size-3.5 shrink-0" aria-hidden />{t(role.label)}</p></div></div>
        <div className="flex flex-wrap items-center gap-1.5">
          {floor.calling ? <Badge tone="warn">{t('{{count}} esperam você', { count: floor.calling })}</Badge> : null}{floor.working ? <Badge tone="busy">{t('{{count}} trabalhando', { count: floor.working })}</Badge> : null}{waiting ? <Badge className="border border-line-strong bg-surface text-ink">{t('{{count}} na fila', { count: waiting })}</Badge> : null}
          {brief ? <Load pc={pc} name={machine.name} brief={brief} /> : null}
        </div>
      </header>
      <div className="empty:hidden"><MachineGap machine={machine} /></div>
      {view && on && !machine.outdated ? <MachineMeters machine={machine} ready={Boolean(inventory)} compact /> : null}
      <div className={cn('grid min-w-0 items-start gap-3', waiting && '@min-[60rem]/machine:grid-cols-[minmax(0,1fr)_20rem]')}>
        {waiting ? <div className="min-w-0 @min-[60rem]/machine:col-start-2 @min-[60rem]/machine:row-start-1"><Queue pc={pc} held={held} cards={cards} nameOf={project => nameOf(pc, project)} /></div> : null}
        <div className="grid min-w-0 gap-3 @min-[60rem]/machine:col-start-1 @min-[60rem]/machine:row-start-1">
          {floor.desks.length ? <div className="flex min-w-0 flex-wrap items-stretch gap-3">{floor.desks.map(desks => <ProjectDesk key={desks.key} desks={desks} name={nameOf(pc, desks.project)} agents={use?.projects.get(desks.project ?? '~')} services={desks.project === null ? undefined : servicesOf(desks.project)} ramTotal={report?.readings.ram?.total} seat={seat} />)}</div>
            : on ? <Quiet>{t('Ninguém trabalhando nesta máquina agora.')}</Quiet> : null}
          {on && brief && !waiting ? <Quiet>{brief.full ? t('Ninguém na fila, mas um pedido novo vai esperar a vez.') : t('Ninguém na fila: um pedido novo começa na hora.')}</Quiet> : null}
          {report?.others ? <Quiet>{t('Mais {{count}} conversas de outras pessoas.', { count: report.others })}</Quiet> : null}
          <Running projects={alone} spentBy={project => servicesOf(project.id)} />
          {rested.length ? <section aria-label={t('Terminaram há pouco')} className="min-w-0"><h3 className="flex items-center gap-1.5 text-[0.8rem] font-medium text-muted"><Coffee className="size-3.5" aria-hidden />{t('Terminaram há pouco')}</h3><ul className={GRID}>{rested.map(seat)}</ul>
            {floor.resting.length > rested.length ? <Button size="sm" className="mt-2" onClick={() => setEvery(true)}>{t('Mostrar mais {{count}}', { count: floor.resting.length - rested.length })}</Button> : null}</section> : null}
        </div>
      </div>
    </section>
  )
}
