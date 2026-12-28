import { useQueries } from '@tanstack/react-query'
import type { UsageReport } from '../../../../shared/usage'
import { ApiError, request } from '@/lib/api'
import { useDevices } from '@/live/hooks'
import { useMachines } from '@/live/machines'
import type { MachineReport } from './totals'

const midnight = () => new Date().setHours(0, 0, 0, 0)
export interface UsageState { reports: MachineReport[]; loading: boolean; /** Máquinas que não responderam, ou ainda não contam. */ missing: string[]; /** Ainda há histórico sendo lido. */ reading: boolean }

/** key: uma linha por máquina, na ordem das consultas. */
const combineFor = (key: string) => (results: { data?: UsageReport; isPending: boolean; fetchStatus: string }[]): UsageState => {
  const state: UsageState = { reports: [], loading: false, missing: [], reading: false }
  key.split('\n').filter(Boolean).forEach((line, index) => {
    const [id, ...rest] = line.split(' '), result = results[index], on = rest.pop() === 'true', name = rest.join(' ')
    if (result?.data) { state.reports.push({ pc: id!, name, report: result.data }); state.reading ||= result.data.reading !== null }
    else if (on && result?.isPending) state.loading = true
    else state.missing.push(name)
  })
  return state
}

/** O uso de uma máquina, ou de todas as que a pessoa alcança. A mesma resposta serve todos os lugares da tela. */
export function useUsage(pc?: string): UsageState {
  const devices = useDevices(), { machines } = useMachines()
  const wanted = machines.filter(machine => machine.role !== 'phone' && (pc === undefined || machine.id === pc) && machine.can.includes('sessions.view')).flatMap(machine => {
    const device = devices.find(item => item.id === machine.id)
    return device ? [{ device, name: machine.name, on: machine.state === 'online' && !machine.outdated }] : []
  })
  const key = wanted.map(item => item.device.id + ' ' + item.name + ' ' + item.on).join('\n')
  return useQueries({
    queries: wanted.map(({ device, on }) => ({
      queryKey: ['usage', device.id, midnight()], enabled: on, staleTime: 30_000, retry: false,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const found = await request<UsageReport>(device, 'sessions/usage?today=' + midnight(), undefined, { signal })
        if (!Array.isArray(found.rows)) throw new ApiError('', 404)
        return found
      },
      refetchInterval: (query: { state: { data?: UsageReport; error: unknown } }) => query.state.error ? 120_000 : query.state.data?.reading ? 5000 : 60_000,
    })), combine: combineFor(key),
  })
}
