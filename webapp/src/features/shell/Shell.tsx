import { ChevronDown, Ellipsis, MoonStar, PanelLeftClose, PanelLeftOpen, PowerOff, Search, Sun, TriangleAlert, Unplug, WifiOff } from 'lucide-react'
import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { iconOf, whereText } from '@/components/Origin'
import { Badge, Dot, Mono, Skeletons, TopSlot, type Tone } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { syncDevices } from '@/features/auth/access'
import { WaitingApproval } from '@/features/auth/WaitingApproval'
import { awayLabel, isAsleep } from '@/features/cloud/moment'
import { useInbox } from '@/features/inbox/useInbox'
import { useBoard } from '@/features/kanban/api'
import { StopAll } from '@/features/kanban/StopAll'
import { GuideHost } from '@/features/guide/GuideHost'
import { example } from '@/features/guide/demo/state'
import { Strip } from '@/features/power/Strip'
import { newSession, NewSessionHost } from '@/features/sessions/NewSession'
import { pendingBySession, sessionView } from '@/features/sessions/view'
import { isDark, setTheme, themeStore } from '@/features/settings/theme'
import { heard } from '@/lib/heard'
import { isLanguage, language, setLanguage, useLanguage, useT } from '@/lib/i18n'
import { known, reading, worstLevel } from '@/lib/measures'
import { tell } from '@/lib/native'
import { usePrefs } from '@/lib/prefs'
import { sessionSituation } from '@/lib/situations'
import { saved, useStore } from '@/lib/store'
import { useNow } from '@/lib/time'
import { cn } from '@/lib/utils'
import { pcFilter, useFleet, usePcStatus, type Fleet } from '@/live/hooks'
import { useMachine, useMachines, useMetrics, type MachineView } from '@/live/machines'
import { AccountMenu, Avatar, useAccount } from './AccountMenu'
import { CommandHost } from './CommandDialog'
import { useFinanceAccess } from '@/features/finance/api'
import { barItems, financeItem, isFocus, machinePath, navItems, NewSessionIcon, sectionOf, type Section } from './nav'
import { Lanes, type Seen } from './Lanes'
import { useMedia, WIDE } from './media'
import { NewButton } from './NewButton'
import { useCardNotices, usePush, useSessionNotices } from './notices'
import { Palette, paletteOpen } from './Palette'
import { useScrollMemory } from './scroll'
import { openSheet } from './sheets'
import { SideSheet } from './SideSheet'
import { useShortcuts } from './shortcuts'
import './request-access'

export function Page({ children, width = 'max-w-6xl', className }: { children: ReactNode; width?: string; className?: string }) {
  const { pathname } = useLocation()
  const ref = useScrollMemory<HTMLDivElement>(pathname)
  return <div ref={ref} className="@container/page h-full overflow-y-auto overscroll-contain"><div className={cn('mx-auto grid grid-cols-[minmax(0,1fr)] content-start gap-7 px-4 pb-10 pt-5 sm:px-6 lg:px-8 lg:pt-7', width, className)}>{children}</div></div>
}

/** Uma máquina que caiu ou ficou crítica. Um notebook ou um celular desligado é normal, não é alarme; a que o provedor parou, também. */
export const alarmed = (machine: MachineView) => (machine.state === 'offline' && !isAsleep(machine) && (machine.role === 'dev' || machine.role === 'deploy'))
  || (machine.state === 'online' && ((machine.alerts ?? []).some(alert => alert.level === 'danger') || worstLevel(machine.metrics, machine.limits) === 'danger'))

/** O filtro de máquina, que vale em todas as telas: estado, carga e endereço em cada opção. */
export function PcFilter({ fleet, bare }: { fleet: Fleet; /** Só o ícone, na barra recolhida. */ bare?: boolean }) {
  const t = useT()
  const chosen = useStore(pcFilter)
  const { machines } = useMachines()
  const current = machines.find(item => item.id === chosen)
  const online = machines.filter(item => item.state === 'online').length
  // Parada pelo provedor não é problema: o ponto só fica vermelho pela que caiu.
  const tone: Tone = current ? current.state === 'online' ? 'live' : isAsleep(current) ? 'idle' : 'error' : online ? 'live' : machines.length && machines.every(isAsleep) ? 'idle' : 'error'
  const only = machines.length === 1 ? machines[0]! : undefined
  const said = current?.name ?? only?.name ?? t('Todas as máquinas')
  return (
    <Menu align="start" label={t('Filtrar por máquina')} trigger={
      <Button variant="ghost" size="sm" className={cn('min-w-0 max-w-full text-ink', bare ? 'px-0' : 'justify-start')} title={bare ? said : undefined} aria-label={t('Máquina: {{machine}}', { machine: current?.name ?? only?.name ?? t('todas') })}>
        <Dot tone={tone} />{bare ? null : <><span className="truncate">{said}</span>{!current && machines.length > 1 ? <Mono className="text-xs">{online}/{machines.length}</Mono> : null}<ChevronDown className="text-muted" /></>}
      </Button>}>
      {machines.length > 1 ? <><MenuItem checked={!chosen} onSelect={() => pcFilter.set('')}>{t('Todas as máquinas')}</MenuItem><MenuSeparator /></> : null}
      {machines.map(machine => <FilterItem key={machine.id} machine={machine} chosen={chosen === machine.id} pending={fleet.inventories.get(machine.id)?.pending.length ?? 0} running={fleet.inventories.get(machine.id)?.sessions.filter(session => sessionSituation(session) === 'working').length ?? 0} />)}
    </Menu>
  )
}
function FilterItem({ machine, chosen, pending, running }: { machine: MachineView; chosen: boolean; pending: number; running: number }) {
  const t = useT()
  const { hideAddresses } = usePrefs()
  const metrics = useMetrics(machine)
  const load = known(metrics?.load) ? reading('load', metrics, machine.limits) : undefined
  const where = whereText(machine, hideAddresses)
  // Parada ela não precisa ser conectada: na página dela está o botão de ligar.
  if (machine.state !== 'online' && isAsleep(machine)) return <MenuItem icon={PowerOff} hint={[where, t(awayLabel(machine))].filter(Boolean).join(' · ')} onSelect={() => { location.hash = '#' + machinePath(machine.id) }}>{machine.name}</MenuItem>
  if (machine.state !== 'online') return <MenuItem icon={Unplug} hint={[where, machine.state === 'waiting' ? t('ainda sem o OTG') : t('sem conexão'), t('ver como conectar')].filter(Boolean).join(' · ')} onSelect={() => openSheet('conectar', machine.id)}>{machine.name}</MenuItem>
  return <MenuItem icon={iconOf(machine)} checked={chosen} onSelect={() => pcFilter.set(chosen ? '' : machine.id)}
    hint={[where, load ? t('carga {{value}}', { value: load.value }) : '', pending ? t('{{count}} pedidos', { count: pending }) : '', running ? t('{{count}} rodando', { count: running }) : ''].filter(Boolean).join(' · ') || t('conectada')}>{machine.name}</MenuItem>
}

/** Diz se a tela está ao vivo, atualizando por consulta, reconectando ou sem rede. Ao vivo não ocupa lugar: só o leitor de tela sabe. */
function SyncLine({ fleet }: { fleet: Fleet }) {
  const t = useT()
  const chosen = useStore(pcFilter)
  const pc = chosen || fleet.devices.find(d => !fleet.offline.has(d.id))?.id || fleet.devices[0]?.id
  const status = usePcStatus(pc), machine = useMachine(pc ?? '')
  const now = useNow(5)
  const online = useOnline()
  const seconds = Math.max(0, Math.round((now - status.lastSync) / 1000))
  const [tone, text]: [Tone, string] = !online ? ['error', t('Sem internet')]
    : isAsleep(machine) ? ['idle', machine.name + ' · ' + t(awayLabel(machine))]
    : status.error ? ['error', t('{{error}} · tentando de novo', { error: heard(status.error) })]
    : status.link === 'live' ? ['live', t('Ao vivo')]
    : status.link === 'reconnecting' ? ['warn', t('Reconectando…')]
    : status.link === 'unsupported' ? [seconds > 20 ? 'warn' : 'live', seconds < 8 ? t('Atualizado agora') : t('Atualizado há {{seconds}} s', { seconds })] : ['idle', t('Conectando…')]
  const quiet = tone === 'live'
  return <span role="status" className={quiet ? 'sr-only' : 'flex min-w-0 items-center gap-2 px-3 pb-2 text-xs text-muted'}>{quiet ? null : <Dot tone={tone} className="ring-0" />}<span className="truncate">{text}</span></span>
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
  const t = useT()
  if (useOnline()) return null
  return <p role="status" className="flex items-center justify-center gap-2 bg-warn-soft px-4 py-1.5 text-center text-sm"><WifiOff className="size-4 shrink-0 text-warn" aria-hidden />{t('Sem internet. O que você vê é a última atualização.')}</p>
}

/** As telas a que esta pessoa chega, na ordem do menu. */
function useNavItems() {
  const { person } = useAccount(), finance = useFinanceAccess()
  return [...navItems.filter(item => !('needs' in item) || person.may(item.needs)), ...(finance.view ? [financeItem] : [])]
}

const SIDEBAR = 'otg-sidebar'
function Sidebar({ fleet, counts, talks, canStart, focus }: { fleet: Fleet; counts: Counts; talks: Seen[]; canStart: boolean; focus: boolean }) {
  const t = useT()
  const { pathname } = useLocation()
  const { person, name, role } = useAccount()
  const board = useBoard()
  const items = useNavItems()
  useStore(themeStore)
  // No terminal e na área de trabalho ela começa recolhida; abrir ali vale até sair, sem mudar a escolha das outras telas.
  const [closed, setClosed] = useState(() => saved.get(SIDEBAR) === 'recolhida')
  const [openHere, setOpenHere] = useState(false)
  const [was, setWas] = useState(focus)
  if (was !== focus) { setWas(focus); setOpenHere(false) }
  const narrow = focus ? !openHere : closed
  const toggle = () => { if (focus) setOpenHere(value => !value); else { saved.set(SIDEBAR, closed ? 'aberta' : 'recolhida'); setClosed(!closed) } }
  const section = sectionOf(pathname)
  const dark = isDark()
  const themeLabel = dark ? t('Usar o tema claro') : t('Usar o tema escuro')
  const fold = <IconButton icon={narrow ? PanelLeftOpen : PanelLeftClose} label={narrow ? t('Abrir a barra lateral') : t('Recolher a barra lateral')} aria-expanded={!narrow} onClick={toggle} />
  return (
    <aside className={cn('hidden shrink-0 flex-col border-r bg-side lg:flex', narrow ? 'w-16 items-center' : 'w-68')} aria-label={t('Navegação')} data-narrow={narrow || undefined}>
      <div className={cn('flex items-center gap-2 pt-3', narrow ? 'flex-col' : 'px-3')}>
        <img src="/favicon.svg" alt="" width={28} height={28} className="rounded-lg" />{narrow ? null : <strong className="min-w-0 flex-1 truncate font-semibold">Project OTG</strong>}{fold}
      </div>
      <div className={cn('grid gap-1.5 pt-2.5', narrow ? 'justify-items-center' : 'px-2')}>
        <PcFilter fleet={fleet} bare={narrow} />
        {narrow ? <><IconButton icon={Search} label={t('Buscar')} data-tutorial="busca" onClick={() => paletteOpen.set(true)} />{canStart ? <IconButton icon={NewSessionIcon} data-tutorial="nova" variant="primary" label={t('Nova')} onClick={() => newSession()} /> : null}</> : (
          <div className="flex gap-1.5 px-1">
            <Button size="sm" data-tutorial="busca" className="min-w-0 flex-1 justify-start font-normal text-muted" icon={Search} onClick={() => paletteOpen.set(true)}><span className="flex h-5 min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 overflow-hidden leading-5"><span>{t('Buscar')}</span><kbd className="font-mono text-[0.7rem] leading-5">Ctrl K</kbd></span></Button>
            {canStart ? <Button size="sm" variant="primary" data-tutorial="nova" icon={NewSessionIcon} onClick={() => newSession()}>{t('Nova')}</Button> : null}
          </div>
        )}
      </div>
      <nav className={cn('grid gap-px pt-3', narrow ? 'justify-items-center' : 'px-2')} aria-label={t('Seções')}>
        {items.map(({ to, label, icon: Icon }) => {
          const extra = counts[to]
          return (
            <Link key={to} to={to} data-tutorial={menuTarget(label)} aria-current={section === to ? 'page' : undefined} title={narrow ? [t(label), extra?.said].filter(Boolean).join(' · ') : undefined}
              className={cn('relative flex min-h-9 items-center gap-2.5 rounded-lg text-sm font-medium text-muted pointer-coarse:min-h-11 transition-colors hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-surface-2 aria-[current=page]:text-ink', narrow ? 'w-11 justify-center' : 'px-2.5')}>
              <Icon className="size-4 shrink-0" aria-hidden /><span className={narrow ? 'sr-only' : 'min-w-0 flex-1 truncate'}>{t(label)}</span>
              {!extra ? null : extra.tone === 'plain' ? <span className={narrow ? 'sr-only' : 'shrink-0 text-xs font-normal text-muted'}>{extra.said}</span>
                : extra.tone === 'alarm' ? <TriangleAlert role="img" aria-label={extra.said} className={cn('size-4 shrink-0 text-danger', narrow && 'absolute right-0.5 top-0.5 size-3.5')} />
                : <Badge tone="warn" aria-label={extra.said} role="img" className={narrow ? 'absolute -right-0.5 -top-0.5 h-4 min-w-4 px-1' : undefined}>{extra.count}</Badge>}
            </Link>
          )
        })}
      </nav>
      {narrow ? <div className="flex-1" /> : <Lanes items={talks} loading={fleet.loading} />}
      <div className={cn('flex min-h-14 items-center gap-1 border-t py-2', narrow ? 'w-full flex-col' : 'px-2')}>
        <AccountMenu align="start" trigger={<button type="button" aria-label={t('Conta: {{name}}', { name })} title={narrow ? name + ' · ' + role : undefined} className={cn('tap flex items-center gap-2 rounded-lg p-1 text-left transition-colors hover:bg-surface-2', narrow ? 'justify-center' : 'min-w-0 flex-1')}><Avatar name={name} />{narrow ? null : <span className="grid min-w-0"><span className="truncate text-sm font-medium leading-tight">{name}</span><span className="truncate text-xs text-muted">{role}</span></span>}</button>} />
        <IconButton icon={dark ? Sun : MoonStar} label={themeLabel} onClick={() => setTheme(dark ? 'light' : 'dark')} />
        {board.data && person.may('cards.manage') ? <StopAll controls={board.data.controls} bare /> : null}
      </div>
      {narrow ? null : <SyncLine fleet={fleet} />}
    </aside>
  )
}

/** O nome do item do menu para o tutorial: menu.sessoes, menu.maquinas… */
const menuTarget = (label: string) => 'menu.' + label.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

interface Count { said: string; count?: number; tone: 'warn' | 'plain' | 'alarm' }
type Counts = Partial<Record<Section, Count>>

/** O que pede atenção, em cima do ícone: a bolinha de uma máquina com problema, ou quantos esperam. */
const mark = (extra: Count | undefined) => !extra || extra.tone === 'plain' ? null : extra.tone === 'alarm' ? <span role="img" aria-label={extra.said} className="absolute left-1/2 top-2 ml-2 size-2.5 rounded-full border-2 border-side bg-danger" /> : <Badge tone="warn" role="img" aria-label={extra.said} className="absolute left-1/2 top-1 ml-1.5 h-4 min-w-4 px-1">{extra.count}</Badge>

/** A Home e as formas de ver o trabalho, uma por item. */
function BottomBar({ counts }: { counts: Counts }) {
  const t = useT()
  const { pathname } = useLocation()
  const items = useNavItems().filter(item => barItems.includes(item.to)), section = sectionOf(pathname)
  return !items.length ? null : (
    <nav aria-label={t('Seções')} className="grid shrink-0 auto-cols-fr grid-flow-col border-t bg-side pb-[env(safe-area-inset-bottom)] lg:hidden">
      {items.map(({ to, label, icon: Icon }) => <Link key={to} to={to} data-tutorial={menuTarget(label)} aria-current={section === to ? 'page' : undefined} className="relative grid min-h-14 min-w-0 content-center justify-items-center gap-0.5 px-0.5 text-[0.7rem] font-medium text-muted aria-[current=page]:text-accent [&_svg]:size-5"><Icon aria-hidden /><span className="max-w-full truncate">{t(label)}</span>{mark(counts[to])}</Link>)}
    </nav>
  )
}

/** Os três pontinhos do topo: as outras telas, buscar e a conta. O alarme de uma máquina aparece neles, porque é por eles que se chega lá. */
function MoreMenu({ counts }: { counts: Counts }) {
  const t = useT()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const rest = useNavItems().filter(item => !barItems.includes(item.to)).sort((a, b) => Number(b.to === '/maquinas') - Number(a.to === '/maquinas')), section = sectionOf(pathname)
  return (
    <AccountMenu label={t('Mais opções')} trigger={<button type="button" data-tutorial="busca menu.maquinas menu.projetos" aria-current={rest.some(item => item.to === section) ? 'page' : undefined} className="tap relative grid size-11 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink aria-[current=page]:text-accent [&_svg]:size-5"><Ellipsis aria-hidden /><span className="sr-only">{t('Mais opções')}</span>{mark(rest.map(item => counts[item.to]).find(extra => extra && extra.tone !== 'plain'))}</button>}>
      {rest.map(({ to, label, icon }) => <MenuItem key={to} icon={icon} checked={to === section ? true : undefined} hint={counts[to]?.said} onSelect={() => void navigate(to)}>{to === '/maquinas' ? t('Todas as máquinas') : t(label)}</MenuItem>)}
      <MenuItem icon={Search} onSelect={() => paletteOpen.set(true)}>{t('Buscar')}</MenuItem>
      <MenuSeparator />
    </AccountMenu>
  )
}

/** O topo do celular, fora do que rola: à esquerda o que a tela aberta tem a dizer, e à direita os três pontinhos e, no canto, começar uma sessão. */
function TopBar({ slot, counts }: { slot(node: HTMLElement | null): void; counts: Counts }) {
  const t = useT()
  const { pathname } = useLocation()
  const items = useNavItems(), section = sectionOf(pathname), label = items.find(item => item.to === section)?.label
  return (
    <header className="flex min-h-16 shrink-0 items-center gap-1 border-b py-1 pl-4 pr-2 pt-[max(0.25rem,env(safe-area-inset-top))] short:min-h-11 sm:px-4">
      <div ref={slot} className="peer grid min-w-0 flex-1 gap-0.5 empty:hidden" />
      {/* Enquanto a tela carrega, ou quando ela não tem o que dizer, fica o nome dela. */}
      <p className="hidden min-w-0 flex-1 truncate font-semibold peer-empty:block">{label ? t(label) : null}</p>
      <MoreMenu counts={counts} />
      <NewButton />
    </header>
  )
}

export function Shell() {
  const t = useT()
  const fleet = useFleet()
  const all = useFleet(true)
  const board = useBoard()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { machines, listed } = useMachines()
  const { person } = useAccount()
  const focus = isFocus(pathname)
  // A conversa, o terminal e a área de trabalho têm o próprio topo, com o que se faz ali, e usam a altura toda.
  const whole = focus || pathname.startsWith('/s/')
  const wide = useMedia(WIDE), [slot, setSlot] = useState<HTMLElement | null>(null)
  const canStart = person.may('sessions.write')
  useShortcuts(canStart)
  useSessionNotices(fleet.inventories)
  usePush()
  useCardNotices(board.data?.cards)
  useEffect(() => { if (listed) syncDevices(listed) }, [listed])
  // O idioma é da conta: entrar em outro navegador traz o mesmo.
  const wanted = person.me?.user.language
  useEffect(() => { if (isLanguage(wanted) && wanted !== language()) void setLanguage(wanted).catch(() => {}) }, [wanted])
  // O selo da Home e o do ícone do app contam todas as máquinas, mesmo com o filtro em uma só: um pedido nunca fica sem aviso.
  const inbox = useInbox(all)
  const attention = inbox.needs.length
  // Os pedidos de exemplo do tutorial não são de ninguém: o ícone do app não conta com eles.
  const demo = useStore(example)
  useEffect(() => { if (!demo) tell('setBadge', attention ? String(attention) : '') }, [attention, demo])
  const asked = useMemo(() => pendingBySession(fleet.pending), [fleet.pending])
  const asleep = useMemo(() => new Set(machines.filter(isAsleep).map(item => item.id)), [machines])
  const spoken = useLanguage()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as frases saem traduzidas daqui: o idioma da conta pode chegar depois
  const talks = useMemo(() => fleet.sessions.filter(row => !row.archived).map((row): Seen => ({ row, view: sessionView(row, { pending: asked.get(row.pc + '/' + row.id), offline: fleet.offline.has(row.pc), asleep: asleep.has(row.pc) }) })), [fleet.sessions, fleet.offline, asleep, asked, spoken])
  const working = useMemo(() => all.sessions.filter(row => !all.offline.has(row.pc) && sessionSituation(row) === 'working').length, [all])
  const alarms = machines.filter(alarmed)
  const counts: Counts = {
    '/': attention ? { tone: 'warn', count: attention, said: t('{{count}} precisam de você', { count: attention }) } : undefined,
    '/sessoes': working ? { tone: 'plain', said: t('{{count}} rodando', { count: working }) } : undefined,
    '/maquinas': alarms.length ? { tone: 'alarm', said: t('Atenção em {{machines}}', { machines: alarms.map(item => item.name).join(', ') }) } : undefined,
  }
  return (
    <div className="flex h-full flex-col">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:absolute focus:z-70 focus:rounded-lg focus:bg-surface focus:p-3" onClick={event => { event.preventDefault(); document.getElementById('conteudo')?.focus() }}>{t('Ir para o conteúdo')}</a>
      <Banner />
      <WaitingApproval />
      <Strip />
      <div className="flex min-h-0 flex-1">
        <Sidebar fleet={fleet} counts={counts} talks={talks} canStart={canStart} focus={focus} />
        <main id="conteudo" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          {wide || whole ? null : <TopBar slot={setSlot} counts={counts} />}
          <div className="min-h-0 flex-1"><TopSlot value={wide || whole ? undefined : slot}><Suspense fallback={<Page><Skeletons /></Page>}><Outlet /></Suspense></TopSlot></div>
        </main>
        <SideSheet />
      </div>
      {whole ? null : <BottomBar counts={counts} />}
      <Palette go={path => void navigate(path)} />
      <NewSessionHost />
      <CommandHost />
      <GuideHost />
    </div>
  )
}
