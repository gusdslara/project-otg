import { ChevronDown, Ellipsis, Monitor, Plus, Search, WifiOff } from 'lucide-react'
import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { Badge, Dot, Mono, Skeletons, type Tone } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { sessionSituation } from '@/lib/situations'
import { tell } from '@/lib/native'
import { useStore } from '@/lib/store'
import { useNow } from '@/lib/time'
import { cn } from '@/lib/utils'
import { pcFilter, useFleet, usePcStatus, type Fleet } from '@/live/hooks'
import { SessionRow } from '@/features/sessions/SessionRow'
import { newSession, NewSessionHost } from '@/features/sessions/NewSession'
import { cardCount } from '@/features/inbox/model'
import { useInbox } from '@/features/inbox/useInbox'
import { pendingBySession, sessionView } from '@/features/sessions/view'
import { useBoard } from '@/features/kanban/api'
import { StopAll } from '@/features/kanban/StopAll'
import { CommandHost } from './CommandDialog'
import { navItems } from './nav'
import { Palette, paletteOpen } from './Palette'
import { useScrollMemory } from './scroll'
import { useCardNotices, usePush, useSessionNotices } from './notices'

export function Page({ children, width = 'max-w-6xl', className }: { children: ReactNode; width?: string; className?: string }) {
  const { pathname } = useLocation()
  const ref = useScrollMemory<HTMLDivElement>(pathname)
  return <div ref={ref} className="h-full overflow-y-auto overscroll-contain"><div className={cn('mx-auto grid content-start gap-7 px-4 pb-10 pt-5 sm:px-6 lg:px-8 lg:pt-7', width, className)}>{children}</div></div>
}

export function PcFilter({ fleet }: { fleet: Fleet }) {
  const navigate = useNavigate()
  const chosen = useStore(pcFilter)
  const name = (id: string) => fleet.inventories.get(id)?.machine.name ?? fleet.devices.find(d => d.id === id)?.name ?? id
  const online = fleet.devices.length - fleet.offline.size
  const tone: Tone = chosen ? (fleet.offline.has(chosen) ? 'error' : 'live') : online ? 'live' : 'error'
  return (
    <Menu align="start" label="Filtrar por PC" trigger={
      <Button variant="ghost" size="sm" className="min-w-0 max-w-full justify-start text-ink" aria-label={'PC: ' + (chosen ? name(chosen) : 'todos')}>
        <Dot tone={tone} /><span className="truncate">{chosen ? name(chosen) : fleet.devices.length === 1 ? name(fleet.devices[0]!.id) : 'Todos os PCs'}</span>
        {!chosen && fleet.devices.length > 1 ? <Mono className="text-xs">{online}/{fleet.devices.length}</Mono> : null}<ChevronDown className="text-muted" />
      </Button>}>
      {fleet.devices.length > 1 ? <><MenuItem checked={!chosen} onSelect={() => pcFilter.set('')}>Todos os PCs</MenuItem><MenuSeparator /></> : null}
      {fleet.devices.map(device => {
        const inventory = fleet.inventories.get(device.id)
        const offline = fleet.offline.has(device.id)
        const running = inventory?.sessions.filter(session => sessionSituation(session) === 'working').length ?? 0
        return offline
          ? <MenuItem key={device.id} icon={WifiOff} hint="Offline · ver como conectar" onSelect={() => void navigate('/pcs/' + encodeURIComponent(device.id))}>{name(device.id)}</MenuItem>
          : <MenuItem key={device.id} icon={Monitor} checked={chosen === device.id} onSelect={() => pcFilter.set(chosen === device.id ? '' : device.id)}
              hint={[inventory?.pending.length ? inventory.pending.length + ' precisam de você' : '', running ? running + ' em andamento' : ''].filter(Boolean).join(' · ') || 'Online'}>{name(device.id)}</MenuItem>
      })}
    </Menu>
  )
}

/** Diz se a tela está ao vivo, atualizando por consulta, reconectando ou sem rede. */
function SyncLine({ fleet }: { fleet: Fleet }) {
  const chosen = useStore(pcFilter)
  const pc = chosen || fleet.devices.find(d => !fleet.offline.has(d.id))?.id || fleet.devices[0]?.id
  const status = usePcStatus(pc)
  const now = useNow(5)
  const online = useOnline()
  const seconds = Math.max(0, Math.round((now - status.lastSync) / 1000))
  const [tone, text]: [Tone, string] = !online ? ['error', 'Sem internet']
    : status.error ? ['error', status.error + ' · tentando de novo']
    : status.link === 'live' ? ['live', 'Ao vivo']
    : status.link === 'reconnecting' ? ['warn', 'Reconectando…']
    : status.link === 'unsupported' ? [seconds > 20 ? 'warn' : 'live', seconds < 8 ? 'Atualizado agora' : 'Atualizado há ' + seconds + ' s'] : ['idle', 'Conectando…']
  return <span role="status" className="flex min-w-0 items-center gap-2 text-xs text-muted"><Dot tone={tone} className="ring-0" /><span className="truncate">{text}</span></span>
}
function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update); window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  return online
}

function Banner() {
  const online = useOnline()
  if (online) return null
  return <p role="status" className="flex items-center justify-center gap-2 bg-warn-soft px-4 py-1.5 text-center text-sm"><WifiOff className="size-4 text-warn" aria-hidden />Sem internet. O que você vê é a última atualização.</p>
}

export function Shell() {
  const fleet = useFleet()
  const board = useBoard()
  const { pathname } = useLocation()
  const inChat = pathname.startsWith('/s/')
  useSessionNotices(fleet.inventories)
  usePush()
  useCardNotices(board.data?.cards)
  // O selo da Entrada e o do ícone do app contam todos os PCs, mesmo com o filtro em um só: um pedido nunca fica sem aviso.
  const inbox = useInbox(useFleet(true))
  const attention = inbox.needs.length
  useEffect(() => { tell('setBadge', attention ? String(attention) : '') }, [attention])
  const counts: Record<string, number> = { '/': attention, '/kanban': cardCount(inbox.needs) }
  const asked = useMemo(() => pendingBySession(fleet.pending), [fleet.pending])
  const recent = useMemo(() => {
    const rank = (row: Fleet['sessions'][number]) => {
      const { situation, info } = sessionView(row, { pending: asked.get(row.pc + '/' + row.id), offline: fleet.offline.has(row.pc) })
      return info.needsYou ? 3 : situation === 'working' ? 2 : row.pinned ? 1 : 0
    }
    return fleet.sessions.filter(row => !row.archived).map(row => ({ row, rank: rank(row) })).sort((a, b) => b.rank - a.rank).slice(0, 40).map(item => item.row)
  }, [fleet.sessions, fleet.offline, asked])
  const tab = 'relative grid min-h-14 content-center justify-items-center gap-0.5 text-[0.7rem] font-medium text-muted aria-[current=page]:text-accent [&_svg]:size-5'

  return (
    <div className="flex h-full flex-col">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:absolute focus:z-70 focus:rounded-lg focus:bg-surface focus:p-3" onClick={event => { event.preventDefault(); document.getElementById('conteudo')?.focus() }}>Ir para o conteúdo</a>
      <Banner />
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-68 shrink-0 flex-col border-r bg-side lg:flex" aria-label="Navegação">
          <div className="flex items-center gap-2 px-3 pt-3">
            <img src="/favicon.svg" alt="" width={28} height={28} className="rounded-lg" /><strong className="min-w-0 flex-1 truncate font-semibold">Project OTG</strong>
          </div>
          <div className="grid gap-1.5 px-2 pt-2.5">
            <PcFilter fleet={fleet} />
            <div className="flex gap-1.5 px-1">
              <Button size="sm" className="flex-1 justify-start font-normal text-muted" icon={Search} onClick={() => paletteOpen.set(true)}>Buscar<kbd className="ml-auto font-mono text-[0.7rem]">Ctrl K</kbd></Button>
              <Button size="sm" variant="primary" icon={Plus} onClick={() => newSession()}>Nova</Button>
            </div>
          </div>
          <nav className="grid gap-px px-2 pt-3" aria-label="Seções">
            {navItems.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} end={to === '/'} className="flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-muted pointer-coarse:min-h-11 transition-colors hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-surface-2 aria-[current=page]:text-ink">
                <Icon className="size-4" aria-hidden /><span className="flex-1">{label}</span>{counts[to] ? <Badge tone="warn" aria-label={counts[to] + ' precisam de você'}>{counts[to]}</Badge> : null}
              </NavLink>
            ))}
          </nav>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto border-t px-2 py-2" role="navigation" aria-label="Sessões recentes">
            {recent.map(row => <SessionRow key={row.pc + row.id} row={row} asked={asked.get(row.pc + '/' + row.id)} offline={fleet.offline.has(row.pc)} compact />)}
            {fleet.loading && !recent.length ? <Skeletons count={5} className="h-11" /> : null}
          </div>
          <div className="flex min-h-12 items-center justify-between gap-2 border-t px-3"><SyncLine fleet={fleet} />{board.data ? <StopAll controls={board.data.controls} compact /> : null}</div>
        </aside>
        <main id="conteudo" tabIndex={-1} className="min-w-0 flex-1 outline-none"><Suspense fallback={<Page><Skeletons /></Page>}><Outlet /></Suspense></main>
      </div>
      {inChat ? null : (
        <nav aria-label="Seções" className="grid shrink-0 grid-cols-5 border-t bg-side pb-[env(safe-area-inset-bottom)] lg:hidden">
          {navItems.slice(0, 2).map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === '/'} className={tab}><Icon aria-hidden />{label}{counts[to] ? <Badge tone="warn" className="absolute left-1/2 top-1 ml-1.5 h-4 min-w-4 px-1">{counts[to]}</Badge> : null}</NavLink>)}
          <button type="button" className={tab} onClick={() => newSession()}><span className="grid h-7 w-11 place-items-center rounded-full bg-accent text-accent-ink"><Plus aria-hidden /></span><span className="text-ink">Nova</span></button>
          <NavLink to="/kanban" className={tab}><navIcon.Kanban aria-hidden />Kanban{counts['/kanban'] ? <Badge tone="warn" className="absolute left-1/2 top-1 ml-1.5 h-4 min-w-4 px-1">{counts['/kanban']}</Badge> : null}</NavLink>
          <NavLink to="/mais" className={tab}><Ellipsis aria-hidden />Mais</NavLink>
        </nav>
      )}
      <Palette />
      <NewSessionHost />
      <CommandHost />
    </div>
  )
}
const navIcon = { Kanban: navItems[2]!.icon }
