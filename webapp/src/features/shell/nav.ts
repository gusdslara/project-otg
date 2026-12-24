import { FolderGit2, Inbox, MessagesSquare, Server, Settings, SquareKanban, type LucideIcon } from 'lucide-react'

export const navItems: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/', label: 'Entrada', icon: Inbox },
  { to: '/sessoes', label: 'Sessões', icon: MessagesSquare },
  { to: '/kanban', label: 'Kanban', icon: SquareKanban },
  { to: '/projetos', label: 'Projetos', icon: FolderGit2 },
  { to: '/servidores', label: 'Servidores', icon: Server },
  { to: '/ajustes', label: 'Ajustes', icon: Settings },
]
export const chatPath = (pc: string, id: string) => '/s/' + encodeURIComponent(pc) + '/' + encodeURIComponent(id)
/** Volta uma tela dentro do console; quem abriu direto por um link vai para o destino indicado. */
export const goBack = (fallback: string) => { if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) window.history.back(); else openHash(fallback) }
/** Para quem navega fora do React (avisos e notificações). */
export const openHash = (path: string) => { location.hash = '#' + path }
