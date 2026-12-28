import { ChevronDown, CircleSlash, Eye, Hourglass, Plug, type LucideIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { Button, LinkButton } from '@/components/ui/button'
import { useCloudSend, usePower } from '@/features/cloud/data'
import { attempt, openDialog, toast } from '@/features/shell/feedback'
import { machinePath } from '@/features/shell/nav'
import { said } from '@/lib/api'
import { tr, useT, type Translate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import type { PowerReport, PowerView } from '../../../../shared/power'
import { hourOf, sendHold } from './data'
import { KeepDialog } from './KeepDialog'

type Idle = NonNullable<PowerView['idle']>
const looks: Partial<Record<Idle['phase'], LucideIcon>> = { busy: Plug, idle: Hourglass, watching: Eye, blocked: CircleSlash }
const SHORT = 2
function lineOf(t: Translate, { phase, until, why }: Idle, holding: string[]): string {
  const held = holding.length ? t('Ligada por: {{list}}', { list: holding.slice(0, SHORT).join('; ') + (holding.length > SHORT ? ' ' + t('e mais {{count}}', { count: holding.length - SHORT }) : '') }) : ''
  if (phase === 'blocked') return t('Não para sozinha. {{why}}', { why: why ? said(why) : '' }).trim()
  if (phase === 'watching') return t('Só observando: nada para sozinho ainda.')
  if (phase === 'busy') return held || (why ? said(why) : t('Algo a mantém ligada.'))
  return until ? t('Nada rodando. O aviso de parada vem às {{time}}.', { time: hourOf(until) }) : t('Nada rodando.') + (why ? ' ' + said(why) : '')
}

/** O que segura a máquina ligada, abaixo das medidas. Só onde há regra de parada: sem ela, ninguém pergunta por que está ligada. */
export function Holding({ machine }: { machine: MachineView }) {
  const t = useT(), id = useId(), idle = machine.power?.idle, [open, setOpen] = useState(false)
  if (!idle || idle.phase === 'off' || idle.phase === 'warning') return null
  const holding = (machine.power!.holding ?? []).map(said), Icon = looks[idle.phase] ?? Plug
  return (
    <div data-holding={idle.phase} className="grid gap-2 text-[0.82rem]">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="tap -mx-1 flex min-w-0 items-start gap-2 rounded-lg px-1 py-1 text-left text-muted hover:text-ink">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden /><span className={cn('min-w-0 flex-1 [overflow-wrap:anywhere]', !open && 'line-clamp-2')}>{open && idle.phase === 'busy' && holding.length ? t('O que a mantém ligada') : lineOf(t, idle, holding)}</span><ChevronDown className={cn('mt-0.5 size-4 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden /></button>
      {open ? <div id={id}><Reasons machine={machine} idle={idle} holding={holding} /></div> : null}
    </div>
  )
}

/** A lista inteira, com o que dá para soltar. O que é de fora do alcance continua contado, sem dizer o que é. */
function Reasons({ machine, idle, holding }: { machine: MachineView; idle: Idle; holding: string[] }) {
  const t = useT(), send = useCloudSend(), { data } = usePower(machine.id), rows = data ? rowsOf(data, machine.can.includes('machines.manage')) : holding.map(text => ({ text, until: undefined, id: undefined }))
  const release = (hold: string) => attempt(async () => { await sendHold(send, machine.id, { action: 'cancel', id: hold }); toast(tr('Pedido cancelado. A regra volta a valer.')) })
  const keep = () => void openDialog(false, (finish, cancel) => <KeepDialog machine={machine} send={send} finish={() => finish(true)} cancel={cancel} />)
  return (
    <div className="grid gap-2.5 rounded-lg bg-surface-2 px-3 py-2.5">
      {idle.phase === 'blocked' && idle.fix ? <p>{said(idle.fix)}</p> : null}
      {rows.length ? <ul className="grid gap-1.5">{rows.map((row, index) => <li key={row.id ?? row.text + index} className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{row.text}{row.until ? <span className="text-muted"> · {t('até {{time}}', { time: hourOf(row.until) })}</span> : null}</span>{row.id ? <Button size="sm" variant="ghost" aria-label={t('Cancelar: {{what}}', { what: row.text })} onClick={() => void release(row.id!)}>{t('Cancelar')}</Button> : null}</li>)}</ul> : idle.phase === 'blocked' ? null : <p>{t('Nada segura esta máquina agora.')}</p>}
      <div className="flex flex-wrap gap-2 empty:hidden">{machine.can.includes('sessions.write') ? <Button size="sm" onClick={keep}>{t('Manter ligada até…')}</Button> : null}{machine.can.includes('machines.manage') ? <LinkButton size="sm" variant="ghost" href={'#' + machinePath(machine.id, 'ajustes')}>{t('Ver a regra')}</LinkButton> : null}</div>
    </div>
  )
}
/** Os pedidos feitos no painel e no terminal vêm na mesma lista do que roda; can diz quais esta pessoa pode cancelar. */
export function rowsOf({ busy, holds = [] }: Pick<PowerReport, 'busy' | 'holds'>, manages: boolean): { text: string; until?: number; id?: string }[] {
  return busy.filter(item => item.holds !== false).map(item => {
    const own = holds.find(({ id }) => id === item.id), free = item.kind === 'hold' && item.id && (own ? own.can : manages)
    return { text: said(item.what), until: item.until, id: free ? item.id : undefined }
  })
}
