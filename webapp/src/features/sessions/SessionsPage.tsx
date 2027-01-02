import { CheckCheck, ChevronRight, MessagesSquare, Search } from 'lucide-react'
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Badge, Empty, Hint, Input, Mono, PageHead, Skeletons, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Origin } from '@/components/Origin'
import { isAsleep } from '@/features/cloud/moment'
import { NeedCard } from '@/features/home/NeedCard'
import type { InboxItem } from '@/features/inbox/model'
import { useInbox } from '@/features/inbox/useInbox'
import { PendingCard } from '@/features/inbox/PendingCard'
import { InboxEntry, itemMachine } from '@/features/machines/MachineBlock'
import { ResourcesButton, TightLine } from '@/features/resources/TightLine'
import { ListBoard } from '@/features/shell/ListBoard'
import { useMedia, WIDE } from '@/features/shell/media'
import { chatPath, NewSessionIcon, useAddressParams, useAddressText } from '@/features/shell/nav'
import { useSessionSearch } from '@/features/shell/Palette'
import { Page } from '@/features/shell/Shell'
import { UsageBox } from '@/features/usage/UsagePanel'
import { agentNames } from '@/lib/agents'
import { msg, useT } from '@/lib/i18n'
import { createStore, saved, useStore } from '@/lib/store'
import { when } from '@/lib/time'
import type { Card, Situation } from '@/lib/types'
import { cn } from '@/lib/utils'
import { pcFilter, useFleet, type Row } from '@/live/hooks'
import { useMachines, usePerson } from '@/live/machines'
import { GENERAL_PROJECT } from '@/live/live'
import { FilterMenus, FilterSheet, type Filter } from './Filters'
import { newSession } from './NewSession'
import { choiceAt, choicesOf } from './places'
import { SessionCard } from './SessionCard'
import { finishAll, isStopped } from './over'
import { pendingBySession, sessionView } from './view'

// Fora do componente: voltar de uma conversa encontra os mesmos grupos abertos e a mesma rolagem.
const groupOpen = createStore(new Map<string, boolean>())
const groupLimit = createStore(new Map<string, number>())
/** ?situacao= escolhe um grupo do Painel inteiro, com as mesmas contas dele. */
const situations = { voce: { label: msg('Espera você'), group: 'needs' }, rodando: { label: msg('Em andamento'), group: 'working' }, parou: { label: msg('Pararam sem terminar'), group: 'stuck' }, concluida: { label: msg('Concluído'), group: 'finished' } } as const
type SituationFilter = keyof typeof situations
const WORKING = new Set<Situation>(['working', 'queued']), STOPPED = new Set<Situation>(['interrupted', 'offline', 'paused'])
/** Quantas terminadas ainda cabem abertas sem empurrar o resto. Acima disso o grupo começa recolhido. */
const SHORT = 10
const PAGE = 30, PAGE_GROUP = 5
const GROUPING = 'otg-sessions-group'
type Grouping = 'situacao' | 'projeto' | 'maquina'
const isGrouping = (value: unknown): value is Grouping => value === 'situacao' || value === 'projeto' || value === 'maquina'

export function SessionsPage() {
  const t = useT()
  const [params, set] = useAddressParams()
  const place = params.get('maquina') ?? ''
  const chosen = useFleet(), all = useFleet(true), filtered = useStore(pcFilter)
  // Um link que diz a máquina vale mais que o filtro do menu.
  const base = place ? all : chosen
  const fleet = useMemo(() => place ? { ...base, sessions: base.sessions.filter(row => row.pc === place), pending: base.pending.filter(item => item.pc === place), projects: base.projects.filter(item => item.pc === place) } : base, [base, place])
  const person = usePerson()
  const wide = useMedia(WIDE)
  const canStart = person.may('sessions.write')
  const { value: term, field } = useAddressText(params.get('busca') ?? '', value => set('busca', value))
  const agent = params.get('agente') ?? ''
  const project = params.get('projeto') ?? ''
  const archived = params.get('ver') === 'arquivadas'
  const wantedKind = params.get('tipo')
  const kind = wantedKind === 'geral' || wantedKind === 'projeto' ? wantedKind : ''
  const wantedSituation = params.get('situacao') ?? ''
  const situation = Object.hasOwn(situations, wantedSituation) ? wantedSituation as SituationFilter : undefined
  const [grouping, setGrouping] = useState<Grouping>(() => { const kept = saved.get(GROUPING); return isGrouping(kept) ? kept : 'situacao' })
  const deferred = useDeferredValue(term.trim())
  const search = useSessionSearch(deferred)
  const opened = useStore(groupOpen)
  const limits = useStore(groupLimit)
  const inbox = useInbox(fleet)
  const names = useMemo(() => new Map(fleet.projects.map(p => [p.pc + '/' + p.id, p.name])), [fleet.projects])
  const nameOf = (row: { pc: string; project: string; kind?: Row['kind'] }) => row.kind === 'general' || row.project === GENERAL_PROJECT ? t('Conversas gerais') : names.get(row.pc + '/' + row.project) ?? row.project
  // Um projeto é um só em todas as máquinas: escolhê-lo mostra as conversas dele em qualquer uma.
  const choices = useMemo(() => choicesOf(all.projects), [all.projects]), wantedChoice = project ? choiceAt(choices, project) : undefined
  const groupOf = useMemo(() => new Map(choices.flatMap(item => item.places.map(at => [at.pc + '/' + at.id, item]))), [choices])
  const inProject = (pc: string, id: string) => !project || (wantedChoice ? groupOf.get(pc + '/' + id) === wantedChoice : pc + '/' + id === project)
  const cardInProject = (at: Card['project']) => !project || Boolean(wantedChoice && (wantedChoice.repo && at.repo ? at.repo.toLowerCase() === wantedChoice.key : at.name === wantedChoice.name || wantedChoice.places.some(item => item.name === at.name)))
  const asked = useMemo(() => pendingBySession(fleet.pending), [fleet.pending])
  const askedOf = (row: Row) => asked.get(row.pc + '/' + row.id)
  const viewOf = (row: Row) => sessionView(row, { pending: askedOf(row), offline: fleet.offline.has(row.pc) })
  const line = (row: Row) => <SessionCard key={row.pc + row.id} row={row} asked={askedOf(row)} offline={fleet.offline.has(row.pc)} />

  const wanted = term.trim().toLocaleLowerCase()
  const matches = (title: string, agentId?: string) => (!wanted || title.toLocaleLowerCase().includes(wanted)) && (!agent || agentId === agent)
  const fits = (row: Row) => (!kind || (row.kind === 'general') === (kind === 'geral')) && inProject(row.pc, row.project) && matches(row.title + ' ' + nameOf(row) + ' ' + (agentNames[row.agent] ?? ''), row.agent)
  const keep = (item: InboxItem) => {
    if (place && itemMachine(item) !== place) return false
    if (item.kind === 'card') return kind !== 'geral' && cardInProject(item.card.project) && matches(item.card.title + ' ' + item.card.project.name, item.card.coder?.agent)
    const row = item.kind === 'session' ? item.row : item.pending.row
    return row ? fits(row) : !kind && !project && !agent && !wanted
  }
  const rows = fleet.sessions.filter(row => Boolean(row.archived) === archived && fits(row))
  const picked = situation ? inbox[situations[situation].group].filter(keep) : []
  const listed = new Set(rows.map(row => row.pc + row.id))
  const elsewhere = situation ? [] : (search.data ?? []).filter(hit => !listed.has(hit.pc + hit.session) && (!place || hit.pc === place) && (!agent || hit.agent === agent) && inProject(hit.pc, hit.project) && (!kind || (hit.project === GENERAL_PROJECT) === (kind === 'geral')))
  const total = fleet.sessions.length + (place ? 0 : fleet.hidden)
  const online = fleet.devices.length - fleet.offline.size
  const machineName = (id: string) => fleet.inventories.get(id)?.machine.name ?? fleet.devices.find(d => d.id === id)?.name ?? id
  const needs = situation || archived ? [] : inbox.needs.filter(keep)
  // Parada pelo provedor, a máquina não conta as conversas que tem: elas não sumiram, voltam quando ela ligar.
  const { machines } = useMachines(), asleep = machines.filter(machine => isAsleep(machine) && !fleet.inventories.has(machine.id) && (!(place || filtered) || (place || filtered) === machine.id))
  const sleeping = asleep.map(machine => <span key={machine.id} className="block">{t('{{machine}} não está ligada agora. As conversas dela aparecem quando ela ligar.', { machine: machine.name })}</span>)
  // As que pararam e estão à vista, para dar por terminadas de uma vez.
  const endable = archived || situation === 'rodando' || situation === 'concluida' ? [] : (situation ? picked.flatMap(item => item.kind === 'session' ? [item.row] : []) : rows)
    .filter(row => !row.archived && !fleet.offline.has(row.pc) && !row.retry && isStopped(viewOf(row).situation) && machines.find(machine => machine.id === row.pc)?.can.includes('sessions.write'))
  const empty = situation ? !picked.length : !rows.length && !needs.length

  const agents = [...new Set(fleet.sessions.map(row => String(row.agent)))]
  const chooseMachine = (id: string) => { if (!id) pcFilter.set(''); set('maquina', id); if (project && id && !wantedChoice?.places.some(at => at.pc === id)) set('projeto', '') }
  const filters: Filter[] = [
    ...(fleet.devices.length > 1 ? [{ id: 'maquina', label: t('Máquina'), all: t('Todas as máquinas'), value: place || filtered, options: fleet.devices.map(d => ({ id: d.id, label: machineName(d.id) })), onChange: chooseMachine }] : []),
    { id: 'agente', label: t('Agente'), all: t('Todos os agentes'), value: agent, options: agents.map(id => ({ id, label: agentNames[id] ?? id, brand: id })), onChange: value => set('agente', value) },
    ...(kind === 'geral' ? [] : [{ id: 'projeto', label: t('Projeto'), all: t('Todos os projetos'), value: wantedChoice?.key ?? project, options: choices.filter(item => item.places.some(at => names.has(at.pc + '/' + at.id))).map(item => ({ id: item.key, label: item.name })), onChange: (value: string) => set('projeto', value) }]),
    { id: 'situacao', label: t('Situação'), all: t('Toda situação'), value: situation ?? '', options: Object.entries(situations).map(([id, item]) => ({ id, label: t(item.label) })), onChange: value => { set('situacao', value); if (value) set('ver', '') } },
    { id: 'ver', label: t('Mostrar'), all: t('Ativas'), value: archived ? 'arquivadas' : '', options: [{ id: 'arquivadas', label: t('Arquivadas') }], onChange: value => { set('ver', value); if (value) set('situacao', '') } },
    { id: 'agrupar', label: t('Agrupar'), all: t('Por situação'), value: grouping === 'situacao' ? '' : grouping, view: true, options: [{ id: 'projeto', label: t('Por projeto') }, { id: 'maquina', label: t('Por máquina') }], onChange: value => { const next = isGrouping(value) ? value : 'situacao'; saved.set(GROUPING, next); setGrouping(next) } },
  ]
  const narrowed = Boolean(place || filtered || agent || project || situation || archived || kind)
  const clear = () => { pcFilter.set(''); for (const key of ['maquina', 'agente', 'projeto', 'situacao', 'ver', 'tipo', 'busca']) set(key, '') }
  const generals = person.may('sessions.general') || fleet.sessions.some(row => row.kind === 'general')

  /** Um grupo da lista: título, contagem e as linhas, de poucas em poucas. fold: dá para recolher. */
  const group = (key: string, label: string, list: ReactNode[], options: { count?: number; fold?: boolean; open?: boolean; page?: number; badges?: ReactNode; detail?: string; grid?: boolean } = {}) => {
    const { count = list.length, fold, page = PAGE, badges, detail, grid } = options
    const open = !fold || Boolean(wanted) || (opened.get(key) ?? options.open ?? true)
    const limit = limits.get(key) ?? page, step = Math.max(10, page)
    const head = <><span className="min-w-0 truncate font-semibold">{label}</span>{detail ? <Mono className="shrink-0">{detail}</Mono> : null}<span className="ml-auto flex items-center gap-1.5">{badges}<Mono>{count}</Mono></span></>
    return (
      <section key={key} aria-label={label} className="grid min-w-0 gap-2">
        {fold ? <h2><button type="button" aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left" onClick={() => groupOpen.set(map => new Map(map).set(key, !open))}><ChevronRight className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-90')} aria-hidden />{head}</button></h2>
          : <h2 data-tutorial="sessoes.grupo" className="flex min-h-9 items-center gap-2 px-1">{head}</h2>}
        {open ? <div data-tutorial="sessoes.lista" className={cn('grid min-w-0 items-start gap-2', grid && '@min-[52rem]/page:grid-cols-2')}>{list.slice(0, limit)}</div> : null}
        {open && list.length > limit ? <Button variant="link" size="sm" className="ml-3 justify-self-start" onClick={() => groupLimit.set(map => new Map(map).set(key, limit + step))}>{t('Mostrar mais {{count}}', { count: Math.min(step, list.length - limit) })}</Button> : null}
      </section>
    )
  }
  const recent = (a: Row, b: Row) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || Number(b.updated ?? 0) - Number(a.updated ?? 0)

  const bySituation = () => {
    const urgent = new Set(needs.flatMap(item => item.kind === 'session' ? [item.row.pc + item.row.id] : item.kind === 'pending' ? [item.pending.pc + item.pending.session] : []))
    const lists: Record<'rodando' | 'parou' | 'concluida', Row[]> = { rodando: [], parou: [], concluida: [] }
    for (const row of rows) {
      if (urgent.has(row.pc + row.id)) continue
      const view = viewOf(row)
      // A que pediu algo há dias e ninguém retomou já saiu do que "precisa de você" (Painel): fica entre as que pararam.
      lists[WORKING.has(view.situation) ? 'rodando' : STOPPED.has(view.situation) || view.info.needsYou ? 'parou' : 'concluida'].push(row)
    }
    for (const list of Object.values(lists)) list.sort(recent)
    return [
      needs.length ? group('voce', t(situations.voce.label), needs.map(item => item.kind === 'session' ? line(item.row) : <NeedCard key={item.key} item={item} />), { grid: true }) : null,
      lists.rodando.length ? group('rodando', t(situations.rodando.label), lists.rodando.map(line)) : null,
      lists.parou.length ? group('parou', t(situations.parou.label), lists.parou.map(line)) : null,
      lists.concluida.length ? group('concluida', t(situations.concluida.label), lists.concluida.map(line), { fold: true, open: lists.concluida.length <= SHORT || (!needs.length && !lists.rodando.length && !lists.parou.length) }) : null,
    ]
  }
  const byPlace = () => {
    const groups = new Map<string, Row[]>()
    for (const row of rows) { const key = grouping === 'maquina' ? row.pc : row.kind === 'general' ? '~' : groupOf.get(row.pc + '/' + row.project)?.key ?? row.pc + '/' + row.project; const list = groups.get(key); if (list) list.push(row); else groups.set(key, [row]) }
    return [...groups].map(([key, list], index) => {
      const views = new Map(list.map(row => [row, viewOf(row)]))
      const score = (row: Row) => views.get(row)!.info.needsYou ? 2 : views.get(row)!.situation === 'working' ? 1 : 0
      list.sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || score(b) - score(a) || recent(a, b))
      const attention = list.filter(row => score(row) === 2).length, working = list.filter(row => score(row) === 1).length
      return group(grouping + key, grouping === 'maquina' ? list[0]!.pcName : choices.find(item => item.key === key)?.name ?? nameOf(list[0]!), list.map(line), {
        fold: true, open: index < 3 || attention + working > 0, page: PAGE_GROUP, detail: grouping === 'projeto' && fleet.devices.length > 1 ? [...new Set(list.map(row => row.pcName))].join(' · ') : undefined,
        badges: <>{attention ? <Badge tone="warn" role="img" aria-label={t('{{count}} precisam de você', { count: attention })}>{attention}</Badge> : null}{working ? <Badge tone="busy" role="img" aria-label={t('{{count}} rodando', { count: working })}>{working}</Badge> : null}</>,
      })
    })
  }

  return (
    <Page width="max-w-5xl" className="gap-5">
      <PageHead title={t('Sessões')} subtitle={fleet.loading && !total ? t('Carregando…') : [t('{{count}} conversas', { count: total }), place ? machineName(place) : t('{{count}} máquinas conectadas', { count: online })].join(' · ')}>
        {wide ? <><ListBoard value="lista" />
          {canStart ? <Button variant="primary" icon={NewSessionIcon} data-tutorial="sessoes.nova" onClick={() => newSession()}>{t('Nova sessão')}</Button> : null}</> : null}
      </PageHead>
      <div className="flex flex-wrap items-center gap-2">
        <label data-tutorial="sessoes.busca" className="relative min-w-0 flex-1 lg:basis-64"><span className="sr-only">{t('Buscar sessão ou projeto')}</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" className="pl-9" placeholder={t('Buscar sessão ou projeto')} {...field} /></label>
        <ResourcesButton fleet={fleet} only={place || filtered || undefined} />
        {wide ? null : <span data-tutorial="sessoes.filtros" className="contents"><FilterSheet filters={filters} onClear={clear} /></span>}
        {generals ? <Tabs label={t('Tipo')} className="max-sm:w-full" value={kind} onChange={value => { set('tipo', value); if (value === 'geral') set('projeto', '') }} items={[{ id: '', label: t('Tudo') }, { id: 'projeto', label: t('Projetos') }, { id: 'geral', label: t('Gerais') }]} /> : null}
        {wide ? <div className="flex w-full flex-wrap gap-2"><span data-tutorial="sessoes.filtros" className="flex flex-wrap gap-2"><FilterMenus filters={filters} /></span>{narrowed ? <Button size="sm" variant="ghost" className="min-h-10" onClick={clear}>{t('Limpar filtros')}</Button> : null}</div> : null}
      </div>
      <TightLine fleet={fleet} only={place || filtered || undefined} />
      <UsageBox pc={place || filtered || undefined} />
      {fleet.loading && empty ? <Skeletons count={6} className="h-24" /> : null}
      {endable.length > 1 ? <div className="-mb-2 flex justify-end"><Button size="sm" icon={CheckCheck} onClick={() => void finishAll(endable)}>{t('Encerrar as {{count}} que pararam', { count: endable.length })}</Button></div> : null}
      {situation ? picked.length ? <section aria-label={t(situations[situation].label)} className="grid items-start gap-3 @min-[52rem]/page:grid-cols-2">
        {picked.map(item => item.kind === 'pending' ? <PendingCard key={item.key} item={item.pending} pc={item.pending.pc} card={item.pending.row?.cardRef} caption={{ title: item.pending.row?.title ?? t('Conversa'), where: item.pending.row ? nameOf(item.pending.row) : '' }} />
          : situation === 'voce' ? <NeedCard key={item.key} item={item} /> : <InboxEntry key={item.key} item={item} offline={fleet.offline.has(itemMachine(item) ?? '')} />)}
      </section> : null
        : archived ? rows.length ? group('arquivadas', t('Arquivadas'), [...rows].sort(recent).map(line)) : null
        : <div className="grid min-w-0 gap-5">{grouping === 'situacao' ? bySituation() : byPlace()}</div>}
      {deferred.length >= 2 && elsewhere.length ? (
        <section aria-label={t('Em todo o histórico')} className="grid gap-1"><h2 className="px-1">{t('Em todo o histórico')}</h2>
          {elsewhere.slice(0, 50).map(hit => (
            <div key={hit.pc + hit.session} className="relative grid min-h-14 content-center gap-0.5 rounded-lg px-3 py-1.5 hover:bg-surface-2">
              <Link to={chatPath(hit.pc, hit.session)} className="truncate font-medium after:absolute after:inset-0 after:rounded-lg">{hit.title}</Link><span className="truncate text-sm text-muted">{[nameOf(hit), hit.at ? when(hit.at) : '', hit.snippet].filter(Boolean).join(' · ')}</span><Origin pc={hit.pc} />
            </div>
          ))}
        </section>
      ) : null}
      {empty && !fleet.loading && !elsewhere.length ? (
        <Empty icon={MessagesSquare} title={wanted ? (search.isFetching ? t('Procurando no histórico…') : t('Nada encontrado')) : kind === 'geral' && !place && !filtered && !agent && !situation && !archived ? t('Nenhuma conversa geral ainda') : narrowed ? t('Nada com esses filtros') : asleep.length ? t('Nenhuma conversa ao alcance agora') : t('Nenhuma conversa ainda')}
          action={wanted || narrowed ? <div className="flex flex-wrap justify-center gap-2">{kind === 'geral' && canStart && !wanted ? <Button variant="primary" icon={NewSessionIcon} onClick={() => newSession({ general: true, pc: place || undefined })}>{t('Nova conversa geral')}</Button> : null}<Button onClick={clear}>{t('Limpar filtros')}</Button></div>
            : canStart ? <Button variant="primary" icon={NewSessionIcon} onClick={() => newSession({ pc: place || undefined })}>{t('Nova sessão')}</Button> : null}>
          {wanted ? t('Nenhuma conversa com “{{term}}”.', { term: term.trim() }) : kind === 'geral' ? t('Peça para instalar, verificar ou configurar algo direto numa máquina, sem escolher projeto.') : asleep.length ? sleeping : t('As conversas das suas máquinas aparecem aqui.')}
        </Empty>
      ) : null}
      {asleep.length && !empty && !fleet.loading ? <Hint className="text-center">{sleeping}</Hint> : null}
      {fleet.hidden > 0 && !wanted && !narrowed ? <Hint className="text-center">{t('Mostrando as {{shown}} mais recentes de {{total}}. Busque para encontrar as outras {{hidden}}.', { shown: fleet.sessions.length, total, hidden: fleet.hidden })}</Hint> : null}
    </Page>
  )
}
