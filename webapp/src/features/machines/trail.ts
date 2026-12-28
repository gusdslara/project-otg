import { useEffect, useMemo, useState } from 'react'
import { liveFor } from '@/features/auth/access'
import type { Metrics } from '@/lib/contract'
import { known } from '@/lib/measures'
import { useNow } from '@/lib/time'
import { useMetrics, type MachineView } from '@/live/machines'
import { useMachineNow, useRead } from '@/live/reads'

/** Passado este tempo sem leitura nova, uma medida deixa de ser "agora" e passa a dizer de quando é. */
export const LATE = 15_000
/** Que horas são na máquina: é com o relógio dela que se compara tudo o que ela data (medidas, serviços, espaço). */
export const useMachineClock = (pc: string, step = 1) => useNow(step) + (liveFor(pc)?.skew ?? 0)
/** As unidades com a CPU e a RAM de cada uma. O evento machine.units conta quem parou e quem subiu, não quanto cada uma usa: com a lista à vista, ela é relida. */
export const useUnitsNow = (pc: string) => useRead('GET machine/units', pc, 'units', 'machine/units', { every: 20_000 })

const POINTS = 60
type Pair = [number, number]
/** O tráfego que já passou por esta tela, por máquina: sair do Painel e voltar não apaga o traço. */
const trails = new Map<string, Pair[]>()

/**
 * As medidas de agora com o traço da rede: GET machine traz os últimos 5 min; daí em diante cada machine.live soma um ponto aqui.
 * ready: a máquina já se apresentou (sabe-se que é v3), senão uma 0.3.1 seria consultada à toa.
 */
export function useNowMetrics(machine: MachineView, ready: boolean): { metrics?: Metrics; loading: boolean; error: unknown; retry(): unknown } {
  const latest = useMetrics(machine)
  const view = machine.can.includes('machines.view')
  const pc = view && ready ? machine.id : ''
  const first = useMachineNow(pc)
  const [, redraw] = useState(0)
  useEffect(() => {
    const store = liveFor(pc)?.live
    return store?.subscribe(() => {
      const net = known(store.get()?.metrics.net)
      if (!net) return
      trails.set(pc, [...trails.get(pc) ?? [], [net.down, net.up] as Pair].slice(-POINTS))
      redraw(count => count + 1)
    })
  }, [pc])
  const seed = known(first.data?.metrics.net)?.last
  const read = first.data?.metrics
  const metrics = !latest || (read && read.at > latest.at) ? read ?? latest : latest
  const trail = trails.get(pc)
  const full = useMemo(() => {
    const net = known(metrics?.net)
    return metrics && net ? { ...metrics, net: { value: { ...net, last: [...seed ?? [], ...trail ?? []].slice(-POINTS) }, at: metrics.at } } : metrics
  }, [metrics, seed, trail])
  return { metrics: full, loading: first.isLoading, error: first.error, retry: first.refetch }
}
