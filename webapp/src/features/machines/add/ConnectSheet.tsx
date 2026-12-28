import { ConnectPc } from '@/features/settings/ConnectPcPage'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { useMachine } from '@/live/machines'

/** lado=conectar:<máquina>: como conectar uma máquina já cadastrada, ou atualizar o OTG dela. */
export default function ConnectSheet({ pc }: SheetProps) {
  const t = useT()
  const machine = useMachine(pc)
  return <Sheet title={machine.state === 'online' ? t('Atualizar o OTG em {{machine}}', { machine: machine.name }) : t('Conectar {{machine}}', { machine: machine.name })} pc={pc}><ConnectPc pc={pc} /></Sheet>
}
