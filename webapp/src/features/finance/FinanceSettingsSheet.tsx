import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CURRENCIES, type CloudCosts, type Currency, type FinanceLevel, type FinanceSettings } from '../../../../shared/finance'
import { Problem } from '@/components/Problem'
import { Field, Hint, Select, Skeletons, Toggle } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import { ROLES } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { useBook, useFinanceAccess, useFinanceSend, useSetLevel } from './api'
import { DayField, MoneyField } from './fields'
import { levels } from './labels'
import { dayText, today, typed } from './money'

/** lado=financeiro: a moeda principal, as cotações informadas à mão e quem mais vê o Financeiro. */
export default function FinanceSettingsSheet() {
  const t = useT()
  const { data, isLoading, error } = useBook(), { manage } = useFinanceAccess()
  return (
    <Sheet title={t('Moedas e quem vê')}>
      {!data ? isLoading ? <Skeletons /> : <Problem error={error} /> : manage ? <Money key={JSON.stringify(data.settings)} settings={data.settings} />
        : <ul className="grid gap-1 text-sm">{[t('Moeda principal: {{currency}}', { currency: data.settings.base }), ...data.settings.quotes.map(quote => '1 ' + quote.currency + ' = ' + data.settings.base + ' ' + typed(quote.micros, 6) + ' · ' + dayText(quote.date))].map(line => <li key={line}>{line}</li>)}</ul>}
      {data ? <Explorer clouds={data.clouds ?? []} /> : null}
      <People />
    </Sheet>
  )
}
/** A consulta de custo da Amazon é a única cobrada, e só sai depois do sim de um administrador, que lê o preço aqui. */
function Explorer({ clouds }: { clouds: CloudCosts[] }) {
  const t = useT()
  const send = useFinanceSend(), [busy, setBusy] = useState(false), paid = clouds.filter(cloud => cloud.id && cloud.explorer !== undefined)
  if (!paid.length) return null
  const turn = ({ id, name }: CloudCosts, on: boolean) => attempt(async () => {
    if (on && !await confirmDialog(tr('Ligar a consulta de custo da Amazon?'), tr('A Amazon cobra US$ 0,01 por página de cada consulta. O OTG faz uma consulta por dia: cerca de US$ 0,30 por mês, na conta {{name}}.', { name: name! }), tr('Ligar a consulta'))) return
    setBusy(true)
    try { await send('clouds/' + encodeURIComponent(id!), { explorer: on }, 'PATCH'); toast(tr('Mudança salva.')) } finally { setBusy(false) }
  })
  return (
    <section className="grid gap-2" aria-label={t('Consulta de custo da Amazon')}><h3>{t('Consulta de custo da Amazon')}</h3>
      <Hint>{t('Cada página da consulta custa US$ 0,01, cobrados pela Amazon. Ligada, o OTG pergunta uma vez por dia. A chave precisa da permissão ce:GetCostAndUsage.')}</Hint>
      {paid.map(cloud => <Toggle key={cloud.id} label={cloud.name!} checked={cloud.explorer!} disabled={busy} onChange={on => void turn(cloud, on)} />)}
      <Hint className="text-xs">{t('Para separar por máquina, ponha a etiqueta otg-maquina em cada uma e ative essa etiqueta de custo na cobrança da Amazon. Sem ela, o gasto aparece em Outros da conta.')}</Hint>
    </section>
  )
}
interface Row { key: number; currency: Currency; micros: number | null | undefined; date: string | null }
let keys = 0
function Money({ settings }: { settings: FinanceSettings }) {
  const t = useT()
  const send = useFinanceSend()
  const [base, setBase] = useState(settings.base), [quotes, setQuotes] = useState<Row[]>(() => settings.quotes.map(quote => ({ key: ++keys, ...quote }))), [busy, setBusy] = useState(false)
  const change = (key: number, part: Partial<Row>) => setQuotes(list => list.map(item => item.key === key ? { ...item, ...part } : item))
  const left = CURRENCIES.filter(currency => currency !== base && !quotes.some(quote => quote.currency === currency))
  const kept = quotes.filter(quote => quote.currency !== base), good = kept.every(quote => typeof quote.micros === 'number' && quote.date)
  const next = { base, quotes: kept.map(({ currency, micros, date }) => ({ currency, micros, date })) }
  const save = () => attempt(async () => { setBusy(true); try { await send('settings', next, 'PATCH'); toast(tr('Moedas salvas.')) } finally { setBusy(false) } })
  return (
    <section className="grid gap-3" aria-label={t('Moedas')}><h3>{t('Moedas')}</h3>
      {/* A cotação é contra a moeda principal: trocada a moeda, as antigas não valem mais. */}
      <Field label={t('Moeda principal')} hint={t('Trocar a moeda principal limpa as cotações.')}><Select value={base} onChange={event => { setBase(event.target.value as Currency); setQuotes([]) }}>{CURRENCIES.map(item => <option key={item}>{item}</option>)}</Select></Field>
      <Hint>{t('Cada moeda tem o próprio total. O OTG não busca cotação: informe uma, com a data, se quiser ver tudo somado.')}</Hint>
      {kept.map(quote => <div key={quote.key} role="group" aria-label={t('Cotação de {{currency}}', { currency: quote.currency })} className="flex flex-wrap items-end gap-2">
        <Field label={t('Moeda')} className="w-24"><Select value={quote.currency} onChange={event => change(quote.key, { currency: event.target.value as Currency })}>{[quote.currency, ...left].map(item => <option key={item}>{item}</option>)}</Select></Field>
        <MoneyField places={6} label={t('Vale quanto em {{currency}}', { currency: base })} value={quote.micros} onChange={value => change(quote.key, { micros: value })} className="min-w-0 flex-1 basis-28" />
        <DayField label={t('Data')} value={quote.date} onChange={value => change(quote.key, { date: value })} className="min-w-0 flex-1 basis-36" />
        <IconButton icon={Trash2} label={t('Tirar a cotação de {{currency}}', { currency: quote.currency })} onClick={() => setQuotes(list => list.filter(item => item.key !== quote.key))} /></div>)}
      <div className="flex flex-wrap justify-between gap-2">{left.length ? <Button size="sm" icon={Plus} onClick={() => setQuotes(list => [...list, { key: ++keys, currency: left[0]!, micros: null, date: today() }])}>{t('Adicionar cotação')}</Button> : null}
        <Button size="sm" variant="primary" className="ml-auto" busy={busy} disabled={!good || JSON.stringify(next) === JSON.stringify(settings)} onClick={() => void save()}>{t('Salvar')}</Button></div>
    </section>
  )
}
function People() {
  const t = useT()
  const { people } = useFinanceAccess(), setLevel = useSetLevel()
  if (!people) return null
  return (
    <section className="grid gap-2" aria-label={t('Quem vê')}><h3>{t('Quem vê')}</h3><Hint>{t('Administrador sempre vê e muda. As outras pessoas só veem valores se você deixar aqui.')}</Hint>
      {people.length ? <ul className="divide-y">{people.map(person => <li key={person.id} className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm"><span className="min-w-0 flex-1"><span className="block truncate font-medium">{person.name}</span><span className="text-xs text-muted">{t(ROLES[person.role].label)}</span></span>
        <Select className="w-36" aria-label={t('O que {{name}} pode no Financeiro', { name: person.name })} value={person.level} onChange={event => void attempt(() => setLevel(person.id, event.target.value))}>{(Object.keys(levels) as FinanceLevel[]).map(level => <option key={level} value={level}>{t(levels[level])}</option>)}</Select></li>)}</ul> : <Hint>{t('Ainda não há outras pessoas.')}</Hint>}
    </section>
  )
}
