import { Wallet } from 'lucide-react'
import { deviceCents, machineCost, type Device } from '../../../../shared/finance'
import { openSheet } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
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
 * O custo de uma máquina, no bloco e na página dela: quanto por mês e por quanto foi comprada. Quebra a linha em vez de cortar. Toca e abre o detalhe ao lado.
 * Quem não vê o Financeiro não vê nada aqui, nem um traço: o pedido dos valores nem sai.
 */
export function MachineCost({ pc, className }: { pc: string; className?: string }) {
  const t = useT()
  const { manage } = useFinanceAccess(), { data } = useBook()
  if (!data) return null
  const cost = machineCost(data, pc, today()), monthly = monthlyText(cost)
  if (!cost.informed && !manage) return null
  const text = [monthly, cost.device ? originText(cost.device) : ''].filter(Boolean).join(' · ')
  return (
    <button type="button" data-cost={pc} onClick={() => openSheet('custos', pc)} className={cn('tap -mx-1 inline-flex min-w-0 items-center gap-1.5 justify-self-start rounded-lg px-1 pointer-coarse:min-w-11 text-left text-[0.8rem] text-muted hover:text-ink hover:underline', className)}>
      <Wallet className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0"><span className="sr-only">{t('Custo')}: </span>{text || (cost.informed ? t('Sem custo neste mês') : t('Informar custo'))}</span>
    </button>
  )
}
