import { useState } from 'react'
import { CURRENCIES, type Currency } from '../../../../shared/finance'
import { Field, Input, Select } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { useMachines } from '@/live/machines'
import { useBook } from './api'
import { centsOf, typed, unitsOf } from './money'

/** Um valor digitado do jeito do idioma. undefined: o que está escrito não é um valor; null: está vazio. */
export function MoneyField({ label, hint, value, onChange, className, places = 2, autoFocus }: { label: string; hint?: string; value: number | null | undefined; onChange(value: number | null | undefined): void; className?: string; /** 2: centavos; 4: tarifa; 6: cotação. */ places?: number; autoFocus?: boolean }) {
  const t = useT()
  const [text, setText] = useState(() => typeof value === 'number' ? typed(value, places) : '')
  const wrong = value === undefined && text.trim() !== ''
  return (
    <Field label={label} hint={wrong ? t('Escreva só o número, como {{example}}.', { example: typed(places === 2 ? 123456 : places === 4 ? 9234 : 5_432_100, places) }) : hint} className={className}>
      <Input value={text} inputMode="decimal" autoComplete="off" autoFocus={autoFocus} aria-invalid={wrong || undefined}
        onChange={event => { const next = event.target.value; setText(next); onChange(next.trim() ? (places === 2 ? centsOf(next) : unitsOf(next, places)) ?? undefined : null) }} />
    </Field>
  )
}
export function CurrencyField({ value, onChange }: { value: Currency; onChange(value: Currency): void }) {
  const t = useT()
  return <Field label={t('Moeda')} className="w-24 shrink-0"><Select value={value} onChange={event => onChange(event.target.value as Currency)}>{CURRENCIES.map(item => <option key={item}>{item}</option>)}</Select></Field>
}
export function DayField({ label, hint, value, onChange, className }: { label: string; hint?: string; value: string | null; onChange(value: string | null): void; className?: string }) {
  return <Field label={label} hint={hint} className={className}><Input type="date" min="1970-01-01" max="2199-12-31" value={value ?? ''} onChange={event => onChange(event.target.value || null)} /></Field>
}
/** A máquina de um custo ou de um aparelho. Uma que saiu do OTG continua na lista de quem já apontava para ela. */
export function MachineField({ value, name, removed, onChange, none, hint, free }: { value: string | null; /** Como ela se chamava. */ name: string | null; /** O servidor disse que ela saiu do OTG. */ removed?: boolean; onChange(value: string | null): void; none: string; hint?: string; /** Só as que ainda não têm compra informada. */ free?: boolean }) {
  const t = useT()
  const { machines } = useMachines(), devices = useBook().data?.devices ?? []
  const [first] = useState(value)
  const shown = machines.filter(machine => !free || machine.id === first || !devices.some(item => item.machine === machine.id))
  return (
    <Field label={t('Máquina')} hint={hint}>
      <Select value={value ?? ''} onChange={event => onChange(event.target.value || null)}>
        <option value="">{none}</option>
        {first && !machines.some(machine => machine.id === first) ? <option value={first}>{removed ? t('{{name}} (removida)', { name: name ?? first }) : name ?? first}</option> : null}
        {shown.map(machine => <option key={machine.id} value={machine.id}>{machine.name}</option>)}
      </Select>
    </Field>
  )
}
