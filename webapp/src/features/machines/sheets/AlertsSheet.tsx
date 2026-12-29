import { Wrench } from 'lucide-react'
import { Problem } from '@/components/Problem'
import { Button } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { attempt, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { request } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { useInventory } from '@/live/hooks'
import { useMachine, type MachineView } from '@/live/machines'
import { useMachineNow } from '@/live/reads'
import { AlertItem, AlertsAge } from '../AlertItem'
import { useAlerts } from '../alerts'
import { Quiet } from '../MachineBlock'
import { Trouble, Waiting } from '../state'

/** Desligada, a correção automática é oferecida onde ela faz falta. */
function MendOffer({ machine }: { machine: MachineView }) {
  const t = useT()
  const { data, refetch } = useInventory(machine.id)
  if (data?.settings?.mend !== 'off' || machine.state !== 'online' || !machine.can.includes('settings.manage')) return null
  const turnOn = () => attempt(async () => {
    const device = liveFor(machine.id)?.device
    if (!device) return
    await request(device, 'settings', { key: 'mend', value: 'on' })
    toast(tr('Ligado. O OTG começa em alguns minutos.'))
    await refetch()
  })
  return (
    <div className="mt-4 grid gap-2 border-t pt-4">
      <p className="text-sm text-muted">{t('Uma IA escolhe a correção, outra revisa os comandos, e só rodam operações de uma lista curta: religar serviço, limpar cache, criar swap e instalar correções de segurança. O resto espera você.')}</p>
      <Button className="justify-self-start" onClick={() => void turnOn()}><Wrench />{t('Corrigir avisos sozinho')}</Button>
    </div>
  )
}

/** lado=avisos:<máquina>: todos os avisos, com a ação de cada um e "Está certo assim". "Nenhum aviso" só depois de a máquina dizer isso. */
export default function AlertsSheet({ pc }: SheetProps) {
  const t = useT()
  const machine = useMachine(pc)
  const fresh = useMachineNow(pc)
  const alerts = useAlerts(machine, fresh.data?.alerts ?? machine.alerts)
  return (
    <Sheet title={t('Avisos')} pc={pc}>
      {machine.outdated || (machine.state !== 'online' && !alerts.length) ? <Problem error={undefined} pc={pc} />
        : alerts.length ? <><AlertsAge machine={machine} /><ul className="grid gap-2">{alerts.map(alert => <AlertItem key={alert.id} machine={machine} alert={alert} />)}</ul><MendOffer machine={machine} /></>
        : fresh.error ? <Trouble error={fresh.error} pc={pc} what={t('Não deu para ler os avisos.')} retry={fresh.refetch} /> : !fresh.data ? <Waiting /> : <Quiet>{t('Nenhum aviso nesta máquina.')}</Quiet>}
    </Sheet>
  )
}
