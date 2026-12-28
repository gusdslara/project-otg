import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { energyCost, monthOf, type Currency, type Energy } from '../../../../shared/finance'
import { Problem } from '@/components/Problem'
import { Field, Hint, Input, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { confirmLight } from '@/features/ops/confirm'
import { attempt, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import { estimateText } from './Amounts'
import { useBook, useFinanceAccess, useFinanceSend } from './api'
import { CurrencyField, DayField, MoneyField } from './fields'
import { dayText, today, typed } from './money'

/** lado=energia:<máquina>: potência, horas e tarifa. O resultado é sempre dito como estimativa. */
export default function EnergySheet({ pc, onClose }: SheetProps) {
  const t = useT()
  const { data, isLoading, error } = useBook(), { manage } = useFinanceAccess()
  const energy = data?.energy.find(item => item.machine === pc)
  if (!data) return <Sheet title={t('Energia')} pc={pc}>{isLoading ? <Skeletons /> : <Problem error={error} />}</Sheet>
  if (!manage) return <Sheet title={t('Energia')} pc={pc}>{energy ? <Rates energy={energy} /> : <Hint>{t('A energia desta máquina não foi informada.')}</Hint>}</Sheet>
  return <Form pc={pc} energy={energy} currency={data.settings.base} onClose={onClose} />
}
const whole = (text: string, max: number) => { const value = /^\d+$/.test(text) ? Number(text) : 0; return value >= 1 && value <= max ? value : null }
function Form({ pc, energy, currency: base, onClose }: { pc: string; energy?: Energy; currency: Currency; onClose(): void }) {
  const t = useT()
  const send = useFinanceSend()
  const last = energy?.rates.at(-1)
  const [watts, setWatts] = useState(String(last?.watts ?? '')), [hours, setHours] = useState(String(last?.hours ?? 24)), [tariff, setTariff] = useState<number | null | undefined>(last?.tariff ?? null)
  // Parada, a energia só volta a contar em um período novo: os meses em que ficou parada continuam sem ela.
  const stopped = Boolean(last?.end && last.end < today())
  const [currency, setCurrency] = useState(last?.currency ?? base), [from, setFrom] = useState<string | null>(today()), [end, setEnd] = useState(stopped ? null : last?.end ?? null), [busy, setBusy] = useState(false)
  const power = whole(watts, 100_000), time = whole(hours, 24)
  // Só o fim mudou: é o mesmo período, que passa a acabar naquele dia. Qualquer outra mudança começa um período.
  const same = last && !stopped && power === last.watts && time === last.hours && tariff === last.tariff && currency === last.currency
  const since = same ? last.from : from, backwards = Boolean(end && since && end < since)
  const rate = power && time && typeof tariff === 'number' && since ? { from: since, end, currency, watts: power, hours: time, tariff } : undefined
  const save = () => attempt(async () => {
    setBusy(true)
    try { await send('energy', { machine: pc, ...rate }); toast(tr('Energia salva.')); onClose() } finally { setBusy(false) }
  })
  const remove = () => attempt(async () => {
    if (!await confirmLight({ title: tr('Apagar a energia desta máquina?'), verb: tr('Apagar'), pc, message: tr('A estimativa some também dos meses que já passaram.') })) return
    await send('energy/' + encodeURIComponent(pc), undefined, 'DELETE')
    onClose()
  })
  return (
    <Sheet title={t('Energia')} pc={pc} footer={<>{energy ? <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => void remove()}>{t('Apagar')}</Button> : null}<Button variant="primary" busy={busy} disabled={!rate || backwards || (same && end === last.end)} onClick={() => void save()}>{t('Salvar')}</Button></>}>
      <Hint>{t('Para máquina sua, ligada na sua tomada. O OTG não mede a energia: isto é uma conta com o que você informar.')}</Hint>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('Potência média (W)')} hint={t('Um notebook gasta perto de 30 W; um computador de mesa, 100 W.')}><Input type="number" inputMode="numeric" min={1} max={100_000} value={watts} onChange={event => setWatts(event.target.value)} /></Field>
        <Field label={t('Horas ligada por dia')}><Input type="number" inputMode="numeric" min={1} max={24} value={hours} onChange={event => setHours(event.target.value)} /></Field>
      </div>
      <div className="flex gap-3"><CurrencyField value={currency} onChange={setCurrency} /><MoneyField places={4} label={t('Tarifa por kWh')} hint={t('Está na conta de luz, com impostos.')} value={tariff} onChange={setTariff} className="min-w-0 flex-1" /></div>
      <div className="grid gap-4 sm:grid-cols-2">{same ? null : <DayField label={t('Vale a partir de')} hint={energy ? t('Os meses anteriores não mudam.') : undefined} value={from} onChange={setFrom} />}<DayField label={t('Fim, se houver')} hint={backwards ? t('O fim não pode ser antes do início.') : t('Depois dele a energia para de contar.')} value={end} onChange={setEnd} /></div>
      {rate ? <p role="status" className="rounded-lg bg-surface-2 px-3 py-2 text-sm">{t('Estimativa de um mês cheio: {{value}}', { value: estimateText(energyCost({ machine: pc, machineName: null, rates: [{ ...rate, from: '1970-01-01', end: null }] }, monthOf(today())), currency) })}</p> : null}
      {energy ? <Rates energy={energy} /> : null}
    </Sheet>
  )
}
function Rates({ energy }: { energy: Energy }) {
  const t = useT()
  return <section className="grid gap-2" aria-label={t('O que já valeu')}><h3>{t('O que já valeu')}</h3><ul className="grid gap-1 text-sm">{energy.rates.map(rate => <li key={rate.from} className="flex flex-wrap justify-between gap-x-4"><span className="text-muted">{t('desde {{day}}', { day: dayText(rate.from) })}{rate.end ? ' ' + t('até {{day}}', { day: dayText(rate.end) }) : ''}</span><span>{t('{{watts}} W, {{hours}} h por dia', { watts: rate.watts, hours: rate.hours })} · {t('{{value}} por kWh', { value: rate.currency + ' ' + typed(rate.tariff, 4) })}</span></li>)}</ul></section>
}
