import { Armchair, ArrowRight } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router'
import { MachineName } from '@/components/Origin'
import { Empty, PageHead, Skeletons, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { isAsleep } from '@/features/cloud/moment'
import { useBoard } from '@/features/kanban/api'
import { newSession } from '@/features/sessions/NewSession'
import { pendingBySession } from '@/features/sessions/view'
import { ListBoard } from '@/features/shell/ListBoard'
import { useMedia, WIDE } from '@/features/shell/media'
import { NewSessionIcon } from '@/features/shell/nav'
import { Page } from '@/features/shell/Shell'
import { msg, useLanguage, useT } from '@/lib/i18n'
import { saved, useStore } from '@/lib/store'
import { useNow } from '@/lib/time'
import { pcFilter, useFleet } from '@/live/hooks'
import { byReach, useMachines, usePerson } from '@/live/machines'
import { MachineRoom } from './MachineRoom'
import { cardQueue, floorsOf, roomOf, WINDOWS, type Window } from './room'

const KEY = 'otg-room-window'
const windowNames: Record<Window, string> = { '30min': msg('30 min'), '2h': msg('2 horas'), hoje: msg('Hoje') }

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

/** Agentes: uma parte por máquina, com o peso dela, os projetos em que há alguém trabalhando e a fila. */
export default function RoomPage() {
  const t = useT(), fleet = useFleet(), person = usePerson(), desk = useMedia(WIDE), now = useNow(10), box = useRef<HTMLDivElement>(null), chosen = useStore(pcFilter), { data: board } = useBoard()
  const [window, setWindow] = useState<Window>(() => { const kept = saved.get(KEY); return WINDOWS.find(item => item === kept) ?? '2h' })
  const { machines } = useMachines(), asked = useMemo(() => pendingBySession(fleet.pending), [fleet.pending]), names = useMemo(() => new Map(fleet.projects.map(project => [project.pc + '/' + project.id, project.name])), [fleet.projects])
  const spoken = useLanguage()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as frases saem traduzidas daqui: o idioma da conta pode chegar depois
  const room = useMemo(() => roomOf(fleet.sessions, { pending: asked, offline: pc => fleet.offline.has(pc), asleep: pc => { const machine = machines.find(item => item.id === pc); return Boolean(machine && isAsleep(machine)) }, window, now }), [fleet.sessions, fleet.offline, asked, machines, window, now, spoken])
  const mine = machines.filter(machine => !chosen || machine.id === chosen).sort(byReach), byId = new Map(mine.map(machine => [machine.id, machine]))
  // A desligada só ocupa lugar quando há alguém nela; as outras viram uma linha no fim.
  const floors = floorsOf(room, mine.map(machine => machine.id)), shown = floors.filter(floor => floor.people || floor.resting.length || chosen || byId.get(floor.pc)!.state === 'online'), off = floors.filter(floor => !shown.includes(floor))
  const nameOf = (pc: string, project: string | null) => project === null ? t('Conversas gerais') : names.get(pc + '/' + project) ?? project
  useMoving(box, [...room.desks.map(desks => desks.key + ':' + desks.people.map(one => one.key).join()), room.resting.map(one => one.key).join()].join('|'))
  const said = [room.working ? t('{{count}} trabalhando', { count: room.working }) : '', room.calling ? t('{{count}} esperam você', { count: room.calling }) : '', room.stopped ? t('{{count}} paradas', { count: room.stopped }) : '', room.resting.length ? t('{{count}} terminaram', { count: room.resting.length }) : ''].filter(Boolean).join(' · ')
  const start = person.may('sessions.write') ? <Button variant="primary" icon={NewSessionIcon} onClick={() => newSession()}>{t('Novo agente')}</Button> : null, loading = fleet.loading && !fleet.sessions.length
  return (
    <Page width="max-w-[120rem]" className="gap-4">
      <PageHead title={t('Agentes')} subtitle={loading ? t('Carregando…') : said || t('Ninguém trabalhando agora')}><ListBoard value="escritorio" />
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 max-sm:w-full max-sm:justify-between"><span aria-hidden className="text-[0.8rem] text-muted">{t('Terminaram:')}</span><Tabs<Window> label={t('Mostrar quem terminou')} value={window} items={WINDOWS.map(id => ({ id, label: t(windowNames[id]) }))} onChange={next => { saved.set(KEY, next); setWindow(next) }} /></div>{desk ? start : null}</PageHead>
      {loading ? <Skeletons count={3} className="h-56" /> : !mine.length ? <Empty icon={Armchair} title={t('As mesas estão vazias')} action={start}>{t('Quando um agente começar a trabalhar, ele aparece aqui, na máquina e no projeto dele.')}</Empty> : (
        <div ref={box} className="grid min-w-0 gap-4">
          <div className="flex min-w-0 flex-wrap items-stretch gap-4">{shown.map(floor => <MachineRoom key={floor.pc} machine={byId.get(floor.pc)!} floor={floor} fleet={fleet} asked={asked} cards={cardQueue(board?.cards ?? [], floor.pc)} nameOf={nameOf} now={now} />)}</div>
          {off.length ? <Link to="/maquinas" className="tap flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg text-[0.82rem] text-muted hover:text-ink">{off.map(floor => <MachineName key={floor.pc} machine={byId.get(floor.pc)!} className="[&>span]:whitespace-normal" />)}<ArrowRight className="size-3.5 shrink-0" aria-hidden /></Link> : null}
        </div>
      )}
    </Page>
  )
}
