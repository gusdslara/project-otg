import { lazy, Suspense, useEffect } from 'react'
import { createHashRouter, Navigate, RouterProvider, useParams, useRouteError, useSearchParams } from 'react-router'
import { CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, Skeletons } from '@/components/ui/basics'
import { useStore } from '@/lib/store'
import { useFleet } from '@/live/hooks'
import { access, loadAccess } from '@/features/auth/access'
import { AuthPage } from '@/features/auth/AuthPage'
import { InboxPage } from '@/features/inbox/InboxPage'
import { newSession } from '@/features/sessions/NewSession'
import { SessionsPage } from '@/features/sessions/SessionsPage'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { Page, Shell } from '@/features/shell/Shell'

const ChatPage = lazy(() => import('@/features/chat/ChatPage'))
const KanbanPage = lazy(() => import('@/features/kanban/KanbanPage'))
const ProjectsPage = lazy(() => import('@/features/projects/ProjectsPage'))
const IssuesPage = lazy(() => import('@/features/projects/IssuesPage'))
const GithubBoardPage = lazy(() => import('@/features/projects/GithubBoardPage'))
const ServersPage = lazy(() => import('@/features/servers/ServersPage'))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'))
const ConnectPcPage = lazy(() => import('@/features/settings/ConnectPcPage'))
const MorePage = lazy(() => import('@/features/shell/MorePage'))

/** #/s/<sessão>?pc=<id> vem do app; os endereços antigos não dizem o PC, então procura em todos. */
function OldSessionLink() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const fleet = useFleet(true)
  const row = fleet.sessions.find(s => s.id === id)
  const pc = params.get('pc')
  if (pc && fleet.devices.some(d => d.id === pc)) return <Navigate replace to={chatPath(pc, id)} />
  if (row) return <Navigate replace to={'/s/' + encodeURIComponent(row.pc) + '/' + row.id} />
  if (fleet.loading) return <Page><Skeletons /></Page>
  return <Page><Empty icon={CircleAlert} title="Conversa não encontrada">Ela pode estar em um PC que está offline agora.</Empty></Page>
}
/** #/nova vem do atalho "Nova conversa" do app: abre o diálogo de nova sessão por cima da Entrada. */
function NewLink() {
  useEffect(() => { newSession() }, [])
  return <Navigate replace to="/" />
}
function Failure() {
  const error = useRouteError()
  const stale = error instanceof Error && /dynamically imported module|Importing a module/i.test(error.message)
  return (
    <div className="grid h-full place-items-center">
      <Empty icon={CircleAlert} title={stale ? 'O console foi atualizado' : 'Esta tela falhou'} action={<Button variant="primary" onClick={() => location.reload()}>Recarregar</Button>}>
        {stale ? 'Recarregue para usar a versão nova.' : error instanceof Error ? error.message : 'Falha inesperada.'}
      </Empty>
    </div>
  )
}

const router = createHashRouter([{
  element: <Shell />, errorElement: <Failure />,
  children: [
    { index: true, element: <InboxPage /> },
    { path: 'nova', element: <NewLink /> },
    { path: 'sessoes', element: <SessionsPage /> },
    { path: 's/:id', element: <OldSessionLink /> },
    { path: 's/:pc/:id', element: <ChatPage /> },
    { path: 'kanban/:card?', element: <KanbanPage /> },
    { path: 'projetos', element: <ProjectsPage /> },
    { path: 'issues/:pc/:project', element: <IssuesPage /> },
    { path: 'quadro', element: <GithubBoardPage /> },
    { path: 'servidores', element: <ServersPage /> },
    { path: 'ajustes', element: <SettingsPage /> },
    { path: 'pcs/:pc', element: <ConnectPcPage /> },
    { path: 'mais', element: <MorePage /> },
    { path: '*', element: <Navigate replace to="/" /> },
  ],
}])

export function App() {
  const state = useStore(access)
  useEffect(() => { void loadAccess() }, [])
  if (!state.ready) return <div className="mx-auto grid h-full max-w-sm content-center px-4"><Skeletons count={2} /></div>
  const inside = state.devices.length > 0 && !state.adding
  return (
    <>
      {inside ? <Suspense><RouterProvider router={router} /></Suspense> : <AuthPage />}
      <Dialogs />
      <Toasts />
    </>
  )
}
