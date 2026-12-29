import { CalendarClock, Hand, ShieldCheck, TriangleAlert, Wrench } from 'lucide-react'
import { Link } from 'react-router'
import { isResting } from '@/features/cloud/moment'
import { runOp } from '@/features/ops/run'
import { said } from '@/lib/api'
import { OPERATIONS, type AlertCare, type MachineAlert, type Remedy } from '@/lib/contract'
import { msg, useT } from '@/lib/i18n'
import { ago, useNow } from '@/lib/time'
import type { MachineView } from '@/live/machines'
import { dismissAlert, remedyLabel, remedyPath } from './alerts'

const look = 'hit text-left text-[0.82rem] font-semibold text-tone-ink hover:underline'
/** O que resolve um aviso: a operação que ele já traz pronta, com prévia, ou a tela onde se faz. */
export function RemedyAction({ machine, fix }: { machine: MachineView; fix?: Remedy }) {
  const t = useT()
  const path = remedyPath(machine.id, fix)
  // Quem não pode fazer a operação, ou a máquina fora do ar: só o aviso, sem um botão que terminaria numa recusa.
  if (!fix || !path || ('op' in fix && (machine.state !== 'online' || !machine.can.includes(OPERATIONS[fix.op].can)))) return null
  const label = t(remedyLabel(fix))
  if ('op' in fix && fix.params) return <button type="button" className={look} onClick={() => void runOp(machine, fix.op, fix.params)}>{label}</button>
  return <Link to={path} className={look}>{label}</Link>
}
export function AlertIcon({ level }: { level: MachineAlert['level'] }) {
  const t = useT()
  return <TriangleAlert className="mt-0.5 size-4 shrink-0 text-tone" role="img" aria-label={level === 'danger' ? t('Crítico') : t('Atenção')} />
}
const CARE: Record<AlertCare['state'], { icon: typeof Wrench; text: string }> = {
  waiting: { icon: Wrench, text: msg('O OTG confere se passa sozinho antes de corrigir.') }, working: { icon: Wrench, text: msg('O OTG está corrigindo.') }, later: { icon: CalendarClock, text: msg('O OTG corrige mais tarde.') },
  watch: { icon: ShieldCheck, text: msg('O OTG está cuidando.') }, person: { icon: Hand, text: msg('Precisa de você.') },
}
/** O que a correção automática faz com o aviso, e por quê. Com a máquina fora ela não está fazendo nada. */
export function AlertCareLine({ machine, care, brief }: { machine: MachineView; care?: AlertCare; brief?: boolean }) {
  const t = useT()
  if (!care || machine.state !== 'online') return null
  const { icon: Icon, text } = CARE[care.state], why = care.why ? said(care.why) : ''
  return <p data-care={care.state} className="flex min-w-0 basis-full items-start gap-1.5 text-[0.82rem] text-muted"><Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
    <span className={brief ? 'line-clamp-2 min-w-0' : 'min-w-0'}>{care.state === 'person' ? t(text) + (why ? ' ' + why : '') : why || t(text)}</span></p>
}
/** Com a máquina fora, os avisos são os de quando ela foi vista: o que houve depois ninguém sabe. */
export function AlertsAge({ machine }: { machine: MachineView }) {
  const t = useT()
  const now = useNow(30)
  if (machine.state === 'online') return null
  return <p role="status" className="text-sm text-muted">{isResting(machine.power) ? t('Avisos de antes de ela parar.') : machine.seenAt ? t('Sem conexão. Avisos de quando ela foi vista pela última vez, {{when}}.', { when: ago(machine.seenAt, now) }) : t('Sem conexão. Avisos de antes de ela sair do ar.')}</p>
}
/** Um aviso inteiro: o que é, o botão que resolve e "Está certo assim". */
export function AlertItem({ machine, alert }: { machine: MachineView; alert: MachineAlert }) {
  const t = useT()
  return (
    <li data-tone={alert.level} className="flex min-w-0 items-start gap-2.5 rounded-lg bg-tone-soft px-3 py-2 text-sm pointer-coarse:py-3"><AlertIcon level={alert.level} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1"><p className="min-w-0 flex-1 basis-48">{said(alert.what)}</p><RemedyAction machine={machine} fix={alert.fix} />
        {machine.state === 'online' && machine.can.includes('machines.manage') ? <button type="button" className="hit text-[0.82rem] text-muted hover:text-ink hover:underline" onClick={() => dismissAlert(machine.id, alert)}>{t('Está certo assim')}</button> : null}<AlertCareLine machine={machine} care={alert.care} /></div>
    </li>
  )
}
