import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, errorText, request, rootRequest } from '@/lib/api'
import { msg, tr } from '@/lib/i18n'
import type { Board, Card, CardAction, CardEvent, Column, CommentReply, Device, EvidenceImage, KanbanProject } from '@/lib/types'
import { kanbanDevice, kanbanLive } from '@/features/auth/access'
import { attempt, toast } from '@/features/shell/feedback'
import { keys } from '@/live/live'
import { newerCard } from '@/live/reduce'
import { columnLabel, placeCard } from './model'
import { pictureBody } from './pictures'

export function useBoard() {
  return useQuery<Board>({
    queryKey: keys.board, retry: false, staleTime: 15_000, enabled: Boolean(kanbanDevice()),
    queryFn: ({ signal }) => kanbanLive()!.fetchBoard(signal),
    refetchInterval: query => query.state.error ? 60_000 : kanbanLive()?.status.get() === 'live' ? false : 8000,
  })
}
/** 409 com force: o servidor só conclui o card com pedido aberto na conversa depois de o dono confirmar. */
export const needsForce = (error: unknown) => error instanceof ApiError && error.status === 409 && error.body.force === true
/** 503 é "sem banco configurado"; 404 é relay antigo ou acesso direto a uma máquina. */
export const notConfigured = (error: unknown) => error instanceof ApiError && (error.status === 503 || error.status === 404)
export const useCard = (id: string | undefined) => useQuery<{ card: Card; events: CardEvent[] }>({
  queryKey: keys.card(id ?? '-'), enabled: Boolean(id), retry: false, queryFn: ({ signal }) => kanbanLive()!.fetchCard(id!, signal),
  refetchInterval: () => kanbanLive()?.status.get() === 'live' ? false : 6000,
})
/** why: o que a janela da senha explica, quando o relay a pede (403 com elevate). */
export const kanban = <T = Record<string, unknown>>(path: string, body?: object, method?: 'POST' | 'PATCH', why?: string) => rootRequest<T>(kanbanDevice()!, 'kanban/' + path, body, { ...(method ? { method } : {}), ...(why ? { password: why } : {}) })

const cardOf = (result: unknown): Card | undefined => {
  const value = result as { card?: Card; id?: string; column?: string } | undefined
  return value?.card ?? (value?.id && value.column ? value as Card : undefined)
}
export function useKanban() {
  const queries = useQueryClient()
  const store = (result: unknown, force = false) => {
    const card = cardOf(result)
    if (!card) return void queries.invalidateQueries({ queryKey: ['kanban'] })
    queries.setQueryData<Board>(keys.board, board => {
      if (!board) return board
      const current = board.cards.find(c => c.id === card.id)
      if (!force && !newerCard(current, card)) return board
      return { ...board, cards: current ? board.cards.map(c => c.id === card.id ? { ...c, ...card } : c) : [...board.cards, card] }
    })
    queries.setQueryData<{ card: Card; events: CardEvent[] }>(keys.card(card.id), data => data && (force || newerCard(data.card, card)) ? { ...data, card: { ...data.card, ...card } } : data)
    return card
  }
  /** Em 409 o servidor devolve o card atual: a tela passa a mostrá-lo e o erro explica. */
  const conflict = (error: unknown) => {
    if (error instanceof ApiError && error.status === 409 && cardOf(error.body)) { store(error.body, true); return new Error(tr('O card mudou em outro lugar. Mostrando a versão atual.')) }
    return error
  }
  const turn = async (id: string, body: Partial<KanbanProject>) => {
    await kanban('projects/' + encodeURIComponent(id), body, 'PATCH', msg('Os comandos de teste e de publicação rodam na máquina, como o terminal.'))
    await queries.invalidateQueries({ queryKey: keys.board })
  }
  const move = useMutation({
    // null é o fim da coluna; sem o campo o relay entende que a ordem não mudou.
    mutationFn: ({ card, column, before }: { card: Card; column: Column; before?: string }) => kanban('cards/' + card.id + '/move', { column, before: before ?? null, version: card.version }),
    onMutate: async ({ card, column, before }) => {
      await queries.cancelQueries({ queryKey: keys.board })
      const previous = queries.getQueryData<Board>(keys.board)
      queries.setQueryData<Board>(keys.board, board => board && { ...board, cards: placeCard(board.cards, card.id, column, before) })
      return { previous }
    },
    onSuccess: (result, { card, column }) => {
      store(result, true)
      if (column === card.column) return
      const project = column === 'todo' ? queries.getQueryData<Board>(keys.board)?.projects.find(item => item.id === card.project.id) : undefined
      // Mover libera, mas a automação desligada ainda segura: quem moveu pode ligar ali mesmo (é a mesma permissão).
      if (project?.enabled === false) toast(tr('#{{number}} foi para {{column}} e espera: a automação de {{project}} está desligada.', { number: card.number, column: columnLabel(column), project: project.name }), 'warn', { label: tr('Ligar automação'), run: () => void attempt(async () => { await turn(project.id, { enabled: true }); toast(tr('Automação ligada em {{project}}.', { project: project.name })) }) })
      else toast(tr('#{{number}} foi para {{column}}.', { number: card.number, column: columnLabel(column) }))
    },
    onError: (error, { card }, context) => {
      const old = context?.previous?.cards.find(c => c.id === card.id)
      queries.setQueryData<Board>(keys.board, board => board && old ? { ...board, cards: board.cards.map(c => c.id === old.id ? old : c) } : board)
      toast(errorText(conflict(error)), 'error')
    },
  })
  const run = async <T,>(call: () => Promise<T>) => { try { const result = await call(); store(result); return result } catch (error) { throw conflict(error) } }
  return {
    move: (card: Card, column: Column, before?: string) => move.mutate({ card, column, before }),
    create: (body: object) => run(() => kanban('cards', body)),
    update: (card: Card, body: object) => run(() => kanban('cards/' + card.id, { version: card.version, ...body }, 'PATCH')),
    /** force: o dono confirmou concluir mesmo com um pedido da IA em aberto. */
    action: (card: Card, action: CardAction, force = false) => run(async () => {
      const result = await kanban('cards/' + card.id + '/action', force ? { action, force: true } : { action })
      if (action === 'archive') queries.setQueryData<Board>(keys.board, board => board && { ...board, cards: board.cards.filter(c => c.id !== card.id) })
      return action === 'archive' ? undefined : result
    }),
    /** A resposta diz quando a IA vai ler (delivered); um 409 traz o motivo da recusa. */
    comment: async (card: Card, text: string, toSession: boolean, images: string[] = []) => {
      const result = await kanban<CommentReply>('cards/' + card.id + '/comment', { text, toSession, ...(images.length ? { images } : {}) })
      store(result)
      void queries.invalidateQueries({ queryKey: keys.card(card.id) })
      return result
    },
    /** Print do dono, guardado no relay: funciona com a máquina desligada. */
    evidence: async (card: Card, file: File) => {
      const { image } = await kanban<{ image: EvidenceImage }>('cards/' + card.id + '/evidence', await pictureBody(file))
      void queries.invalidateQueries({ queryKey: keys.card(card.id) })
      return image
    },
    /** Mudar o comando de testes ou de publicação pede a senha do site (403 com elevate): eles rodam na máquina, como o terminal. */
    project: turn,
    /** Cria o endereço do projeto. Sem credencial no relay, quem cria é a máquina, com o token salvo em Servidores. */
    domain: async (id: string, body: object, device?: Device) => {
      const path = 'projects/' + encodeURIComponent(id)
      const result = await kanban<{ project?: KanbanProject; created?: boolean }>(path + '/domain', body).catch(async (error: unknown) => {
        if (!(error instanceof ApiError) || !error.body.setup || !device) throw error
        const { fqdn, created } = await request<{ fqdn: string; created: boolean }>(device, 'dns', { action: 'provision', ...body })
        return { ...await kanban<{ project?: KanbanProject }>(path, { url: 'https://' + fqdn + '/' }, 'PATCH'), created }
      })
      await queries.invalidateQueries({ queryKey: keys.board })
      return result
    },
    controls: async (body: { paused: boolean; reason?: string }) => {
      await kanban('controls', body)
      queries.setQueryData<Board>(keys.board, board => board && { ...board, controls: { ...board.controls, ...body } })
    },
  }
}
