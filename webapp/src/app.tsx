import { lazy, Suspense, useEffect, useSyncExternalStore } from 'react'
import { createHashRouter, Navigate, RouterProvider, useLocation, useParams, useRouteError, useSearchParams, type RouteObject } from 'react-router'
import { CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, Skeletons } from '@/components/ui/basics'
import { useStore } from '@/lib/store'
import { useFleet } from '@/live/hooks'
import { access, loadAccess, memory } from '@/features/auth/access'
import { AuthPage } from '@/features/auth/AuthPage'
import '@/features/auth/elevate'
import { HomePage } from '@/features/home/HomePage'
import { newSession } from '@/features/sessions/NewSession'
import { SessionsPage } from '@/features/sessions/SessionsPage'
import { sharedToken } from '@/features/shared/token'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { withSheet } from '@/features/shell/sheets'
import { Page, Shell } from '@/features/shell/Shell'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'

const ChatPage = lazy(() => import('@/features/chat/ChatPage'))
const RoomPage = lazy(() => import('@/features/room/RoomPage'))
const KanbanPage = lazy(() => import('@/features/kanban/KanbanPage'))
const ProjectsPage = lazy(() => import('@/features/projects/ProjectsPage'))
const IssuesPage = lazy(() => import('@/features/projects/IssuesPage'))
const BoardPage = lazy(() => import('@/features/github/BoardPage'))
const InboxPage = lazy(() => import('@/features/github/InboxPage'))
const MachinesPage = lazy(() => import('@/features/machines/MachinesPage'))
const TerminalPage = lazy(() => import('@/features/terminal/TerminalPage'))
const DesktopPage = lazy(() => import('@/features/desktop/DesktopPage'))
const FinancePage = lazy(() => import('@/features/finance/FinancePage'))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'))
const StartPage = lazy(() => import('@/features/guide/StartPage'))
const TutorialPage = lazy(() => import('@/features/guide/TutorialPage'))
const SharedPage = lazy(() => import('@/features/shared/SharedPage'))

/** #/s/<sessão>?pc=<id> vem do app; os endereços antigos não dizem a máquina, então procura em todas. */
function OldSessionLink() {
  const t = useT()
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const fleet = useFleet(true)
  const row = fleet.sessions.find(s => s.id === id)
  const pc = params.get('pc')
  if (pc && fleet.devices.some(d => d.id === pc)) return <Navigate replace to={chatPath(pc, id)} />
  if (row) return <Navigate replace to={chatPath(row.pc, row.id)} />
  if (fleet.loading) return <Page><Skeletons /></Page>
  return <Page><Empty icon={CircleAlert} title={t('Conversa não encontrada')}>{t('Ela pode estar em uma máquina que está sem conexão agora.')}</Empty></Page>
}
/** #/nova?pc=&projeto=&tipo=geral: o diálogo de nova sessão por cima do Painel. O atalho "Nova conversa" do app usa o endereço sem nada. */
function NewLink() {
  const [params] = useSearchParams()
  useEffect(() => { newSession({ pc: params.get('pc') ?? undefined, project: params.get('projeto') ?? undefined, general: params.get('tipo') === 'geral' || undefined }) }, [params])
  return <Navigate replace to="/" />
}
/** #/pcs/<máquina> é de antes da v3: como conectar virou o painel lateral, por cima das máquinas. */
function OldConnectLink() {
  const { pc = '' } = useParams()
  return <Navigate replace to={'/maquinas/' + encodeURIComponent(pc) + withSheet('', 'conectar', pc)} />
}
/** #/projetos/<máquina>/<projeto>: a lista com o projeto aberto no painel lateral. */
function ProjectLink() {
  const { pc = '', id = '' } = useParams()
  return <Navigate replace to={'/projetos' + withSheet('', 'projeto', pc + '/' + id)} />
}
/** Troca o começo do endereço e mantém o que vinha depois do "?". */
const Moved = ({ to }: { to: string }) => <Navigate replace to={to + useLocation().search} />
function Failure() {
  const t = useT()
  const error = useRouteError()
  const stale = error instanceof Error && /dynamically imported module|Importing a module/i.test(error.message)
  return (
    <div className="grid h-full place-items-center">
      <Empty icon={CircleAlert} title={stale ? t('O console foi atualizado') : t('Esta tela falhou')} action={<Button variant="primary" onClick={() => location.reload()}>{t('Recarregar')}</Button>}>
        {stale ? t('Recarregue para usar a versão nova.') : errorText(error)}
      </Empty>
    </div>
  )
}

/** Todos os endereços do console. Os antigos e os que o app e o relógio usam nos avisos (#/s/…, #/kanban/…) continuam valendo. */
export const routes: RouteObject[] = [{
  element: <Shell />, errorElement: <Failure />,
  children: [
    { index: true, element: <HomePage /> },
    { path: 'nova', element: <NewLink /> },
    { path: 'sessoes', element: <SessionsPage /> },
    { path: 'escritorio', element: <RoomPage /> },
    { path: 'sala', element: <Moved to="/escritorio" /> },
    { path: 's/:id', element: <OldSessionLink /> },
    { path: 's/:pc/:id', element: <ChatPage /> },
    { path: 'kanban/:card?', element: <KanbanPage /> },
    { path: 'projetos', element: <ProjectsPage /> },
    { path: 'projetos/:pc/:id', element: <ProjectLink /> },
    { path: 'issues/:pc/:project', element: <IssuesPage /> },
    { path: 'quadro', element: <BoardPage /> },
    { path: 'entrada', element: <InboxPage /> },
    { path: 'maquinas/:pc?', element: <MachinesPage /> },
    { path: 'maquinas/:pc/tela', element: <DesktopPage /> },
    { path: 'terminal/:pc', element: <TerminalPage /> },
    { path: 'financeiro', element: <FinancePage /> },
    { path: 'ajustes/:secao?', element: <SettingsPage /> },
    { path: 'comecar/:passo?', element: <StartPage /> },
    { path: 'tutorial/:passo?', element: <TutorialPage /> },
    { path: 'pcs/:pc', element: <OldConnectLink /> },
    { path: 'servidores', element: <Moved to="/maquinas" /> },
    { path: 'mais', element: <Moved to="/ajustes" /> },
    { path: '*', element: <Navigate replace to="/" /> },
  ],
}]
const router = createHashRouter(routes)

const onHash = (listener: () => void) => { addEventListener('hashchange', listener); return () => removeEventListener('hashchange', listener) }

export function App() {
  const state = useStore(access), { turn } = useStore(memory)
  // Um link público abre sem conta, e sem carregar nada do console: nem as máquinas de quem por acaso já entrou neste navegador.
  // Lê só o endereço do link: o console não se desenha de novo a cada troca de tela.
  const shared = useSyncExternalStore(onHash, () => sharedToken(location.hash) ?? '')
  useEffect(() => { if (!shared) void loadAccess() }, [shared])
  if (shared) return <><Suspense fallback={<div className="mx-auto grid h-full max-w-sm content-center px-4"><Skeletons count={2} /></div>}><SharedPage token={shared} /></Suspense><Dialogs /><Toasts /></>
  if (!state.ready) return <div className="mx-auto grid h-full max-w-sm content-center px-4"><Skeletons count={2} /></div>
  const inside = state.devices.length > 0 && !state.adding
  return (
    <>
      {/* As telas nascem de novo quando a memória troca: nada lido das máquinas de verdade aparece entre os exemplos do tutorial, nem o contrário. */}
      {inside ? <Suspense key={turn}><RouterProvider router={router} /></Suspense> : <AuthPage />}
      <Dialogs />
      <Toasts />
    </>
  )
}
