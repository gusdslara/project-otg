import { useQuery } from '@tanstack/react-query'
import { request } from '@/lib/api'
import type { HostReply } from '@/lib/contract'
import { tr } from '@/lib/i18n'
import { clock, dayName, isToday, when } from '@/lib/time'
import { useDevice } from '@/live/hooks'
import { keys } from '@/live/live'
import type { MachineView } from '@/live/machines'

type Report = HostReply['GET machine/always']
export type AlwaysUnit = Report['units'][number]
export type AlwaysCheck = Report['checks'][number]
/** O que faz o OTG e os serviços voltarem. Cada linha de serviço pergunta, e é uma leitura só por máquina; a que falhou não é repetida a cada linha que aparece. */
export function useAlways(machine: MachineView, enabled = true) {
  const device = useDevice(machine.id)
  return useQuery<Report>({
    queryKey: keys.machine(machine.id, 'always'), enabled: Boolean(device) && machine.state === 'online' && !machine.outdated && machine.can.includes('machines.view') && enabled,
    staleTime: 15_000, retry: false, retryOnMount: false, queryFn: ({ signal }) => request<Report>(device!, 'machine/always', undefined, { signal }),
  })
}
/** Hoje, só a hora; antes disso, com o dia. */
const moment = (at: number) => isToday(at) ? clock(at) : when(at)
/** "parado por Ana, 14:10": ele fica parado depois de um reinício, e a tela diz por escolha de quem. */
export const stoppedBy = ({ by, at }: NonNullable<AlwaysUnit['stopped']>) => by ? tr('parado por {{name}}, {{time}}', { name: by, time: moment(at) }) : tr('parado fora do painel, {{time}}', { time: moment(at) })
export const markedBy = ({ by, at }: AlwaysUnit['on']) => by ? tr('marcado por {{name}}, {{day}}', { name: by, day: dayName(at) }) : tr('marcado {{day}}', { day: dayName(at) })
