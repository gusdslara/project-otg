import { Wallet } from 'lucide-react'
import { deviceCents, machineCost, type Device } from '../../../../shared/finance'
import { openSheet } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import { monthlyText } from './Amounts'
import { useBook, useFinanceAccess } from './api'
import { cash, today } from './money'

/** "Grátis", "Comprado por R$ 3.200,00" ou "Montado, valor não informado". */
export function originText(device: Device): string {
  if (device.origin === 'free') return tr('Grátis')
  const cents = deviceCents(device)
  if (cents === null) return device.origin === 'built' ? tr('Montado, valor não informado') : tr('Comprado, valor não informado')
  const value = cash(cents, device.currency)
  return device.origin === 'built' ? tr('Montado por {{value}}', { value }) : tr('Comprado por {{value}}', { value })
}
/**
 * O custo de uma máquina em uma linha, no bloco e na página dela: quanto por mês e por quanto foi comprada. Toca e abre o detalhe ao lado.
 * Quem não vê o Financeiro não vê nada aqui, nem um traço: o pedido dos valores nem sai.
 */
export function MachineCost({ pc, line }: { pc: string; /** Numa linha só, cortada onde não cabe; entre 56 e 66rem, só o ícone: o detalhe abre ao lado. */ line?: boolean }) {
  const t = useT()
  const { manage } = useFinanceAccess(), { data } = useBook()
  if (!data) return null
  const cost = machineCost(data, pc, today()), monthly = monthlyText(cost)
  if (!cost.informed && !manage) return null
  const text = [monthly, cost.device ? originText(cost.device) : ''].filter(Boolean).join(' · ')
  return (
    <button type="button" data-cost={pc} title={line ? text : undefined} onClick={() => openSheet('custos', pc)} className="tap -mx-1 inline-flex min-w-0 items-center gap-1.5 justify-self-start rounded-lg px-1 pointer-coarse:min-w-11 text-left text-[0.8rem] text-muted hover:text-ink hover:underline">
      <Wallet className="size-3.5 shrink-0" aria-hidden /><span className={line ? 'min-w-0 truncate @min-[56rem]/page:@max-[66rem]/page:sr-only' : 'min-w-0'}><span className="sr-only">{t('Custo')}: </span>{text || (cost.informed ? t('Sem custo neste mês') : t('Informar custo'))}</span>
    </button>
  )
}
