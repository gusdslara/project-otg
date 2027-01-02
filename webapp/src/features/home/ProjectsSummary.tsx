import { BellRing, CircleCheck, Code, ExternalLink, FolderGit2, LoaderCircle, Rocket, Server, type LucideIcon } from 'lucide-react'
import { useMemo } from 'react'
import { Link, useLocation } from 'react-router'
import { MachineName } from '@/components/Origin'
import { LinkButton } from '@/components/ui/button'
import { Quiet } from '@/features/machines/MachineBlock'
import { Trouble, Waiting } from '@/features/machines/state'
import { AirState, useProductionNote, useProductions } from '@/features/projects/ProductionMark'
import { airOrder, airs, tallyOf, type Air, type Production, type Tally } from '@/features/projects/production'
import { ProjectState } from '@/features/projects/ProjectRow'
import type { Publication } from '@/features/projects/published'
import { placeKey, useEveryProject, type Entry } from '@/features/projects/useProjects'
import { sheetLink } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { Fleet } from '@/live/hooks'
import type { MachineView } from '@/live/machines'

const LIMIT = 6
interface Row { entry: Entry; production?: Production; publication?: Publication }
export interface ProjectsNow { rows: Row[]; sum: Tally; total: number; loading: boolean; failed: { pc: string; error: unknown; retry(): unknown }[] }

/** Os projetos das máquinas do Painel: o que está em produção (primeiro o que pede atenção) e o que roda em desenvolvimento. Os parados só entram na conta. */
export function useProjectsNow(machines: MachineView[], fleet: Fleet): ProjectsNow {
  const { entries, loading, failed } = useEveryProject(machines, fleet)
  const productions = useProductions(entries, machines)
  return useMemo(() => {
    const all = entries.filter(entry => !entry.root).map(entry => ({ entry, ...productions.get(entry.key) }))
    const weight = ({ entry, production }: Row) => production ? airOrder[production.air] : entry.places.some(place => place.state === 'failed') ? 4 : 5
    const rows = all.filter(({ entry, production, publication }) => production || publication?.owner !== 'third' && entry.places.some(place => place.state === 'running' || place.state === 'failed')).sort((a, b) => weight(a) - weight(b) || a.entry.name.localeCompare(b.entry.name))
    // A que outra parte do Painel tentou ler sem poder (desligada, ou com um OTG antigo) não é uma falha daqui.
    const able = (pc: string) => machines.some(machine => machine.id === pc && machine.state === 'online' && !machine.outdated)
    return { rows, sum: tallyOf(all), total: all.length, loading: loading && !entries.length, failed: failed.filter(item => able(item.pc)) }
  }, [entries, productions, loading, failed, machines])
}

/** A conta em uma linha: cada parte com a cor do estado e o número na frente. */
function Counts({ sum }: { sum: Tally }) {
  const t = useT()
  const parts: { id: string; tone: string; text: string; count: number }[] = [
    ...(['down', 'stopped', 'unknown', 'up'] as Air[]).map(air => ({ id: air, tone: airs[air].tone, count: sum[air], text: air === 'up' ? t('{{count}} no ar', { count: sum.up }) : air === 'down' ? t('{{count}} fora do ar', { count: sum.down }) : air === 'stopped' ? t('{{count}} parados em produção', { count: sum.stopped }) : t('{{count}} sem conferência', { count: sum.unknown }) })),
    { id: 'published', tone: 'ok', count: sum.published, text: t('{{count}} publicados para baixar', { count: sum.published }) },
    { id: 'working', tone: 'busy', count: sum.working, text: t('{{count}} rodando em desenvolvimento', { count: sum.working }) }, { id: 'idle', tone: 'muted', count: sum.idle, text: t('{{count}} parados', { count: sum.idle }) },
    { id: 'third', tone: 'muted', count: sum.third, text: t('{{count}} de terceiros', { count: sum.third }) },
  ]
  return <p data-counts className="flex flex-wrap gap-x-4 gap-y-0.5 text-[0.82rem] text-muted">{parts.filter(part => part.count).map(part => <span key={part.id} data-tone={part.tone} className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', part.id === 'down' && 'font-medium text-tone-ink')}><span aria-hidden className="size-2 shrink-0 rounded-full bg-tone" />{part.text}</span>)}</p>
}

/** No Painel: o que está no ar, o que não está e o que roda agora, com o caminho para a lista inteira. */
export function ProjectsSummary({ now, machines }: { now: ProjectsNow; machines: MachineView[] }) {
  const t = useT()
  const location = useLocation()
  const note = useProductionNote()
  const { rows, sum, total, loading, failed } = now, shown = rows.slice(0, LIMIT)
  return (
    <section aria-label={t('Resumo dos projetos')} data-home="projects" className="grid gap-2.5">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="flex min-w-0 items-center gap-2"><FolderGit2 className="size-4 text-muted" aria-hidden /><span className="truncate">{t('Projetos')}</span>{total ? <span className="font-mono text-[0.8rem] font-normal text-muted">{total}</span> : null}</h3>
        <LinkButton size="sm" href="#/projetos" icon={FolderGit2} data-tutorial="painel.projetos">{t('Ver todos os projetos')}</LinkButton>
      </div>
      {failed.map(item => <Trouble key={item.pc} error={item.error} pc={item.pc} what={t('Não deu para ler os projetos de {{machine}}.', { machine: machines.find(machine => machine.id === item.pc)?.name ?? item.pc })} retry={item.retry} />)}
      {loading ? <Waiting count={1} className="h-24" /> : !total ? failed.length ? null : <Quiet>{t('Nenhum projeto nas máquinas ligadas.')}</Quiet> : <>
        <Counts sum={sum} />
        {shown.length ? <div className="grid gap-3 rounded-xl border bg-surface px-3 py-2">{([['air', t('Em produção'), shown.filter(row => row.production)], ['work', t('Rodando em desenvolvimento'), shown.filter(row => !row.production)]] as const).map(([id, title, list]) => list.length ? (
          <div key={id} data-part={id} className="grid min-w-0">
            <h4 className="flex items-center gap-1.5 pt-1 text-xs font-medium text-muted">{id === 'air' ? <Rocket className="size-3.5" aria-hidden /> : <Code className="size-3.5" aria-hidden />}{title}</h4>
            <ul className="divide-y">{list.map(({ entry, production }) => {
              const main = entry.places[0]!, machine = machines.find(item => item.id === (production?.machine ?? main.machine)), address = production?.url?.replace(/^https?:\/\//, '').replace(/\/$/, '')
              return (
                <li key={entry.key} data-project={entry.key} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 py-1.5 text-sm">
                  <span className="flex min-w-0 basis-64 items-center justify-between gap-3 max-sm:basis-full">
                    <Link {...sheetLink(location, 'projeto', placeKey(main))} className="hit inline-flex min-w-0 items-center font-medium hover:underline pointer-coarse:min-h-11"><span className="truncate">{entry.name}</span></Link>
                    {production ? <AirState production={production} /> : main.state ? <ProjectState state={main.state} /> : null}
                  </span>
                  <span className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-x-4 gap-y-0.5 text-[0.8rem] text-muted">
                    {production?.url ? <a href={production.url} target="_blank" rel="noopener noreferrer" className="hit inline-flex min-w-0 items-center gap-1 font-mono text-[0.76rem] hover:text-ink hover:underline pointer-coarse:min-h-11"><span className="truncate">{address}</span><ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="sr-only">{t('Abrir {{name}}', { name: entry.name })}</span></a> : null}
                    {production && (production.by === 'check' || production.by === 'site' || !production.machine) ? <span className="min-w-0">{note(production, machines)}</span> : machine ? <MachineName machine={machine} className="min-w-0 shrink" /> : null}
                  </span>
                </li>
              )
            })}</ul>
          </div>
        ) : null)}</div> : <Quiet>{t('Nada em produção nem rodando agora.')}</Quiet>}
        {rows.length > LIMIT ? <p className="text-[0.82rem] text-muted">{t('e mais {{count}} na lista de projetos', { count: rows.length - LIMIT })}</p> : null}
      </>}
    </section>
  )
}

/** O resumo no topo do Painel, em telas largas: cada número leva aonde ele se resolve. */
export function Overview({ needs, running, today, online, machines, sum }: { needs: number; running: number; today: number; online: number; machines: number; sum: Tally }) {
  const t = useT()
  const items: { id: string; to: string; icon: LucideIcon; tone: string; value: string; label: string; note?: string }[] = [
    { id: 'you', to: '/sessoes?situacao=voce', icon: BellRing, tone: needs ? 'warn' : 'muted', value: String(needs), label: t('Espera você') },
    { id: 'running', to: '/sessoes?situacao=rodando', icon: LoaderCircle, tone: running ? 'busy' : 'muted', value: String(running), label: t('Em andamento') },
    { id: 'air', to: '/projetos', icon: Rocket, tone: sum.down ? 'danger' : sum.up ? 'ok' : 'muted', value: String(sum.production), label: t('Em produção'), note: sum.down ? t('{{count}} fora do ar', { count: sum.down }) : sum.up ? t('{{count}} no ar', { count: sum.up }) : undefined },
    { id: 'machines', to: '/maquinas', icon: Server, tone: online < machines ? 'warn' : 'ok', value: online + '/' + machines, label: t('Máquinas conectadas') },
    { id: 'done', to: '/sessoes?situacao=concluida', icon: CircleCheck, tone: 'muted', value: String(today), label: t('Terminou hoje') },
  ]
  return (
    <nav aria-label={t('Resumo da Home')} className="hidden gap-2 @min-[44rem]/page:grid @min-[44rem]/page:grid-cols-5">{items.map(({ id, to, icon: Icon, tone, value, label, note }) => (
      <Link key={id} to={to} data-overview={id} data-tone={tone} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] content-start items-center gap-x-2.5 rounded-xl border bg-surface px-3 py-2 @max-[56rem]/page:gap-x-2 @max-[56rem]/page:px-2.5 transition-colors hover:border-line-strong">
        <Icon className="size-4 text-tone" aria-hidden />
        <span className="flex min-w-0 items-baseline gap-2"><strong className="text-lg font-semibold leading-tight tabular-nums">{value}</strong>{note ? <span className={cn('truncate text-xs', tone === 'danger' ? 'font-medium text-tone-ink' : 'text-muted')}>{note}</span> : null}</span>
        <span className="col-start-2 text-xs leading-tight text-muted">{label}</span>
      </Link>
    ))}</nav>
  )
}
