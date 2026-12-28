import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { access } from '@/features/auth/access'
import { rootRequest } from '@/lib/api'
import type { AuditEntry, Capability, RelayInput, RelayReply } from '@/lib/contract'
import { useStore } from '@/lib/store'
import { usePerson } from '@/live/machines'

/** Pessoas, grupos e registro: do relay, só para quem administra pessoas ou vê o registro. */
function useAdmin<K extends keyof RelayReply>(_route: K, path: string, needs: Capability) {
  const device = useStore(access).devices[0]
  const can = usePerson().can(needs)
  return useQuery({ queryKey: [path], enabled: Boolean(device) && can, retry: false, staleTime: 15_000, queryFn: ({ signal }) => rootRequest<RelayReply[K]>(device!, path, undefined, { signal }) })
}
export const useUsers = () => useAdmin('GET users', 'users', 'users.manage')
export const useGroups = () => useAdmin('GET groups', 'groups', 'users.manage')

/** Muda pessoas ou grupos e relê o que mostra as duas listas: uma mexe na outra. */
export function useAdminSend() {
  const queries = useQueryClient()
  return async <T,>(path: string, body: object | undefined, method: 'POST' | 'PATCH' | 'DELETE' = 'POST'): Promise<T> => {
    const device = access.get().devices[0]!
    try { return await rootRequest<T>(device, path, body, { method }) }
    finally { await Promise.all([['users'], ['groups'], ['audit'], ['machines'], ['me']].map(queryKey => queries.invalidateQueries({ queryKey }))) }
  }
}

export type AuditFilter = Omit<RelayInput['GET audit'], 'before'>
/** O registro, do mais novo para o mais antigo, uma página por vez. */
export function useAudit(filter: AuditFilter = {}) {
  const device = useStore(access).devices[0]
  const can = usePerson().can('audit.view')
  return useInfiniteQuery({
    queryKey: ['audit', filter], enabled: Boolean(device) && can, retry: false, staleTime: 5000, initialPageParam: '',
    queryFn: ({ signal, pageParam }) => {
      const query = new URLSearchParams(Object.entries({ ...filter, before: pageParam }).filter((item): item is [string, string] => Boolean(item[1]))).toString()
      return rootRequest<RelayReply['GET audit']>(device!, 'audit' + (query ? '?' + query : ''), undefined, { signal })
    },
    getNextPageParam: page => page.next,
  })
}
/** Uma linha que já apareceu em alguma lista, com qualquer filtro; sem nenhuma, procura entre as últimas. */
export function useAuditEntry(id: string) {
  const queries = useQueryClient()
  const latest = useAudit()
  const lists = [latest.data, ...queries.getQueriesData<NonNullable<typeof latest.data>>({ queryKey: ['audit'] }).map(([, data]) => data)]
  const entry: AuditEntry | undefined = lists.flatMap(data => data?.pages ?? []).flatMap(page => page.items).find(item => item.id === id)
  return { entry, isLoading: latest.isLoading, error: latest.error }
}
