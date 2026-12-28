import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CATEGORIES, RECURRENCES, rewritten, withDueDay, type Category, type CostItem, type Currency, type Recurrence, type Suggestion } from '../../../../shared/finance'
import { Problem } from '@/components/Problem'
import { Facts, Field, Hint, Input, Select, Skeletons, Textarea } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { providerName } from '@/features/cloud/providers'
import { confirmLight } from '@/features/ops/confirm'
import { attempt, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import { useMachines } from '@/live/machines'
import { useBook, useFinanceAccess, useFinanceSend } from './api'
import { CurrencyField, DayField, MachineField, MoneyField } from './fields'
import { PriceForm } from './FinancePage'
import { categories, recurrences } from './labels'
import { cash, dayText, monthText, today } from './money'
import { nameText, placeText } from './place'

/** lado=custo:novo, custo:novo/<máquina>, custo:novo/<máquina>/sugestao ou custo:<id>. */
export default function ItemSheet({ item: ref, onClose }: SheetProps) {
  const t = useT()
  const { data, isLoading, error } = useBook(), { manage } = useFinanceAccess(), { machines } = useMachines()
  const [id, machine = null, copied] = ref.split('/')
  const item = data?.items.find(entry => entry.id === id)
  if (!data || (id !== 'novo' && !item) || (id === 'novo' && !manage)) return <Sheet title={t('Custo')}>{isLoading ? <Skeletons /> : error ? <Problem error={error} /> : <Hint>{t('Este custo não existe mais.')}</Hint>}</Sheet>
  if (item && (!manage || item.away === 'other')) return <Sheet title={nameText(item)}><Facts items={[[t('Categoria'), t(categories[item.category].label)], [t('Máquina'), item.machine ? placeText(item, machines) : ''], [t('Quando se paga'), t(recurrences[item.recurrence])], [t('Início'), dayText(item.start)], [t('Fim'), item.end ? dayText(item.end) : ''], [t('Fornecedor'), item.supplier], [t('Observação'), item.note]]} /><Prices item={item} /></Sheet>
  return <Form key={item?.id ?? 'novo'} item={item} machine={machine} suggestion={copied ? data.suggestions?.find(entry => entry.machine === machine) : undefined} currency={data.settings.base} onClose={onClose} />
}

type Draft = Omit<CostItem, 'id' | 'machineName' | 'away' | 'dueBefore' | 'prices'>
const draftOf = ({ id: _id, machineName: _name, away: _away, dueBefore: _before, prices: _prices, ...draft }: CostItem): Draft => draft
function Form({ item, machine, suggestion, currency, onClose }: { item?: CostItem; machine: string | null; /** O preço do provedor, já escrito nos campos. */ suggestion?: Suggestion; currency: Currency; onClose(): void }) {
  const t = useT()
  const send = useFinanceSend()
  const first = item ? draftOf(item) : { name: suggestion ? tr('Servidor') : '', machine, category: machine ? 'server' as const : 'domain' as const, currency: suggestion?.currency ?? currency, recurrence: 'monthly' as const, start: today(), end: null, dueDay: null, supplier: suggestion ? providerName(suggestion.provider) : null, note: null }
  const [draft, setDraft] = useState<Draft>(first), [cents, setCents] = useState<number | null | undefined>(suggestion?.cents ?? null), [busy, setBusy] = useState(false)
  const set = (part: Partial<Draft>) => setDraft(current => ({ ...current, ...part }))
  const backwards = Boolean(draft.end && draft.end < draft.start), changed = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== first[key as keyof Draft]))
  const able = draft.name.trim() && draft.start && !backwards && (item ? Object.keys(changed).length > 0 : typeof cents === 'number')
  const save = () => attempt(async () => {
    // O vencimento novo só vale daqui em diante. O resto vale para a história inteira do custo, e o servidor recusa sem um sim.
    const past = item ? rewritten(item, { ...withDueDay(item, draft.dueDay, today()), ...changed }, today()) : []
    if (past.length && !await confirmLight({ title: tr('Mudar meses que já passaram?'), verb: tr('Mudar mesmo assim'), message: tr('Esta mudança altera o que já foi contado de {{first}} a {{last}}. Para valer só daqui em diante, informe o fim deste custo e crie outro.', { first: monthText(past[0]!), last: monthText(past.at(-1)!) }) })) return
    setBusy(true)
    try { if (item) await send('items/' + item.id, { ...changed, today: today(), ...(past.length ? { past: true } : {}) }, 'PATCH'); else await send('items', { ...draft, cents }); toast(tr('{{name}}: mudança salva.', { name: draft.name.trim() })); onClose() } finally { setBusy(false) }
  })
  const remove = () => attempt(async () => {
    if (!item || !await confirmLight({ title: tr('Apagar {{name}}?', { name: item.name }), verb: tr('Apagar'), message: tr('Ele some também dos meses que já passaram. Para só parar de contar, informe o fim.') })) return
    await send('items/' + item.id, undefined, 'DELETE')
    onClose()
  })
  return (
    <Sheet title={item?.name ?? t('Novo custo')} footer={<>{item ? <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => void remove()}>{t('Apagar')}</Button> : null}<Button variant="primary" busy={busy} disabled={!able} onClick={() => void save()}>{t('Salvar')}</Button></>}>
      <Field label={t('Nome')}><Input value={draft.name} maxLength={120} placeholder={t('Servidor de produção')} onChange={event => set({ name: event.target.value })} /></Field>
      {item ? <Prices item={item} edit /> : <div className="flex gap-3"><CurrencyField value={draft.currency} onChange={value => set({ currency: value })} /><MoneyField label={t('Valor')} value={cents} onChange={setCents} className="min-w-0 flex-1" /></div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('Quando se paga')}><Select value={draft.recurrence} onChange={event => set({ recurrence: event.target.value as Recurrence })}>{RECURRENCES.toSorted((a, b) => Number(a === 'once') - Number(b === 'once')).map(value => <option key={value} value={value}>{t(recurrences[value])}</option>)}</Select></Field>
        <Field label={t('Categoria')}><Select value={draft.category} onChange={event => set({ category: event.target.value as Category })}>{CATEGORIES.map(value => <option key={value} value={value}>{t(categories[value].label)}</option>)}</Select></Field>
        <DayField label={draft.recurrence === 'once' ? t('Dia') : t('Início')} value={draft.start} onChange={value => set({ start: value ?? '' })} />
        {draft.recurrence === 'once' ? null : <><DayField label={t('Fim, se houver')} hint={backwards ? t('O fim não pode ser antes do início.') : t('Depois dele nada é cobrado.')} value={draft.end} onChange={value => set({ end: value })} />
          <Field label={t('Dia do vencimento')} hint={item ? t('Vazio: o mesmo dia do início. O que já venceu não muda.') : t('Vazio: o mesmo dia do início.')}><Input type="number" min={1} max={31} inputMode="numeric" value={draft.dueDay ?? ''} onChange={event => { const value = Math.trunc(Number(event.target.value)); set({ dueDay: value >= 1 && value <= 31 ? value : null }) }} /></Field></>}
      </div>
      <MachineField value={draft.machine} name={item?.machineName ?? null} removed={item?.away === 'removed'} onChange={value => set({ machine: value })} none={t('Nenhuma')} hint={t('Domínio, internet e assinatura de IA podem ficar sem máquina.')} />
      <Field label={t('Fornecedor')}><Input value={draft.supplier ?? ''} maxLength={120} onChange={event => set({ supplier: event.target.value || null })} /></Field>
      <Field label={t('Observação')}><Textarea rows={3} maxLength={1000} value={draft.note ?? ''} onChange={event => set({ note: event.target.value || null })} /></Field>
    </Sheet>
  )
}

/** Cada preço e desde quando ele valeu. Um preço novo entra embaixo; tirar um é corrigir um engano. */
function Prices({ item, edit }: { item: CostItem; edit?: boolean }) {
  const t = useT()
  const send = useFinanceSend()
  const drop = (from: string) => attempt(async () => {
    const now = today(), past = rewritten(item, { ...item, prices: item.prices.filter(price => price.from !== from) }, now)
    if (from <= now && !await confirmLight({ title: tr('Tirar o preço de {{day}}?', { day: dayText(from) }), verb: tr('Tirar'),
      message: past.length ? tr('Ele já valeu: o que foi contado de {{first}} a {{last}} passa a ter outro preço.', { first: monthText(past[0]!), last: monthText(past.at(-1)!) }) : tr('Ele já está valendo. Os meses que passaram não mudam.') })) return
    await send('items/' + item.id + '/prices/' + from + '?today=' + now + (past.length ? '&past=1' : ''), undefined, 'DELETE')
  })
  return (
    <section className="grid gap-3 rounded-xl border p-3" aria-label={t('Preço')}><h3>{t('Preço')}</h3>
      <ul className="grid gap-1 text-sm">{item.prices.map(price => <li key={price.from} className="flex min-h-8 items-center justify-between gap-3"><span className="text-muted">{t('desde {{day}}', { day: dayText(price.from) })}</span><span className="ml-auto font-semibold">{cash(price.cents, item.currency)}</span>
        {edit && item.prices.length > 1 ? <IconButton icon={Trash2} label={t('Tirar o preço de {{day}}', { day: dayText(price.from) })} onClick={() => void drop(price.from)} /> : null}</li>)}</ul>
      {edit ? <PriceForm item={item} /> : null}
    </section>
  )
}
