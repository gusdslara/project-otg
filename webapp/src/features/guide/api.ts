import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { GuideChange, GuideState, Updates } from '../../../../shared/guide'
import { access } from '@/features/auth/access'
import { rootRequest } from '@/lib/api'
import { createStore, useStore } from '@/lib/store'
import { usePerson, type Person } from '@/live/machines'

/** Quem administra este OTG: é quem o configura e troca a versão dele. */
export const administers = (person: Person) => Boolean(person.me && !person.me.limited && person.role === 'admin')

/** O guia e o tutorial são da conta: quem entrou só com um aparelho pareado, ou num painel sem banco, não os tem. */
export function useGuide() {
  const device = useStore(access).devices[0], { me } = usePerson(), queries = useQueryClient()
  const key = ['guide', me?.user.id]
  const { data, isFetched } = useQuery({ queryKey: key, enabled: Boolean(device && me && !me.limited), retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: false, queryFn: ({ signal }) => rootRequest<GuideState>(device!, 'guide', undefined, { signal }) })
  /** A tela já anda com o que foi marcado; a resposta do servidor é a que fica. */
  const change = async (part: GuideChange) => {
    queries.setQueryData<GuideState>(key, state => state && applied(state, part))
    try { queries.setQueryData(key, await rootRequest<GuideState>(access.get().devices[0]!, 'guide', part, { method: 'PATCH' })) }
    catch (error) { void queries.invalidateQueries({ queryKey: key }); throw error }
  }
  return { guide: data, known: isFetched, change }
}
export type Guide = ReturnType<typeof useGuide>

/** O mesmo que o servidor faz com a mudança. */
export function applied({ firstUse, tutorial }: GuideState, change: GuideChange): GuideState {
  const { see = [], unsee = [], last, offered, finished, restart } = change.tutorial ?? {}
  return {
    firstUse: { ...firstUse, ...change.firstUse },
    tutorial: {
      seen: [...new Set([...restart ? [] : tutorial.seen, ...see])].filter(id => !unsee.includes(id)),
      last: last ?? (restart ? null : tutorial.last), offered: offered ?? tutorial.offered,
      finishedAt: restart ? null : finished ? tutorial.finishedAt ?? Date.now() : tutorial.finishedAt,
    },
  }
}

const updatesKey = ['updates']
/** A versão que se mandou instalar: até ela responder, o painel é perguntado de perto. */
export const updating = createStore('')
/** A versão do painel e a mais nova. Só quem administra máquinas troca de versão, então só ele pergunta. */
export function useUpdates() {
  const device = useStore(access).devices[0], person = usePerson(), queries = useQueryClient(), target = useStore(updating)
  const query = useQuery({ queryKey: updatesKey, enabled: Boolean(device) && administers(person), retry: false, staleTime: 30 * 60_000, refetchInterval: ({ state }: { state: { data?: Updates } }) => target && state.data?.version !== target ? 5000 : 60 * 60_000, queryFn: ({ signal }) => rootRequest<Updates>(device!, 'updates', undefined, { signal }) })
  const look = async () => { const found = await rootRequest<Updates>(access.get().devices[0]!, 'updates', {}, { timeout: 30_000 }); queries.setQueryData(updatesKey, found); return found }
  return { ...query, look }
}
