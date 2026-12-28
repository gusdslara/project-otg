import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { deviceCents, type Currency, type Device, type Origin } from '../../../../shared/finance'
import { Problem } from '@/components/Problem'
import { Facts, Field, Hint, Input, Skeletons, Tabs, Textarea, Toggle } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { confirmLight } from '@/features/ops/confirm'
import { attempt, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import { useMachines } from '@/live/machines'
import { useBook, useFinanceAccess, useFinanceSend } from './api'
import { CurrencyField, DayField, MachineField, MoneyField } from './fields'
import { origins } from './labels'
import { originText } from './MachineCost'
import { cash, dayText, today } from './money'
import { nameText, placeText } from './place'

/** lado=aparelho:novo, aparelho:novo/<máquina>, aparelho:<id> ou aparelho:<id>/chegou, que já abre pronto para ligar à máquina. */
export default function DeviceSheet({ item: ref, onClose }: SheetProps) {
  const t = useT()
  const { data, isLoading, error } = useBook(), { manage } = useFinanceAccess()
  const { machines } = useMachines()
  const [id, more] = ref.split('/')
  const device = data?.devices.find(entry => entry.id === id)
  if (!data || (id !== 'novo' && !device) || (id === 'novo' && !manage)) return <Sheet title={t('Aparelho')}>{isLoading ? <Skeletons /> : error ? <Problem error={error} /> : <Hint>{t('Este aparelho não existe mais.')}</Hint>}</Sheet>
  if (device && (!manage || device.away === 'other')) return <Sheet title={nameText(device)}><Facts items={[[t('Como veio'), device.state === 'planned' ? t('Planejado') : originText(device)], [t('Data'), device.date ? dayText(device.date) : ''], [t('Máquina'), device.machine ? placeText(device, machines) : ''], [t('Fornecedor'), device.supplier], [t('Observação'), device.note], ...device.parts.map((part): [string, string] => [part.name, cash(part.cents, device.currency)])]} /></Sheet>
  const name = machines.find(machine => machine.id === more)?.name
  return <Form key={ref} device={device} arrived={more === 'chegou'} machine={id === 'novo' && name ? { id: more!, name } : undefined} currency={data.settings.base} onClose={onClose} />
}

type Draft = Omit<Device, 'id' | 'machineName' | 'away' | 'cents' | 'parts'>
const draftOf = ({ id: _id, machineName: _name, away: _away, cents: _cents, parts: _parts, ...draft }: Device): Draft => draft
/** O valor em edição: undefined enquanto o que está escrito não é um valor. A chave não muda quando outra peça sai. */
interface PartDraft { key: number; name: string; cents: number | null | undefined }
let keys = 0
function Form({ device, arrived, machine, currency, onClose }: { device?: Device; arrived: boolean; machine?: { id: string; name: string }; currency: Currency; onClose(): void }) {
  const t = useT()
  const send = useFinanceSend()
  const [draft, setDraft] = useState<Draft>(() => {
    if (!device) return { name: machine?.name ?? '', machine: machine?.id ?? null, state: 'owned', origin: 'bought', date: null, currency, supplier: null, note: null }
    const rest = draftOf(device)
    // A data que estava aqui era a de quando se pretendia comprar.
    return arrived ? { ...rest, state: 'owned', date: today() } : rest
  })
  const [cents, setCents] = useState<number | null | undefined>(device?.cents ?? null), [busy, setBusy] = useState(false)
  const [parts, setParts] = useState<PartDraft[]>(() => (device?.parts ?? []).map(part => ({ key: ++keys, ...part })))
  const set = (part: Partial<Draft>) => setDraft(current => ({ ...current, ...part }))
  const change = (key: number, part: Partial<PartDraft>) => setParts(list => list.map(item => item.key === key ? { ...item, ...part } : item))
  const built = draft.origin === 'built', filled = built ? parts.filter(part => part.name.trim() || part.cents !== null) : []
  const good = filled.every(part => part.name.trim() && typeof part.cents === 'number'), planned = draft.state === 'planned'
  const body = { ...draft, machine: planned ? null : draft.machine, cents: draft.origin === 'free' || filled.length ? null : cents ?? null, parts: good ? filled.map(part => ({ name: part.name.trim(), cents: part.cents as number })) : [] }
  const able = draft.name.trim() && good && (draft.origin === 'free' || filled.length > 0 || cents !== undefined)
  const save = () => attempt(async () => {
    setBusy(true)
    try { await (device ? send('devices/' + device.id, body, 'PATCH') : send('devices', body)); toast(tr('{{name}}: mudança salva.', { name: draft.name.trim() })); onClose() } finally { setBusy(false) }
  })
  const remove = () => attempt(async () => {
    if (!device || !await confirmLight({ title: tr('Apagar {{name}}?', { name: device.name }), verb: tr('Apagar'), message: tr('O valor sai do que foi investido. A máquina continua no OTG.') })) return
    await send('devices/' + device.id, undefined, 'DELETE')
    onClose()
  })
  return (
    <Sheet title={device?.name ?? t('Novo aparelho')} footer={<>{device ? <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => void remove()}>{t('Apagar')}</Button> : null}<Button variant="primary" busy={busy} disabled={!able} onClick={() => void save()}>{t('Salvar')}</Button></>}>
      <Field label={t('Nome')}><Input value={draft.name} maxLength={120} placeholder={t('Notebook')} onChange={event => set({ name: event.target.value })} /></Field>
      <Toggle label={t('Ainda não tenho: é um plano')} hint={t('Fica fora do que foi investido até chegar.')} checked={planned} onChange={value => set(value ? { state: 'planned', machine: null } : { state: 'owned' })} />
      <div className="grid gap-1.5"><span aria-hidden className="text-sm font-medium text-muted">{t('Como veio')}</span>
        <Tabs<Origin> label={t('Como veio')} value={draft.origin} onChange={origin => set({ origin })} items={(['free', 'bought', 'built'] as const).map(id => ({ id, label: t(origins[id]) }))} /></div>
      {draft.origin === 'free' ? <Hint>{t('Já tinha ou ganhou. Aparece como Grátis, e não como valor não informado.')}</Hint> : (
        <div className="flex gap-3"><CurrencyField value={draft.currency} onChange={value => set({ currency: value })} />
          {filled.length ? <Field label={t('Valor')} hint={t('A soma das peças.')} className="min-w-0 flex-1"><Input readOnly value={good ? cash(deviceCents(body)!, draft.currency) : '–'} /></Field>
            : <MoneyField label={t('Valor')} hint={t('Pode ficar vazio, se você não lembra.')} value={cents} onChange={setCents} className="min-w-0 flex-1" />}</div>
      )}
      {built ? <section className="grid gap-3" aria-label={t('Peças')}><h3>{t('Peças')}</h3>
        {parts.map((part, index) => <div key={part.key} role="group" aria-label={t('Peça {{index}}', { index: index + 1 })} className="flex items-end gap-2"><Field label={t('Peça')} className="min-w-0 flex-1"><Input value={part.name} maxLength={120} onChange={event => change(part.key, { name: event.target.value })} /></Field>
          <MoneyField label={t('Valor')} value={part.cents} onChange={value => change(part.key, { cents: value })} className="w-28 shrink-0" /><IconButton icon={Trash2} label={t('Tirar a peça {{index}}', { index: index + 1 })} onClick={() => setParts(list => list.filter(item => item !== part))} /></div>)}
        <Button size="sm" icon={Plus} className="justify-self-start" onClick={() => setParts(list => [...list, { key: ++keys, name: '', cents: null }])}>{t('Adicionar peça')}</Button>
      </section> : null}
      <DayField label={planned ? t('Quando pretende comprar') : t('Data')} value={draft.date} onChange={value => set({ date: value })} />
      {planned ? null : <MachineField free value={draft.machine} name={device?.machineName ?? null} removed={device?.away === 'removed'} onChange={value => set({ machine: value })} none={t('Ainda não está no OTG')} hint={t('Ligue à máquina para o custo aparecer nela.')} />}
      <Field label={t('Fornecedor')}><Input value={draft.supplier ?? ''} maxLength={120} onChange={event => set({ supplier: event.target.value || null })} /></Field>
      <Field label={t('Observação')}><Textarea rows={3} maxLength={1000} value={draft.note ?? ''} onChange={event => set({ note: event.target.value || null })} /></Field>
    </Sheet>
  )
}
