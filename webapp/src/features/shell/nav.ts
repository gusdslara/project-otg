import { Building2, FolderGit2, LayoutDashboard, List, MessageSquarePlus, MessagesSquare, Server, SquareKanban, Wallet, type LucideIcon } from 'lucide-react'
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
  { to: '/escritorio', label: msg('Escritório'), icon: Building2, needs: 'sessions.view' },
  { to: '/projetos', label: msg('Projetos'), icon: FolderGit2, needs: 'tests.run' },
  { to: '/maquinas', label: msg('Máquinas'), icon: Server, needs: 'machines.view' },
] as const satisfies readonly NavItem[]
/** Só para quem vê custos: fica na barra lateral do computador e, no celular, no menu da conta. */
export const financeItem = { to: '/financeiro', label: msg('Financeiro'), icon: Wallet } as const satisfies NavItem
export type Section = (typeof navItems)[number]['to'] | typeof financeItem.to
/** O item do menu a que uma tela pertence. No celular o Kanban fica dentro de Sessões. Ajustes fica no menu da conta: nenhum item. */
export function sectionOf(pathname: string, mobile = false): Section | undefined {
  const first = pathname.split('/')[1] ?? ''
  switch (first) {
    case '': case 'nova': return '/'
    case 'sessoes': case 's': return '/sessoes'
    case 'escritorio': case 'sala': return mobile ? '/sessoes' : '/escritorio'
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

/** Sessões em lista, em quadro ou no escritório, no celular: abre como ficou da última vez. */
export type SessionsView = 'lista' | 'quadro' | 'escritorio'
export const viewPath: Record<SessionsView, string> = { lista: '/sessoes', quadro: '/kanban', escritorio: '/escritorio' }
/** As três formas de ver o mesmo trabalho, na ordem em que aparecem em toda tela que as oferece (Sessões, Kanban, Escritório e Painel). */
export const sessionViews: readonly { id: SessionsView; label: string; icon: LucideIcon; needs?: Capability }[] = [
  { id: 'lista', label: msg('Lista'), icon: List }, { id: 'quadro', label: msg('Kanban'), icon: SquareKanban, needs: 'cards.view' }, { id: 'escritorio', label: msg('Escritório'), icon: Building2 },
]
/** O ícone de começar uma sessão (um agente novo): o mesmo em todo botão que abre o diálogo de nova sessão. */
export const NewSessionIcon = MessageSquarePlus
const VIEW = 'otg-sessions-view'
/** Quem guardou "sala", o nome de antes, abre o Escritório. */
export const sessionsHome = () => { const kept = saved.get(VIEW); return viewPath[(kept === 'sala' ? 'escritorio' : kept) as SessionsView] ?? '/sessoes' }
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
