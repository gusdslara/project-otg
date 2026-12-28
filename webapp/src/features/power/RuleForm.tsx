import { ChevronRight, Plus, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Field, Input, Select, Tabs, Toggle } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { PowerRule } from '../../../../shared/power'
import { minutesText } from './data'
import { cardChoices, dayNames, EVERY_DAY, startingRule, stepsOf } from './rule'

const WEEK = [1, 2, 3, 4, 5]
/** Cabe também a hora com AM e PM, que o navegador escreve no idioma dele. */
const HOUR_BOX = 'w-33 min-w-0 px-2.5'
/** Os sete dias, cada um um botão que liga e desliga. */
function Days({ value, onChange, label }: { value: number[]; onChange(days: number[]): void; label: string }) {
  const short = dayNames(), long = dayNames('long')
  return <div role="group" aria-label={label} className="grid w-full grid-cols-4 gap-1 sm:flex sm:w-auto">{EVERY_DAY.map(day => { const on = value.includes(day); return <button key={day} type="button" aria-pressed={on} aria-label={long[day]} onClick={() => onChange(on ? value.filter(item => item !== day) : [...value, day].sort())} className={cn('min-h-8 min-w-11 rounded-lg border px-1.5 text-[0.8rem] pointer-coarse:min-h-11', on ? 'border-accent bg-accent-soft font-medium' : 'border-control text-muted hover:text-ink')}>{short[day]}</button> })}</div>
}
const Line = ({ children, onRemove, label }: { children: ReactNode; onRemove?(): void; label: string }) => <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-surface px-3 py-2.5">{children}{onRemove ? <IconButton icon={X} label={label} className="ml-auto" onClick={onRemove} /> : null}</li>
const swap = <T,>(list: T[], index: number, change: Partial<T>) => list.map((item, at) => at === index ? { ...item, ...change } : item)

/** Quando ela para, quando volta e o que fazer com um card que chega com ela parada. */
export function RuleForm({ rule, production, busy, note, onSave, onCancel }: { rule: PowerRule | null; production: boolean; busy: boolean; note?: ReactNode; onSave(rule: PowerRule): void; onCancel(): void }) {
  const t = useT(), [form, setForm] = useState(() => startingRule(rule, production)), put = (change: Partial<PowerRule>) => setForm(old => ({ ...old, ...change }))
  const { hours = [], startAt = [] } = form, [zones] = useState(() => [...new Set([form.zone, ...(Intl.supportedValuesOf?.('timeZone') ?? []), 'UTC'])])
  const sure = [...hours, ...startAt].every(({ days }) => days.length) && hours.every(({ from, to }) => from && to && from !== to) && startAt.every(({ at }) => at)
  const minutes = (name: 'afterMin' | 'warnMin' | 'graceMin', label: string, hint?: string) => <Field label={label} hint={hint}><Select value={form[name]} onChange={event => put({ [name]: Number(event.target.value) })}>{stepsOf(name, production, form[name]).map(value => <option key={value} value={value}>{minutesText(value)}</option>)}</Select></Field>
  return (
    <form className="grid gap-5 rounded-xl border bg-side p-4" aria-label={t('Regra de parada')} onSubmit={event => { event.preventDefault(); if (sure && !busy) onSave(form) }}>
      <div className="grid gap-3 sm:grid-cols-3">
        {minutes('afterMin', t('Parar depois de'), t('Sem conversa, card, tarefa ou pessoa.'))}
        {minutes('warnMin', t('Avisar antes'), t('Dá tempo de adiar.'))}
        {minutes('graceMin', t('Ao ligar, esperar'), t('Antes de contar de novo.'))}
      </div>
      <div className="grid gap-2"><h3 className="text-sm">{t('Quando ela pode parar')}</h3>
        {production ? <p className="text-[0.8rem] text-muted">{t('Em produção o horário é obrigatório.')}</p> : <Tabs<'any' | 'hours'> label={t('Quando ela pode parar')} className="sm:w-80" value={hours.length ? 'hours' : 'any'} onChange={id => put({ hours: id === 'any' ? undefined : [{ days: EVERY_DAY, from: '20:00', to: '08:00' }] })} items={[{ id: 'any', label: t('A qualquer hora') }, { id: 'hours', label: t('Só em um horário') }]} />}
        {hours.length ? <ul className="grid gap-2">{hours.map((item, index) => <Line key={index} label={t('Tirar este horário')} onRemove={hours.length > 1 ? () => put({ hours: hours.filter((_, at) => at !== index) }) : undefined}>
          <Days label={t('Dias em que pode parar')} value={item.days} onChange={days => put({ hours: swap(hours, index, { days }) })} />
          <span className="flex min-w-0 items-center gap-2 text-sm text-muted"><Input type="time" required className={HOUR_BOX} aria-label={t('Das')} value={item.from} onChange={event => put({ hours: swap(hours, index, { from: event.target.value }) })} />{t('às')}<Input type="time" required className={HOUR_BOX} aria-label={t('Até')} value={item.to} onChange={event => put({ hours: swap(hours, index, { to: event.target.value }) })} /></span></Line>)}</ul> : null}
        {hours.length && hours.length < 14 ? <Button size="sm" variant="ghost" icon={Plus} className="justify-self-start" onClick={() => put({ hours: [...hours, { days: WEEK, from: '20:00', to: '08:00' }] })}>{t('Outro horário')}</Button> : null}</div>
      <div className="grid gap-2"><h3 className="text-sm">{t('Ligar na hora marcada')}</h3>
        {startAt.length ? <ul className="grid gap-2">{startAt.map((item, index) => <Line key={index} label={t('Tirar esta hora')} onRemove={() => put({ startAt: startAt.filter((_, at) => at !== index) })}>
          <Days label={t('Dias em que ela liga')} value={item.days} onChange={days => put({ startAt: swap(startAt, index, { days }) })} /><Input type="time" required className={HOUR_BOX} aria-label={t('Hora de ligar')} value={item.at} onChange={event => put({ startAt: swap(startAt, index, { at: event.target.value }) })} /></Line>)}</ul> : <p className="text-[0.8rem] text-muted">{t('Nenhuma: ela liga quando alguém pedir.')}</p>}
        {startAt.length < 14 ? <Button size="sm" variant="ghost" icon={Plus} className="justify-self-start" onClick={() => put({ startAt: [...startAt, { days: WEEK, at: '08:00' }] })}>{t('Marcar uma hora')}</Button> : null}</div>
      {hours.length || startAt.length ? <Field label={t('Fuso dos horários')} className="sm:max-w-80"><Select value={form.zone} onChange={event => put({ zone: event.target.value })}>{zones.map(zone => <option key={zone} value={zone}>{zone}</option>)}</Select></Field> : null}
      <details className="group text-sm"><summary className="hit flex w-fit list-none items-center gap-1.5 font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden"><ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />{t('Cards e limites')}</summary>
        <div className="mt-3 grid gap-3">
          <Field label={t('Card que chega com ela parada')}><Select value={form.cards} onChange={event => put({ cards: event.target.value as PowerRule['cards'] })}>{cardChoices.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}</Select></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Card esperando uma pessoa a segura por')}><Select value={form.personHours} onChange={event => put({ personHours: Number(event.target.value) })}>{[...new Set([1, 2, 4, 8, 12, form.personHours])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{value + ' h'}</option>)}</Select></Field>
            <Field label={t('Ligar sozinha, no máximo')} hint={t('Uma pessoa sempre pode ligar.')}><Select value={form.startsPerDay} onChange={event => put({ startsPerDay: Number(event.target.value) })}>{Array.from({ length: 24 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{t('{{count}} vezes por dia', { count: value })}</option>)}</Select></Field></div>
          <Toggle label={t('Parar enquanto um card espera o limite da IA')} hint={t('Ela liga sozinha quando o limite voltar.')} checked={form.backForLimit} onChange={backForLimit => put({ backForLimit })} />
        </div></details>
      {note}
      <div className="flex flex-wrap justify-end gap-2"><Button onClick={onCancel}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy} disabled={busy || !sure}>{rule?.mode === 'idle' ? t('Salvar a regra') : t('Aceitar a regra e observar')}</Button></div>
    </form>
  )
}
