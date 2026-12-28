import { TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { machinePath } from '@/features/shell/nav'
import { OPERATIONS } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { known } from '@/lib/measures'
import { useMetrics, type MachineView } from '@/live/machines'

/** "Sem swap [Configurar]", ao lado da memória: é o que derruba processo quando ela acaba. */
export function SwapGap({ machine }: { machine: MachineView }) {
  const t = useT()
  const swap = known(useMetrics(machine)?.swap)
  if (!swap || swap.total) return null
  // Só quando dá para criar agora: com a permissão, a máquina no ar e as operações dela destravadas.
  const canCreate = machine.can.includes(OPERATIONS['swap.create'].can) && machine.state === 'online' && !machine.outdated && machine.features?.ops.ready !== false
  return <p data-tone="warn" className="flex items-center gap-2 rounded-lg bg-tone-soft px-3 py-2 text-sm"><TriangleAlert className="size-4 shrink-0 text-tone" aria-hidden /><span className="flex-1">{t('Sem swap')}</span>{canCreate ? <Link to={machinePath(machine.id, 'seguranca')} className="hit text-[0.82rem] font-semibold text-tone-ink hover:underline">{t('Configurar')}</Link> : null}</p>
}
