import { CircleAlert, CircleDollarSign, Cloud, LoaderCircle, Power, PowerOff, Timer, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Elapsed } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { usePowerDialog } from '@/features/ops/PowerPreview'
import { attempt } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { said } from '@/lib/api'
import { msg, tr, useT, type Translate } from '@/lib/i18n'
import type { ToneName } from '@/lib/situations'
import { ago, clock, isToday, useNow, when } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import type { PowerAction, PowerView } from '../../../../shared/power'
import { PROVIDER, startMachine, useCloudSend, useWatch } from './data'
import { isBilled, isResting, momentOf, type Moment } from './moment'

type Flow = NonNullable<PowerView['flow']>
const names: Record<PowerAction, { now: string; late: string; not: string; machine: string; steps: Flow['step'][] }> = {
  start: { now: msg('Ligando'), late: msg('Sem confirmação de que ligou'), not: msg('Não ligou'), machine: msg('A máquina está ligando.'), steps: ['asked', 'machine', 'otg'] },
  stop: { now: msg('Parando'), late: msg('Sem confirmação de que parou'), not: msg('Não parou'), machine: msg('A máquina está desligando.'), steps: ['preparing', 'asked', 'machine'] },
  restart: { now: msg('Reiniciando'), late: msg('Sem confirmação de que reiniciou'), not: msg('Não reiniciou'), machine: msg('A máquina está reiniciando.'), steps: ['preparing', 'asked', 'machine', 'otg'] },
}
const stepText = ({ action, step }: Flow) => step === 'preparing' ? action === 'start' ? msg('Falando com o provedor.') : msg('Nada foi desligado ainda.') : step === 'asked' ? msg('Pedido feito ao provedor.') : step === 'machine' ? names[action].machine : msg('A máquina ligou. Esperando o OTG dela responder.')
const looks: Record<Moment, { icon: LucideIcon; tone: ToneName }> = {
  moving: { icon: LoaderCircle, tone: 'busy' }, between: { icon: LoaderCircle, tone: 'busy' }, late: { icon: TriangleAlert, tone: 'warn' }, refused: { icon: CircleAlert, tone: 'danger' },
  resting: { icon: PowerOff, tone: 'muted' }, gone: { icon: Cloud, tone: 'warn' }, warning: { icon: Timer, tone: 'warn' },
}
/** Quem parou e desde quando. "Parada para economizar" não é "Sem conexão": está tudo certo com ela. */
function restText(t: Translate, { state, stoppedBy }: PowerView, now: number): string {
  if (state === 'suspended') return t('Suspensa')
  if (state === 'stopped-billed') return t('Desligada, mas cobrando')
  if (stoppedBy?.kind === 'idle') return t('Parada para economizar desde {{time}}', { time: isToday(stoppedBy.at) ? clock(stoppedBy.at) : when(stoppedBy.at) })
  if (stoppedBy?.kind === 'person' && stoppedBy.name) return t('Parada por {{name}} {{when}}', { name: stoppedBy.name, when: ago(stoppedBy.at, now) })
  return stoppedBy?.kind === 'outside' ? t('Parada fora do OTG') : t('Máquina parada')
}
const billed: Partial<Record<PowerView['billing'], string>> = { continues: msg('O provedor continua cobrando por ela.'), partly: msg('Discos e IP fixo continuam sendo cobrados.') }
const billedText = ({ provider, billing, state }: PowerView) => state === 'stopped-billed' ? msg('O sistema dela foi desligado por dentro, e o provedor cobra a máquina inteira até ela ser liberada.') : provider === 'magalu' && billing === 'partly' ? msg('Volumes extras continuam sendo cobrados.') : billed[billing] ?? ''

/** O estado da máquina no provedor e as etapas de ligar, parar e reiniciar, no lugar das medidas do bloco. Com a máquina ligada e em paz, nada. */
export function PowerLine({ machine, quiet }: { machine: MachineView; /** Outro botão da mesma tela já liga a máquina, como o do campo de mensagem. */ quiet?: boolean }) {
  const t = useT(), now = useNow(30), send = useCloudSend(), ask = usePowerDialog(), moment = momentOf(machine), { power } = machine
  const [busy, setBusy] = useState(false)
  useWatch(moment === 'moving' || moment === 'between' || moment === 'late')
  if (!moment || !power) return null
  const { flow, can: { start, stop, log } } = power, free = moment === 'resting' && isBilled(power), { icon: Icon, tone } = free ? { icon: CircleDollarSign, tone: 'warn' as const } : looks[moment], words = flow && names[flow.action], resting = isResting(power)
  const title = moment === 'moving' ? flow!.step === 'preparing' && flow!.action !== 'start' ? flow!.action === 'stop' ? t('Preparando a parada') : t('Preparando o reinício') : t(words!.now) : moment === 'late' ? t(words!.late) : moment === 'refused' ? t(words!.not) : moment === 'resting' ? restText(t, power, now)
    : moment === 'gone' ? t('Ela não existe mais no provedor') : moment === 'warning' ? power.idle!.until ? t('Vai parar às {{time}} por falta de uso', { time: clock(power.idle!.until) }) : t('Vai parar por falta de uso')
    : power.state === 'starting' ? t('Ligando') : power.state === 'stopping' ? t('Desligando') : t('Em manutenção no provedor')
  const details = [
    moment === 'moving' ? flow!.why ? said(flow!.why) : t(stepText(flow!)) : flow?.why ? said(flow.why) : moment === 'late' ? t('O OTG continua conferindo e avisa quando souber.') : '',
    moment === 'warning' && power.idle!.why ? said(power.idle!.why) : '',
    moment === 'between' ? t('Isto não foi pedido pelo OTG.') : '',
    moment === 'resting' && power.stoppedBy?.kind === 'outside' ? t('Vista assim {{when}}.', { when: ago(power.stoppedBy.at, now) }) : '',
    resting && moment !== 'moving' ? t(billedText(power)) : '',
  ].filter(Boolean)
  // Parada, ela liga. Antes de o provedor receber a parada, "ligar" é desistir dela; depois, fica guardado para quando ela terminar de parar.
  const undo = moment === 'moving' && flow!.action !== 'start' && flow!.step === 'preparing', after = moment === 'moving' && flow!.action === 'stop' && !undo
  const offers = start.reason !== null && ((resting && moment !== 'moving') || moment === 'late' || undo || after || (moment === 'refused' && machine.state !== 'online'))
  const go = () => attempt(async () => { setBusy(true); try { await startMachine(send, machine) } finally { setBusy(false) } })
  const at = moment === 'moving' ? Math.max(0, words!.steps.indexOf(flow!.step)) : -1
  return (
    <div data-power={moment} data-tone={tone} className="grid gap-2.5 rounded-xl border bg-surface px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <div className="flex min-w-0 flex-1 basis-56 items-start gap-2.5"><Icon className={cn('mt-0.5 size-4 shrink-0 text-tone', Icon === LoaderCircle && 'motion-safe:animate-spin')} aria-hidden />
          <div role="status" className="grid min-w-0 gap-0.5"><p className="font-medium [overflow-wrap:anywhere]">{title}</p>{details.map(detail => <p key={detail} className="text-[0.82rem] text-muted">{detail}</p>)}
            {offers && !start.ready && start.reason ? <p className="text-[0.82rem]">{tr(start.reason)}</p> : null}{free && stop.reason && stop.reason !== start.reason ? <p className="text-[0.82rem]">{tr(stop.reason)}</p> : null}</div></div>
        {moment === 'moving' ? <Elapsed since={flow!.since} className="max-sm:hidden" /> : null}
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {(moment === 'late' || moment === 'refused') && log.ready ? <Button size="sm" onClick={() => openSheet('logs', machine.id + '/' + PROVIDER)}>{t('Ver log do provedor')}</Button> : null}
          {moment === 'gone' && machine.can.includes('machines.manage') ? <Button size="sm" onClick={() => openSheet('nuvem', machine.id)}>{t('Escolher outra')}</Button> : null}
          {offers && !start.ready && /chave/.test(start.reason ?? '') && machine.can.includes('machines.manage') ? <Button size="sm" onClick={() => openSheet('nuvem', machine.id + '/conta')}>{t('Trocar a chave')}</Button> : null}
          {free && stop.ready ? <Button size="sm" variant="primary" icon={CircleDollarSign} onClick={() => void ask(machine, 'stop')}>{t('Liberar a máquina')}</Button> : null}
          {offers && start.ready ? <Button size="sm" variant={quiet || undo || after || (free && stop.ready) ? 'outline' : 'primary'} icon={undo || after ? undefined : Power} busy={busy} disabled={busy} onClick={() => void go()}>{undo ? flow!.action === 'stop' ? t('Cancelar a parada') : t('Cancelar o reinício') : after ? t('Ligar quando terminar') : t('Ligar a máquina')}</Button> : null}
        </div>
      </div>
      {at >= 0 ? <div className="grid gap-1"><div aria-hidden className="flex gap-1">{words!.steps.map((step, index) => <span key={step} className={cn('h-1 flex-1 rounded-full', index < at ? 'bg-tone' : index === at ? 'bg-tone motion-safe:animate-pulse' : 'bg-surface-2')} />)}</div>
        <p className="flex justify-between gap-3 text-xs text-muted"><span>{t('Etapa {{at}} de {{total}}', { at: at + 1, total: words!.steps.length })}</span><Elapsed since={flow!.since} className="sm:hidden" /></p></div> : null}
    </div>
  )
}
