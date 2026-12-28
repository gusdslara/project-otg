import { Check, Pencil, Plus, Settings2, Wallet, X } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { deviceCents, energyCost, entries, monthOf, priceNow, summarize, type Book, type Category, type CostItem, type Totals } from '../../../../shared/finance'
import { Problem } from '@/components/Problem'
import { Empty, Hint, PageHead, Section, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { attempt, toast } from '@/features/shell/feedback'
import { openSheet, sheetLink, type SheetKind } from '@/features/shell/sheets'
import { Page } from '@/features/shell/Shell'
import { money } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import { useFleet } from '@/live/hooks'
import { useMachines } from '@/live/machines'
import { Amounts, estimateText, totalsText } from './Amounts'
import { useBook, useFinanceAccess, useFinanceSend } from './api'
import { DayField, MoneyField } from './fields'
import { categories, recurrences } from './labels'
import { Measured } from './Measured'
import { cash, dayText, today } from './money'
import { nameText, placeText } from './place'

/** #/financeiro: quanto as máquinas e as assinaturas custam, com tudo editável ali mesmo ou no painel lateral. */
export default function FinancePage() {
  const t = useT()
  const { view, manage, ready, known } = useFinanceAccess()
  const { data, error, isLoading, refetch } = useBook()
  if (known && !view) return <Navigate replace to="/" />
  const empty = data && !data.items.length && !data.devices.length && !data.energy.length && !data.measured?.length && !data.clouds?.length
  return (
    <Page>
      <PageHead title={t('Financeiro')} subtitle={t('Quanto custam as máquinas, os domínios e as assinaturas.')}>
        {manage && data ? <><Button variant="primary" icon={Plus} onClick={() => openSheet('custo', 'novo')}>{t('Custo')}</Button><Button icon={Plus} onClick={() => openSheet('aparelho', 'novo')}>{t('Aparelho')}</Button></> : null}
        {ready && data ? <IconButton icon={Settings2} label={t('Moedas e quem vê')} onClick={() => openSheet('financeiro')} /> : null}
      </PageHead>
      {error ? <Problem error={error} retry={refetch} /> : isLoading || !data ? <Skeletons count={4} /> : empty
        ? <Empty icon={Wallet} title={t('Nenhum custo informado')} action={manage ? <Button variant="primary" onClick={() => openSheet('custo', 'novo')}>{t('Informar o primeiro custo')}</Button> : null}>{t('Informe o que você paga por mês ou por ano e por quanto comprou cada aparelho. Os totais aparecem aqui.')}</Empty>
        : <Numbers book={data} manage={manage} />}
    </Page>
  )
}

const block = 'grid content-start gap-1 rounded-2xl border bg-side p-4'
const row = 'relative flex min-h-14 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2'
const cover = 'min-w-0 font-medium [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline'
/** Uma linha que abre o detalhe ao lado; sem `to`, não há o que abrir. O valor fica à direita e nunca quebra no meio. */
function Line({ to, id = '', name, detail, value, note, children }: { to?: SheetKind; id?: string; name: string; detail?: ReactNode; value: ReactNode; note?: ReactNode; children?: ReactNode }) {
  const location = useLocation()
  return (
    <li className={row}>
      <span className="grid min-w-0 flex-1 basis-40">{to ? <Link {...sheetLink(location, to, id)} className={cover}>{name}</Link> : <span className="font-medium">{name}</span>}{detail ? <span className="text-xs text-muted">{detail}</span> : null}</span>
      <span className="grid shrink-0 justify-items-end text-right text-sm"><span className="font-semibold">{value}</span>{note ? <span className="text-xs text-muted">{note}</span> : null}</span>
      {children}
    </li>
  )
}
const List = ({ children }: { children: ReactNode }) => <ul className="divide-y rounded-2xl border bg-side px-4">{children}</ul>
const Parts = ({ title, rows }: { title: string; rows: { key: string; name: string; totals: Totals }[] }) => (
  <section className="grid content-start gap-2" aria-label={title}><h3>{title}</h3>
    <dl className="grid gap-1.5 text-sm">{rows.map(item => <div key={item.key} className="flex min-w-0 items-baseline justify-between gap-4"><dt className="min-w-0 text-muted [overflow-wrap:anywhere]">{item.name}</dt><dd className="text-right">{totalsText(item.totals)}</dd></div>)}</dl>
  </section>
)

function Numbers({ book, manage }: { book: Book; manage: boolean }) {
  const t = useT()
  const now = today(), sum = summarize(book, now)
  const { machines } = useMachines()
  const place = (entry: Parameters<typeof placeText>[0]) => placeText(entry, machines)
  /** O que é de máquina fora do alcance conta no total e não abre. */
  const opens = (kind: SheetKind, { away }: Pick<CostItem, 'away'>) => away === 'other' ? undefined : kind
  const over = (item: CostItem) => (item.end !== null && item.end < now) || (item.recurrence === 'once' && item.start < now)
  const running = book.items.filter(item => !over(item)), past = book.items.filter(over)
  const owned = book.devices.filter(item => item.state === 'owned'), planned = book.devices.filter(item => item.state === 'planned')
  const cost = (item: CostItem) => <ItemRow key={item.id} item={item} manage={manage} where={place(item)} />
  return (
    <>
      <div className="grid gap-3 @min-[42rem]/page:grid-cols-3">
        <section className={block} aria-label={t('Este mês')}><h2 className="text-sm font-medium text-muted">{t('Este mês')}</h2><Amounts totals={sum.month} settings={book.settings} /><span className="text-xs text-muted">{t('O que é anual entra dividido por 12.')}</span></section>
        <section className={block} aria-label={t('Previsto em {{year}}', { year: now.slice(0, 4) })}><h2 className="text-sm font-medium text-muted">{t('Previsto em {{year}}', { year: now.slice(0, 4) })}</h2><Amounts totals={sum.year} settings={book.settings} /></section>
        <section className={block} aria-label={t('Investido em aparelhos')}><h2 className="text-sm font-medium text-muted">{t('Investido em aparelhos')}</h2><Amounts totals={sum.invested} settings={book.settings} />{entries(sum.planned).length ? <span className="text-xs text-muted">{t('Planejado, fora da soma: {{value}}', { value: totalsText(sum.planned) })}</span> : null}</section>
      </div>
      <div className="grid gap-7 @min-[56rem]/page:grid-cols-2">
        <Section title={t('Próximos vencimentos')}>
          {sum.upcoming.length ? <List>{sum.upcoming.slice(0, 8).map(({ item, day, cents }) => <Line key={item.id + day} to={opens('custo', item)} id={item.id} name={nameText(item)} detail={item.supplier} value={cash(cents, item.currency)} note={dayText(day)} />)}</List> : <Hint>{t('Nada vence nos próximos 45 dias.')}</Hint>}
        </Section>
        <Section title={t('Este mês, por parte')}>
          {sum.byMachine.length ? <div className="grid gap-5 rounded-2xl border bg-side p-4">
            <Parts title={t('Por máquina')} rows={sum.byMachine.map(item => ({ key: item.account ? 'conta' : item.machine ?? '-', name: item.account ? t('Outros da conta') : place(item), totals: item.totals }))} />
            <Parts title={t('Por categoria')} rows={sum.byCategory.map(item => ({ key: item.category, name: t(categories[item.category].label), totals: item.totals }))} />
          </div> : <Hint>{t('Nenhum custo neste mês.')}</Hint>}
        </Section>
      </div>
      <Measured book={book} manage={manage} />
      {book.items.length ? <Section title={t('Custos')} count={running.length}>
        {running.length ? <List>{running.map(cost)}</List> : <Hint>{t('Nenhum custo correndo agora.')}</Hint>}
        {past.length ? <details className="group"><summary className="tap flex cursor-pointer items-center text-sm font-medium text-muted hover:text-ink">{t('Encerrados e já pagos: {{total}}', { total: past.length })}</summary><div className="pt-2"><List>{past.map(cost)}</List></div></details> : null}
      </Section> : null}
      {owned.length || planned.length ? <Section title={t('Aparelhos')} count={owned.length}>
        <List>{[...owned, ...planned].map(device => {
          const cents = deviceCents(device), plan = device.state === 'planned'
          return <Line key={device.id} to={opens('aparelho', device)} id={device.id} name={nameText(device)} detail={[plan ? t('Planejado') : place(device), device.supplier].filter(Boolean).join(' · ')}
            value={device.origin === 'free' ? t('Grátis') : cents === null ? t('Não informado') : cash(cents, device.currency)} note={plan ? null : device.date ? dayText(device.date) : null}>
            {plan && manage ? <Button size="sm" className="relative z-1" icon={Check} onClick={() => openSheet('aparelho', device.id + '/chegou')}>{t('Já chegou')}</Button> : null}
          </Line>
        })}</List>
      </Section> : null}
      {book.energy.length ? <Section title={t('Energia (estimativa)')}>
        <List>{book.energy.map((item, index) => { const rate = item.rates.findLast(each => each.from <= now) ?? item.rates[0]!; return <Line key={item.machine + index} to={opens('energia', item)} id={item.machine} name={place(item)} detail={[t('{{watts}} W, {{hours}} h por dia', { watts: rate.watts, hours: rate.hours }), rate.end ? t('até {{day}}', { day: dayText(rate.end) }) : ''].filter(Boolean).join(' · ')} value={estimateText(energyCost(item, monthOf(now)), rate.currency)} note={t('estimado neste mês')} /> })}</List>
      </Section> : null}
      <AiUse />
    </>
  )
}

const every: Record<CostItem['recurrence'], (value: string) => string> = { monthly: value => tr('{{value}} por mês', { value }), yearly: value => tr('{{value}} por ano', { value }), once: value => value }
/** O custo na lista: o preço muda aqui mesmo, a partir de uma data. O resto se muda ao lado. */
function ItemRow({ item, where, manage }: { item: CostItem; where: string; manage: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const next = item.recurrence === 'once' ? undefined : item.prices.find(price => price.from > today()), other = item.away === 'other', kind = categories[item.category as Category]
  return (
    <Line to={other ? undefined : 'custo'} id={item.id} name={nameText(item)} detail={[where, t(kind.label), item.supplier].filter(Boolean).join(' · ')} value={every[item.recurrence](cash(priceNow(item, today()), item.currency))}
      note={item.end ? t('até {{day}}', { day: dayText(item.end) }) : next ? t('{{value}} a partir de {{day}}', { value: cash(next.cents, item.currency), day: dayText(next.from) }) : item.recurrence === 'once' ? dayText(item.start) : t(recurrences[item.recurrence])}>
      {manage && !other ? <IconButton className="relative z-1 -mr-2" icon={open ? X : Pencil} label={open ? t('Fechar') : t('Mudar o preço de {{name}}', { name: item.name })} aria-expanded={open} onClick={() => setOpen(!open)} /> : null}
      {open ? <div className="relative z-1 basis-full pb-2"><PriceForm item={item} done={() => setOpen(false)} /></div> : null}
    </Line>
  )
}
/** O preço novo e desde quando ele vale. Os meses de antes ficam como foram. Em um custo único só há o preço do dia da compra, e mudar é corrigir. */
export function PriceForm({ item, done }: { item: CostItem; done?(): void }) {
  const t = useT()
  const send = useFinanceSend()
  const [cents, setCents] = useState<number | null | undefined>(null), [from, setFrom] = useState<string | null>(today()), [busy, setBusy] = useState(false)
  const once = item.recurrence === 'once', since = once ? item.start : from
  const save = (event: FormEvent) => { event.preventDefault(); if (typeof cents !== 'number' || !since) return; void attempt(async () => {
    setBusy(true)
    try { await send('items/' + item.id + '/prices', { from: since, cents }); toast(once ? tr('{{name}}: mudança salva.', { name: item.name }) : tr('{{name}}: {{value}} a partir de {{day}}.', { name: item.name, value: cash(cents, item.currency), day: dayText(since) })); done?.() } finally { setBusy(false) }
  }) }
  return (
    <form onSubmit={save} className="grid gap-2">
      <div className="flex flex-wrap items-end gap-3"><MoneyField label={once ? t('Preço certo ({{currency}})', { currency: item.currency }) : t('Preço novo ({{currency}})', { currency: item.currency })} value={cents} onChange={setCents} className="min-w-0 flex-1 basis-32" />{once ? null : <DayField label={t('Vale a partir de')} value={from} onChange={setFrom} className="min-w-0 flex-1 basis-36" />}<Button type="submit" variant="primary" busy={busy} disabled={typeof cents !== 'number' || !since}>{t('Salvar preço')}</Button></div>
      <Hint className="text-xs">{once ? t('Corrige o que foi pago em {{day}}.', { day: dayText(item.start) }) : t('Os meses anteriores continuam com o preço que tinham.')}</Hint>
    </form>
  )
}

/** O custo que o próprio agente mede. Fica à parte: a assinatura já paga este uso, e somar os dois contaria em dobro. */
function AiUse() {
  const t = useT()
  const { sessions } = useFleet(true)
  const told = sessions.flatMap(session => typeof session.usage?.costUsd === 'number' ? [session.usage.costUsd] : [])
  if (!told.length) return null
  return <Section title={t('Uso de IA medido pelos agentes')}><div className={block}><strong className="text-lg font-semibold">{money(told.reduce((sum, value) => sum + value, 0))}</strong>
    <Hint>{t('Soma de {{count}} conversas da lista que informam o custo.', { count: told.length })} {t('Não entra nos totais acima: é uso medido, e não uma cobrança.')}</Hint></div></Section>
}
