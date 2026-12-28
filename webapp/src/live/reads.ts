import { useQuery } from '@tanstack/react-query'
import { request } from '@/lib/api'
import type { HostReply } from '@/lib/contract'
import { useDevice } from './hooks'
import { keys } from './live'
import { useMachine } from './machines'

/**
 * O que uma tela lê de uma máquina v3. O nome (what) é o mesmo que os eventos usam para mandar reler (live.ts), então nada aqui
 * precisa de relógio próprio. Máquina antiga ou sem conexão não é consultada: a tela diz o motivo e o que fazer.
 *
 *   const units = useRead('GET machine/units', pc, 'units', 'machine/units')
 */
export function useRead<K extends keyof HostReply>(_route: K, pc: string, what: string, path: string, options: { enabled?: boolean; every?: number } = {}) {
  const device = useDevice(pc)
  const machine = useMachine(pc)
  return useQuery<HostReply[K]>({
    queryKey: keys.machine(pc, what), enabled: Boolean(device) && machine.state === 'online' && !machine.outdated && options.enabled !== false,
    staleTime: 15_000, retry: false, refetchInterval: options.every ?? false,
    queryFn: ({ signal }) => request<HostReply[K]>(device!, path, undefined, { signal }),
  })
}
export const useMachineNow = (pc: string) => useRead('GET machine', pc, 'alerts', 'machine')
export const useUnits = (pc: string) => useRead('GET machine/units', pc, 'units', 'machine/units')
export const useProjectInfos = (pc: string) => useRead('GET projects', pc, 'projects', 'projects')
export const useTools = (pc: string) => useRead('GET tools', pc, 'tools', 'tools')
export function useTasks(pc: string) {
  const device = useDevice(pc)
  const machine = useMachine(pc)
  return useQuery<HostReply['GET tasks']>({ queryKey: keys.tasks(pc), enabled: Boolean(device) && machine.state === 'online' && !machine.outdated, staleTime: 15_000, retry: false, queryFn: ({ signal }) => request(device!, 'tasks', undefined, { signal }) })
}
