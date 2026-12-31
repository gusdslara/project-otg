import { ChevronDown, CircleAlert, CircleDot, CirclePause, CircleX, ExternalLink, FolderGit2, History as HistoryIcon, ScrollText, Server, SquareTerminal, type LucideIcon } from 'lucide-react'
import { createContext, use, useId, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { Brand, BrandName, Plate } from '@/components/Brand'
import { Copy } from '@/components/Copy'
import { ItemCard } from '@/components/ItemCard'
import { MachineName, Origin } from '@/components/Origin'
import { Button, IconButton, LinkButton } from '@/components/ui/button'
import { DevLine } from '@/features/dev/DevLine'
import { UnitRow } from '@/features/machines/UnitRow'
import { measureItem } from '@/features/machines/history/window'
import { whyUnknown } from '@/features/machines/state'
import { useUnitsNow } from '@/features/machines/trail'
import { newSession } from '@/features/sessions/NewSession'
import { NewSessionIcon, projectPath, terminalPath } from '@/features/shell/nav'
import { openSheet, sheetLink } from '@/features/shell/sheets'
import type { Known, ProjectInfo, Severity } from '@/lib/contract'
import { bytes, percent, traffic } from '@/lib/format'
import { heard } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import { known, type Measure } from '@/lib/measures'
import { when } from '@/lib/time'
import { cn, safeUrl } from '@/lib/utils'
import { useMachine, useMachines, useProjectUsage } from '@/live/machines'
import { askForFix, ProjectMenu, workPlace } from './actions'

/** O que a tela sabe de um projeto: tudo, numa máquina v3; nome e repositório, numa 0.3.1. */
export type ProjectView = Pick<ProjectInfo, 'id' | 'name' | 'machine'> & Partial<ProjectInfo> & { available?: boolean; reason?: string | null; /** Guarda outros projetos: não é um. */ root?: boolean }
export const projectStates: Record<ProjectInfo['state'], { label: string; icon: LucideIcon; tone: string }> = {
  live: { label: msg('no ar'), icon: CircleDot, tone: 'ok' }, running: { label: msg('rodando'), icon: CircleDot, tone: 'busy' }, stopped: { label: msg('parado'), icon: CirclePause, tone: 'muted' }, failed: { label: msg('caiu'), icon: CircleX, tone: 'danger' },
}
export function ProjectState({ state }: { state: ProjectInfo['state'] }) {
  const t = useT()
  const { label, icon: Icon, tone } = projectStates[state]
  return <span data-tone={tone} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[0.8rem] font-medium text-tone-ink"><Icon className="size-3.5 text-tone" aria-hidden />{t(label)}</span>
}
/** Como o projeto roda, em palavras: "2 contêineres + 1 serviço". */
export function useRunsAs() {
  const t = useT()
  return (units: ProjectInfo['units'] | undefined) => {
    const count = (kind: string) => units?.filter(unit => unit.kind === kind).length ?? 0
    return [count('container') && t('{{count}} contêineres', { count: count('container') }), count('service') && t('{{count}} serviços', { count: count('service') }), count('process') && t('{{count}} processos', { count: count('process') }), count('static') ? t('arquivos') : 0].filter(Boolean).join(' + ')
  }
}

/** Uma lista de projetos em que só um fica aberto por vez. Sem ela, cada linha cuida de si. */
const Group = createContext<{ open: string; set(key: string): void } | null>(null)
export function RowGroup({ children }: { children: ReactNode }) {
  const [open, set] = useState('')
  return <Group value={{ open, set }}>{children}</Group>
}

type Usage = Partial<ProjectInfo['usage']>
const severity: Record<Severity, string> = { low: msg('1 baixa'), medium: msg('1 média'), high: msg('1 alta'), critical: msg('1 crítica') }
const worstName: Record<Severity, string> = { low: msg('a pior é baixa'), medium: msg('a pior é média'), high: msg('a pior é alta'), critical: msg('a pior é crítica') }
const worst = (deps: { vulnerable: number; worst?: Severity }) => deps.worst ? tr(deps.vulnerable === 1 ? severity[deps.worst] : worstName[deps.worst]) : ''

/** Uma linha de projeto: estado, endereço, como roda, quanto usa e o que está vulnerável. O nome abre o projeto ao lado; a seta abre as medidas, as versões e os serviços ali mesmo. */
export function ProjectRow({ project, className }: { project: ProjectView; className?: string }) {
  const t = useT()
  const runsAs = useRunsAs()
  const location = useLocation()
  const panel = useId()
  const live = useProjectUsage(project.machine)?.[project.id]
  const machine = useMachine(project.machine)
  const group = use(Group)
  const [alone, setAlone] = useState(false)
  const key = project.machine + '/' + project.id
  const open = group ? group.open === key : alone
  const toggle = () => { if (group) group.set(open ? '' : key); else setAlone(!open) }
  const usage: Usage = { ...project.usage, ...live }
  const cpu = known(usage.cpu), ram = known(usage.ram), disk = known(usage.disk), deps = known(project.deps)
  const url = safeUrl(project.urls?.[0])
  const runs = runsAs(project.units)
  const online = machine.state === 'online'
  // Parado não usa nada: zero não ajuda. Com a máquina fora, o que se sabia já não vale.
  const facts = !online || project.state === 'stopped' ? [] : [cpu === undefined ? '' : t('CPU {{value}}', { value: percent(cpu) }), ram ? bytes(ram.used) : '', disk ? bytes(disk.total) : ''].filter(Boolean)
  const write = machine.can.includes('sessions.write') && online && project.available !== false
  // Uma 0.3.1 só conta o nome e o repositório: não há o que abrir.
  const more = project.state !== undefined
  const docker = project.units?.some(unit => unit.kind === 'container'), files = project.units?.every(unit => unit.kind === 'static')
  const shown = url?.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return (
    <div className={cn('min-w-0 rounded-xl border bg-surface transition-colors hover:border-line-strong', className)}>
      <ItemCard to={sheetLink(location, 'projeto', key)} title={project.name} plate={<Plate id={project.stack?.[0]?.id ?? 'folder'} name={project.stack?.[0]?.name ?? t('Projeto')} />} className={cn('border-0 bg-transparent', !online && '[&_a]:text-muted')}
        state={<span className="relative z-1 -my-1 flex shrink-0 items-center gap-1">{project.state && online ? <span className="inline-flex @max-[24rem]:hidden"><ProjectState state={project.state} /></span> : null}
          {url ? <LinkButton size="sm" variant="ghost" icon={ExternalLink} href={url} target="_blank" rel="noopener noreferrer" className="@max-[30rem]:hidden" aria-label={t('Abrir {{name}}', { name: project.name })}>{t('Abrir')}</LinkButton> : null}
          {write ? <IconButton icon={NewSessionIcon} label={t('Nova sessão em {{name}}', { name: project.name })} className="size-8" onClick={() => newSession({ pc: project.machine, project: project.id })} /> : null}
          {more ? <IconButton icon={ChevronDown} label={open ? t('Recolher {{name}}', { name: project.name }) : t('Ver medidas e serviços de {{name}}', { name: project.name })} aria-expanded={open} aria-controls={panel} className={cn('size-8 [&_svg]:transition-transform', open && '[&_svg]:rotate-180')} onClick={toggle} /> : null}</span>}>
        {url ? <span className="flex min-w-0 items-center gap-1.5 pointer-coarse:mt-1.5"><Copy value={url} className="font-mono text-[0.76rem] text-muted"><span className="min-w-0 truncate">{shown}</span></Copy></span> : project.repo ? <span className="truncate font-mono text-[0.76rem] text-muted">{project.repo}</span> : null}
        <Origin pc={project.machine} />
        {runs || facts.length || deps?.vulnerable || (project.state && online) ? <p className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.8rem] text-muted', !runs && !facts.length && !deps?.vulnerable && '@min-[24rem]:hidden')}>
          {/* Em cartão estreito o estado desce, para o nome caber inteiro. */}
          {project.state && online ? <span className="inline-flex @min-[24rem]:hidden"><ProjectState state={project.state} /></span> : null}
          {runs ? <span className="inline-flex items-center gap-1.5">{docker ? <Brand id="docker" className="size-3.5" /> : files ? <FolderGit2 className="size-3.5" aria-hidden /> : <Server className="size-3.5" aria-hidden />}{runs}</span> : null}
          {facts.map(fact => <span key={fact}>{fact}</span>)}
          {deps?.vulnerable ? <span className="inline-flex items-center gap-1 font-medium text-danger"><CircleAlert className="size-3.5" aria-hidden />{t('{{count}} vulneráveis', { count: deps.vulnerable })}</span> : null}
        </p> : null}
        {project.available === false ? <p className="text-[0.8rem] text-danger">{heard(project.reason ?? '') || t('A pasta deste projeto não pode ser lida nesta máquina.')}</p> : null}
      </ItemCard>
      {open && more ? <OpenProject id={panel} project={project} /> : null}
    </div>
  )
}

/** A linha aberta: as quatro medidas, com que foi feito, dependências, cada serviço e os atalhos. menu: a linha que a abriu já não tem um. */
export function OpenProject({ id, project, menu = true, className }: { id?: string; project: ProjectView; menu?: boolean; className?: string }) {
  const t = useT()
  const { machines } = useMachines()
  const pc = project.machine
  const machine = useMachine(pc)
  const usage: Usage = { ...project.usage, ...useProjectUsage(pc)?.[project.id] }
  const write = machine.can.includes('sessions.write') && machine.state === 'online' && project.available !== false
  const deps = known(project.deps)
  const url = safeUrl(project.urls?.[0])
  const where = workPlace(project, machines, write)
  const terminal = machine.state === 'online' && machine.can.includes('terminal.open') && machine.features?.terminal.ready !== false
  // A lista de projetos não é relida por causa do uso: com a linha aberta, cada serviço mostra o que a máquina diz agora.
  const fresh = new Map(useUnitsNow(pc).data?.items.map(unit => [unit.id, unit]))
  const units = (project.units ?? []).map(unit => fresh.get(unit.id) ?? unit)
  const logs = units.find(unit => unit.actions.includes('logs'))
  const view = machine.can.includes('machines.view')
  return (
    <div id={id} className={cn('@container grid gap-4 border-t px-3 pb-3 pt-3', className)}>
      <Usage4 usage={usage} open={view && machine.state === 'online' ? kind => openSheet('medida', pc + '/' + measureItem(kind, project.id)) : undefined} />
      {project.stack?.length ? <Line name={t('Feito com')}><span className="flex flex-wrap gap-x-4 gap-y-1">{project.stack.map(tech => <BrandName key={tech.id} id={tech.id} name={[tech.name, tech.version].filter(Boolean).join(' ')} />)}</span></Line> : project.stack ? <Line name={t('Feito com')}><span className="text-muted">{t('Linguagem não reconhecida')}</span></Line> : null}
      {project.deps ? <Line name={t('Dependências')}>
        {!deps ? <span className="text-muted">{'unknown' in project.deps ? '– ' + whyUnknown(project.deps) : '–'}</span> : <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {deps.vulnerable ? <span className="inline-flex items-center gap-1 font-medium text-danger"><CircleAlert className="size-3.5 shrink-0" aria-hidden />{[t('{{count}} vulneráveis', { count: deps.vulnerable }), worst(deps) && '(' + worst(deps) + ')'].filter(Boolean).join(' ')}</span> : null}
          {deps.outdated ? <span className="text-muted">{t('{{count}} atrasadas', { count: deps.outdated })}</span> : null}{deps.vulnerable || deps.outdated ? null : <span className="text-muted">{t('em dia')}</span>}
          {deps.vulnerable && where ? <button type="button" onClick={() => void askForFix(project, where)} className="hit font-semibold text-accent hover:underline pointer-coarse:min-h-11">{t('Pedir a correção')}</button> : null}</span>}
      </Line> : null}
      {project.links?.length ? <Line name={t('Também em')}><span className="flex flex-wrap gap-x-4 gap-y-1">{project.links.map(link => { const found = machines.find(item => item.id === link.machine); return found ? <a key={link.machine + link.project} href={'#' + projectPath(link.machine, link.project)} className="hit inline-flex min-w-0 items-center gap-1.5 hover:underline"><span className="text-muted">{found.role === 'deploy' ? t('No ar em') : t('Código em')}</span><MachineName machine={found} className="min-w-0 shrink" /></a> : null })}</span></Line> : null}
      {units.length ? <ul aria-label={t('Serviços de {{name}}', { name: project.name })} className="divide-y border-t">{units.map(unit => <UnitRow key={unit.id} unit={unit} pc={pc} origin={false} />)}</ul> : null}
      <DevLine project={project} />
      <div className="flex flex-wrap items-center gap-2">
        {write ? <Button size="sm" variant="tonal" icon={NewSessionIcon} onClick={() => newSession({ pc, project: project.id })}>{t('Sessão')}</Button> : null}
        {terminal ? <LinkButton size="sm" icon={SquareTerminal} href={'#' + terminalPath(pc) + '?projeto=' + encodeURIComponent(project.id)}>{t('Terminal aqui')}</LinkButton> : null}
        {logs && view ? <Button size="sm" icon={ScrollText} onClick={() => openSheet('logs', pc + '/' + logs.id)}>{t('Logs')}</Button> : null}
        {url ? <LinkButton size="sm" icon={ExternalLink} href={url} target="_blank" rel="noopener noreferrer" className="@min-[30rem]:hidden">{t('Abrir')}</LinkButton> : null}
        {view ? <Button size="sm" variant="ghost" icon={HistoryIcon} onClick={() => openSheet('medida', pc + '/' + measureItem('cpu', project.id))}>{t('Histórico')}</Button> : null}
        {menu ? <ProjectMenu project={project} /> : null}
      </div>
    </div>
  )
}
const Line = ({ name, children }: { name: string; children: ReactNode }) => <div className="grid gap-x-4 gap-y-1 text-sm @min-[30rem]:grid-cols-[7rem_minmax(0,1fr)]"><span className="text-[0.8rem] text-muted">{name}</span><div className="min-w-0">{children}</div></div>

const sources = { container: msg('Contada nos contêineres.'), caddy: msg('Contada no Caddy, só do que veio pelo site.'), service: msg('Contada no serviço.'), estimate: msg('Estimativa: este sistema não conta a rede por projeto.') }
interface Cell { kind: Measure; label: string; value: string; note?: string }
/** CPU, RAM, disco e rede do projeto. "–" é "não sei", e embaixo vem o motivo. */
export function projectCells(usage: Usage): Cell[] {
  const cpu = known(usage.cpu), ram = known(usage.ram), disk = known(usage.disk), net = known(usage.net)
  const why = (item: Known<unknown> | undefined) => item && 'unknown' in item ? whyUnknown(item) : undefined
  const about = net?.source === 'estimate' ? '~' : ''
  return [
    { kind: 'cpu', label: tr('CPU'), value: cpu === undefined ? '–' : percent(cpu), note: why(usage.cpu) },
    { kind: 'ram', label: tr('RAM'), value: ram ? bytes(ram.used) : '–', note: ram ? ram.limit ? tr('limite {{size}}', { size: bytes(ram.limit) }) : undefined : why(usage.ram) },
    { kind: 'disk', label: tr('Disco'), value: disk ? bytes(disk.total) : '–', note: disk ? [disk.redo ? tr('{{size}} refazível', { size: bytes(disk.redo) }) : '', usage.disk && 'at' in usage.disk ? tr('medido {{when}}', { when: when(usage.disk.at) }) : ''].filter(Boolean).join(', ') : why(usage.disk) },
    { kind: 'net', label: tr('Rede'), value: net ? about + traffic(net.down) + ' ↓ ' + about + traffic(net.up) + ' ↑ MB/s' : '–', note: net ? tr(sources[net.source]) : why(usage.net) },
  ]
}
export function Usage4({ usage, open }: { usage: Usage; open?(kind: Measure): void }) {
  const t = useT()
  const look = 'grid min-w-0 content-start gap-0.5 rounded-lg px-2 py-1.5 text-left'
  return <div role="group" aria-label={t('Medidas')} className="-mx-1 grid grid-cols-2 gap-1 @min-[34rem]:grid-cols-4">{projectCells(usage).map(({ kind, label, value, note }) => {
    const body = <><span className="text-xs text-muted">{label}</span><strong className="text-[0.95rem] font-semibold leading-tight">{value}</strong>{note ? <span className="text-xs leading-tight text-muted">{note}</span> : null}</>
    return open ? <button key={kind} type="button" data-measure={kind} onClick={() => open(kind)} className={cn(look, 'transition-colors hover:bg-surface-2')}>{body}</button> : <div key={kind} data-measure={kind} className={look}>{body}</div>
  })}</div>
}
