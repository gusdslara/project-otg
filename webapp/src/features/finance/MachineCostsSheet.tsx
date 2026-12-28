import { Gift, Plus, ShoppingCart, Zap } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { energyCost, machineCost, monthOf, priceNow } from '../../../../shared/finance'
import { Problem } from '@/components/Problem'
import { Hint, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import { openSheet, sheetLink, type SheetKind, type SheetProps } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { useMachine } from '@/live/machines'
import { estimateText, monthlyText } from './Amounts'
import { useBook, useFinanceAccess, useFinanceSend } from './api'
import { recurrences } from './labels'
import { originText } from './MachineCost'
import { CloudNote, ComparedValues, SuggestionLine } from './Measured'
import { cash, dayText, today } from './money'

/** lado=custos:<máquina>: a compra, o que se paga por ela e a energia, com o caminho para informar o que falta. */
export default function MachineCostsSheet({ pc }: SheetProps) {
  const t = useT()
  const { data, isLoading, error } = useBook(), { manage } = useFinanceAccess()
  const machine = useMachine(pc), send = useFinanceSend(), location = useLocation()
  if (!data) return <Sheet title={t('Custo')} pc={pc}>{isLoading ? <Skeletons /> : error ? <Problem error={error} /> : <Hint>{t('Seu perfil não abre isto')}</Hint>}</Sheet>
  const now = today(), cost = machineCost(data, pc, now), monthly = monthlyText(cost)
  const free = () => attempt(() => send('devices', { name: machine.name || pc, machine: pc, state: 'owned', origin: 'free', date: null, cents: null, currency: data.settings.base, supplier: null, note: null, parts: [] }))
  const line = (kind: SheetKind, id: string, name: string, value: string, detail: string) => <li key={kind + id} className="relative flex min-h-12 flex-wrap items-center justify-between gap-x-3 py-2 text-sm"><Link {...sheetLink(location, kind, id)} className="min-w-0 font-medium [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline">{name}</Link><span className="ml-auto text-right">{value}<span className="block text-xs text-muted">{detail}</span></span></li>
  return (
    <Sheet title={t('Custo')} pc={pc}>
      <p className="text-lg font-semibold">{monthly ? monthly : cost.informed ? t('Sem custo neste mês') : t('Custo não informado')}</p>
      <section className="grid gap-2" aria-label={t('Compra')}><h3>{t('Compra')}</h3>
        {cost.device ? <ul>{line('aparelho', cost.device.id, cost.device.name, originText(cost.device), cost.device.date ? dayText(cost.device.date) : t('sem data'))}</ul>
          : manage ? <div className="flex flex-wrap gap-2"><Button size="sm" icon={Gift} onClick={() => void free()}>{t('Já tinha ou ganhei')}</Button><Button size="sm" icon={ShoppingCart} onClick={() => openSheet('aparelho', 'novo/' + pc)}>{t('Comprei ou montei')}</Button></div> : <Hint>{t('Não informado')}</Hint>}
        {manage && !cost.device ? data.devices.filter(device => device.state === 'planned').map(device => <Button key={device.id} size="sm" className="justify-self-start" onClick={() => void attempt(() => send('devices/' + device.id, { state: 'owned', machine: pc, date: now }, 'PATCH'))}>{t('É o planejado: {{name}}', { name: device.name })}</Button>) : null}
      </section>
      <section className="grid gap-2" aria-label={t('O que se paga por ela')}><h3>{t('O que se paga por ela')}</h3>
        {cost.items.length ? <ul className="divide-y">{cost.items.map(item => line('custo', item.id, item.name, cash(priceNow(item, now), item.currency), item.end ? t('até {{day}}', { day: dayText(item.end) }) : t(recurrences[item.recurrence])))}</ul> : <Hint>{t('Nada informado.')}</Hint>}
        {manage ? <Button size="sm" icon={Plus} className="justify-self-start" onClick={() => openSheet('custo', 'novo/' + pc)}>{t('Adicionar custo')}</Button> : null}
      </section>
      {cost.compared || cost.cloud || cost.suggestion ? <section className="@container/values grid gap-3" aria-label={t('Medido pelo provedor')}><h3>{t('Medido pelo provedor')}</h3>
        {cost.compared ? <ComparedValues compared={cost.compared} manage={manage} /> : cost.cloud?.state === 'measured' ? <Hint>{t('Nenhum gasto medido neste mês.')}</Hint> : null}
        {cost.cloud ? <CloudNote cloud={cost.cloud} /> : null}
        {cost.suggestion ? <SuggestionLine book={data} suggestion={cost.suggestion} manage={manage} /> : null}
      </section> : null}
      <section className="grid gap-2" aria-label={t('Energia')}><h3>{t('Energia')}</h3>
        {cost.energy ? <ul>{line('energia', pc, t('Conta de luz'), estimateText(energyCost(cost.energy, monthOf(now)), cost.energy.rates.at(-1)!.currency), t('estimado neste mês'))}</ul> : manage ? <Button size="sm" icon={Zap} className="justify-self-start" onClick={() => openSheet('energia', pc)}>{t('Estimar a energia')}</Button> : <Hint>{t('Não informado')}</Hint>}
      </section>
    </Sheet>
  )
}
