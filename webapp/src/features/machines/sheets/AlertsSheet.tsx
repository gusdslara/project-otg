import { Problem } from '@/components/Problem'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { useMachine } from '@/live/machines'
import { useMachineNow } from '@/live/reads'
import { AlertItem, AlertsAge } from '../AlertItem'
import { useAlerts } from '../alerts'
import { Quiet } from '../MachineBlock'
import { Trouble, Waiting } from '../state'

/** lado=avisos:<máquina>: todos os avisos, com a ação de cada um e "Está certo assim". "Nenhum aviso" só depois de a máquina dizer isso. */
export default function AlertsSheet({ pc }: SheetProps) {
  const t = useT()
  const machine = useMachine(pc)
  const fresh = useMachineNow(pc)
  const alerts = useAlerts(machine, fresh.data?.alerts ?? machine.alerts)
  return (
    <Sheet title={t('Avisos')} pc={pc}>
      {machine.outdated || (machine.state !== 'online' && !alerts.length) ? <Problem error={undefined} pc={pc} />
        : alerts.length ? <><AlertsAge machine={machine} /><ul className="grid gap-2">{alerts.map(alert => <AlertItem key={alert.id} machine={machine} alert={alert} />)}</ul></>
        : fresh.error ? <Trouble error={fresh.error} pc={pc} what={t('Não deu para ler os avisos.')} retry={fresh.refetch} /> : !fresh.data ? <Waiting /> : <Quiet>{t('Nenhum aviso nesta máquina.')}</Quiet>}
    </Sheet>
  )
}
