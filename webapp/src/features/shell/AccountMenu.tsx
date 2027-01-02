import { Command, GraduationCap, Keyboard, Languages, LogOut, MoonStar, Repeat, Settings, SlidersHorizontal, SquareKanban, SunMoon, Sun, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { Menu, MenuItem, MenuLabel, MenuSeparator, MenuSub } from '@/components/ui/menu'
import { access, liveFor, logout } from '@/features/auth/access'
import { useBoard } from '@/features/kanban/api'
import { useStopAll } from '@/features/kanban/StopAll'
import { setTheme, themeStore, type Theme } from '@/features/settings/theme'
import { rootRequest } from '@/lib/api'
import { ROLES, type Language } from '@/lib/contract'
import { LANGUAGES, msg, setLanguage, tr, useLanguage, useT } from '@/lib/i18n'
import { native } from '@/lib/native'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { usePerson } from '@/live/machines'
import { openCommand } from './CommandDialog'
import { attempt, confirmDialog } from './feedback'
import { showShortcuts } from './shortcuts'

export const themes: { id: Theme; label: string; icon: LucideIcon }[] = [
  { id: 'system', label: msg('Sistema'), icon: SunMoon }, { id: 'light', label: msg('Claro'), icon: Sun }, { id: 'dark', label: msg('Escuro'), icon: MoonStar },
]
/** Troca o idioma aqui e na conta, quando há uma: o relógio e as notificações usam o da conta. */
export const chooseLanguage = (next: Language, account: boolean) => attempt(async () => {
  await setLanguage(next)
  const device = access.get().devices[0]
  if (account && device) await rootRequest(device, 'me', { language: next }, { method: 'PATCH' })
})

export const initials = (name: string) => { const parts = name.trim().split(/\s+/).filter(Boolean); return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts.at(-1)![0] : '')).toUpperCase() || 'OTG' }
/** O nome e o papel de quem usa. Sem conta (relay 0.3.1, acesso direto ou por código) é quem administra este OTG. */
export function useAccount() {
  const t = useT()
  const person = usePerson()
  return { person, name: person.name ?? t('Sua conta'), role: t(ROLES[person.role ?? 'admin'].label) }
}
export const Avatar = ({ name, className }: { name: string; className?: string }) => <span aria-hidden className={cn('grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-deep', className)}>{initials(name)}</span>

/** O menu da conta: na barra lateral, no computador; nos três pontinhos do topo, no celular, depois do que vem em children. */
export function AccountMenu({ trigger, align = 'end', label, children }: { trigger: ReactNode; align?: 'start' | 'end'; label?: string; children?: ReactNode }) {
  const t = useT()
  const navigate = useNavigate()
  const { person, name, role } = useAccount()
  const { passwordLogin } = useStore(access)
  const language = useLanguage()
  const theme = useStore(themeStore)
  const board = useBoard()
  const stop = useStopAll(board.data?.controls)
  const app = native()
  const device = access.get().devices[0]
  const leave = () => attempt(async () => { if (await confirmDialog(tr('Sair do OTG?'), tr('Você precisará da senha para entrar de novo neste navegador.'), tr('Sair'))) await logout() })
  return (
    <Menu label={label ?? t('Conta')} align={align} trigger={trigger}>
      {children}
      <MenuLabel>{name} · {role}</MenuLabel>
      <MenuItem icon={Settings} onSelect={() => void navigate('/ajustes')}>{t('Ajustes')}</MenuItem>
      <MenuSub icon={Languages} label={t('Idioma')} hint={LANGUAGES.find(item => item.id === language)?.name}>{LANGUAGES.map(item => <MenuItem key={item.id} checked={item.id === language} onSelect={() => void chooseLanguage(item.id, Boolean(person.me))}><span lang={item.id}>{item.name}</span></MenuItem>)}</MenuSub>
      <MenuSub icon={SunMoon} label={t('Tema')} hint={t(themes.find(item => item.id === theme)!.label)}>{themes.map(item => <MenuItem key={item.id} icon={item.icon} checked={item.id === theme} onSelect={() => setTheme(item.id)}>{t(item.label)}</MenuItem>)}</MenuSub>
      {person.may('tests.run') ? <MenuItem icon={SquareKanban} onSelect={() => void navigate('/quadro')}>{t('GitHub Projects')}</MenuItem> : null}
      {person.may('sessions.write') ? <MenuItem icon={Command} onSelect={() => openCommand()}>{t('Comando rápido')}</MenuItem> : null}
      {person.me && !person.me.limited ? <MenuItem icon={GraduationCap} onSelect={() => void navigate('/tutorial')}>{t('Tutorial')}</MenuItem> : null}
      {children ? null : <MenuItem icon={Keyboard} onSelect={showShortcuts}>{t('Atalhos do teclado')}</MenuItem>}
      {typeof app?.settings === 'function' ? <MenuItem icon={SlidersHorizontal} onSelect={() => app.settings!()}>{t('Ajustes deste aparelho')}</MenuItem> : null}
      {passwordLogin && !app && device && liveFor(device.id) ? <>
        <MenuSeparator />
        <MenuItem icon={Repeat} onSelect={() => void attempt(logout)}>{t('Trocar de usuário')}</MenuItem>
        <MenuItem icon={LogOut} onSelect={() => void leave()}>{t('Sair')}</MenuItem>
      </> : null}
      {board.data && person.may('cards.manage') ? <><MenuSeparator /><MenuItem icon={stop.icon} danger={!stop.paused} onSelect={() => void stop.change()}>{stop.label}</MenuItem></> : null}
    </Menu>
  )
}
