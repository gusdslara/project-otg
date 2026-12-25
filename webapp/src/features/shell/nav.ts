import { FolderGit2, Inbox, MessagesSquare, Server, Settings, SquareKanban, type LucideIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router'

export const navItems: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/', label: 'Entrada', icon: Inbox },
  { to: '/sessoes', label: 'Sessões', icon: MessagesSquare },
  { to: '/kanban', label: 'Kanban', icon: SquareKanban },
  { to: '/projetos', label: 'Projetos', icon: FolderGit2 },
  { to: '/servidores', label: 'Servidores', icon: Server },
  { to: '/ajustes', label: 'Ajustes', icon: Settings },
]
export const chatPath = (pc: string, id: string) => '/s/' + encodeURIComponent(pc) + '/' + encodeURIComponent(id)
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
/** Para quem navega fora do React (avisos e notificações). */
export const openHash = (path: string) => { location.hash = '#' + path }
