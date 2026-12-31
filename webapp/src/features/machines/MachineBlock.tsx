import { ArrowRight, FileUp, Monitor, Sparkles, SquareTerminal } from 'lucide-react'
import { useState, type DragEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { Plate } from '@/components/Brand'
import { Meter } from '@/components/Meter'
import { Address, MachineGlyph, machineRoles } from '@/components/Origin'
import { Button, IconButton, LinkButton } from '@/components/ui/button'
import { ReturnLine } from '@/features/always/ReturnLine'
import { PROVIDER, usePower } from '@/features/cloud/data'
import { isAway, momentOf } from '@/features/cloud/moment'
import { PowerLine } from '@/features/cloud/PowerLine'
import { MachineCost } from '@/features/finance/MachineCost'
import type { Inbox, InboxItem } from '@/features/inbox/model'
import { cardMachine } from '@/features/kanban/away'
import { CardItem } from '@/features/kanban/CardItem'
import { ProjectRow, RowGroup } from '@/features/projects/ProjectRow'
import { joined, useMachineProjects } from '@/features/projects/useProjects'
import { Holding } from '@/features/power/Holding'
import { WakePanel } from '@/features/power/Jobs'
import { Portrait, usePortrait } from '@/features/power/Portrait'
import { newSession } from '@/features/sessions/NewSession'
import { SessionCard } from '@/features/sessions/SessionCard'
import { machinePath, NewSessionIcon, terminalPath } from '@/features/shell/nav'
import { openSheet } from '@/features/shell/sheets'
import { mayAsk } from '@/features/tasks/ask'
import { RunningTasks } from '@/features/tasks/TaskList'
import { said } from '@/lib/api'
import type { Metrics } from '@/lib/contract'
import { since } from '@/lib/format'
import { heard } from '@/lib/heard'
import { tr, useT } from '@/lib/i18n'
import { MEASURES, measureLabel, reading } from '@/lib/measures'
import { ago, useNow } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { Fleet } from '@/live/hooks'
import type { MachineView } from '@/live/machines'
import { useProjectInfos } from '@/live/reads'
import { AlertCareLine, AlertIcon, RemedyAction } from './AlertItem'
import { MachineMenu } from './MachineMenu'
import { dismissAlert, useAlerts } from './alerts'
import { missingReasons, Trouble, Waiting } from './state'
import { LATE, useMachineClock, useNowMetrics, useUnitsNow } from './trail'
import { UnitRow } from './UnitRow'

/** De qual máquina é uma linha do Painel. */
export const itemMachine = (item: InboxItem) => item.kind === 'card' ? cardMachine(item.card) : item.kind === 'session' ? item.row.pc : item.pending.pc

/** O título de uma lista curta, com o total e o caminho para a lista inteira. */
export const ListHead = ({ title, count, to, more, icon }: { title: string; count?: number; to?: string; more?: string; icon?: ReactNode }) => (
  <div className="flex min-h-8 items-center justify-between gap-3"><h3 className="flex min-w-0 items-center gap-2">{icon}<span className="truncate">{title}</span>{count ? <span className="font-mono text-[0.8rem] font-normal text-muted">{count}</span> : null}</h3>{to && more ? <Link to={to} className="hit inline-flex shrink-0 items-center gap-1 text-[0.82rem] font-medium text-accent hover:underline">{more}<ArrowRight className="size-3.5" aria-hidden /></Link> : null}</div>
)
export const Quiet = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>

/** Quem é a máquina: sistema, papel, há quanto tempo está ligada e o endereço. Em tela estreita o endereço passa por baixo dos botões, para caber inteiro. */
export function MachineHead({ machine, title, menu = true }: { machine: MachineView; title?: ReactNode; menu?: boolean }) {
  const t = useT()
  const now = useMachineClock(machine.id, 60)
  const role = machineRoles[machine.role] ?? machineRoles.other
  const system = [machine.os ? machine.os.name + (machine.os.version ? ' ' + machine.os.version : '') : '', machine.state === 'online' && machine.bootedAt ? t('ligada há {{time}}', { time: since(machine.bootedAt, now) }) : ''].filter(Boolean).join(' · ')
  return (
    <header className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-0.5">
      <Plate big className="row-span-2" id={machine.os?.id ?? (machine.role === 'phone' ? 'android' : 'linux')} name={machine.os?.name} />
      {/* No toque, a área de copiar o endereço é maior que o desenho. Sem a linha do sistema no meio, ou com ela curta ao lado (máquina fora do ar), a altura mínima a tira de baixo dos botões. */}
      <div className={cn('flex min-w-0 flex-wrap content-start items-center gap-x-2.5 gap-y-1', !system && 'max-sm:pointer-coarse:min-h-14', machine.state !== 'online' && 'sm:pointer-coarse:min-h-14')}>{title ?? <h2 className="min-w-0"><Link to={machinePath(machine.id)} className="hit hover:underline">{machine.name}</Link></h2>}<span className="inline-flex shrink-0 items-center gap-1.5 text-[0.8rem] text-muted"><MachineGlyph machine={machine} className="size-3.5" aria-hidden />{t(role.label)}</span></div>
      <div className="sm:row-span-2">{menu ? <MachineMenu machine={machine} /> : null}</div>
      <div className="col-span-2 col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.8rem] text-muted sm:col-span-1">{system ? <span className="max-sm:basis-full">{system}</span> : null}<Address machine={machine} /></div>
    </header>
  )
}

/** compact: só os ícones, no cartão da máquina no Painel. As três ações mais curtas: começar uma sessão, pedir algo e abrir o terminal. Só aparece o que a pessoa pode ali; com a máquina parando ou parada, nenhuma. */
export function MachineActions({ machine, compact }: { machine: MachineView; compact?: boolean }) {
  const t = useT()
  const navigate = useNavigate()
  const can = (capability: MachineView['can'][number]) => machine.can.includes(capability)
  if (isAway(machine)) return null
  const screen = can('desktop.open') && machine.features?.desktop?.ready, terminal = can('terminal.open') && !machine.outdated
  if (compact) return <>
    {can('sessions.write') ? <IconButton icon={NewSessionIcon} variant="tonal" label={t('Sessão')} onClick={() => newSession({ pc: machine.id })} /> : null}
    {mayAsk(machine) ? <IconButton icon={Sparkles} label={t('Pedir algo')} onClick={() => newSession({ pc: machine.id, general: true })} /> : null}
    {terminal ? <LinkButton size="icon" variant="ghost" icon={SquareTerminal} aria-label={t('Terminal')} title={t('Terminal')} href={'#' + terminalPath(machine.id)} /> : null}
    {screen ? <IconButton icon={Monitor} label={t('Área de trabalho')} onClick={() => void navigate(machinePath(machine.id) + '/tela')} /> : null}
  </>
  const buttons = [
    can('sessions.write') ? <Button key="session" size="sm" variant="tonal" icon={NewSessionIcon} onClick={() => newSession({ pc: machine.id })}>{t('Sessão')}</Button> : null,
    mayAsk(machine) ? <Button key="ask" size="sm" icon={Sparkles} onClick={() => newSession({ pc: machine.id, general: true })}>{t('Pedir algo')}</Button> : null,
    terminal ? <LinkButton key="terminal" size="sm" icon={SquareTerminal} href={'#' + terminalPath(machine.id)}>{t('Terminal')}</LinkButton> : null,
    screen ? <Button key="desktop" size="sm" icon={Monitor} onClick={() => void navigate(machinePath(machine.id) + '/tela')}>{t('Área de trabalho')}</Button> : null,
  ].filter(Boolean)
  return buttons.length ? <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap [&>*:last-child:nth-child(odd)]:max-sm:col-span-2">{buttons}</div> : null
}

/** As seis medidas. Passados 15 s sem leitura nova, pelo relógio da máquina, diz de quando elas são; a que falta diz por quê. ready: já se sabe que a máquina é v3. */
export function MachineMeters({ machine, wide, compact, ready = true }: { machine: MachineView; wide?: boolean; compact?: boolean; ready?: boolean }) {
  const t = useT()
  const { metrics, loading, error, retry } = useNowMetrics(machine, ready)
  const now = useMachineClock(machine.id, 5)
  if (machine.features?.metrics.ready === false && !metrics) return <Quiet>{heard(machine.features.metrics.reason ?? '') || t('Só terminal nesta máquina: este sistema não deixa o OTG medir.')}</Quiet>
  if (!metrics) return error && !loading ? <Trouble error={error} pc={machine.id} what={t('Não deu para ler as medidas.')} retry={retry} /> : <Waiting count={1} className={compact ? 'h-32' : wide ? 'h-16' : 'h-32'} />
  const late = now - metrics.at > LATE
  const reasons = missingReasons(metrics)
  return (
    <div className="grid gap-1">
      <div className={cn('grid grid-cols-3 gap-x-1', compact ? 'gap-y-1' : '-mx-1 gap-y-1.5', wide && '@min-[56rem]/page:grid-cols-6', compact && '@max-[16.5rem]/machine:grid-cols-2 @min-[48rem]/machine:grid-cols-6')}>{MEASURES.map(kind => <Meter key={kind} compact={compact} kind={kind} metrics={metrics} limits={machine.limits} onOpen={() => openSheet('medida', machine.id + '/' + kind)} />)}</div>
      {reasons.map(reason => <p key={reason} className="px-1 text-xs text-muted">{reason}</p>)}
      {late ? <p className="px-1 text-xs text-muted">{t('Medido {{when}}', { when: ago(metrics.at, now) })}</p> : null}
    </div>
  )
}

/** Um aviso só, o mais grave; os outros abrem no painel lateral. */
export function MachineAlertLine({ machine }: { machine: MachineView }) {
  const t = useT()
  const [first, ...rest] = useAlerts(machine)
  if (!first) return null
  return (
    <div role="group" aria-label={t('Aviso')} data-tone={first.level} className="flex min-w-0 items-start gap-2 text-[0.82rem] pointer-coarse:min-h-11 pointer-coarse:items-center"><AlertIcon level={first.level} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1"><p className="min-w-0">{said(first.what)}</p><RemedyAction machine={machine} fix={first.fix} />
        {rest.length ? <button type="button" className="hit text-[0.82rem] text-muted underline hover:text-ink" onClick={() => openSheet('avisos', machine.id)}>{t('e mais {{count}}', { count: rest.length })}</button>
          : machine.can.includes('machines.manage') ? <button type="button" className="hit text-[0.82rem] text-muted hover:text-ink hover:underline" onClick={() => dismissAlert(machine.id, first)}>{t('Está certo assim')}</button> : null}<AlertCareLine brief machine={machine} care={first.care} /></div>
    </div>
  )
}

/** "RAM 16,1 de 32 GB · Disco 171 de 194 GB": o que se sabia da máquina quando ela caiu. */
export function lastValues(machine: Pick<MachineView, 'metrics' | 'limits'>): string {
  return MEASURES.filter(kind => kind !== 'net').flatMap(kind => { const item = reading(kind, machine.metrics, machine.limits); return item.value === '–' ? [] : [item.value === tr('Sem swap') ? item.value : tr(measureLabel[kind]) + ' ' + [item.value, item.unit].filter(Boolean).join(' ')] }).join(' · ')
}
/** A máquina que não responde, a que ainda não tem o OTG e a que tem um antigo: o que falta, os últimos valores e o botão que resolve. Parada, ligando ou parando pelo provedor ela não está "sem conexão": vale a linha dele. */
export function MachineGap({ machine }: { machine: MachineView }) {
  const line = <PowerLine machine={machine} />
  if (isAway(machine)) return line
  return <>{momentOf(machine) ? line : null}<Gap machine={machine} /></>
}
function Gap({ machine }: { machine: MachineView }) {
  const t = useT()
  // Ligada para o provedor e calada para o OTG: é aqui, e só aqui, que as medidas dele servem.
  const silent = machine.state === 'offline' && machine.power?.provider !== undefined && machine.power.state === 'running'
  const seen = usePower(machine.id, { enabled: silent, every: 60_000 }).data?.measured
  const now = useNow(30), there = useMachineClock(machine.id, 30)
  const [text, action] = machine.state === 'waiting' ? [t('Esta máquina ainda não tem o OTG instalado.'), t('Ver como instalar')]
    : machine.state === 'offline' ? [machine.seenAt ? t('Sem conexão. Vista pela última vez {{when}}.', { when: ago(machine.seenAt, now) }) : t('Sem conexão.'), t('Como reconectar')]
    : machine.outdated ? [t('O OTG desta máquina é anterior à versão 3: ele não mede nem administra.'), t('Como atualizar')] : []
  if (!text) return null
  const last = machine.state === 'offline' ? lastValues(machine) : '', theirs = silent && seen ? lastValues({ metrics: seen as Metrics, limits: machine.limits }) : ''
  return <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-surface-2 px-3 py-2 text-sm"><div className="grid min-w-0 flex-1 basis-56 gap-1"><p>{text}</p>{last && machine.metrics ? <p className="text-[0.8rem] text-muted">{t('Últimos valores, medidos {{when}}:', { when: ago(machine.metrics.at, there) })} {last}</p> : null}{silent ? <p>{t('No provedor ela aparece ligada.')}</p> : null}{theirs ? <p className="text-[0.8rem] text-muted"><span className="font-medium">{t('Medido pelo provedor')}</span>{seen!.at ? ' ' + ago(seen!.at, now) : ''}: {theirs}</p> : null}</div><div className="flex flex-wrap gap-2 empty:hidden">{silent && machine.power!.can.log.ready ? <Button size="sm" onClick={() => openSheet('logs', machine.id + '/' + PROVIDER)}>{t('Ver log do provedor')}</Button> : null}{machine.can.includes('machines.view') ? <Button size="sm" onClick={() => openSheet('conectar', machine.id)}>{action}</Button> : null}</div></div>
}

const LIMIT = 4
/** O quarto item de uma lista só aparece onde há duas máquinas lado a lado; em tela estreita são três. */
const fourth = (index: number) => index === LIMIT - 1 ? '@max-[56rem]/page:hidden' : undefined
/** Um arquivo solto sobre o bloco abre "Pedir algo" nesta máquina, com ele anexado. */
function useDrop(machine: MachineView) {
  const [over, setOver] = useState(false)
  const able = mayAsk(machine)
  const holds = (event: DragEvent) => able && event.dataTransfer.types.includes('Files')
  return { over, area: {
    onDragOver: (event: DragEvent) => { if (holds(event)) { event.preventDefault(); setOver(true) } },
    onDragLeave: (event: DragEvent<HTMLElement>) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) },
    onDrop: (event: DragEvent) => { if (!holds(event)) return; event.preventDefault(); event.stopPropagation(); setOver(false); const files = [...event.dataTransfer.files]; if (files.length) newSession({ pc: machine.id, general: true, files }) },
  } }
}
const Dropping = () => { const t = useT(); return <p className="pointer-events-none absolute inset-0.5 z-10 flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-accent bg-accent-soft text-sm font-medium"><FileUp className="size-5" aria-hidden />{t('Solte para pedir algo com este arquivo')}</p> }

/** Colunas da grade pela quantidade: duas no celular, três ou quatro onde cada cartão ainda tem uns 18rem. O que sobra na última fileira cresce até o fim dela, sem buraco. */
const columns = (count: number) => count === 1 ? 'basis-full' : cn('basis-[calc(50%-0.5rem)]', (count === 3 || count > 4) && '@min-[61rem]/page:basis-[calc(33.333%-0.55rem)]', (count === 4 || count > 6) && '@min-[82rem]/page:basis-[calc(25%-0.6rem)]')
/** Os cartões das máquinas, no Painel e em "Máquinas". Uma só ocupa a largura toda. */
export function MachineGrid({ machines, fleet }: { machines: MachineView[]; fleet: Fleet }) {
  const t = useT()
  return <section aria-label={t('Máquinas')} className="flex flex-wrap gap-2 sm:gap-3">{machines.map(machine => <MachineStrip key={machine.id} machine={machine} known={fleet.inventories.has(machine.id)} className={columns(machines.length)} />)}</section>
}
/**
 * O cartão de uma máquina: quem é, o endereço e o custo; os atalhos e as seis medidas, ou o que falta para tê-las; embaixo, só quando há, o aviso. O resto dela mora na página da máquina. Sem machines.view, só o nome.
 * Nada nele é cortado: o que não cabe quebra a linha. O desenho segue a largura do próprio cartão: até 16.5rem (dois por linha no celular) o nome fica em cima e as medidas em 2x3; de 24rem em diante os atalhos vão para a esquerda das medidas.
 */
export function MachineStrip({ machine, known, className }: { machine: MachineView; /** O inventário já disse que ela é v3: antes disso nada é pedido, senão uma 0.3.1 responderia que não sabe. */ known: boolean; className?: string }) {
  const t = useT()
  const view = machine.can.includes('machines.view'), online = machine.state === 'online'
  const { over, area } = useDrop(machine)
  const role = machineRoles[machine.role] ?? machineRoles.other
  const measured = view && online && !machine.outdated && !isAway(machine)
  return (
    <article aria-label={machine.name} data-machine={machine.id} {...area} className={cn('@container/machine relative grid min-w-0 grow content-start gap-2 rounded-2xl border bg-side p-3 max-sm:gap-1.5 max-sm:p-2 [&_.line-clamp-2]:line-clamp-none', className)}>
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 @max-[16.5rem]/machine:gap-x-2">
        <Plate className={cn('row-span-2 self-start pointer-coarse:mt-1.5', view && '@max-[16.5rem]/machine:row-span-1 @max-[16.5rem]/machine:row-start-2')} id={machine.os?.id ?? (machine.role === 'phone' ? 'android' : 'linux')} name={machine.os?.name} />
        <h2 className={cn('flex min-w-0 items-center gap-1.5 text-[0.92rem] leading-5', view && '@max-[16.5rem]/machine:col-span-2 @max-[16.5rem]/machine:col-start-1 @max-[16.5rem]/machine:row-start-1')}><Link to={machinePath(machine.id)} className="hit flex min-h-6 min-w-0 items-center hover:underline pointer-coarse:min-h-11"><span className="min-w-0">{machine.name}</span></Link><MachineGlyph machine={machine} className="size-3.5 shrink-0 text-muted" role="img" aria-label={t(role.label)} /></h2>
        <div className="empty:hidden pointer-fine:-my-1"><MachineMenu machine={machine} /></div>
        {/* Por baixo do menu também: o endereço e o custo ganham a largura toda, um embaixo do outro onde não cabem lado a lado. */}
        <div className="col-span-2 col-start-2 flex min-w-0 flex-wrap items-center gap-x-3 @max-[16.5rem]/machine:contents">
          <span className="flex min-w-0 items-center empty:hidden pointer-fine:min-h-6 pointer-coarse:min-h-11 @max-[16.5rem]/machine:col-span-2 @max-[16.5rem]/machine:col-start-2 @max-[16.5rem]/machine:row-start-2"><Address machine={machine} whole /></span>
          <MachineCost pc={machine.id} className="pointer-fine:min-h-6 @max-[16.5rem]/machine:col-span-3 @max-[16.5rem]/machine:col-start-1" />
        </div>
      </div>
      {/* Os atalhos vêm antes das medidas: à esquerda, em duas linhas; no cartão estreito, por cima delas. */}
      <div className="flex min-w-0 flex-col gap-1.5 empty:hidden @min-[24rem]/machine:flex-row @min-[24rem]/machine:items-center @min-[24rem]/machine:gap-3">
        {online ? <div data-actions className="flex gap-1 empty:hidden @max-[24rem]/machine:[&>*]:flex-1 @max-[16.5rem]/machine:grid @max-[16.5rem]/machine:grid-cols-2 @max-[16.5rem]/machine:[&>*]:w-full @max-[16.5rem]/machine:[&>:last-child:nth-child(odd)]:col-span-2 @min-[24rem]/machine:grid @min-[24rem]/machine:shrink-0 @min-[24rem]/machine:grid-flow-col @min-[24rem]/machine:grid-cols-none @min-[24rem]/machine:grid-rows-2 @min-[48rem]/machine:grid-rows-1 @min-[24rem]/machine:[&>:only-child]:row-span-full"><MachineActions machine={machine} compact /></div> : null}
        <div className="grid min-w-0 flex-1 gap-1.5 empty:hidden [&_button]:max-w-full [&>[role=status]]:bg-transparent [&>[role=status]]:p-0"><MachineGap machine={machine} />{measured ? <MachineMeters machine={machine} ready={known} compact /> : null}</div>
      </div>
      <div className="grid min-w-0 gap-1.5 empty:hidden [&_a]:max-w-full [&_button]:max-w-full">
        <WakePanel machine={machine} />
        {measured ? <><Holding machine={machine} /><ReturnLine machine={machine} /><MachineAlertLine machine={machine} />{known ? <RunningTasks pc={machine.id} /> : null}</> : null}
      </div>
      {over ? <Dropping /> : null}
    </article>
  )
}
/** O trabalho de uma máquina: as duas listas do papel dela. Quem não tem nenhuma para mostrar some. */
export function MachineWork({ machine, fleet, inbox }: { machine: MachineView; fleet: Fleet; inbox: Inbox }) {
  const t = useT()
  const running = inbox.working.filter(item => itemMachine(item) === machine.id)
  const online = machine.state === 'online'
  const known = fleet.inventories.has(machine.id)
  const deploy = machine.role === 'deploy' || !machine.can.includes('machines.view')
  const { over, area } = useDrop(machine)
  const sessions = !online || (!running.length && !machine.can.includes('sessions.view')) ? null : (
    <section key="sessions" className="grid gap-2" aria-label={t('Em andamento')}>
      {running.length ? <><ListHead title={t('Em andamento')} count={running.length} to={'/sessoes?situacao=rodando&maquina=' + encodeURIComponent(machine.id)} more={t('Todas as sessões')} />{running.slice(0, LIMIT).map((item, index) => <div key={item.key} className={cn('min-w-0', fourth(index))}><InboxEntry item={item} /></div>)}</> : <Quiet>{t('Nenhuma sessão rodando aqui.')}</Quiet>}
    </section>
  )
  const last = usePortrait(machine)
  const list = last ? <Portrait key="last" machine={machine} last={last} few /> : known ? <Places key="projects" machine={machine} fleet={fleet} deploy={deploy} /> : online ? <Waiting key="projects" /> : null
  return (
    <section aria-label={machine.name} data-work={machine.id} {...area} className={cn('relative grid min-w-0 content-start gap-2 rounded-2xl border bg-side p-3 has-[>[data-lists]:empty]:hidden', over && 'border-accent')}>
      <h2 className="flex min-w-0 text-[0.92rem]"><Link to={machinePath(machine.id)} className="hit flex min-h-6 min-w-0 items-center hover:underline pointer-coarse:min-h-11"><span className="truncate">{machine.name}</span></Link></h2>
      <div data-lists className="grid min-w-0 gap-3">{deploy ? [list, sessions] : [sessions, list]}</div>
      {over ? <Dropping /> : null}
    </section>
  )
}
/** O que está no ar (deploy: primeiro o que tem endereço, depois o que não é de projeto, como o Caddy) ou os projetos (as outras). */
function Places({ machine, fleet, deploy }: { machine: MachineView; fleet: Fleet; deploy: boolean }) {
  const t = useT()
  const { projects: folders } = useMachineProjects(machine.id, fleet)
  // Cada repositório uma vez, mesmo com duas cópias aqui; uma pasta que guarda projetos não é um deles.
  const projects = joined(folders).filter(entry => !entry.root).map(entry => entry.places[0]!)
  const infos = useProjectInfos(machine.id)
  const units = useUnitsNow(deploy ? machine.id : '')
  const online = machine.state === 'online'
  const shown = !deploy ? projects : projects.filter(project => project.state === 'live' || project.state === 'failed' || (!online && !project.state)).sort((a, b) => Number(Boolean(b.urls?.length)) - Number(Boolean(a.urls?.length)))
  const loose = deploy ? (units.data?.items ?? []).filter(unit => !unit.project && unit.kind !== 'process' && (unit.state === 'running' || unit.state === 'failed')) : []
  const title = deploy ? t('No ar') : t('Projetos')
  const count = shown.length + loose.length
  const rest = Math.max(0, LIMIT - shown.length)
  const docker = machine.features?.docker
  const blind = online && !machine.outdated && docker?.ready === false && heard(docker.reason ?? '')
  const error = infos.error ?? units.error
  if (!count && infos.isLoading) return <Waiting />
  return (
    <section className="grid gap-2" aria-label={title}>
      {count ? <><ListHead title={title} count={count} to={deploy ? machinePath(machine.id) : '/projetos?maquina=' + encodeURIComponent(machine.id)} more={count >= LIMIT ? t('Ver os {{count}}', { count }) : undefined} />
        <RowGroup>{shown.slice(0, LIMIT).map((project, index) => <ProjectRow key={project.id} project={project} className={fourth(index)} />)}</RowGroup>
        {rest && loose.length ? <ul className="divide-y rounded-xl border bg-surface px-3">{loose.slice(0, rest).map(unit => <UnitRow key={unit.id} unit={unit} pc={machine.id} />)}</ul> : null}</>
        : !online || error ? null : <Quiet>{deploy ? t('Nada no ar nesta máquina.') : t('Nenhum projeto cadastrado nesta máquina.')}</Quiet>}
      {error && online ? <Trouble error={error} pc={machine.id} what={deploy ? t('Não deu para ler o que está no ar.') : t('Não deu para ler os projetos.')} retry={() => Promise.all([infos.refetch(), ...(deploy ? [units.refetch()] : [])])} /> : null}
      {blind ? <p className="text-[0.8rem] text-muted">{t('O OTG não pode ver os contêineres.')} {blind}</p> : null}
    </section>
  )
}
/** Uma conversa ou um card, nas listas do que roda e do que terminou. */
export function InboxEntry({ item, offline }: { item: InboxItem; offline?: boolean }) {
  return item.kind === 'session' ? <SessionCard row={item.row} offline={offline} /> : item.kind === 'card' ? <CardItem card={item.card} situation={item.situation} /> : null
}
