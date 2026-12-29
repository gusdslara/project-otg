import { FolderGit2, LayoutDashboard, MessagesSquare, Server, SquareKanban, Wallet, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useSearchParams } from 'react-router'
import type { Capability } from '@/lib/contract'
import { msg } from '@/lib/i18n'
import { saved } from '@/lib/store'

/** needs: o que a pessoa precisa poder, em alguma máquina, para o item aparecer. Quem nunca vai ter não vê. */
export interface NavItem { to: string; label: string; icon: LucideIcon; needs?: Capability }
export const navItems = [
  { to: '/', label: msg('Painel'), icon: LayoutDashboard },
  { to: '/sessoes', label: msg('Sessões'), icon: MessagesSquare, needs: 'sessions.view' },
  { to: '/kanban', label: msg('Kanban'), icon: SquareKanban, needs: 'cards.view' },
  { to: '/projetos', label: msg('Projetos'), icon: FolderGit2, needs: 'tests.run' },
  { to: '/maquinas', label: msg('Máquinas'), icon: Server, needs: 'machines.view' },
] as const satisfies readonly NavItem[]
/** Só para quem vê custos: fica na barra lateral do computador e, no celular, no menu da conta. */
export const financeItem = { to: '/financeiro', label: msg('Financeiro'), icon: Wallet } as const satisfies NavItem
export type Section = (typeof navItems)[number]['to'] | typeof financeItem.to
/** O item do menu a que uma tela pertence. No celular o Kanban é o Quadro de Sessões. Ajustes fica no menu da conta: nenhum item. */
export function sectionOf(pathname: string, mobile = false): Section | undefined {
  const first = pathname.split('/')[1] ?? ''
  switch (first) {
    case '': case 'nova': return '/'
    case 'sessoes': case 's': case 'sala': return '/sessoes'
    case 'kanban': return mobile ? '/sessoes' : '/kanban'
    case 'projetos': case 'issues': case 'quadro': return '/projetos'
    case 'maquinas': case 'terminal': return '/maquinas'
    case 'financeiro': return '/financeiro'
  }
}
/** Terminal e área de trabalho: a tela inteira é o trabalho. A barra lateral recolhe e a de baixo some. */
export const isFocus = (pathname: string) => pathname.startsWith('/terminal/') || /^\/maquinas\/[^/]+\/tela$/.test(pathname)

export const chatPath = (pc: string, id: string) => '/s/' + encodeURIComponent(pc) + '/' + encodeURIComponent(id)
export const projectPath = (pc: string, id: string) => '/projetos/' + encodeURIComponent(pc) + '/' + encodeURIComponent(id)
export type MachineTab = 'visao' | 'ferramentas' | 'seguranca' | 'rede' | 'ajustes'
export const machinePath = (pc: string, tab?: MachineTab) => '/maquinas/' + encodeURIComponent(pc) + (tab && tab !== 'visao' ? '?aba=' + tab : '')
export const terminalPath = (pc: string) => '/terminal/' + encodeURIComponent(pc)

/** Sessões em lista, em quadro ou na sala, no celular: abre como ficou da última vez. */
export type SessionsView = 'lista' | 'quadro' | 'sala'
export const viewPath: Record<SessionsView, string> = { lista: '/sessoes', quadro: '/kanban', sala: '/sala' }
const VIEW = 'otg-sessions-view'
export const sessionsHome = () => viewPath[saved.get(VIEW) as SessionsView] ?? '/sessoes'
export const keepSessionsView = (view: SessionsView) => saved.set(VIEW, view)
const LAST = 'otg-last-machine'
export const lastMachine = () => saved.get(LAST) ?? ''
export const keepMachine = (pc: string) => saved.set(LAST, pc)

/**
 * Volta uma tela dentro do console (o roteador numera cada entrada do histórico em idx). Quem abriu direto por um link
 * (uma notificação) não tem para onde voltar: o destino indicado entra no lugar da tela atual, em vez de ser empilhado,
 * senão o próximo Voltar traria esta tela de novo, sem fim.
 */
export const goBack = (fallback: string) => { if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) window.history.back(); else location.replace('#' + fallback) }
/**
 * Os filtros guardados no endereço e como mudar um deles. Duas mudanças seguidas se somam: o setSearchParams do roteador
 * parte do que estava na tela, e um toque logo depois de outro (escolher o projeto e abrir "Novo card") desfaria o primeiro.
 */
export function useAddressParams() {
  const [params, setParams] = useSearchParams()
  const latest = useRef(params)
  useEffect(() => { latest.current = params }, [params])
  const change = (key: string, value: string | null) => {
    const next = new URLSearchParams(latest.current)
    if (value) next.set(key, value); else next.delete(key)
    latest.current = next
    setParams(next, { replace: true })
  }
  return [params, change] as const
}
/**
 * O texto de um campo que também mora no endereço. Enquanto a pessoa digita vale o que está no campo: o roteador entrega o
 * endereço novo um instante depois, e um campo preso a ele perdia letras digitadas depressa. Ao sair do campo vale o endereço.
 */
export function useAddressText(address: string, change: (value: string) => void) {
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? address
  return { value, field: { value, onChange: (event: ChangeEvent<HTMLInputElement>) => { setDraft(event.target.value); change(event.target.value) }, onBlur: () => setDraft(null) } }
}
/** Para quem navega fora do React (avisos e notificações). */
export const openHash = (path: string) => { location.hash = '#' + path }
