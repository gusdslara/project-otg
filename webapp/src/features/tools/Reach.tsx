import { Eye, Lock, Unplug, type LucideIcon } from 'lucide-react'
import { Empty } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { opsLock } from '@/features/machines/UnitRow'
import { requestAccess } from '@/features/shell/request-access'
import type { Capability } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'

/** Uma aba sem o que mostrar porque a máquina não responde ou tem um OTG antigo. O motivo e o botão já estão no aviso de cima. */
export function Away({ machine, icon, title }: { machine: MachineView; icon: LucideIcon; /** O que apareceria aqui. */ title: string }) {
  const t = useT()
  return <Empty icon={machine.state === 'online' ? icon : Unplug} title={title}>{machine.state === 'waiting' ? t('Aparece depois de instalar o OTG nela.') : machine.state === 'online' ? t('Aparece depois de atualizar o OTG dela.') : t('Volta quando ela conectar.')}</Empty>
}

/** Por que os botões não estão: o acesso da pessoa só alcança ler, ou a máquina não aceita operações. */
export function Reach({ machine, needs, lock = opsLock(machine) }: { machine: MachineView; needs: Capability; /** O motivo, quando não é só a trava das operações. */ lock?: string }) {
  const t = useT()
  const sees = !machine.can.includes(needs)
  if (!lock && !sees) return null
  const Icon = sees ? Eye : machine.state === 'online' ? Lock : Unplug
  return (
    <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-surface-2 px-3 py-2 text-sm">
      <Icon className="size-4 shrink-0 text-muted" aria-hidden /><p className="min-w-0 flex-1 basis-52">{sees ? t('Você vê esta parte, mas não muda nada nela.') : lock}</p>
      {sees ? <Button size="sm" onClick={() => void requestAccess(machine.id, needs)}>{t('Pedir acesso')}</Button> : null}
    </div>
  )
}
