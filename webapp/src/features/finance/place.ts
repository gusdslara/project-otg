import { ELSEWHERE, type CostItem } from '../../../../shared/finance'
import { tr } from '@/lib/i18n'

/** De qual máquina é um custo. "Removida" é o que o servidor diz: não estar na lista da pessoa pode ser só falta de alcance. */
export function placeText({ machine, machineName, away }: Pick<CostItem, 'machine' | 'machineName' | 'away'>, machines: { id: string; name: string }[]): string {
  if (machine === null) return tr('Sem máquina')
  if (away === 'other' || machine === ELSEWHERE) return tr('Outros')
  const name = machines.find(item => item.id === machine)?.name ?? machineName ?? machine
  return away === 'removed' ? tr('{{name}} (removida)', { name }) : name
}
/** O nome de um custo ou aparelho; o que é de máquina fora do alcance não tem nome. */
export const nameText = ({ name, away }: Pick<CostItem, 'name' | 'away'>) => away === 'other' ? tr('Outros') : name
