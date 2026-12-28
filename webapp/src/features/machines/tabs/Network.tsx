import { Network } from 'lucide-react'
import { AddressSection } from '@/features/dev/AddressSection'
import { Away, Reach } from '@/features/tools/Reach'
import { useT } from '@/lib/i18n'
import { useDevice, useFleet } from '@/live/hooks'
import type { MachineTabProps } from '../MachinesPage'
import { opsLock } from '../UnitRow'
import { PortsSection, UrlsSection } from './NetworkPorts'
import { NetworkRuntime } from './NetworkRuntime'

/** O que responde de fora, os endereços, o que escuta aqui dentro, os túneis e os nomes. Uma máquina 0.3.1 só tem as três últimas partes, e os contêineres. */
export default function NetworkTab({ machine }: MachineTabProps) {
  const t = useT()
  const device = useDevice(machine.id)
  const fleet = useFleet(true)
  if (!device || machine.state !== 'online') return <><Away machine={machine} icon={Network} title={t('Portas, endereços e túneis desta máquina')} /><AddressSection machine={machine} /></>
  return (
    <div className="grid max-w-5xl gap-7">
      <Reach machine={machine} needs="runtime.run" />
      {machine.outdated ? null : <div className="grid items-start gap-7 @min-[60rem]/page:grid-cols-2"><PortsSection machine={machine} /><UrlsSection machine={machine} /></div>}
      <AddressSection machine={machine} />
      <NetworkRuntime device={device} projects={fleet.inventories.get(machine.id)?.projects ?? []} can={machine.can} lock={opsLock(machine)} containers={machine.outdated} />
    </div>
  )
}
