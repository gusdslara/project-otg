import { ArrowDownToLine, Settings2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { accountRows, addMonths, compareMonth, monthOf, physical, priceNow, type Book, type CloudCosts, type Compared, type Counted, type Currency, type Suggestion } from '../../../../shared/finance'
import { Badge, Field, Hint, Section, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { providerName } from '@/features/cloud/providers'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import { useMachines } from '@/live/machines'
import { useFinanceSend } from './api'
import { sources } from './labels'
import { cash, dayText, monthText, today } from './money'
import { placeText } from './place'

type Amount = { currency: Currency; cents: number }
const listText = (list: Amount[]) => list.map(({ cents, currency }) => cash(cents, currency)).join(' + ')
const card = 'grid min-w-0 content-start gap-3 rounded-2xl border bg-side p-4'

const Value = ({ name, children, note }: { name: string; children: ReactNode; note?: ReactNode }) => (
  <div className="grid min-w-0 content-start"><dt className="text-xs text-muted">{name}</dt><dd className="font-semibold">{children}{note ? <span className="block text-xs font-normal text-muted">{note}</span> : null}</dd></div>
)
/** O informado e o medido de uma máquina no mês, lado a lado. Só um conta, e aqui se diz qual e por quê. */
export function ComparedValues({ compared, manage }: { compared: Compared; manage: boolean }) {
  const t = useT()
  const { informed, measured, counts, difference, until, partial } = compared, [open, setOpen] = useState(false), form = useId()
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm @min-[30rem]/values:grid-cols-3">
        <Value name={t('Informado')}>{informed.length ? listText(informed) : <span className="font-normal text-muted">{t('Não informado')}</span>}</Value>
        <Value name={t('Medido')} note={t('até {{day}}', { day: dayText(until) })}>{listText(measured)}</Value>
        {difference ? <Value name={t('Diferença')} note={difference.cents > 0 ? t('medido acima do informado') : difference.cents < 0 ? t('medido abaixo do informado') : null}>{cash(Math.abs(difference.cents), difference.currency)}</Value>
          : informed.length ? <Value name={t('Diferença')}><span className="font-normal text-muted">{t('Moedas diferentes')}</span></Value> : null}
      </dl>
      {partial ? <Hint className="text-xs">{t('Valor incompleto: falta a última leitura deste mês.')}</Hint> : null}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex min-w-0 flex-wrap items-center gap-2"><Badge tone="done">{counts === 'measured' ? t('No total: medido') : t('No total: informado')}</Badge>{informed.length ? null : <span className="text-xs text-muted">{t('Conta o medido porque ninguém informou o valor.')}</span>}</span>
        {manage && informed.length && compared.away !== 'other' ? <Button size="sm" aria-expanded={open} aria-controls={form} onClick={() => setOpen(!open)}>{open ? t('Fechar') : t('Trocar')}</Button> : null}
      </div>
      {open ? <SourceForm id={form} compared={compared} done={() => setOpen(false)} /> : null}
    </>
  )
}
/** A troca vale do mês em diante. O que já passou fica com o que contava. */
function SourceForm({ id, compared, done }: { id: string; compared: Compared; done(): void }) {
  const t = useT()
  const send = useFinanceSend(), now = monthOf(today()), months = [now, addMonths(now, 1)]
  const [source, setSource] = useState<Counted>(compared.counts === 'measured' ? 'informed' : 'measured'), [from, setFrom] = useState(now), [busy, setBusy] = useState(false)
  const save = () => attempt(async () => { setBusy(true); try { await send('sources', { machine: compared.machine, from, source, today: today() }); toast(tr('Mudança salva.')); done() } finally { setBusy(false) } })
  return (
    <form id={id} className="grid gap-3 border-t pt-3" onSubmit={event => { event.preventDefault(); void save() }}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('Conta no total')} className="min-w-0 flex-1 basis-36"><Select value={source} onChange={event => setSource(event.target.value as Counted)}>{(Object.keys(sources) as Counted[]).map(value => <option key={value} value={value}>{t(sources[value])}</option>)}</Select></Field>
        <Field label={t('A partir de')} className="min-w-0 flex-1 basis-32"><Select value={from} onChange={event => setFrom(event.target.value)}>{months.map(month => <option key={month} value={month}>{monthText(month)}</option>)}</Select></Field>
        <Button type="submit" variant="primary" busy={busy}>{t('Salvar')}</Button>
      </div>
      <Hint className="text-xs">{t('Os meses que já passaram não mudam. Num mês sem o valor escolhido, conta o outro.')}</Hint>
    </form>
  )
}

/** O preço do plano no provedor. Não conta em total nenhum: a pessoa copia para um custo, ou não. */
export function SuggestionLine({ book, suggestion, manage }: { book: Book; suggestion: Suggestion; manage: boolean }) {
  const t = useT()
  const send = useFinanceSend(), { machine, cents, currency, kind, renewal, renews } = suggestion, now = today(), one = physical(book)
  const item = book.items.find(entry => entry.machine !== null && entry.away !== 'other' && one(entry.machine) === one(machine) && entry.category === 'server' && entry.recurrence === 'monthly' && entry.currency === currency && !(entry.end && entry.end < now)), value = cash(cents, currency)
  if (item && priceNow(item, now) === cents) return null
  const use = () => item ? attempt(async () => {
    if (!await confirmDialog(tr('Usar o preço do provedor?'), tr('{{name}} passa a custar {{value}} por mês a partir de hoje. Os meses de antes ficam como foram.', { name: item.name, value }), tr('Usar este valor'))) return
    await send('items/' + item.id + '/prices', { from: now, cents }); toast(tr('{{name}}: mudança salva.', { name: item.name }))
  }) : openSheet('custo', 'novo/' + machine + '/sugestao')
  return (
    <div className="grid gap-2 text-sm" data-suggestion={machine}>
      <p>{kind === 'list' ? t('Preço de lista: cerca de {{value}} por mês, com ela ligada o tempo todo.', { value }) : t('Preço do plano no provedor: {{value}} por mês.', { value })}{renewal === undefined ? null : <> {renews ? t('Na renovação, em {{day}}, passa a {{value}}.', { day: dayText(renews), value: cash(renewal, currency) }) : t('Na renovação passa a {{value}}.', { value: cash(renewal, currency) })}</>}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{manage ? <Button size="sm" icon={ArrowDownToLine} onClick={() => void use()}>{t('Usar este valor')}</Button> : null}<span className="text-xs text-muted">{t('É só uma sugestão: não entra no total.')}</span></div>
    </div>
  )
}

/** Por que não há número, ou por que ele é de outro dia. */
export function cloudNote({ state, explorer }: CloudCosts): string {
  if (state === 'untold') return tr('O Google não informa o gasto. Use o valor da fatura.')
  if (state === 'off') return explorer === undefined ? tr('A consulta de custo da Amazon está desligada. Um administrador pode ligar.') : tr('A consulta de custo da Amazon está desligada, porque ela é cobrada.')
  if (state === 'waiting') return tr('O OTG pergunta ao provedor uma vez por dia. O primeiro valor chega em alguns minutos.')
  if (state === 'denied') return tr('O provedor recusou a chave ao ler o gasto. Compare a permissão dela com o passo a passo da conta.')
  if (state === 'failed') return tr('A última consulta não deu certo. O OTG tenta de novo amanhã.')
  return ''
}
export const CloudNote = ({ cloud }: { cloud: CloudCosts }) => {
  const t = useT(), text = cloudNote(cloud)
  return text ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><Hint className="min-w-0 flex-1 basis-56">{text}</Hint>{cloud.state === 'off' && cloud.explorer === false ? <Button size="sm" icon={Settings2} onClick={() => openSheet('financeiro')}>{t('Ver como ligar')}</Button> : null}</div> : null
}

/** O que os provedores dizem que foi gasto, ao lado do que foi informado. */
export function Measured({ book, manage }: { book: Book; manage: boolean }) {
  const t = useT()
  const { machines } = useMachines(), now = monthOf(today()), months = [...new Set([now, ...(book.measured ?? []).map(row => row.month)])].sort().reverse()
  const [chosen, setMonth] = useState(now), month = months.includes(chosen) ? chosen : now
  const rows = compareMonth(book, month), rest = accountRows(book, month), suggestions = book.suggestions ?? [], clouds = book.clouds ?? []
  if (!book.measured?.length && !suggestions.length && !clouds.length) return null
  const ids = [...new Set([...rows.filter(row => row.away !== 'other').map(row => row.machine), ...clouds.flatMap(cloud => cloud.machines.map(({ id }) => id))])]
  const others = rows.filter(row => row.away === 'other')
  const name = (id: string) => placeText(rows.find(row => row.machine === id) ?? { machine: id, machineName: clouds.flatMap(cloud => cloud.machines).find(item => item.id === id)?.name ?? null }, machines)
  return (
    <Section title={t('Medido pelos provedores')} action={months.length > 1 ? <Select className="w-32" aria-label={t('Mês')} value={month} onChange={event => setMonth(event.target.value)}>{months.map(value => <option key={value} value={value}>{monthText(value)}</option>)}</Select> : null}>
      <Hint>{t('De cada máquina conta um valor só, o informado ou o medido. O OTG pergunta uma vez por dia.')}</Hint>
      <ul className="grid gap-3 @min-[56rem]/page:grid-cols-2">
        {[...ids.map(id => ({ key: id, id, row: rows.find(row => row.machine === id && row.away !== 'other') })), ...others.map(row => ({ key: row.key, id: '', row }))].map(({ key, id, row }) => {
          const cloud = clouds.find(item => item.machines.some(entry => entry.id === id)), suggestion = month === now ? suggestions.find(item => item.machine === id) : undefined, provider = row?.provider ?? cloud?.provider
          return <li key={key} className={card + ' @container/values'} data-measured={id || 'outros'}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3 className="min-w-0 [overflow-wrap:anywhere]">{row ? placeText(row, machines) : name(id)}</h3>{provider ? <span className="text-xs text-muted">{providerName(provider)}</span> : null}</div>
            {row ? <ComparedValues compared={row} manage={manage} /> : cloud?.state === 'measured' ? <Hint>{t('Nenhum gasto medido neste mês.')}</Hint> : null}
            {cloud && month === now ? <CloudNote cloud={cloud} /> : null}
            {suggestion ? <SuggestionLine book={book} suggestion={suggestion} manage={manage} /> : null}
          </li>
        })}
        {rest.map((row, index) => <li key={'conta' + index} className={card} data-measured="conta">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3>{t('Outros da conta')}</h3>{row.provider ? <span className="text-xs text-muted">{providerName(row.provider)}</span> : null}</div>
          <strong className="text-lg font-semibold">{cash(row.cents, row.currency)}</strong>
          <Hint className="text-xs">{t('Créditos, impostos e serviços que não são de uma máquina, sem dividir entre elas.')} {row.counts ? t('Entra no total.') : t('Fica fora do total: uma máquina desta conta usa o valor informado, que já pode incluir isto.')}{row.partial ? ' ' + t('Valor incompleto: falta a última leitura deste mês.') : ''}</Hint>
        </li>)}
      </ul>
    </Section>
  )
}
