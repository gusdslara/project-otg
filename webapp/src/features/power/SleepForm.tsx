import { useId, useState } from 'react'
import { Field, Input, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { PowerSleep } from '../../../../shared/power'
import { Days, HOUR_BOX } from './Days'
import { endings, zonesFrom } from './rule'

/** O horário de ficar desligada, com a chave ligada. As horas valem ao salvar; o que fazer com o que está rodando vale ao tocar, como uma chave. */
export function SleepForm({ sleep, zone, busy, onSave }: { sleep: PowerSleep; zone: string; busy: boolean; onSave(sleep: PowerSleep, zone: string): void }) {
  const t = useT(), name = useId(), [form, setForm] = useState({ ...sleep, zone }), put = (change: Partial<typeof form>) => setForm(old => ({ ...old, ...change })), [zones] = useState(() => zonesFrom(zone))
  const { days, from, to } = form, dirty = days.join() !== sleep.days.join() || from !== sleep.from || to !== sleep.to || form.zone !== zone, sure = days.length > 0 && Boolean(from && to) && from !== to
  return (
    <form data-sleep className="grid gap-4 rounded-xl border bg-side p-4" aria-label={t('Horário de ficar desligada')} onSubmit={event => { event.preventDefault(); if (dirty && sure && !busy) onSave({ ...sleep, days, from, to }, form.zone) }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Days label={t('Dias em que ela fica desligada')} value={days} onChange={days => put({ days })} />
        <span className="flex min-w-0 items-center gap-2 text-sm text-muted"><Input type="time" required className={HOUR_BOX} aria-label={t('Das')} value={from} onChange={event => put({ from: event.target.value })} />{t('às')}<Input type="time" required className={HOUR_BOX} aria-label={t('Até')} value={to} onChange={event => put({ to: event.target.value })} /></span>
      </div>
      <Field label={t('Fuso dos horários')} className="sm:max-w-80"><Select value={form.zone} onChange={event => put({ zone: event.target.value })}>{zones.map(zone => <option key={zone} value={zone}>{zone}</option>)}</Select></Field>
      {dirty ? <Button type="submit" variant="primary" className="justify-self-start" busy={busy} disabled={busy || !sure}>{t('Salvar o horário')}</Button> : null}
      <fieldset className="grid gap-2" disabled={busy}><legend className="mb-2 text-sm font-medium">{t('Se algo estiver rodando quando der o horário')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">{endings.map(({ id, label, hint }) => <label key={id} className={cn('flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm', sleep.busy === id ? 'border-accent bg-accent-soft' : 'border-control bg-surface')}>
          <input type="radio" name={name} className="mt-0.5 size-4 shrink-0 accent-accent" checked={sleep.busy === id} onChange={() => onSave({ ...sleep, busy: id }, zone)} />
          <span className="grid min-w-0 gap-0.5"><span className="font-medium">{t(label)}</span><span className="text-[0.8rem] text-muted">{t(hint)}</span></span></label>)}</div></fieldset>
    </form>
  )
}
