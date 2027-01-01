import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { BoardView, GithubHome, GithubInput, HubIssue, HubProblem, Inbox, InboxIssue, InboxProject } from '../../../../shared/github'
import { kanbanDevice } from '@/features/auth/access'
import { attempt } from '@/features/shell/feedback'
import { ApiError, rootRequest } from '@/lib/api'
import { keys } from '@/live/live'

/** As rotas do GitHub são do painel: ele escolhe a máquina que pergunta e guarda o que foi decidido. */
const call = <T,>(path: string, body?: object, method?: 'POST' | 'PATCH', signal?: AbortSignal) => rootRequest<T>(kanbanDevice()!, path, body, { ...(method ? { method } : {}), ...(signal ? { signal } : {}) })
const at = (path: string, query: Record<string, string | number | undefined>) => path + '?' + new URLSearchParams(Object.entries(query).flatMap(([key, value]) => value === undefined ? [] : [[key, String(value)]])).toString()
export interface BoardAt { owner: string; number: number }
export const boardKey = ({ owner, number }: BoardAt) => ['github', 'board', owner + '/' + number] as const
const INBOX = ['github', 'inbox'] as const
const on = () => Boolean(kanbanDevice())

/** O motivo que o servidor deu sobre o GitHub, para a tela oferecer o que resolve. */
export const problemKind = (error: unknown): HubProblem | undefined => error instanceof ApiError && typeof error.body.github === 'string' ? error.body.github as HubProblem : undefined
export const useGithubHome = () => useQuery<GithubHome>({ queryKey: ['github', 'home'], enabled: on(), retry: false, staleTime: 60_000, queryFn: ({ signal }) => call<GithubHome>('github', undefined, undefined, signal) })
export const useBoardView = (board: BoardAt | undefined) => useQuery<BoardView>({
  queryKey: board ? boardKey(board) : ['github', 'board', '-'], enabled: on() && Boolean(board), retry: false, staleTime: 10_000,
  // No limite do GitHub, perguntar de novo só o prolonga.
  refetchInterval: query => query.state.error ? 120_000 : 30_000, queryFn: ({ signal }) => call<BoardView>(at('github/board', { ...board }), undefined, undefined, signal),
})
export const useHubItem = (board: BoardAt, id: string | undefined) => useQuery({ queryKey: ['github', 'item', id], enabled: on() && Boolean(id), retry: false, staleTime: 30_000, queryFn: ({ signal }) => call<HubIssue>(at('github/item', { ...board, id }), undefined, undefined, signal) })
/** still: só o número, em outra tela. Lê uma vez e não insiste. */
export const useIssues = (still = false) => useQuery<Inbox>({ queryKey: INBOX, enabled: on(), retry: false, staleTime: still ? 5 * 60_000 : 30_000, refetchOnWindowFocus: !still, refetchInterval: still ? false : query => query.state.error ? 120_000 : query.state.data?.issues.some(issue => issue.analysis?.state === 'running') ? 15_000 : 60_000, queryFn: async ({ signal }) => { const found = await call<Partial<Inbox>>('github/issues', undefined, undefined, signal); return { projects: [], issues: [], canManage: false, ...found } } })
export type IssueView = InboxIssue & Pick<HubIssue, 'body' | 'comments' | 'canClose'>
export const useIssue = (project: string, id: string) => useQuery<IssueView>({
  queryKey: ['github', 'issue', id], enabled: on() && Boolean(id), retry: false, staleTime: 10_000, refetchInterval: query => query.state.data?.analysis?.state === 'running' ? 4000 : false,
  queryFn: ({ signal }) => call<IssueView>(at('github/issues/one', { project, issue: id }), undefined, undefined, signal),
})

const refresh = (queries: QueryClient) => Promise.all([queries.invalidateQueries({ queryKey: ['github'] }), queries.invalidateQueries({ queryKey: keys.board })])
type Write = { [K in keyof GithubInput]: { route: K; id?: string; body: GithubInput[K] } }[keyof GithubInput]
/** Toda mudança relê o quadro, a entrada e os cards: os três mostram a mesma coisa. */
export function useGithub() {
  const queries = useQueryClient()
  const send = async <T = Record<string, unknown>,>({ route, id, body }: Write): Promise<T> => {
    const [method, path] = route.split(' ') as ['POST' | 'PATCH', string]
    try { return await call<T>(path.replace(':id', encodeURIComponent(id ?? '')), body, method) } finally { if (route !== 'POST github/columns/plan') void refresh(queries) }
  }
  return { send }
}
/** Uma ação com o botão ocupado enquanto dura; o erro vira aviso. */
export function useBusy() {
  const { mutate, isPending, variables } = useMutation({ mutationFn: ({ work }: { name: string; work(): Promise<unknown> }) => attempt(work) })
  return { busy: isPending ? variables.name : '', run: (name: string, work: () => Promise<unknown>) => mutate({ name, work }) }
}
export const waiting = (inbox: Inbox | undefined) => inbox?.issues.filter(issue => !issue.decision && issue.state === 'open') ?? []
/** O nome do projeto, com a máquina quando o mesmo nome está em duas. */
export const projectText = ({ id, name, host }: Pick<InboxProject, 'id' | 'name' | 'host'>, all: Pick<InboxProject, 'id' | 'name' | 'host'>[]) => all.some(item => item.id !== id && item.name === name) ? name + ' · ' + host : name
