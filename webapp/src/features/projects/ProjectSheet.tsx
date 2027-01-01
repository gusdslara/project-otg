import { CircleAlert, ExternalLink, FlaskConical, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { BrandName, Plate } from '@/components/Brand'
import { Copy } from '@/components/Copy'
import { MachineName } from '@/components/Origin'
import { Empty, Facts, Hint, Skeletons, Tabs } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { offText } from '@/features/cloud/moment'
import { DevSection } from '@/features/dev/DevSection'
import { GateVisit } from '@/features/dev/GateVisit'
import { isOn, serversOf, useDev } from '@/features/dev/data'
import { opsLock, UnitRow } from '@/features/machines/UnitRow'
import { HistoryView, type Now } from '@/features/machines/history/HistoryView'
import { useUnitsNow } from '@/features/machines/trail'
import { newSession } from '@/features/sessions/NewSession'
import { SessionCard } from '@/features/sessions/SessionCard'
import { attempt } from '@/features/shell/feedback'
import { NewSessionIcon, projectPath } from '@/features/shell/nav'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { UsageBox } from '@/features/usage/UsagePanel'
import type { ProjectInfo } from '@/lib/contract'
import { bytes, percent, traffic } from '@/lib/format'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { known, measureLabel, type Measure } from '@/lib/measures'
import { safeUrl } from '@/lib/utils'
import { useFleet, type Fleet } from '@/live/hooks'
import { useMachine, useMachines, useProjectUsage } from '@/live/machines'
import { webOf } from '../../../../shared/forge'
import { post, ProjectMenu, runTests, useProjectDetail } from './actions'
import { Dependencies } from './Dependencies'
import { ProjectState, Usage4, useRunsAs, type ProjectView } from './ProjectRow'
import { useProductions } from './ProductionMark'
import { PublishedSection } from './PublishedAt'
import { placeKey, useEveryProject, useMachineProjects } from './useProjects'

type Tab = 'resumo' | 'dependencias' | 'servicos' | 'sessoes' | 'historico'
type Usage = Partial<ProjectInfo['usage']>
/** As linguagens de shared/stacks.json que não têm marca. */
const WRITTEN: Record<string, string> = { c: 'C', shell: 'Shell', sql: 'SQL' }

/** lado=projeto:<máquina>/<projeto>: o projeto inteiro, em abas. */
export default function ProjectSheet({ pc, item }: SheetProps) {
  const t = useT()
  const fleet = useFleet(true)
  const { projects, loading } = useMachineProjects(pc, fleet)
  const machine = useMachine(pc)
  const project = projects.find(entry => entry.id === item)
  if (!project) return <Sheet title={t('Projeto')} pc={pc}>{loading || fleet.loading ? <Skeletons /> : <><GateVisit pc={pc} /><Empty icon={CircleAlert} title={t('Projeto não encontrado')}>{machine.state === 'online' ? t('Ele pode ter saído desta máquina ou não estar no seu acesso.') : offText(machine) + ' ' + t('O projeto aparece quando ela voltar.')}</Empty></>}</Sheet>
  // Outro projeto no mesmo painel começa do resumo.
  return <Body key={pc + '/' + item} project={project} fleet={fleet} />
}

function Body({ project, fleet }: { project: ProjectView; fleet: Fleet }) {
  const t = useT()
  const pc = project.machine
  const machine = useMachine(pc)
  const [tab, setTab] = useState<Tab>('resumo')
  const [kind, setKind] = useState<PastKind>('cpu')
  const usage: Usage = { ...project.usage, ...useProjectUsage(pc)?.[project.id] }
  const sessions = fleet.sessions.filter(row => row.pc === pc && row.project === project.id && !row.archived)
  const write = machine.can.includes('sessions.write') && machine.state === 'online' && project.available !== false
  // Uma 0.3.1 só conta o nome, o repositório e as conversas.
  const v3 = project.state !== undefined, view = v3 && machine.can.includes('machines.view')
  const deps = known(project.deps), units = project.units ?? []
  const items: { id: Tab; label: string }[] = [
    { id: 'resumo', label: t('Resumo') }, ...(view ? [{ id: 'dependencias' as const, label: t('Dependências') + (deps?.vulnerable ? ' ' + deps.vulnerable : '') }] : []),
    ...(v3 ? [{ id: 'servicos' as const, label: t('Serviços') + (units.length ? ' ' + units.length : '') }] : []), { id: 'sessoes', label: t('Sessões') + (sessions.length ? ' ' + sessions.length : '') }, ...(view ? [{ id: 'historico' as const, label: t('Histórico') }] : []),
  ]
  const now = items.some(item => item.id === tab) ? tab : 'resumo'
  return (
    <Sheet title={project.name} pc={pc} footer={<><ProjectMenu project={project} sheet={false} />{write ? <Button variant="primary" icon={NewSessionIcon} onClick={() => newSession({ pc, project: project.id })}>{t('Nova sessão')}</Button> : null}</>}>
      <GateVisit pc={pc} />
      <Tabs<Tab> label={t('Partes do projeto')} value={now} onChange={setTab} items={items} className="min-h-9 pointer-coarse:min-h-12" />
      <div role="tabpanel" aria-label={items.find(item => item.id === now)!.label} className="grid gap-5">
        {now === 'resumo' ? <Summary project={project} fleet={fleet} usage={usage} go={(next, of) => { if (of) setKind(of); setTab(next) }} />
          : now === 'dependencias' ? <Dependencies project={project} />
          : now === 'servicos' ? <><Services project={project} /><DevSection project={project} /></>
          : now === 'sessoes' ? sessions.length ? <div className="grid gap-2">{sessions.slice(0, 30).map(row => <SessionCard key={row.id} row={row} offline={fleet.offline.has(pc)} />)}</div> : <Hint>{t('Nenhuma sessão ainda')}</Hint>
          : <Past project={project} usage={usage} kind={kind} setKind={setKind} />}
      </div>
    </Sheet>
  )
}

/** Onde o projeto está publicado é do projeto inteiro, e não só do que esta máquina conta. */
function Places({ project, fleet }: { project: ProjectView; fleet: Fleet }) {
  const { machines } = useMachines()
  const { entries } = useEveryProject(machines, fleet), entry = entries.find(item => item.places.some(place => placeKey(place) === placeKey(project)))
  const list = useMemo(() => entry && !entry.root ? [entry] : [], [entry]), found = useProductions(list, machines).get(entry?.key ?? '')
  return entry && found ? <PublishedSection entry={entry} publication={found.publication} /> : null
}

function Summary({ project, fleet, usage, go }: { project: ProjectView; fleet: Fleet; usage: Usage; go(tab: Tab, kind?: PastKind): void }) {
  const t = useT()
  const runsAs = useRunsAs()
  const pc = project.machine
  const machine = useMachine(pc)
  const { machines } = useMachines()
  const v3 = project.state !== undefined, online = machine.state === 'online', view = machine.can.includes('machines.view')
  const detail = useProjectDetail(pc, project.id, v3).data
  const deps = known(project.deps), repo = webOf(project.repo), lock = opsLock(machine)
  const urls = (project.urls ?? []).map(url => safeUrl(url)).filter(url => url !== undefined)
  const [asking, setAsking] = useState(false)
  const weighing = asking || Boolean(detail?.checks?.busy.includes('disk'))
  const weigh = async () => { setAsking(true); await attempt(() => post(pc, { action: 'refresh', project: project.id, what: 'disk' })); setAsking(false) }
  const languages = detail?.languages ?? []
  const facts: [string, React.ReactNode][] = [
    [t('Como roda'), runsAs(project.units)],
    [t('Dependências'), !view ? '' : deps ? <span className="inline-flex flex-wrap items-center gap-x-3">{deps.vulnerable ? <span className="font-medium text-danger">{t('{{count}} vulneráveis', { count: deps.vulnerable })}</span> : null}{deps.outdated ? <span>{t('{{count}} atrasadas', { count: deps.outdated })}</span> : null}{deps.vulnerable || deps.outdated ? null : <span>{t('em dia')}</span>}<Button size="sm" variant="link" onClick={() => go('dependencias')}>{t('Ver a lista')}</Button></span>
      : project.deps && 'unknown' in project.deps && project.deps.unknown === 'pending' ? <Button size="sm" variant="link" className="-ml-1" onClick={() => go('dependencias')}>{t('Conferir as dependências')}</Button> : ''],
    [t('Repositório'), repo ? <a href={repo} target="_blank" rel="noopener noreferrer" className="hit inline-flex items-center text-accent hover:underline pointer-coarse:min-h-11">{project.repo}</a> : project.repo],
    [t('Pasta'), project.path ? <span className="flex min-w-0 pointer-coarse:my-3"><Copy value={project.path} className="font-mono text-[0.78rem]"><span className="min-w-0 [overflow-wrap:anywhere]">{project.path}</span></Copy></span> : ''],
  ]
  return (
    <>
      <div className="flex items-start gap-3"><Plate id={project.stack?.[0]?.id ?? 'folder'} name={project.stack?.[0]?.name ?? t('Projeto')} /><div className="grid min-w-0 gap-1 self-center">{v3 ? online ? <ProjectState state={project.state!} /> : <Hint>{t('A máquina está sem conexão. Isto é o que ela contou por último.')}</Hint> : <Hint>{t('Esta máquina ainda não informa o estado dos projetos.')}</Hint>}
        {urls.map(url => <span key={url} className="flex min-w-0 items-center gap-1"><Copy value={url} className="font-mono text-[0.78rem]"><span className="min-w-0 truncate">{url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span></Copy><LinkButton size="sm" variant="ghost" icon={ExternalLink} href={url} target="_blank" rel="noopener noreferrer">{t('Abrir')}</LinkButton></span>)}</div></div>
      {project.available === false ? <p className="text-sm text-danger">{heard(project.reason ?? '') || t('A pasta deste projeto não pode ser lida nesta máquina.')}</p> : null}
      <Places project={project} fleet={fleet} />
      {project.stack ? <section aria-label={t('Feito com')} className="grid gap-2"><h3>{t('Feito com')}</h3>
        {project.stack.length ? <p className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">{project.stack.map(tech => <BrandName key={tech.id} id={tech.id} name={[tech.name, tech.version].filter(Boolean).join(' ')} />)}</p> : <Hint>{t('Linguagem não reconhecida')}</Hint>}
        {languages.length ? <p className="flex flex-wrap gap-x-4 gap-y-1 text-[0.8rem] text-muted">{languages.map(item => <BrandName key={item.id} id={item.id} name={WRITTEN[item.id]} version={percent(item.percent)} />)}</p> : null}</section> : null}
      {project.usage && view ? <section aria-label={t('Uso agora')} className="@container grid gap-2"><div className="flex min-h-9 items-center justify-between gap-2"><h3>{t('Uso agora')}</h3>{online ? <Button size="sm" variant="ghost" icon={RefreshCw} busy={weighing} onClick={() => void weigh()}>{weighing ? t('Medindo o disco') : t('Medir o disco')}</Button> : null}</div><Usage4 usage={usage} open={online ? of => go('historico', of as PastKind) : undefined} /></section> : null}
      <div className="pointer-coarse:[&>dl]:items-center"><Facts items={facts} /></div>
      {project.links?.length ? <section aria-label={t('Também em')} className="grid gap-1.5"><h3>{t('Também em')}</h3><ul className="grid gap-1.5 text-sm">{project.links.map(link => { const found = machines.find(item => item.id === link.machine); return found ? <li key={link.machine + link.project}><a href={'#' + projectPath(link.machine, link.project)} className="hit inline-flex min-w-0 items-center gap-1.5 hover:underline"><span className="text-muted">{found.role === 'deploy' ? t('No ar em') : t('Código em')}</span><MachineName machine={found} className="min-w-0 shrink" /></a></li> : null })}</ul></section> : null}
      {online && project.canTest && machine.can.includes('tests.run') ? <Button size="sm" icon={FlaskConical} className="justify-self-start" disabled={Boolean(lock)} title={lock} onClick={() => void runTests(project)}>{t('Rodar os testes')}</Button> : null}
      <UsageBox pc={pc} project={project.id} />
    </>
  )
}

function Services({ project }: { project: ProjectView }) {
  const t = useT()
  const fresh = new Map(useUnitsNow(project.machine).data?.items.map(unit => [unit.id, unit]))
  const units = (project.units ?? []).map(unit => fresh.get(unit.id) ?? unit)
  // O servidor de dev que acabou de ligar está logo abaixo, e só depois aparece entre os serviços.
  const dev = serversOf(useDev(project.machine).data?.items, project.id).some(isOn)
  if (!units.length) return dev ? null : <Hint>{t('Nada deste projeto está rodando. Um contêiner, um serviço ou um servidor aberto na pasta dele aparece aqui sozinho.')}</Hint>
  return <ul aria-label={t('Serviços de {{name}}', { name: project.name })} className="divide-y">{units.map(unit => <UnitRow key={unit.id} unit={unit} pc={project.machine} />)}</ul>
}

const PAST = ['cpu', 'ram', 'disk', 'net'] as const satisfies Measure[]
type PastKind = typeof PAST[number]
/** A leitura de agora de um projeto, um texto por linha do gráfico. */
function nowOf(kind: PastKind, usage: Usage): Now | undefined {
  const item = usage[kind]
  if (!item || !('at' in item)) return
  const cpu = known(usage.cpu), ram = known(usage.ram), disk = known(usage.disk), net = known(usage.net)
  return { at: item.at, texts: kind === 'cpu' ? [percent(cpu!)] : kind === 'ram' ? [bytes(ram!.used)] : kind === 'disk' ? [bytes(disk!.total)] : [traffic(net!.down) + ' MB/s', traffic(net!.up) + ' MB/s'] }
}
function Past({ project, usage, kind, setKind }: { project: ProjectView; usage: Usage; kind: PastKind; setKind(kind: PastKind): void }) {
  const t = useT()
  const machine = useMachine(project.machine)
  return (
    <>
      <Tabs<PastKind> label={t('Medidas')} value={kind} onChange={setKind} items={PAST.map(id => ({ id, label: t(measureLabel[id]) }))} />
      {/* O disco é medido de tempos em tempos: a última medida dele não é "agora". */}
      <HistoryView key={kind} machine={machine} kind={kind} project={project.id} name={project.name} now={kind === 'disk' ? undefined : nowOf(kind, usage)} />
    </>
  )
}
