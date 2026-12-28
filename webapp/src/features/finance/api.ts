import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Book, FinanceAccess } from '../../../../shared/finance'
import { access } from '@/features/auth/access'
import { ApiError, rootRequest } from '@/lib/api'
import { useStore } from '@/lib/store'
import { meQuery, usePerson } from '@/live/machines'

const NOBODY: FinanceAccess = { view: false, manage: false, ready: false }
/** O que a pessoa pode no Financeiro. Enquanto não se sabe, e num relay que não tem isto, ela não pode nada. */
export function useFinanceAccess(): FinanceAccess & { /** Já houve resposta, mesmo que tenha sido uma recusa. */ known: boolean } {
  const device = useStore(access).devices[0], { me } = usePerson(), asked = useQuery(meQuery(device)).isFetched
  const { data, isFetched } = useQuery({ queryKey: ['finance-access', me?.user.id], enabled: Boolean(device && me), retry: false, staleTime: 60_000, queryFn: ({ signal }) => rootRequest<FinanceAccess>(device!, 'finance/access', undefined, { signal }) })
  return { ...data ?? NOBODY, known: isFetched || (asked && !me) }
}
const refused = (error: unknown) => error instanceof ApiError && error.status === 403 && !error.body.cancelled
/** O servidor recusou: o acesso guardado aqui já não é o de verdade, e é lido de novo. */
async function sure<T>(queries: QueryClient, work: Promise<T>): Promise<T> {
  try { return await work } catch (error) { if (refused(error)) void queries.invalidateQueries({ queryKey: ['finance-access'] }); throw error }
}
/** Tudo o que foi informado. Só é pedido por quem pode ver; as contas são as de shared/finance.ts. */
export function useBook() {
  const device = useStore(access).devices[0], { me } = usePerson(), { view } = useFinanceAccess(), queries = useQueryClient()
  const query = useQuery({ queryKey: ['finance', me?.user.id], enabled: Boolean(device) && view, retry: false, staleTime: 30_000, queryFn: ({ signal }) => sure(queries, rootRequest<Book>(device!, 'finance', undefined, { signal })) })
  // O que ficou guardado de antes não aparece para quem perdeu o acesso, nem no tempo até o acesso ser lido de novo.
  return { ...query, data: view && !refused(query.error) ? query.data : undefined }
}
/** Muda e já mostra o resultado: toda mudança responde com o que ficou guardado. */
export function useFinanceSend() {
  const queries = useQueryClient(), { me } = usePerson()
  return async (path: string, body?: object, method: 'POST' | 'PATCH' | 'DELETE' = 'POST') => {
    const book = await sure(queries, rootRequest<Book>(access.get().devices[0]!, 'finance/' + path, body, { method }))
    queries.setQueryData(['finance', me?.user.id], book)
    void queries.invalidateQueries({ queryKey: ['audit'] })
  }
}
export function useSetLevel() {
  const queries = useQueryClient(), { me } = usePerson()
  return async (user: string, level: string) => queries.setQueryData(['finance-access', me?.user.id], await rootRequest<FinanceAccess>(access.get().devices[0]!, 'finance/access/' + encodeURIComponent(user), { level }, { method: 'PATCH' }))
}
