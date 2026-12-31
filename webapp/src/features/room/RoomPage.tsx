import { Armchair, ArrowUpRight, Bot, Coffee, CornerDownRight, Crown, PanelRight } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { WorkLine } from '@/components/Progress'
import { Badge, Elapsed, PageHead, Skeletons, Tabs } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Popover } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { isBusy } from '@/features/chat/Agents'
import { isAsleep } from '@/features/cloud/moment'
import { ResourcesButton, TightLine } from '@/features/resources/TightLine'
import { newSession } from '@/features/sessions/NewSession'
import { progressSaid, useSessionProgress } from '@/features/sessions/progress'
import { SessionCard } from '@/features/sessions/SessionCard'
import { pendingBySession } from '@/features/sessions/view'
import { ListBoard } from '@/features/shell/ListBoard'
import { useMedia, WIDE } from '@/features/shell/media'
import { chatPath, NewSessionIcon } from '@/features/shell/nav'
import { sheetLink } from '@/features/shell/sheets'
import { Page } from '@/features/shell/Shell'
import { agentNames } from '@/lib/agents'
import { request } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import { ago, clock, duration, useNow } from '@/lib/time'
import type { Pending, Subagent } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useFleet, useParentTitle } from '@/live/hooks'
import { useMachines, usePerson } from '@/live/machines'
import { Helper, Person } from './Person'
import { roomOf, WINDOWS, type Desks, type Someone, type Team, type Window } from './room'

const KEY = 'otg-room-window'
const windowNames: Record<Window, string> = { '30min': msg('30 min'), '2h': msg('2 horas'), hoje: msg('Hoje') }
/** Mais que isto fora dos cubículos de uma sala vira multidão: o resto abre com um toque. */
const CROWD = 12

/** "trabalhou 12 min": sem os segundos quando já passou de um minuto. */
const workedText = (ms: number) => tr('trabalhou {{time}}', { time: ms < 60_000 ? duration(ms) : ms < 3_600_000 ? Math.round(ms / 60_000) + ' min' : duration(ms) })
const endedText = (one: Someone, now: number) => [one.at ? ago(one.at, now) : '', one.worked ? workedText(one.worked) : ''].filter(Boolean).join(' · ')

/**
 * Quem muda de lugar vai andando até ele, e quem chega aparece: a posição de antes é medida e o desenho desliza dela até a nova.
 * Sem movimento para quem pediu menos movimento, e nada se move na primeira vez.
 */
function useMoving(box: RefObject<HTMLElement | null>, order: string) {
  const places = useRef(new Map<string, { x: number; y: number }>())
  useLayoutEffect(() => {
    const root = box.current
    if (!root) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, before = places.current, now = new Map<string, { x: number; y: number }>(), base = root.getBoundingClientRect()
    for (const element of root.querySelectorAll<HTMLElement>('[data-person]')) {
      const rect = element.getBoundingClientRect(), key = element.dataset.person!, at = { x: rect.left - base.left, y: rect.top - base.top }, old = before.get(key)
      now.set(key, at)
      if (still || !before.size || typeof element.animate !== 'function') continue
      if (!old) element.animate([{ opacity: 0, transform: 'translateY(18px) scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.3,1)' })
      else if (Math.abs(old.x - at.x) + Math.abs(old.y - at.y) > 4) element.animate([{ transform: `translate(${old.x - at.x}px, ${old.y - at.y}px)`, zIndex: 5 }, { transform: 'none', zIndex: 5 }], { duration: 700, easing: 'cubic-bezier(.4,0,.2,1)' })
    }
    places.current = now
  }, [box, order])
}

/** Os subagentes de quem está aberto, pelo nome e pelo que fazem. */
function Helpers({ one }: { one: Someone }) {
  const t = useT(), { pc, id } = one.row, device = useDevice(pc), wanted = Boolean(one.row.subagentsCount)
  const { data } = useQuery({
    queryKey: ['subagents', pc, id], enabled: Boolean(device) && wanted, retry: false, staleTime: 1000, refetchInterval: one.view.situation === 'working' ? 2500 : false,
    queryFn: ({ signal }) => request<{ known?: boolean; items?: Subagent[] }>(device!, 'sessions/' + encodeURIComponent(id) + '?agents=1', undefined, { signal }),
  })
  if (!wanted) return null
  const items = data?.known ? data.items ?? [] : []
  return <div className="grid gap-1 border-t pt-2"><p className="flex items-center gap-1.5 text-xs font-medium text-muted"><Bot className="size-3.5" aria-hidden />{t('{{count}} subagentes', { count: one.row.subagentsCount! })}</p>
    {items.length ? <ul className="grid gap-1">{items.slice(0, 6).map((item, index) => <li key={item.id ?? index} className="flex min-w-0 items-center gap-2 text-[0.8rem]"><span className="min-w-0 flex-1 truncate">{item.role ?? item.name ?? item.type ?? t('Subagente')}</span><Badge tone={isBusy(item) ? 'busy' : 'done'}>{isBusy(item) ? t('Em andamento') : t('Concluído')}</Badge></li>)}</ul> : null}</div>
}

function Details({ one, asked, offline, now, onClose }: { one: Someone; asked?: Pick<Pending, 'kind'>[]; offline: boolean; now: number; onClose(): void }) {
  const t = useT(), location = useLocation(), { row, view } = one, path = chatPath(row.pc, row.id)
  return (
    <div className="grid gap-2.5">
      <SessionCard row={row} asked={asked} offline={offline} className="border-0 bg-transparent p-0" />
      {view.situation === 'done' && view.text ? <p className="line-clamp-4 text-[0.82rem] [overflow-wrap:anywhere]">{view.text}</p> : null}
      <p className="text-xs text-muted">{[row.askedAt ? t('Último pedido às {{time}}', { time: clock(row.askedAt) }) : '', one.at ? endedText(one, now) : ''].filter(Boolean).join(' · ')}</p>
      <Helpers one={one} />
      <div className="sticky -bottom-3 -mb-3 flex flex-wrap gap-2 border-t bg-surface pb-3 pt-2.5" onClick={onClose}>
        <LinkButton size="sm" variant="primary" href={'#' + path}><ArrowUpRight aria-hidden />{t('Abrir conversa')}</LinkButton>
        <Link {...sheetLink(location, 'conversa', row.pc + '/' + row.id)} className="hidden min-h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium hover:bg-surface-2 lg:inline-flex [&_svg]:size-4"><PanelRight aria-hidden />{t('Ver ao lado')}</Link>
      </div>
    </div>
  )
}

function Seat({ one, asked, offline, now }: { one: Someone; asked?: Pick<Pending, 'kind'>[]; offline: boolean; now: number }) {
  const t = useT(), [open, setOpen] = useState(false), { row, view, pose } = one, { info } = view, Icon = info.icon
  const shown = useSessionProgress(row.pc, row)
  const helpers = view.situation === 'working' ? Math.min(row.subagentsCount ?? 0, 99) : 0, parent = useParentTitle(row.pc, row.parent), resting = pose === 'resting'
  return (
    <li data-person={one.key} data-role={one.role} className="relative min-w-0 max-w-[13rem] flex-[1_1_8.5rem] sm:flex-[1_1_9.5rem]">
      <Popover open={open} onOpenChange={setOpen} className="w-[min(22rem,calc(100vw-1rem))]" trigger={
        <button type="button" data-pose={pose} data-situation={view.situation} data-tone={info.tone} className="group flex w-full flex-col items-center rounded-xl px-1.5 pb-2 pt-1 text-center transition-colors hover:bg-surface/60 data-[state=open]:bg-surface/80">
          {/* O balão diz o que a pessoa faz ou por que chama. Quem terminou não tem balão: o recado dela é o tempo. */}
          {resting ? null : <span className="mb-2 flex min-h-[2.6rem] max-w-full items-end"><span className={cn('relative flex max-w-full items-center gap-1.5 rounded-lg border bg-surface px-2 py-1 text-xs after:absolute after:-bottom-[5px] after:left-1/2 after:size-2 after:-translate-x-1/2 after:rotate-45 after:border-b after:border-r after:border-line after:bg-surface', pose === 'hand' && 'border-tone font-medium after:border-tone')}>
            <Icon aria-hidden className={cn('size-3.5 shrink-0 text-tone-ink', info.spin && 'animate-spin motion-reduce:animate-none')} /><span className="line-clamp-2 min-w-0 text-left leading-tight">{view.text || t(info.label)}</span></span></span>}
          <span className="relative block w-[6.5rem]"><Person id={row.id} agent={row.agent} pose={pose} away={view.situation === 'offline'} />
            {helpers ? <span className="absolute -right-5 bottom-0 flex items-end"><Helper id={row.id + 'a'} />{helpers > 1 ? <span className="-ml-1.5"><Helper id={row.id + 'b'} /></span> : null}{helpers > 2 ? <span className="mb-1 rounded-full border bg-surface px-1 text-[0.68rem] font-medium">+{helpers - 2}</span> : null}</span> : null}</span>
          <span className="mt-1.5 line-clamp-2 w-full text-[0.82rem] font-medium leading-snug [overflow-wrap:anywhere] group-hover:underline">{row.title}</span>
          {view.situation === 'working' && shown.progress ? <WorkLine working progress={shown.progress} text={progressSaid(shown)} label={t('Progresso de {{title}}', { title: row.title })} tone={info.tone} className="mt-1 px-1" /> : null}
          {one.role === 'lead' ? <span className="mt-0.5 inline-flex items-center gap-1 rounded-full border border-accent bg-accent-soft px-1.5 text-xs font-medium"><Crown className="size-3 shrink-0" aria-hidden />{t('Líder')}</span> : null}
          {row.parent ? <span className="flex w-full items-start justify-center gap-1 text-xs text-muted"><CornerDownRight className="mt-0.5 size-3 shrink-0" aria-hidden /><span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{parent ? t('Subagente de {{title}}', { title: parent }) : t('Subagente')}</span></span> : null}
          {helpers ? <span className="inline-flex items-center gap-1 text-xs text-muted" aria-hidden><Bot className="size-3 shrink-0" />{t('{{count}} subagentes', { count: helpers })}</span> : null}
          <span className="sr-only">{agentNames[row.agent] ?? row.agent}, {t(info.label)}{helpers ? ', ' + t('{{count}} subagentes', { count: helpers }) : ''}</span>
          <span className="w-full text-balance text-xs text-muted">{view.since ? <Elapsed since={view.situation === 'working' ? row.situationAt ?? view.since : view.since} skew={liveFor(row.pc)?.skew} /> : endedText(one, now) || t(info.label)}</span>
        </button>}>
        <Details one={one} asked={asked} offline={offline} now={now} onClose={() => setOpen(false)} />
      </Popover>
    </li>
  )
}

/** Um cubículo: a líder primeiro, com quem ela abriu ao lado. Quando a líder não está no escritório, a placa ainda diz quem é e leva até ela. */
function Cubicle({ team, children }: { team: Team; children: React.ReactNode }) {
  const t = useT(), [pc] = team.key.split('/'), known = useParentTitle(pc!, team.leadId), title = team.lead?.row.title ?? known
  const label = title ? t('Equipe de {{title}}', { title }) : t('Equipe')
  return (
    <section aria-label={label} data-team={team.leadId} className="room-cubicle min-w-0 max-w-full rounded-xl">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 pt-1.5 text-xs">
        <h3 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold"><Crown className="size-3.5 shrink-0 text-accent" aria-hidden /><span className="truncate">{label}</span></h3>
        <span className="shrink-0 text-muted">{t('{{count}} subagentes', { count: team.subs.length })}</span>
        {team.lead ? null : known ? <Link to={chatPath(pc!, team.leadId)} className="hit ml-auto shrink-0 font-medium text-accent hover:underline">{t('Abrir a líder')}</Link> : <span className="ml-auto shrink-0 text-muted">{t('A líder não está mais na lista')}</span>}
      </div>
      {children}
    </section>
  )
}

function Place({ label, detail, badges, count, resting, children }: { label: string; detail?: string; badges?: React.ReactNode; count: number; resting?: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={label} className={cn('room relative isolate min-w-0 overflow-clip rounded-2xl border', resting && 'room-lounge')} style={{ flex: `${Math.min(count, 5)} 1 ${Math.max(1.25, Math.min(count, 5)) * 11}rem` }}>
      <div className="room-wall flex items-start gap-2 px-3.5 pt-2"><h2 className="flex min-h-8 min-w-0 items-center text-sm font-semibold"><span className="truncate">{label}</span></h2>{detail ? <span className="flex min-h-8 min-w-0 shrink-[99] items-center text-xs text-muted"><span className="truncate">{detail}</span></span> : null}<span className="ml-auto flex min-h-8 shrink-0 items-center gap-1.5">{badges}</span></div>
      {children}
    </section>
  )
}

export default function RoomPage() {
  const t = useT(), fleet = useFleet(), person = usePerson(), desk = useMedia(WIDE), now = useNow(10), box = useRef<HTMLDivElement>(null)
  const [window, setWindow] = useState<Window>(() => { const kept = saved.get(KEY); return WINDOWS.find(item => item === kept) ?? '2h' }), [wide, setWide] = useState<ReadonlySet<string>>(new Set())
  const { machines } = useMachines(), asked = useMemo(() => pendingBySession(fleet.pending), [fleet.pending]), names = useMemo(() => new Map(fleet.projects.map(project => [project.pc + '/' + project.id, project.name])), [fleet.projects])
  const room = useMemo(() => roomOf(fleet.sessions, { pending: asked, offline: pc => fleet.offline.has(pc), asleep: pc => { const machine = machines.find(item => item.id === pc); return Boolean(machine && isAsleep(machine)) }, window, now }), [fleet.sessions, fleet.offline, asked, machines, window, now])
  const nameOf = (desks: Desks) => desks.project === null ? t('Conversas gerais') : names.get(desks.pc + '/' + desks.project) ?? desks.project
  const seat = (one: Someone) => <Seat key={one.key} one={one} asked={asked.get(one.key)} offline={fleet.offline.has(one.row.pc)} now={now} />
  const seats = (key: string, people: Someone[], className: string, label?: string) => {
    const shown = wide.has(key) ? people : people.slice(0, CROWD)
    return <><ul aria-label={label} className={cn('flex flex-wrap justify-center gap-x-1 gap-y-4 px-2 pb-4', className)}>{shown.map(seat)}</ul>
      {people.length > shown.length ? <div className="flex justify-center pb-3"><Button size="sm" onClick={() => setWide(new Set([...wide, key]))}>{t('Mostrar mais {{count}}', { count: people.length - shown.length })}</Button></div> : null}</>
  }
  // Sem equipe na sala, as mesas ficam como sempre, encostadas na parede. Com equipe, cada cubículo é uma divisória e quem não é de nenhuma fica na área aberta, com o nome dito.
  const inside = (desks: Desks) => !desks.teams.length ? seats(desks.key, desks.people, '-mt-7') : (
    <div className="grid min-w-0 gap-3 px-2 pb-3 pt-3">
      <div className="flex min-w-0 flex-wrap items-stretch justify-center gap-3">{desks.teams.map(team => <Cubicle key={team.key} team={team}><ul className="flex flex-wrap justify-center gap-x-1 gap-y-4 px-1.5 pb-2.5 pt-2">{[...(team.lead ? [team.lead] : []), ...team.subs].map(seat)}</ul></Cubicle>)}</div>
      {desks.solo.length ? <section aria-label={t('No mesmo projeto, sem equipe')} className="min-w-0"><h3 className="px-1 pb-1 text-center text-xs font-medium text-muted">{t('No mesmo projeto, sem equipe')}</h3>{seats(desks.key, desks.solo, 'px-0 pb-1')}</section> : null}
    </div>
  )
  useMoving(box, [...room.desks.map(desks => desks.key + ':' + desks.people.map(one => one.key).join()), room.resting.map(one => one.key).join(), [...wide].join()].join('|'))
  const said = [room.working ? t('{{count}} trabalhando', { count: room.working }) : '', room.calling ? t('{{count}} esperam você', { count: room.calling }) : '', room.stopped ? t('{{count}} paradas', { count: room.stopped }) : '', room.resting.length ? t('{{count}} terminaram', { count: room.resting.length }) : ''].filter(Boolean).join(' · ')
  const start = person.may('sessions.write') ? <Button variant="primary" icon={NewSessionIcon} onClick={() => newSession()}>{t('Novo agente')}</Button> : null, loading = fleet.loading && !fleet.sessions.length, several = fleet.devices.length > 1
  return (
    <Page width="max-w-[100rem]" className="gap-4">
      <PageHead title={t('Escritório')} subtitle={loading ? t('Carregando…') : said || t('Ninguém trabalhando agora')}><ListBoard value="escritorio" /><ResourcesButton fleet={fleet} />{desk ? start : null}</PageHead>
      {loading ? <Skeletons count={3} className="h-56" /> : (
        <div ref={box} className="grid min-w-0 gap-4">
          <TightLine fleet={fleet} />
          {room.desks.length ? <div className="flex min-w-0 flex-wrap items-stretch gap-3">{room.desks.map(desks => (
            <Place key={desks.key} label={nameOf(desks)} detail={several ? desks.pcName : undefined} count={desks.people.length} badges={<>{desks.calling ? <Badge tone="warn">{t('{{count}} esperam você', { count: desks.calling })}</Badge> : null}{desks.working ? <Badge tone="busy">{t('{{count}} trabalhando', { count: desks.working })}</Badge> : null}</>}>{inside(desks)}</Place>
          ))}</div> : (
            <section className="room relative isolate overflow-clip rounded-2xl border text-center"><div className="room-wall mb-6" /><div className="px-4 pb-10"><Armchair className="mx-auto mb-3 size-6 text-muted" aria-hidden /><h2 className="font-semibold">{t('As mesas estão vazias')}</h2>
              <p className="mx-auto mb-4 mt-1 max-w-sm text-sm text-muted">{t('Quando um agente começar a trabalhar, ele aparece aqui na mesa do projeto dele.')}</p>{start}</div></section>
          )}
          <div className="flex min-w-0"><Place resting label={t('Terminaram há pouco')} count={5} badges={<Tabs<Window> label={t('Mostrar quem terminou')} value={window} items={WINDOWS.map(id => ({ id, label: t(windowNames[id]) }))} onChange={next => { saved.set(KEY, next); setWindow(next) }} />}>
            {room.resting.length ? seats('~', room.resting, 'pt-2') : <p className="flex items-center justify-center gap-2 px-4 pb-8 pt-4 text-sm text-muted"><Coffee className="size-4" aria-hidden />{t('Ninguém terminou neste período.')}</p>}</Place></div>
        </div>
      )}
    </Page>
  )
}
