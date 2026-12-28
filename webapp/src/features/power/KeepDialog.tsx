import { useId, useState } from 'react'
import { Field, Hint, Input } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import type { CloudSend } from '@/features/cloud/data'
import { toast } from '@/features/shell/feedback'
import { errorText } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { useNow } from '@/lib/time'
import type { MachineView } from '@/live/machines'
import { DAY, HOUR, hourOf, sendHold } from './data'

/** A próxima vez que o relógio marca esta hora: hoje, ou amanhã se já passou. */
export function nextAt(time: string, now = Date.now()): number | undefined {
  const [hour, minute] = time.split(':').map(Number)
  if (!/^\d\d:\d\d$/.test(time)) return
  const at = new Date(now)
  at.setHours(hour!, minute!, 0, 0)
  if (at.getTime() <= now) at.setDate(at.getDate() + 1)
  return at.getTime()
}
const CLOCK = 'hora', NEVER = 'sem-prazo'

/** Segura a máquina ligada. Quem trabalha nela segura por até 24 h; quem a administra, por até 7 dias ou sem prazo. */
export function KeepDialog({ machine, send, finish, cancel }: { machine: MachineView; send: CloudSend; finish(): void; cancel(): void }) {
  const t = useT(), name = useId(), [chosen, setChosen] = useState(String(3 * HOUR)), [time, setTime] = useState(''), [note, setNote] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const options = [
    ...[1, 3, 8, 24].map(count => ({ id: String(count * HOUR), label: count + ' h' })), { id: CLOCK, label: t('Até uma hora') },
    ...(machine.can.includes('machines.manage') ? [{ id: String(3 * DAY), label: t('{{count}} dias', { count: 3 }) }, { id: String(7 * DAY), label: t('{{count}} dias', { count: 7 }) }, { id: NEVER, label: t('Sem prazo') }] : []),
  ]
  const untilOf = (now: number) => chosen === NEVER ? null : chosen === CLOCK ? nextAt(time, now) : now + Number(chosen), at = untilOf(useNow(30))
  const save = async () => {
    const until = untilOf(Date.now())
    if (busy || until === undefined) return
    setBusy(true); setError('')
    try { await sendHold(send, machine.id, { action: 'hold', until, ...(note.trim() ? { note: note.trim() } : {}) }); toast(until === null ? tr('{{machine}} fica ligada até alguém cancelar.', { machine: machine.name }) : tr('{{machine}} fica ligada até {{time}}.', { machine: machine.name, time: hourOf(until) })); finish() }
    catch (failure) { setError(errorText(failure)); setBusy(false) }
  }
  return (
    <Dialog title={t('Manter {{machine}} ligada', { machine: machine.name })} onClose={cancel} footer={<><Button onClick={cancel}>{t('Cancelar')}</Button><Button variant="primary" busy={busy} disabled={busy || at === undefined} onClick={() => void save()}>{t('Manter ligada')}</Button></>}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void save() }}>
        <fieldset className="grid gap-2"><legend className="pb-1.5 text-sm font-medium text-muted">{t('Por quanto tempo')}</legend>
          <div className="flex flex-wrap gap-2">{options.map(option => <label key={option.id} className="inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-control px-3 text-sm pointer-coarse:min-h-11 has-checked:border-accent has-checked:bg-accent-soft has-checked:font-medium has-focus-visible:outline-2 has-focus-visible:outline-accent"><input type="radio" name={name} className="sr-only" checked={chosen === option.id} onChange={() => setChosen(option.id)} />{option.label}</label>)}</div></fieldset>
        {chosen === CLOCK ? <Field label={t('Hora')} hint={at ? t('Até {{time}}', { time: hourOf(at) }) : undefined}><Input type="time" className="w-36" value={time} onChange={event => setTime(event.target.value)} /></Field> : null}
        <Field label={t('Motivo (opcional)')}><Input value={note} maxLength={200} onChange={event => setNote(event.target.value)} placeholder={t('Ex.: importação dos dados')} /></Field>
        <Hint>{chosen === NEVER ? t('Ela só volta a parar sozinha quando alguém cancelar este pedido.') : t('Uma pessoa com permissão ainda pode pará-la à mão.')}</Hint>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      </form>
    </Dialog>
  )
}
