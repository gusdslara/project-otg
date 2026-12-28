import { CircleAlert, CircleCheck, CircleHelp, Clock3, LoaderCircle, Power, X, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button, IconButton, LinkButton } from '@/components/ui/button'
import { useCloudSend } from '@/features/cloud/data'
import { isResting } from '@/features/cloud/moment'
import { newSession } from '@/features/sessions/NewSession'
import { attempt, copy, toast } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { said } from '@/lib/api'
import { msg, tr, useT, type Translate } from '@/lib/i18n'
import type { ToneName } from '@/lib/situations'
import { drafts } from '@/lib/store'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import type { WakeJob } from '../../../../shared/power'
import { hourOf, isOpen, useAstray } from './data'
import { cancelWake, dismiss, isLost, textOf, turnOn, useWaiting, waysOf } from './wake'

const looks: Record<WakeJob['state'], { icon: LucideIcon; tone: ToneName; title: string }> = {
  waiting: { icon: Clock3, tone: 'muted', title: msg('Guardado para quando ela voltar') }, starting: { icon: LoaderCircle, tone: 'busy', title: msg('Ligando a máquina para começar') }, delivering: { icon: LoaderCircle, tone: 'busy', title: msg('Entregando o pedido') },
  done: { icon: CircleCheck, tone: 'ok', title: msg('O pedido chegou') }, maybe: { icon: CircleHelp, tone: 'warn', title: msg('Talvez tenha chegado') },
  failed: { icon: CircleAlert, tone: 'danger', title: msg('O pedido não chegou') }, expired: { icon: CircleAlert, tone: 'warn', title: msg('O pedido venceu') }, cancelled: { icon: X, tone: 'muted', title: msg('Pedido cancelado') },
}
/** O que o servidor escreve sobre o pedido de cada pessoa. */
const SAVED = msg('Pedido guardado de {{name}}')
const STEPS = [msg('Ligar a máquina'), msg('Entregar o pedido'), msg('Começar')]
const titleOf = (t: Translate, { kind, state }: WakeJob) => kind !== 'start' ? t(looks[state].title) : state === 'waiting' ? t('Quem administra foi avisado') : state === 'done' ? t('A máquina ligou') : t(looks[state].title)

/** Um pedido guardado: em que etapa está, o motivo quando não deu e o caminho de volta do texto. onText: põe o texto no campo desta tela. under: a linha do provedor, logo acima, já conta as etapas de ligar. */
export function JobCard({ machine, job, onText, under }: { machine: MachineView; job: WakeJob; onText?(text: string): void; under?: boolean }) {
  const t = useT(), send = useCloudSend(), [busy, setBusy] = useState(false), { icon: Icon, tone } = looks[job.state], text = textOf(job), at = job.state === 'starting' && !under ? 0 : job.state === 'delivering' ? 1 : -1
  const cancel = () => attempt(async () => { setBusy(true); try { await cancelWake(send, machine.id, job.id) } finally { setBusy(false) } })
  const back = () => {
    dismiss(job.id)
    if (onText) return onText(text)
    const { project, kind, agent, session } = job.call!.body as { project?: string; kind?: string; agent?: string; session?: string }
    if (session) { const key = 'otg-draft/' + machine.id + '/' + session, typed = drafts.get(key).trim(); drafts.set(key, typed ? text + '\n' + typed : text); location.hash = '#' + chatPath(machine.id, session); return }
    newSession({ pc: machine.id, project, general: kind === 'general', agent, text })
  }
  const detail = job.why ? said(job.why) : job.state === 'waiting' ? job.kind === 'start' ? '' : t('Vai sozinho quando ela voltar, até {{time}}. Depois disso o texto volta para você.', { time: hourOf(job.expiresAt) }) : job.state === 'starting' ? t('Pode sair desta tela: o pedido continua.') : ''
  return (
    <div data-job={job.state} data-tone={tone} className="grid gap-2.5 rounded-xl border bg-surface px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><div className="flex min-w-0 flex-1 basis-52 items-start gap-2.5"><Icon className={cn('mt-0.5 size-4 shrink-0 text-tone', Icon === LoaderCircle && 'motion-safe:animate-spin')} aria-hidden />
        <div role="status" className="grid min-w-0 gap-0.5"><p className="font-medium">{titleOf(t, job)}</p>{job.title ? <p className="line-clamp-2 text-[0.82rem] [overflow-wrap:anywhere]">“{job.title}”</p> : null}{detail ? <p className="text-[0.82rem] text-muted">{detail}</p> : null}</div></div>
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {job.state === 'waiting' || job.state === 'starting' ? <Button size="sm" busy={busy} disabled={busy} onClick={() => void cancel()}>{t('Cancelar o pedido')}</Button> : null}
          {job.state === 'done' && job.session ? <LinkButton size="sm" variant="primary" href={'#' + chatPath(machine.id, job.session)} onClick={() => dismiss(job.id)}>{t('Abrir a conversa')}</LinkButton> : null}
          {text && (isLost(job) || job.state === 'maybe') ? <Button size="sm" variant={isLost(job) ? 'primary' : 'outline'} onClick={back}>{t('Voltar o texto para o campo')}</Button> : null}
          {isOpen(job) ? null : <IconButton icon={X} label={t('Dispensar')} onClick={() => dismiss(job.id)} />}
        </div></div>
      {at >= 0 ? <div className="grid gap-1"><div aria-hidden className="flex gap-1">{STEPS.map((step, index) => <span key={step} className={cn('h-1 flex-1 rounded-full', index < at ? 'bg-tone' : index === at ? 'bg-tone motion-safe:animate-pulse' : 'bg-surface-2')} />)}</div><p className="text-xs text-muted">{t('Etapa {{at}} de {{total}}', { at: at + 1, total: STEPS.length })}: {t(STEPS[at]!)}</p></div> : null}
    </div>
  )
}

/** Abaixo da linha do provedor, no bloco e na página da máquina: o que espera por ela, os pedidos desta pessoa e como mandar outro. */
export function WakePanel({ machine }: { machine: MachineView }) {
  const t = useT(), send = useCloudSend(), jobs = useWaiting(machine), ways = waysOf(machine), resting = machine.state !== 'online' && isResting(machine.power), mine = jobs.find(isOpen)?.by.name, [busy, setBusy] = useState(false)
  // O pedido desta pessoa já está logo acima, com o que ela pode fazer com ele.
  const held = (resting ? machine.power?.holding ?? [] : []).filter(({ text, params }) => !(mine && text === SAVED && params?.name === mine))
  if (!jobs.length && !ways.length && !held.length) return null
  const asked = jobs.some(job => job.kind === 'start' && isOpen(job)), way = ways[0]
  const ask = () => attempt(async () => { setBusy(true); try { await turnOn(send, machine, 'ask') } finally { setBusy(false) } })
  return (
    <div className="grid gap-2 empty:hidden">
      {jobs.map(job => <JobCard key={job.id} machine={machine} job={job} under />)}
      {held.length ? <section aria-label={t('Esperando ela ligar')} className="grid gap-1 text-[0.82rem]"><h3 className="text-[0.82rem] text-muted">{t('Esperando ela ligar')}</h3><ul className="grid list-disc gap-0.5 pl-5">{held.map((what, index) => <li key={index} className="[overflow-wrap:anywhere]">{said(what)}</li>)}</ul></section> : null}
      {way ? <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => newSession({ pc: machine.id })}>{way === 'start' ? t('Ligar e começar…') : t('Deixar um pedido…')}</Button>
        {way === 'ask' && !asked ? <Button size="sm" variant="ghost" icon={Power} busy={busy} disabled={busy} onClick={() => void ask()}>{t('Pedir para ligar')}</Button> : null}</div> : null}
    </div>
  )
}

/** Pedidos para máquinas que saíram do acesso desta pessoa: não há mais conversa nem campo onde devolver o texto, então ele se copia daqui. */
export function Astray() {
  const t = useT(), send = useCloudSend(), { data } = useAstray(), items = data?.items ?? []
  if (!items.length) return null
  return (
    <section aria-label={t('Pedidos que não chegaram')} className="grid gap-2">
      {items.map(job => { const text = textOf(job), maybe = job.state === 'maybe'; return (
        <div key={job.id} data-astray={job.state} data-tone={maybe ? 'warn' : 'danger'} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-surface px-3 py-2.5 text-sm">
          <CircleAlert className="size-4 shrink-0 self-start text-tone" aria-hidden />
          <div className="grid min-w-0 flex-1 basis-52 gap-0.5"><p className="font-medium">{maybe ? t('Confira se um pedido seu foi entregue') : t('Um pedido seu não foi entregue')}</p>{job.title ? <p className="line-clamp-2 text-[0.82rem] [overflow-wrap:anywhere]">“{job.title}”</p> : null}{job.why ? <p className="text-[0.82rem] text-muted">{said(job.why)}</p> : null}</div>
          <div className="flex flex-wrap items-center gap-2">{text ? <Button size="sm" onClick={() => void copy(text)}>{t('Copiar o texto')}</Button> : null}<IconButton icon={X} label={t('Apagar este pedido')} onClick={() => void attempt(() => send('wake/' + encodeURIComponent(job.id), undefined, 'DELETE'))} /></div>
        </div>
      ) })}
    </section>
  )
}

/** O que não chegou volta sozinho para o campo aberto, com o motivo. */
export function useGiveBack(jobs: WakeJob[], put: (text: string) => void) {
  const lost = jobs.find(job => isLost(job) && textOf(job))
  useEffect(() => {
    if (!lost) return
    dismiss(lost.id); put(textOf(lost))
    if (lost.state !== 'cancelled') toast(tr('O pedido não chegou e voltou para o campo.') + (lost.why ? ' ' + said(lost.why) : ''), 'warn')
  }, [lost, put])
}
