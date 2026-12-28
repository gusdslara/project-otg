import { entries, inBase, type Currency, type FinanceSettings, type MachineCost, type Totals } from '../../../../shared/finance'
import { openSheet } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { cash, dayText } from './money'

/** Um valor por moeda, e a energia sempre dita como estimativa: "R$ 50,00 + US$ 20,00 · energia R$ 8,00, estimativa". */
export function totalsText(totals: Totals, say = (paid: string) => paid): string {
  const list = entries(totals)
  const paid = list.filter(([, value]) => value.cents).map(([currency, value]) => cash(value.cents, currency)).join(' + '), energy = list.filter(([, value]) => value.estimated).map(([currency, value]) => cash(value.estimated, currency)).join(' + ')
  return [paid && say(paid), energy ? tr('energia {{value}}, estimativa', { value: energy }) : ''].filter(Boolean).join(' · ')
}
/** O que uma máquina custa: "R$ 50,00 por mês · energia R$ 8,00, estimativa". O medido ainda não é um mês inteiro, e a linha diz até quando ele vai. */
export const monthlyText = ({ monthly, compared }: Pick<MachineCost, 'monthly' | 'compared'>) => totalsText(monthly, value => compared?.counts === 'measured' ? tr('{{value}} neste mês, medido até {{day}}', { value, day: dayText(compared.until) }) : tr('{{value}} por mês', { value }))
/** Só a estimativa da energia, onde a própria linha já diz que é uma. */
export const estimateText = (totals: Totals, currency: Currency) => entries(totals).map(([each, value]) => cash(value.estimated, each)).join(' + ') || cash(0, currency)
/** Os totais grandes: uma linha por moeda, nunca somadas sozinhas. Com cotação informada, também o que se paga na moeda principal, com a data dela; a energia continua fora dele. */
export function Amounts({ totals, settings, className }: { totals: Totals; settings: FinanceSettings; className?: string }) {
  const t = useT()
  const list = entries(totals), paid = list.filter(([, value]) => value.cents), energy = list.filter(([, value]) => value.estimated)
  const foreign = list.some(([currency]) => currency !== settings.base), whole = inBase(totals, settings)
  return (
    <div className={cn('grid gap-0.5', className)}>
      {(paid.length ? paid : [[settings.base, { cents: 0 }] as const]).map(([currency, value]) => <strong key={currency} className="text-xl font-semibold leading-tight">{cash(value.cents, currency)}</strong>)}
      {energy.map(([currency, value]) => <span key={currency} className="text-sm text-muted">{t('+ {{value}} de energia, estimativa', { value: cash(value.estimated, currency) })}</span>)}
      {!foreign ? null : whole.missing.length ? <span className="text-xs text-muted">{t('Sem cotação de {{currencies}}, as moedas não são somadas.', { currencies: whole.missing.join(', ') })} <button type="button" className="hit text-accent hover:underline" onClick={() => openSheet('financeiro')}>{t('Ver cotações')}</button></span>
        : <span className="text-xs text-muted">{t('Tudo em {{currency}}: {{value}}, com a cotação que você informou em {{day}}.', { currency: settings.base, value: cash(whole.cents, settings.base), day: dayText(whole.oldest!) })}{whole.estimated ? ' ' + t('À parte, {{value}} de energia, estimativa.', { value: cash(whole.estimated, settings.base) }) : ''}</span>}
    </div>
  )
}
