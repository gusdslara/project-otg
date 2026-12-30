import { ArrowLeft, Bell, BellRing, ChevronRight, CircleUserRound, EyeOff, Info, Keyboard, KeyRound, Languages, Lock, LogOut, Palette, Plus, ScrollText, Server, Unplug, UsersRound, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { machineRoles, Origin } from '@/components/Origin'
import { Dot, Empty, Field, Hint, PageHead, Section, Select, Skeletons, Tabs, Toggle } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { AccountsPart } from '@/features/accounts/AccountsPart'
import { access, logout, unpair } from '@/features/auth/access'
import { awayLabel, isAway } from '@/features/cloud/moment'
import { chooseLanguage, themes } from '@/features/shell/AccountMenu'
import { attempt, confirmDialog } from '@/features/shell/feedback'
import { machinePath } from '@/features/shell/nav'
import { notifyOn, notifySupported, toggleNotify } from '@/features/shell/notices'
import { Page } from '@/features/shell/Shell'
import { openSheet } from '@/features/shell/sheets'
import { showShortcuts } from '@/features/shell/shortcuts'
import { AuditSection } from '@/features/users/AuditSection'
import { UsersSection } from '@/features/users/UsersSection'
import { LANGUAGES, msg, tr, useLanguage, useT } from '@/lib/i18n'
import { native } from '@/lib/native'
import { setPref, usePrefs } from '@/lib/prefs'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { pcFilter, useFleet } from '@/live/hooks'
import { useMachines, usePerson } from '@/live/machines'
import { AboutSection } from './AboutSection'
import { AccountSection } from './AccountSection'
import { DevicesSection } from './DevicesSection'
import { PcSettings } from './PcSettings'
import { setTheme, themeStore, type Theme } from './theme'

type Part = 'geral' | 'conta' | 'contas' | 'maquinas' | 'usuarios' | 'registro' | 'sobre'
const parts: Record<Part, { label: string; icon: LucideIcon }> = {
  geral: { label: msg('Este aparelho'), icon: Palette }, conta: { label: msg('Minha conta'), icon: CircleUserRound }, contas: { label: msg('Contas e Drive'), icon: KeyRound }, maquinas: { label: msg('Máquinas'), icon: Server },
  usuarios: { label: msg('Usuários e grupos'), icon: UsersRound }, registro: { label: msg('Registro'), icon: ScrollText }, sobre: { label: msg('Sobre'), icon: Info },
}

/**
 * #/ajustes/<seção>. No computador a lista de seções fica à esquerda; no celular ela abre a página, e cada seção ocupa a tela com a volta em cima.
 * Quem não administra pessoas nem vê a seção delas. ?maquina= já escolhe a máquina: é o endereço do aviso de aparelho pareado.
 */
export default function SettingsPage() {
  const t = useT()
  const { secao } = useParams()
  const wanted = useSearchParams()[0].get('maquina') ?? ''
  const person = usePerson()
  const { machines } = useMachines()
  const account = Boolean(person.me)
  const shows: Record<Part, boolean> = { geral: true, conta: account, contas: machines.some(machine => machine.can.includes('tools.manage')), maquinas: true, usuarios: account && person.can('users.manage'), registro: account && person.can('audit.view'), sobre: true }
  const part: Part = secao && Object.hasOwn(parts, secao) && shows[secao as Part] ? secao as Part : 'geral'
  return (
    <Page width="max-w-5xl" className="gap-6">
      <PageHead title={t('Ajustes')} />
      <div className={cn('grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10', part === 'geral' ? 'gap-7' : 'gap-2')}>
        <nav aria-label={t('Seções dos ajustes')} className="lg:sticky lg:top-0 lg:self-start">
          {part === 'geral' ? null : <LinkButton href="#/ajustes" variant="ghost" icon={ArrowLeft} className="-ml-2 lg:hidden">{t('Todos os ajustes')}</LinkButton>}
          <ul className={cn('max-lg:divide-y max-lg:border-y lg:grid lg:gap-0.5', part !== 'geral' && 'max-lg:hidden')}>{(Object.keys(parts) as Part[]).filter(id => shows[id]).map(id => {
            const { icon: Icon, label } = parts[id]
            return <li key={id} className={id === 'geral' ? 'max-lg:hidden' : ''}><Link to={id === 'geral' ? '/ajustes' : '/ajustes/' + id} aria-current={id === part ? 'page' : undefined}
              className={cn('flex min-h-11 items-center gap-2.5 text-sm font-medium lg:min-h-10 lg:rounded-lg lg:px-3 pointer-coarse:min-h-11', id === part ? 'lg:bg-surface-2' : 'text-muted hover:text-ink lg:hover:bg-surface-2')}><Icon className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1">{t(label)}</span><ChevronRight className="size-4 lg:hidden" aria-hidden /></Link></li>
          })}</ul>
        </nav>
        <div className="grid min-w-0 max-w-3xl content-start gap-7">
          {part === 'maquinas' ? <MachinesPart key={wanted} wanted={wanted} /> : part === 'conta' ? <AccountSection /> : part === 'contas' ? <AccountsPart /> : part === 'usuarios' ? <UsersSection /> : part === 'registro' ? <AuditSection /> : part === 'sobre' ? <AboutSection /> : <General account={account} />}
        </div>
      </div>
    </Page>
  )
}

function General({ account }: { account: boolean }) {
  const t = useT()
  const { passwordLogin } = useStore(access)
  const notify = useStore(notifyOn)
  const theme = useStore(themeStore)
  const language = useLanguage()
  const prefs = usePrefs()
  // Dentro do app Android quem avisa é o app (som, vibração e quais situações): o ajuste fica na tela dele.
  const app = native()
  const leave = async () => { if (await confirmDialog(tr('Sair do OTG?'), tr('Você precisará da senha para entrar de novo neste navegador.'), tr('Sair'))) await logout() }
  return <>
    <Section title={t('Aparência')} icon={Palette}>
      <Tabs<Theme> label={t('Tema')} className="sm:w-80" value={theme} onChange={setTheme} items={themes.map(item => ({ id: item.id, label: t(item.label) }))} />
      <Toggle label={t('Ícones neutros')} hint={t('Troca os logos das marcas por ícones de interface, em todas as telas.')} checked={prefs.neutral} onChange={value => setPref('neutral', value)} />
    </Section>
    <Section title={t('Idioma')} icon={Languages}>
      <Field label={t('Idioma do console')} hint={account ? t('Vale também para os avisos e o relógio.') : undefined}><Select value={language} onChange={event => void chooseLanguage(event.target.value as typeof language, account)}>{LANGUAGES.map(item => <option key={item.id} value={item.id} lang={item.id}>{item.name}</option>)}</Select></Field>
    </Section>
    <Section title={t('Privacidade na tela')} icon={EyeOff}>
      <Toggle label={t('Ocultar endereços')} hint={t('Esconde o IP das máquinas em todas as telas. Copiar continua funcionando.')} checked={prefs.hideAddresses} onChange={value => setPref('hideAddresses', value)} />
    </Section>
    <Section title={t('Notificações')} icon={Bell}>
      {app ? <Row action={typeof app.settings === 'function' ? <Button icon={BellRing} onClick={() => app.settings!()}>{t('Avisos do app')}</Button> : null}>{t('Neste celular quem avisa é o app do OTG: quando uma IA termina, falha, fica impedida ou precisa de você. O som, a vibração e o que avisa ficam nos ajustes do app.')}</Row>
        : notifySupported() ? <Toggle label={t('Avisar neste navegador')} hint={t('Quando uma IA termina, falha, fica impedida ou precisa de você.')} checked={notify} onChange={() => void attempt(toggleNotify)} />
        : <Hint>{t('Este navegador não oferece notificações.')}</Hint>}
    </Section>
    <Section title={t('Teclado')} icon={Keyboard}>
      <Toggle label={t('Atalhos de uma letra')} hint={t('N, / e ?. Nunca valem dentro de um campo ou do terminal.')} checked={prefs.letters} onChange={value => setPref('letters', value)} />
      <Button className="justify-self-start" onClick={showShortcuts}>{t('Ver os atalhos')}</Button>
    </Section>
    {app ? null : <Section title={t('Acesso')} icon={Lock}>
      {passwordLogin ? <Row action={<Button variant="danger" icon={LogOut} onClick={() => void attempt(leave)}>{t('Sair')}</Button>}>{account ? t('Sair encerra o acesso neste navegador.') : t('Você entrou com a senha do site. Sair encerra o acesso neste navegador.')}</Row>
        : <Row action={<Button icon={Lock} onClick={() => location.reload()}>{t('Bloquear navegador')}</Button>}>{t('O acesso às máquinas fica cifrado neste navegador com a sua senha.')}</Row>}
    </Section>}
  </>
}
const Row = ({ action, children }: { action: ReactNode; children: ReactNode }) => <div className="flex flex-wrap items-center justify-between gap-3"><Hint className="min-w-0 flex-1 basis-64">{children}</Hint>{action}</div>

/** As máquinas deste acesso e os ajustes que valem só em uma. */
function MachinesPart({ wanted }: { wanted: string }) {
  const t = useT()
  const fleet = useFleet(true)
  const { machines } = useMachines()
  const person = usePerson()
  const { passwordLogin } = useStore(access)
  // Qual máquina ajustar é escolha desta tela. O filtro do menu não muda aqui: mudá-lo escondia os pedidos das outras.
  const [chosen, setChosen] = useState(() => wanted || pcFilter.get())
  const online = fleet.devices.filter(d => !fleet.offline.has(d.id))
  const device = online.find(d => d.id === chosen) ?? online[0]
  const name = (id: string) => machines.find(machine => machine.id === id)?.name ?? id
  const managed = passwordLogin || Boolean(native())
  const add = managed ? person.can('machines.manage') && person.me ? () => openSheet('nova-maquina') : undefined : () => access.set(s => ({ ...s, adding: true }))
  return <>
    <Section title={t('Máquinas')} icon={Server} count={machines.length} action={add ? <Button size="sm" icon={Plus} onClick={add}>{t('Adicionar máquina')}</Button> : null}>
      {machines.length ? <ul className="divide-y border-y">{machines.map(machine => {
        const offline = machine.state !== 'online'
        const paired = fleet.devices.find(d => d.id === machine.id)
        return <li key={machine.id} className="flex min-h-14 flex-wrap items-center gap-3 py-2"><Dot tone={offline ? 'idle' : 'live'} /><span className="@container grid min-w-0 flex-1 basis-48"><Button variant="link" className="justify-self-start px-0 text-ink" onClick={() => { location.hash = '#' + machinePath(machine.id, 'ajustes') }}>{machine.name}</Button><span className="text-xs text-muted">{[offline ? t(awayLabel(machine)) : t('conectada'), t(machineRoles[machine.role]?.label ?? machineRoles.other.label)].join(' · ')}</span><Origin pc={machine.id} /></span>
          {isAway(machine) ? null : <LinkButton size="sm" variant={offline ? 'tonal' : 'ghost'} href={'#/pcs/' + encodeURIComponent(machine.id)}>{offline ? t('Como conectar') : t('Instalar ou atualizar')}</LinkButton>}
          {managed || !paired ? null : <Button size="sm" variant="danger" icon={Unplug} onClick={() => void attempt(async () => { if (await confirmDialog(tr('Desparear {{machine}}?', { machine: machine.name }), tr('Este navegador perde o acesso a essa máquina até um novo pareamento.'), tr('Desparear'), true)) await unpair(paired) })}>{t('Desparear')}</Button>}</li>
      })}</ul> : fleet.loading ? <Skeletons /> : <Empty icon={Server} title={t('Conecte a primeira máquina')} />}
    </Section>
    {fleet.devices.length > 1 ? <Field label={t('Ajustes da máquina')} hint={t('As seções abaixo valem só para esta máquina.')}><Select value={device?.id ?? ''} onChange={event => setChosen(event.target.value)}>{fleet.devices.map(d => <option key={d.id} value={d.id} disabled={fleet.offline.has(d.id)}>{name(d.id)}{fleet.offline.has(d.id) ? ' (' + t(awayLabel(machines.find(machine => machine.id === d.id) ?? { state: 'offline' })) + ')' : ''}</option>)}</Select></Field> : null}
    {device ? <><DevicesSection key={'a' + device.id} device={device} />{machines.find(machine => machine.id === device.id)?.can.includes('settings.manage') ? <PcSettings key={device.id} device={device} /> : null}</> : fleet.loading ? <Skeletons /> : <Hint>{t('Conecte uma máquina para mudar as integrações e o comportamento dela.')}</Hint>}
  </>
}
