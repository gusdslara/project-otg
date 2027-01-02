import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, CircleAlert, CircleX, ExternalLink, FolderGit2, Hand, Plus, Search, SquareKanban, TriangleAlert } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { Plate } from '@/components/Brand'
import { Copy } from '@/components/Copy'
import { Origin } from '@/components/Origin'
import { Empty, Input, PageHead, Select, Skeletons, Tabs } from '@/components/ui/basics'
import { Button, IconButton, LinkButton } from '@/components/ui/button'
import { isAsleep } from '@/features/cloud/moment'
import { useBoard } from '@/features/kanban/api'
import { tally } from '@/features/kanban/model'
import { Trouble } from '@/features/machines/state'
import { newSession } from '@/features/sessions/NewSession'
import { NewSessionIcon, useAddressParams } from '@/features/shell/nav'
import { sheetLink } from '@/features/shell/sheets'
import { Page, PcFilter } from '@/features/shell/Shell'
import type { ProjectUsage } from '@/lib/contract'
import { bytes, percent, traffic } from '@/lib/format'
import { heard } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import { known } from '@/lib/measures'
import { useStore } from '@/lib/store'
import { cn, safeUrl } from '@/lib/utils'
import { pcFilter, useFleet } from '@/live/hooks'
import { useMachine, useMachines, useProjectUsage } from '@/live/machines'
import { ProjectMenu } from './actions'
import { addProject, canAdd } from './AddProject'
import { AirState, ProductionMark, useProductions } from './ProductionMark'
import { isOut, kindNames, kindOrder, type Publication } from './published'
import { kindIcons, KindMarks, PlacesLine } from './PublishedAt'
import { airs, tallyOf, type Air, type Production, type Tally } from './production'
import { OpenProject, ProjectState, type ProjectView } from './ProjectRow'
import { placeKey, useEveryProject, type Entry } from './useProjects'

type Order = 'uso' | 'cpu' | 'disco' | 'rede' | 'avisos' | 'nome'
const orders: { id: Order; label: string }[] = [{ id: 'uso', label: msg('RAM') }, { id: 'cpu', label: msg('CPU') }, { id: 'disco', label: msg('Disco') }, { id: 'rede', label: msg('Rede') }, { id: 'avisos', label: msg('Avisos') }, { id: 'nome', label: msg('Nome') }]
type Group = 'air' | 'out' | 'work' | 'idle' | 'unknown' | 'third' | 'folders'
const groups: { id: Group; label: string }[] = [{ id: 'air', label: msg('Em produção') }, { id: 'out', label: msg('Publicados para baixar') }, { id: 'work', label: msg('Em desenvolvimento') }, { id: 'idle', label: msg('Parados') }, { id: 'unknown', label: msg('Sem estado') }, { id: 'third', label: msg('De terceiros') }, { id: 'folders', label: msg('Pastas') }]
/** Os que ficam recolhidos quando há outra coisa para ver: o título diz quantos são. */
const quiet: Group[] = ['idle', 'third', 'folders']
/** Colunas que só cabem a partir de 56rem. Abaixo disso o que elas dizem desce para dentro da linha, e a tabela é a mesma. */
const WIDE = 'hidden @min-[56rem]:table-cell', NARROW = '@min-[56rem]:hidden'

const total = (entry: Entry, of: (usage: ProjectUsage) => number | undefined) => entry.places.reduce((sum, place) => sum + (place.usage && of(place.usage) || 0), 0)
/** Pela leitura da lista, e não pela de cada segundo: com ela as linhas trocariam de lugar debaixo do dedo. */
const weights: Record<Exclude<Order, 'nome' | 'avisos'>, (entry: Entry) => number> = {
  uso: entry => total(entry, usage => known(usage.ram)?.used), cpu: entry => total(entry, usage => known(usage.cpu)), disco: entry => total(entry, usage => known(usage.disk)?.total),
  rede: entry => total(entry, usage => { const net = known(usage.net); return net && net.down + net.up }),
}
/** Em que parte da lista ele entra. Em produção é o que tem endereço na web, esteja no ar ou não; o que só se baixa vem à parte, e o de outra pessoa também, a menos que uma máquina daqui o sirva. */
function groupOf(entry: Entry, production: Production | undefined, publication: Publication | undefined): Group {
  if (entry.root) return 'folders'
  const states = entry.places.map(place => place.state)
  if (production) return 'air'
  if (publication?.owner === 'third') return 'third'
  if (isOut(publication)) return 'out'
  return states.some(state => state === 'running' || state === 'failed') ? 'work' : states.some(state => state === 'stopped') ? 'idle' : 'unknown'
}
interface Notes { vulnerable: number; outdated: number; failed: boolean; /** A última publicação não respondeu na conferência. */ silent: boolean; /** Outro endereço dele que não responde. */ mute?: string; gone?: string; you: number }

/** Todos os projetos das máquinas ao alcance: um por linha, mesmo o que está em duas. A seta abre no lugar; o nome abre ao lado. */
export default function ProjectsPage() {
  const t = useT()
  const fleet = useFleet(true)
  const { machines: all, loading: finding } = useMachines()
  const chosen = useStore(pcFilter)
  const [params, set] = useAddressParams()
  const [term, setTerm] = useState('')
  const [open, setOpen] = useState('')
  const [shut, setShut] = useState<Partial<Record<Group, boolean>>>({})
  const board = useBoard()
  const place = params.get('maquina') ?? chosen
  const { entries, loading, failed } = useEveryProject(all, fleet)
  const productions = useProductions(entries, all)
  const here = place ? entries.filter(entry => entry.places.some(item => item.machine === place)) : entries
  const machine = all.find(item => item.id === place), count = here.filter(entry => !entry.root).length

  const made = params.get('feito') ?? '', warned = params.get('aviso') === '1'
  const order = orders.find(item => item.id === params.get('ordem'))?.id ?? 'uso'
  const techs = [...new Map(here.flatMap(entry => entry.places.flatMap(item => item.stack ?? [])).map(tech => [tech.id, tech.name]))].sort((a, b) => a[1].localeCompare(b[1]))
  const notesOf = (entry: Entry, production?: Production, publication?: Publication): Notes => {
    const ids = new Set(entry.places.map(item => item.id)), repos = new Set(entry.places.flatMap(item => item.repo ?? []))
    // As mesmas dependências nos dois lugares são um aviso só.
    const deps = entry.places.map(item => known(item.deps)), most = (of: 'vulnerable' | 'outdated') => Math.max(0, ...deps.map(item => item?.[of] ?? 0))
    const gone = entry.places.find(item => item.available === false)
    const mute = publication?.places.find(item => item.check?.ok === false && item.url !== production?.url)?.name
    return { ...(mute ? { mute } : {}), vulnerable: most('vulnerable'), outdated: most('outdated'), failed: entry.places.some(item => item.state === 'failed'), silent: production?.air === 'down' && production.by === 'check', gone: gone && (heard(gone.reason ?? '') || t('A pasta deste projeto não pode ser lida nesta máquina.')),
      you: tally(board.data?.cards.filter(card => ids.has(card.project.id) || card.project.repo && repos.has(card.project.repo)) ?? []).you }
  }
  const alarm = (notes: Notes) => Number(notes.failed || notes.silent || Boolean(notes.mute)) * 1000 + Number(Boolean(notes.gone)) * 500 + notes.vulnerable * 10 + notes.you
  const wanted = term.trim().toLocaleLowerCase()
  const everyone = here.map(entry => ({ entry, production: productions.get(entry.key)?.production, publication: productions.get(entry.key)?.publication }))
  // As abas vêm do que as máquinas contam: um tipo sem projeto nenhum não tem aba, e sem tipo nenhum não há abas.
  const kindCounts = kindOrder.flatMap(kind => { const count = everyone.filter(row => !row.entry.root && row.publication?.kinds.includes(kind)).length; return count ? [{ kind, count }] : [] })
  const type = kindOrder.find(kind => kind === params.get('tipo'))
  const rows = everyone.map(row => ({ ...row, notes: notesOf(row.entry, row.production, row.publication), group: groupOf(row.entry, row.production, row.publication) }))
    .filter(({ publication }) => !type || publication?.kinds.includes(type))
    .filter(({ entry, notes }) => (!wanted || entry.places.some(item => (entry.name + ' ' + item.name + ' ' + (item.repo ?? '')).toLocaleLowerCase().includes(wanted)))
      && (!made || entry.places.some(item => item.stack?.some(tech => tech.id === made))) && (!warned || alarm(notes) > 0))
    .sort((a, b) => (order === 'nome' ? 0 : order === 'avisos' ? alarm(b.notes) - alarm(a.notes) : weights[order](b.entry) - weights[order](a.entry)) || a.entry.name.localeCompare(b.entry.name))
  const filtering = Boolean(wanted || made || warned || type)
  const sum = tallyOf(everyone)
  const places = new Set(here.flatMap(entry => entry.places.map(item => item.machine)))
  const able = all.filter(item => canAdd(item) && (!place || item.id === place)), adders = able.length ? able : place ? [] : all.filter(canAdd)
  const clear = () => { setTerm(''); set('feito', null); set('aviso', null); set('tipo', null) }
  const first = <div className="flex flex-wrap justify-center gap-2"><Button variant="primary" onClick={() => void addProject(adders, 'clone', place)}>{t('Clonar um repositório')}</Button><Button onClick={() => void addProject(adders, 'add', place)}>{t('Usar uma pasta')}</Button></div>

  return (
    <Page width="max-w-6xl" className="gap-5">
      <PageHead title={t('Projetos')} subtitle={count ? places.size > 1 ? t('{{projects}} em {{machines}}', { projects: t('{{count}} projetos', { count }), machines: t('{{count}} máquinas', { count: places.size }) }) : t('{{count}} projetos', { count }) : undefined}>
        <div className="lg:hidden"><PcFilter fleet={fleet} /></div>{params.get('maquina') ? <Button size="sm" onClick={() => set('maquina', '')}>{t('Ver todas as máquinas')}</Button> : null}
        <LinkButton href="#/quadro" variant="ghost" icon={SquareKanban}>{t('GitHub Projects')}</LinkButton>
        {adders.length ? <Button variant="primary" icon={Plus} data-tutorial="projetos.adicionar" aria-label={t('Adicionar projeto')} onClick={() => void addProject(adders, 'clone', place)}>{t('Projeto')}</Button> : null}
      </PageHead>
      {here.length || filtering ? <div className="flex flex-wrap items-center gap-2">
        <label data-tutorial="projetos.busca" className="relative min-w-0 flex-1 basis-60 max-sm:basis-48"><span className="sr-only">{t('Buscar projeto ou repositório')}</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><Input type="search" className="pl-9" placeholder={t('Buscar projeto ou repositório')} value={term} onChange={event => setTerm(event.target.value)} /></label>
        {techs.length > 1 || made ? <Select aria-label={t('Linguagem ou framework')} className="w-auto min-w-0 max-w-full flex-1 basis-36 max-sm:order-1 sm:max-w-56" value={made} onChange={event => set('feito', event.target.value)}><option value="">{t('Linguagem')}</option>{techs.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select> : null}
        <Select aria-label={t('Ordenar por')} className="w-auto min-w-0 flex-1 basis-36 max-sm:order-1 sm:max-w-48" value={order} onChange={event => set('ordem', event.target.value === 'uso' ? null : event.target.value)}>{orders.map(item => <option key={item.id} value={item.id}>{t('Ordenar: {{by}}', { by: t(item.label) })}</option>)}</Select>
        <Button aria-pressed={warned} variant={warned ? 'tonal' : 'outline'} icon={TriangleAlert} aria-label={t('Só com aviso')} title={t('Só com aviso')} onClick={() => set('aviso', warned ? null : '1')}><span className="max-sm:hidden">{t('Só com aviso')}</span></Button>
      </div> : null}
      {kindCounts.length || type ? <Tabs label={t('Tipo de projeto')} className="min-h-9 max-w-full justify-self-start pointer-coarse:min-h-12 max-sm:w-full" value={type ?? ''} onChange={value => set('tipo', value || null)} items={[{ id: '', label: <>{t('Todos')}<Count>{count}</Count></> }, ...kindCounts.map(({ kind, count: many }) => { const Icon = kindIcons[kind]; return { id: kind as string, label: <><Icon aria-hidden />{t(kindNames[kind])}<Count>{many}</Count></> } }), ...(type && !kindCounts.some(item => item.kind === type) ? [{ id: type as string, label: <>{t(kindNames[type])}<Count>0</Count></> }] : [])]} /> : null}
      {failed.filter(item => !place || item.pc === place).map(item => <Trouble key={item.pc} error={item.error} pc={item.pc} what={t('Não deu para ler os projetos de {{machine}}.', { machine: all.find(other => other.id === item.pc)?.name ?? item.pc })} retry={item.retry} />)}
      {(loading || finding) && !here.length ? <Skeletons className="h-24" />
        : !here.length ? failed.length ? null : machine && machine.state !== 'online' ? <Empty icon={FolderGit2} title={isAsleep(machine) ? t('{{machine}} não está ligada agora', { machine: machine.name }) : t('{{machine}} está sem conexão', { machine: machine.name })}>{t('Os projetos dela aparecem quando ela voltar.')}</Empty>
          : !place && all.length && all.every(item => item.state !== 'online') ? <Empty icon={FolderGit2} title={t('Nenhuma máquina conectada')}>{t('Os projetos aparecem quando uma máquina conectar.')}</Empty>
          : <Empty icon={FolderGit2} title={place ? t('Nenhum projeto nesta máquina') : t('Nenhum projeto ainda')} action={adders.length ? first : null}>{adders.length ? t('Traga um repositório ou aponte uma pasta que já existe. O OTG não muda nada dentro dela.') : t('Quem administra as máquinas pode pôr um projeto aqui.')}</Empty>
        : !rows.length ? <Empty icon={FolderGit2} title={t('Nenhum projeto encontrado')} action={<Button onClick={clear}>{t('Limpar filtros')}</Button>}>{t('Tente outro nome ou tire um filtro.')}</Empty>
        : <div className="@container min-w-0"><table className="w-full border-collapse text-sm">
          <caption className="sr-only">{t('Projetos')}</caption>
          <thead className="hidden text-[0.8rem] text-muted @min-[56rem]:table-header-group"><tr className="border-b">
            <Head by="nome" order={order} set={set}>{t('Projeto')}</Head><th scope="col" className="px-2 py-2 text-left font-medium">{t('Onde')}</th>
            <Head by="cpu" right order={order} set={set}>{t('CPU')}</Head><Head by="uso" right order={order} set={set}>{t('RAM')}</Head><Head by="disco" right order={order} set={set}>{t('Disco')}</Head><Head by="rede" right order={order} set={set}>{t('Rede')}</Head>
            <Head by="avisos" order={order} set={set}>{t('Avisos')}</Head><th scope="col"><span className="sr-only">{t('Ações')}</span></th>
          </tr></thead>
          {groups.map(group => {
            const list = rows.filter(row => row.group === group.id)
            if (!list.length) return null
            // Os parados ficam recolhidos quando há outra coisa para ver. Com um filtro ligado, o que ele achou nunca fica escondido.
            const closed = (shut[group.id] ?? (quiet.includes(group.id) && rows.some(row => !quiet.includes(row.group)))) && !filtering
            return (
              <tbody key={group.id} data-group={group.id}>
                <tr><th scope="rowgroup" colSpan={8} className="pb-1 pt-4 text-left font-normal"><h2 data-tutorial="projetos.grupo" className="flex flex-wrap items-center gap-x-3"><button type="button" aria-expanded={!closed} disabled={filtering} onClick={() => setShut({ ...shut, [group.id]: !closed })} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg pr-2 pointer-coarse:min-h-11"><ChevronRight aria-hidden className={cn('size-4 text-muted transition-transform', !closed && 'rotate-90')} />{t(group.label)}<span className="font-mono text-[0.8rem] font-normal text-muted">{list.length}</span></button>{group.id === 'air' && !filtering ? <AirSummary sum={sum} /> : null}</h2></th></tr>
                {closed ? null : list.map(({ entry, notes, production, publication }) => <Row key={entry.key} entry={entry} notes={notes} production={production} publication={publication} open={open === entry.key} toggle={() => setOpen(open === entry.key ? '' : entry.key)} />)}
              </tbody>
            )
          })}
        </table></div>}
    </Page>
  )
}

function Head({ by, order, set, right, children }: { by: Order; order: Order; set(key: string, value: string | null): void; right?: boolean; children: ReactNode }) {
  const on = order === by, Icon = by === 'nome' ? ArrowUp : ArrowDown
  return <th scope="col" aria-sort={on ? by === 'nome' ? 'ascending' : 'descending' : undefined} className={cn('px-2 py-1 font-medium', right ? 'text-right' : 'text-left')}><button type="button" onClick={() => set('ordem', by === 'uso' ? null : by)} className={cn('inline-flex min-h-8 items-center gap-1 rounded hover:text-ink pointer-coarse:min-h-11 pointer-coarse:min-w-11', right && 'justify-end', on && 'text-ink')}>{children}{on ? <Icon className="size-3.5" aria-hidden /> : null}</button></th>
}

const Count = ({ children }: { children: ReactNode }) => <span className="font-mono text-[0.72rem] font-normal text-muted">{children}</span>

function Row({ entry, notes, production, publication, open, toggle }: { entry: Entry; notes: Notes; production?: Production; publication?: Publication; open: boolean; toggle(): void }) {
  const t = useT()
  const location = useLocation()
  const panel = useId()
  const main = entry.places[0]!
  const machine = useMachine(main.machine)
  const [seen, setSeen] = useState('')
  const shown = entry.places.find(place => placeKey(place) === seen) ?? main
  const { machines } = useMachines()
  const urls = entry.places.flatMap(place => place.urls ?? []).map(url => safeUrl(url)).filter(url => url !== undefined), url = urls[0] ?? production?.url
  const stack = entry.places.find(place => place.stack?.length)?.stack?.[0]
  // Conversar é onde se programa; sem uma máquina dessas, em qualquer uma que deixe.
  const free = entry.places.filter(place => { const found = machines.find(item => item.id === place.machine); return found?.state === 'online' && found.can.includes('sessions.write') && place.available !== false })
  const talk = free.find(place => machines.find(item => item.id === place.machine)?.role !== 'deploy') ?? free[0]
  const more = entry.places.some(place => place.state !== undefined), online = machine.state === 'online'
  const cell = (kind: keyof ProjectUsage) => <td className={cn(WIDE, 'px-2 py-3 text-right align-top')}>{entry.places.map(place => <Use key={placeKey(place)} place={place} kind={kind} />)}</td>
  return (
    <>
      <tr data-project={entry.key} className={cn('border-t align-top transition-colors hover:bg-surface-2/50', open && 'bg-surface-2/50')}>
        <th scope="row" className="w-full max-w-0 py-3 pl-1 pr-2 text-left font-normal @min-[56rem]:w-[27%]">
          <div className="flex min-w-0 items-start gap-3">
            <Plate id={stack?.id ?? 'folder'} name={stack?.name ?? t('Projeto')} />
            <div className="grid min-w-0 flex-1 gap-1.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 pointer-coarse:-mt-3"><Link {...sheetLink(location, 'projeto', placeKey(main))} data-tutorial="projetos.abrir" className="hit min-w-0 rounded font-medium leading-snug [overflow-wrap:anywhere] hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{entry.name}</Link>{publication ? <KindMarks kinds={publication.kinds} /> : null}{production ? <AirState production={production} /> : main.state && online && !(main.state === 'stopped' && isOut(publication)) ? <ProjectState state={main.state} /> : null}</div>
              {url ? <span className="flex min-w-0 pointer-coarse:mb-1.5 pointer-coarse:mt-2.5"><Copy value={url} className="font-mono text-[0.76rem] text-muted"><span className="min-w-0 truncate">{url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span></Copy></span> : main.repo ? <span className="truncate font-mono text-[0.76rem] text-muted">{main.repo}</span> : null}
              {production ? <ProductionMark production={production} machines={machines} /> : null}
              {publication ? <PlacesLine publication={publication} url={url} /> : null}
              <div className={cn('grid gap-1.5', NARROW)}>{entry.places.map(place => <div key={placeKey(place)} className="grid min-w-0 gap-0.5"><Where place={place} many={entry.places.length > 1} name={entry.name} /><Brief place={place} /></div>)}<Warnings notes={notes} /></div>
            </div>
          </div>
        </th>
        <td className={cn(WIDE, 'min-w-[16.5rem] px-2 py-3 align-top')}>{entry.places.map(place => <div key={placeKey(place)} className="h-12 min-w-0 overflow-hidden pointer-coarse:h-14"><Where place={place} many={entry.places.length > 1} name={entry.name} /></div>)}</td>
        {cell('cpu')}{cell('ram')}{cell('disk')}{cell('net')}
        <td className={cn(WIDE, 'min-w-40 px-2 py-3 align-top')}><Warnings notes={notes} /></td>
        <td className="w-px py-2 pl-1 align-top"><div className="flex items-center justify-end">
          {url ? <a href={url} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir {{name}}', { name: entry.name })} title={t('Abrir {{name}}', { name: entry.name })} className={cn('size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink pointer-coarse:size-11', 'hidden @min-[56rem]:grid')}><ExternalLink className="size-4" aria-hidden /></a> : null}
          {talk ? <span data-tutorial="projetos.sessao" className="hidden @min-[34rem]:inline-flex"><IconButton icon={NewSessionIcon} label={t('Nova sessão em {{name}}', { name: entry.name })} onClick={() => newSession({ pc: talk.machine, project: talk.id })} /></span> : null}
          <ProjectMenu project={shown} />
          {more ? <IconButton icon={ChevronDown} label={open ? t('Recolher {{name}}', { name: entry.name }) : t('Ver medidas e serviços de {{name}}', { name: entry.name })} aria-expanded={open} aria-controls={panel} data-tutorial="projetos.medidas" className={cn('[&_svg]:transition-transform', open && '[&_svg]:rotate-180')} onClick={toggle} /> : null}
        </div></td>
      </tr>
      {open && more ? <tr id={panel} className="bg-surface-2/50"><td colSpan={8} className="max-w-0 px-1 pb-4"><div className="grid min-w-0 gap-3 rounded-xl border bg-surface p-3">
        {entry.places.length > 1 ? <Tabs label={t('Onde ver {{name}}', { name: entry.name })} value={placeKey(shown)} onChange={setSeen} items={entry.places.map(place => ({ id: placeKey(place), label: (machines.find(item => item.id === place.machine)?.name ?? place.machine) + (entry.places.some(other => other !== place && other.machine === place.machine) ? ' · ' + place.name : '') }))} /> : null}
        <OpenProject key={placeKey(shown)} project={shown} menu={false} className="border-0 p-0" />
      </div></td></tr> : null}
    </>
  )
}

/** De onde é: a máquina, o usuário e o IP. Com dois lugares, o que cada um é. */
function Where({ place, many, name }: { place: ProjectView; many: boolean; name: string }) {
  const t = useT()
  const machine = useMachine(place.machine)
  if (!many) return <Origin pc={place.machine} />
  const what = place.state === 'live' || machine.role === 'deploy' && place.state !== 'stopped' ? t('No ar em') : machine.role === 'deploy' ? t('Também em') : t('Código em')
  return <div className="flex min-w-0 flex-wrap items-start gap-x-1.5 @min-[56rem]:flex-nowrap"><span className="shrink-0 text-[0.8rem] leading-5 text-muted">{what}</span><div className="min-w-0 flex-1 basis-full @min-[34rem]:basis-28"><Origin pc={place.machine} /></div>{place.name !== name ? <span className="min-w-0 truncate text-[0.8rem] text-muted">{place.name}</span> : null}</div>
}
const text = (kind: keyof ProjectUsage, usage: Partial<ProjectUsage> | undefined): string | undefined => {
  if (kind === 'cpu') { const cpu = known(usage?.cpu); return cpu === undefined ? undefined : percent(cpu) }
  if (kind === 'ram') { const ram = known(usage?.ram); return ram && bytes(ram.used) }
  if (kind === 'disk') { const disk = known(usage?.disk); return disk && bytes(disk.total) }
  const net = known(usage?.net)
  return net && traffic(net.down) + ' ↓ ' + traffic(net.up) + ' ↑'
}
/** O que vale mostrar: com a máquina fora só o disco continua verdade, e o que está parado não usa mais nada. */
function useShown(place: ProjectView) {
  const live = useProjectUsage(place.machine)?.[place.id]
  const online = useMachine(place.machine).state === 'online'
  const usage: Partial<ProjectUsage> = { ...place.usage, ...live }
  return (kind: keyof ProjectUsage) => (!online || place.state === 'stopped') && kind !== 'disk' ? undefined : text(kind, usage)
}
function Use({ place, kind }: { place: ProjectView; kind: keyof ProjectUsage }) {
  const value = useShown(place)(kind)
  return <div className="h-12 whitespace-nowrap pointer-coarse:h-14 leading-snug tabular-nums">{value ?? <span className="text-muted" title={tr('Sem medida')}>–</span>}</div>
}
/** As medidas em uma linha, onde a tabela não tem colunas para elas. */
function Brief({ place }: { place: ProjectView }) {
  const t = useT()
  const shown = useShown(place)
  const cpu = shown('cpu'), facts = [cpu && t('CPU {{value}}', { value: cpu }), shown('ram') && t('RAM {{value}}', { value: shown('ram')! }), shown('disk') && t('disco {{value}}', { value: shown('disk')! })].filter(Boolean)
  return facts.length ? <p className="flex flex-wrap gap-x-3 text-[0.8rem] text-muted">{facts.map(fact => <span key={fact}>{fact}</span>)}</p> : null
}
function Warnings({ notes }: { notes: Notes }) {
  const t = useT()
  if (!notes.failed && !notes.silent && !notes.mute && !notes.gone && !notes.vulnerable && !notes.outdated && !notes.you) return null
  return (
    <ul className="grid gap-0.5 text-[0.8rem] @max-[56rem]:flex @max-[56rem]:flex-wrap @max-[56rem]:gap-x-3">
      {notes.failed ? <li className="inline-flex items-center gap-1 font-medium text-danger"><CircleX className="size-3.5 shrink-0" aria-hidden />{t('um serviço caiu')}</li> : null}
      {notes.silent ? <li className="inline-flex items-center gap-1 font-medium text-danger"><CircleX className="size-3.5 shrink-0" aria-hidden />{t('não respondeu depois da última publicação')}</li> : null}
      {notes.mute ? <li className="inline-flex min-w-0 items-center gap-1 font-medium text-danger"><CircleX className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{t('{{name}} não respondeu', { name: notes.mute })}</span></li> : null}
      {notes.gone ? <li className="text-danger [overflow-wrap:anywhere]">{notes.gone}</li> : null}
      {notes.vulnerable ? <li className="inline-flex items-center gap-1 font-medium text-danger"><CircleAlert className="size-3.5 shrink-0" aria-hidden />{t('{{count}} vulneráveis', { count: notes.vulnerable })}</li> : null}
      {notes.you ? <li className="inline-flex items-center gap-1 text-warn"><Hand className="size-3.5 shrink-0" aria-hidden />{t('{{count}} precisam de você', { count: notes.you })}</li> : null}
      {notes.outdated ? <li className="text-muted">{t('{{count}} atrasadas', { count: notes.outdated })}</li> : null}
    </ul>
  )
}
/** Ao lado do título "Em produção": quantos respondem, quantos não, e de quantos não se sabe. */
function AirSummary({ sum }: { sum: Tally }) {
  const t = useT()
  const parts: [Air, number][] = [['down', sum.down], ['stopped', sum.stopped], ['unknown', sum.unknown], ['up', sum.up]]
  return <span data-summary className="flex flex-wrap items-center gap-x-3 text-[0.8rem] font-normal">{parts.filter(([, count]) => count).map(([air, count]) => <span key={air} data-tone={airs[air].tone} className={cn('whitespace-nowrap', air === 'down' ? 'font-medium text-tone-ink' : 'text-muted')}>{count} {t(airs[air].label)}</span>)}</span>
}
