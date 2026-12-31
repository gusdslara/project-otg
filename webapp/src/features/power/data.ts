import { useQuery } from '@tanstack/react-query'
import { access } from '@/features/auth/access'
import { machineRoute, type CloudSend } from '@/features/cloud/data'
import { rootRequest } from '@/lib/api'
import { tr } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { clock, isToday, when } from '@/lib/time'
import type { MachineView } from '@/live/machines'
import type { LastSeen, PowerHoldInput, PowerReport, WakeJob } from '../../../../shared/power'

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** A chave começa em "cloud" para useCloudSend reler tudo de uma vez. Quem responde é o intermediador: vale com a máquina parada. */
function useKept<T>(name: string, id: string, path: string, enabled: boolean, every?: number | ((data: T | undefined) => number)) {
  const device = useStore(access).devices[0]
  return useQuery<T>({ queryKey: ['cloud', name, id], enabled: Boolean(device) && enabled, retry: false, retryOnMount: false, staleTime: 3000, refetchInterval: typeof every === 'function' ? query => every(query.state.data) : every, queryFn: ({ signal }) => rootRequest<T>(device!, machineRoute(id) + path, undefined, { signal, keepSession: true }) })
}
const OPEN = ['waiting', 'starting', 'delivering'] as const
export const isOpen = ({ state }: Pick<WakeJob, 'state'>) => (OPEN as readonly string[]).includes(state)
/** Os pedidos desta pessoa que esperam a máquina, e os que terminaram há pouco. Com algum aberto a lista é relida de perto, para as etapas andarem. */
export const useJobs = (id: string, enabled = true) => useKept<{ items: WakeJob[] }>('wake', id, '/wake', enabled, data => data?.items.some(isOpen) ? 3000 : 60_000)
/** O que esta pessoa pediu e não chegou em máquinas que ela não alcança mais. Só o texto é dela: qual máquina era, o servidor não diz. */
export function useAstray() {
  const device = useStore(access).devices[0]
  return useQuery<{ items: WakeJob[] }>({ queryKey: ['cloud', 'astray'], enabled: Boolean(device), retry: false, retryOnMount: false, staleTime: 3000, refetchInterval: 60_000, queryFn: ({ signal }) => rootRequest<{ items: WakeJob[] }>(device!, 'wake', undefined, { signal, keepSession: true }) })
}
/** O último retrato da máquina, que o painel guardou. */
export const useLast = (id: string, enabled = true) => useKept<LastSeen>('last', id, '/last', enabled)

export const sendHold = (send: CloudSend, id: string, input: PowerHoldInput) => send<PowerReport>(machineRoute(id) + '/power/hold', input)
/** "às 14:32" quando é hoje; senão com o dia. */
export const hourOf = (at: number) => isToday(at) ? clock(at) : when(at)
/** O que os botões do aviso fazem, na faixa e na notificação do sistema. Devolve o que dizer a quem tocou. */
export async function postpone(send: CloudSend, { id, name }: Pick<MachineView, 'id' | 'name'>, action: 'delay' | 'today'): Promise<string> {
  const until = Date.now() + HOUR
  const report = await sendHold(send, id, action === 'today' ? { action } : { action: 'hold', until })
  // Dito no horário de desligar, vale pelo horário inteiro, que passa da meia-noite.
  const kept = action === 'today' ? Math.max(0, ...(report.holds ?? []).filter(({ kind }) => kind === 'today').map(hold => hold.until ?? 0)) : until
  return action === 'today' && !(kept > Date.now() && !isToday(kept - 1)) ? tr('{{machine}} fica ligada até o fim do dia.', { machine: name }) : tr('{{machine}} fica ligada até {{time}}.', { machine: name, time: hourOf(kept) })
}
/** 90 vira "1 h 30 min". */
export function minutesText(minutes: number): string { const hours = Math.floor(minutes / 60), rest = minutes % 60; return [hours ? hours + ' h' : '', rest || !hours ? rest + ' min' : ''].filter(Boolean).join(' ') }
