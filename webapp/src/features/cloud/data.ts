import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { access } from '@/features/auth/access'
import { toast } from '@/features/shell/feedback'
import { rootRequest } from '@/lib/api'
import { tr } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { machinesKey, type MachineView } from '@/live/machines'
import type { CloudAccount, CloudFound, CloudLog, CloudReport, CloudSnapshot } from '../../../../shared/cloud'
import type { Text } from '../../../../shared/contract'

const root = (id: string) => 'machines/' + encodeURIComponent(id)
/** Quem responde é o intermediador, e não a máquina: vale também com ela parada. Uma leitura que falhou não se repete a cada bloco que monta. */
function useCloud<T>(key: readonly unknown[], path: string, { enabled = true, every }: { enabled?: boolean; every?: number } = {}) {
  const device = useStore(access).devices[0]
  return useQuery({ queryKey: ['cloud', ...key], enabled: Boolean(device) && enabled, retry: false, retryOnMount: false, staleTime: 10_000, refetchInterval: every, queryFn: ({ signal }) => rootRequest<T>(device!, path, undefined, { signal, timeout: 45_000 }) })
}
export const usePower = (id: string, options: { enabled?: boolean; every?: number } = {}) => useCloud<CloudReport>(['power', id], root(id) + '/power', { every: 30_000, ...options })
export const useAccounts = (enabled = true) => useCloud<{ items: CloudAccount[] }>(['accounts'], 'cloud/accounts', { enabled })
export const useInstances = (account: string) => useCloud<{ items: CloudFound[]; failed: { where: string; reason: Text }[] }>(['instances', account], 'cloud/accounts/' + encodeURIComponent(account) + '/instances', { enabled: Boolean(account) })
export const useSnapshots = (id: string, enabled: boolean) => useCloud<{ items: CloudSnapshot[]; keeps: 'none' | 'single' | 'many' }>(['snapshots', id], root(id) + '/snapshots', { enabled })
export const useProviderLog = (id: string) => useCloud<CloudLog>(['log', id], root(id) + '/power/log')

/** Muda e relê o que mudou. A senha recente é pedida por lib/api quando o servidor exigir. */
export function useCloudSend() {
  const queries = useQueryClient()
  return async <T,>(path: string, body?: object, method: 'POST' | 'PATCH' | 'DELETE' = 'POST'): Promise<T> => {
    try { return await rootRequest<T>(access.get().devices[0]!, path, body, { method, timeout: 45_000 }) }
    finally { void queries.invalidateQueries({ queryKey: ['cloud'] }); void queries.invalidateQueries({ queryKey: machinesKey }) }
  }
}
export type CloudSend = ReturnType<typeof useCloudSend>
export const machineRoute = root
/** lado=logs:<máquina>/provedor: a origem "Provedor" do painel de logs. */
export const PROVIDER = 'provedor'
/** Liga, ou desiste da parada que ainda não chegou ao provedor. */
export async function startMachine(send: CloudSend, machine: Pick<MachineView, 'id' | 'power'>) {
  const flow = machine.power?.flow
  await send(root(machine.id) + '/power/start', {})
  if (flow?.action === 'stop' && flow.step !== 'preparing' && flow.step !== 'late' && flow.step !== 'refused') toast(tr('Ela liga assim que terminar de parar.'))
}

/** Com uma ação em curso a lista de máquinas é relida a cada poucos segundos, para a etapa andar na tela. */
export function useWatch(on: boolean) {
  const queries = useQueryClient()
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => { void queries.invalidateQueries({ queryKey: machinesKey }) }, 4000)
    return () => clearInterval(timer)
  }, [on, queries])
}
