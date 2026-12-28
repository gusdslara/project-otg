import { Hint } from '@/components/ui/basics'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import type { Known, Metrics } from '@/lib/contract'
import { bytes, percent, short, traffic } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { fullest, known, measureLabel, type Measure } from '@/lib/measures'
import { useFleet } from '@/live/hooks'
import { useMachine, useProjectUsage, type Usage } from '@/live/machines'
import { Consumers } from '../Consumers'
import { Disks, Space } from '../Disks'
import { HistoryView, type Now } from '../history/HistoryView'
import { parseMeasure } from '../history/window'
import { SwapGap } from '../SwapGap'
import { whyUnknown } from '../state'
import { useNowMetrics } from '../trail'

/** A última leitura ao vivo, uma por linha do gráfico. O disco é o mais cheio, o mesmo que o histórico guarda; o de um projeto não vem ao vivo. */
function textsOf(kind: Measure, live: Partial<Metrics> | Usage): (string | undefined)[] {
  const net = known(live.net), cpu = known(live.cpu), ram = known(live.ram as Known<{ used: number }> | undefined)
  if (kind === 'net') return net ? [traffic(net.down) + ' MB/s', traffic(net.up) + ' MB/s'] : []
  if (kind === 'cpu') return [cpu === undefined ? undefined : percent(cpu)]
  if (kind === 'ram') return [ram && bytes(ram.used)]
  const disk = 'disks' in live ? fullest(known(live.disks) ?? []) : undefined
  if (kind === 'disk') return [disk && percent(disk.used / Math.max(1, disk.total) * 100)]
  const load = 'load' in live ? known(live.load) : undefined, swap = 'swap' in live ? known(live.swap) : undefined
  return kind === 'load' ? [load && short(load.one)] : kind === 'swap' ? [swap && bytes(swap.used)] : []
}
const nowOf = (kind: Measure, live: Partial<Metrics> | Usage | undefined, at: number | undefined): Now | undefined => live && at ? { at, texts: textsOf(kind, live) } : undefined

/** lado=medida:<máquina>/<medida>, ou /<medida>/<projeto>: o histórico, com média, pico e quem usa agora. */
export default function MeasureSheet({ pc, item }: SheetProps) {
  const t = useT()
  const machine = useMachine(pc)
  const fleet = useFleet(true)
  const { metrics } = useNowMetrics(machine, fleet.inventories.has(pc))
  const { kind, project } = parseMeasure(item)
  const usage = useProjectUsage(pc)
  const name = fleet.projects.find(entry => entry.pc === pc && entry.id === project)?.name ?? project
  const label = t(measureLabel[kind])
  const reading = project ? usage?.[project]?.[kind as 'cpu'] : metrics?.[kind === 'disk' ? 'disks' : kind]
  const v3 = machine.state === 'online' && !machine.outdated
  return (
    <Sheet title={project ? t('{{measure}} de {{name}}', { measure: label, name }) : label} pc={pc}>
      {reading && 'unknown' in reading ? <Hint role="status">{whyUnknown(reading)}</Hint> : null}
      <HistoryView machine={machine} kind={kind} project={project} name={name} now={nowOf(kind, project ? usage?.[project] : metrics, metrics?.at)}>
        {v3 && !project ? <>
          {kind === 'ram' || kind === 'cpu' || kind === 'net' ? <Consumers machine={machine} of={kind} /> : null}
          {kind === 'ram' || kind === 'swap' ? <SwapGap machine={machine} /> : null}
          {kind === 'disk' ? <><Disks machine={machine} /><Space machine={machine} /></> : null}
        </> : null}
      </HistoryView>
    </Sheet>
  )
}
