import { useQuery, useQueryClient } from '@tanstack/react-query'
import { access } from '@/features/auth/access'
import { rootRequest } from '@/lib/api'
import { useStore } from '@/lib/store'
import type { DriveList, StorageReport } from '../../../../shared/storage'

const key = ['storage']
/** Quem responde é o painel. Enquanto uma máquina se prepara, a tela pergunta de novo sozinha. */
export function useStorage() {
  const device = useStore(access).devices[0]
  return useQuery<StorageReport>({ queryKey: key, enabled: Boolean(device), retry: false, staleTime: 10_000, refetchInterval: query => query.state.data?.machines.some(item => item.state === 'preparing') ? 4000 : 60_000,
    queryFn: ({ signal }) => rootRequest<StorageReport>(device!, 'storage', undefined, { signal, timeout: 45_000 }) })
}
export function useFiles(path: string) {
  const device = useStore(access).devices[0]
  return useQuery({ queryKey: [...key, 'files', path], enabled: Boolean(device), retry: false, staleTime: 30_000, queryFn: ({ signal }) => rootRequest<DriveList>(device!, 'storage/files?path=' + encodeURIComponent(path), undefined, { signal, timeout: 45_000 }) })
}
/** Muda e relê. A senha recente é pedida por lib/api quando o servidor exigir. */
export function useStorageSend() {
  const queries = useQueryClient()
  return async <T,>(path: string, body?: object, method: 'POST' | 'PATCH' | 'DELETE' = 'POST'): Promise<T> => {
    try { return await rootRequest<T>(access.get().devices[0]!, path, body, { method, timeout: 90_000 }) } finally { void queries.invalidateQueries({ queryKey: key }) }
  }
}
