import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Bar } from '@/components/Meter'
import { Button } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { runOp } from '@/features/ops/run'
import { attempt } from '@/features/shell/feedback'
import { request, said } from '@/lib/api'
import { OPERATIONS } from '@/lib/contract'
import { bytes, percent } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { known, levelOf } from '@/lib/measures'
import { ago } from '@/lib/time'
import { useMetrics, type MachineView } from '@/live/machines'
import { useRead } from '@/live/reads'
import { Quiet } from './MachineBlock'
import { Trouble, Waiting } from './state'
import { useMachineClock } from './trail'

export function Disks({ machine }: { machine: MachineView }) {
  const t = useT()
  const disks = known(useMetrics(machine)?.disks) ?? []
  if (!disks.length) return null
  return <section className="grid gap-2" aria-label={t('Discos')}><h3>{t('Discos')}</h3><ul className="grid gap-2.5">{disks.map(disk => { const part = disk.used / Math.max(1, disk.total) * 100; const tone = levelOf(part, machine.limits?.disk); return <li key={disk.mount} data-tone={tone} className="grid gap-1 text-sm"><span className="flex items-center justify-between gap-2"><span className="flex min-w-0 items-center gap-1.5"><span className="min-w-0 truncate font-mono text-[0.8rem]" title={disk.mount}>{disk.mount}</span>{tone === 'muted' ? null : <TriangleAlert className="size-3.5 shrink-0 text-tone" role="img" aria-label={tone === 'danger' ? t('crítico') : t('atenção')} />}</span><span className="shrink-0 tabular-nums"><span className="text-muted">{t('{{used}} de {{total}}', { used: bytes(disk.used), total: bytes(disk.total) })}</span> · {percent(part)}</span></span><Bar percent={part} /></li> })}</ul></section>
}

/** O que ocupa o disco. Medir varre as pastas: só acontece a pedido (ou a cada 6 h, na máquina). */
export function Space({ machine }: { machine: MachineView }) {
  const t = useT()
  const now = useMachineClock(machine.id, 30)
  const { data, error, isLoading, refetch } = useRead('GET machine/space', machine.id, 'space', 'machine/space')
  const [busy, setBusy] = useState(false)
  const measure = async () => { setBusy(true); try { await attempt(async () => { const device = liveFor(machine.id)?.device; if (!device) return; await request(device, 'machine', { action: 'measure-space' }); await refetch() }) } finally { setBusy(false) } }
  const items = [...(data?.items ?? [])].sort((a, b) => b.bytes - a.bytes)
  const top = Math.max(...items.map(item => item.bytes), 1)
  return (
    <section className="grid gap-2" aria-label={t('O que ocupa espaço')}>
      <div className="flex items-center justify-between gap-2"><h3>{t('O que ocupa espaço')}</h3>{data ? <Button size="sm" busy={busy} onClick={() => void measure()}>{t('Medir')}</Button> : null}</div>
      {error ? <Trouble error={error} pc={machine.id} what={t('Não deu para ler o que ocupa o disco.')} retry={refetch} /> : null}
      {isLoading ? <Waiting count={2} className="h-9" /> : items.length ? <ul className="grid gap-2.5">{items.map(item => { const { fix } = item; return (
        <li key={item.id} className="grid gap-1 text-sm"><span className="flex min-w-0 items-baseline justify-between gap-3"><span className="min-w-0">{said(item.what)}</span><span className="shrink-0 tabular-nums">{bytes(item.bytes)}</span></span><Bar percent={item.bytes / top * 100} />
          {item.freeable > 0 ? <span className="flex flex-wrap items-center gap-x-3 text-[0.8rem] text-muted">{t('Dá para liberar {{size}}', { size: bytes(item.freeable) })}{fix && 'op' in fix && machine.can.includes(OPERATIONS[fix.op].can) ? <button type="button" className="hit font-semibold text-accent hover:underline" onClick={() => void runOp(machine, fix.op, fix.params)}>{t('Liberar')}</button> : null}</span> : null}</li>
      ) })}</ul> : data ? <Quiet>{t('Ainda não medido.')}</Quiet> : null}
      {data?.measuredAt ? <p className="text-xs text-muted">{t('Medido {{when}}', { when: ago(data.measuredAt, now) })}</p> : null}
    </section>
  )
}
