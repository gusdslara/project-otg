import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Hint } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { SshStep, type Reached } from '@/features/machines/add/SshStep'
import { attempt, openDialog } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import type { SshTarget } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { useDevices } from '@/live/hooks'
import { useMachines, type MachineView } from '@/live/machines'

/** Um jeito de entrar por ssh na máquina da conversa: com a chave ou o ssh-agent de "from", que é quem abre o terminal. */
export interface Door { key: string; from: MachineView; device: Device; target: SshTarget }
const doorKey = (from: string, target: string) => from + '/' + target

/**
 * O terminal do OTG herda a conta e as travas do serviço: sem sudo, por exemplo. Por ssh a sessão é a de um login comum. Quem guarda a
 * chave é outra máquina da pessoa, e não a da conversa, onde a IA também a usaria.
 */
export function useDoors(pc: string, chosen: string | null) {
  const devices = useDevices(), { machines } = useMachines()
  const machine = machines.find(item => item.id === pc)
  const deviceOf = (id: string) => devices.find(item => item.id === id)
  const near = machines.filter(item => item.state === 'online' && !item.outdated && item.role !== 'phone' && item.can.includes('terminal.open') && deviceOf(item.id))
  const lists = useQueries({ queries: near.map(from => ({ queryKey: ['ssh', from.id], retry: false, staleTime: 60_000, queryFn: ({ signal }: { signal: AbortSignal }) => request<{ items: SshTarget[] }>(deviceOf(from.id)!, 'ssh', undefined, { signal, password: false }) })) })
  const doors: Door[] = near.flatMap((from, index) => (lists[index]?.data?.items ?? [])
    // Sem a máquina no cadastro (o host é antigo, ou foi feito em outra tela): vale o endereço, ou o que a pessoa já escolheu aqui.
    .filter(item => item.machine ? item.machine === pc : (machine?.address !== undefined && item.address === machine.address) || doorKey(from.id, item.id) === chosen)
    .map(target => ({ key: doorKey(from.id, target.id), from, device: deviceOf(from.id)!, target })))
  // A própria máquina por último: a chave de quem está fora dela é a que a pessoa costuma usar.
  const keepers = near.filter(item => item.can.includes('machines.manage')).sort((a, b) => Number(a.id === pc) - Number(b.id === pc))
  return { machine, doors, keepers, settled: lists.every(list => !list.isPending) }
}

function NewDoor({ machine, keepers, onDone, onCancel }: { machine: MachineView; keepers: MachineView[]; onDone(door: Door): void; onCancel(): void }) {
  const t = useT(), devices = useDevices(), queries = useQueryClient()
  const [reached, setReached] = useState<Reached>(), [busy, setBusy] = useState(false)
  const deviceOf = (id: string) => devices.find(item => item.id === id)
  const save = () => attempt(async () => {
    const device = reached && deviceOf(reached.from), from = keepers.find(item => item.id === reached?.from)
    if (!device || !from) return
    const { address, user, port, fingerprint } = reached.probe.target
    setBusy(true)
    try {
      const answer = await request<{ items: SshTarget[] }>(device, 'ssh', { action: 'save', name: machine.name.slice(0, 60), address, user, port, fingerprint, machine: machine.id }, { timeout: 45_000 })
      const target = answer.items.find(item => item.address === address && item.port === port && item.user === user)
      queries.setQueryData(['ssh', from.id], answer)
      if (target) onDone({ key: doorKey(from.id, target.id), from, device, target })
    } finally { setBusy(false) }
  })
  return (
    <Dialog title={t('Entrar em {{machine}} por ssh', { machine: machine.name })} onClose={onCancel} footer={<>
      <Button variant="ghost" onClick={onCancel}>{t('Cancelar')}</Button>
      <Button variant="primary" busy={busy} disabled={!reached?.checked} onClick={() => void save()}>{t('Salvar e entrar')}</Button></>}>
      <div className="grid gap-3">
        <Hint>{t('A chave continua na máquina que já a tem. Nada é copiado para {{machine}}.', { machine: machine.name })}</Hint>
        <SshStep machines={keepers} deviceOf={deviceOf} reached={reached} onReached={setReached} entry={{ address: machine.address, port: machine.sshPort }} />
      </div>
    </Dialog>
  )
}
/** Cadastra um acesso por ssh a esta máquina e o devolve, ou null se a pessoa desistiu. */
export const addDoor = (machine: MachineView, keepers: MachineView[]) => openDialog<Door | null>(null, (finish, cancel) => <NewDoor machine={machine} keepers={keepers} onDone={finish} onCancel={cancel} />)
export const doorName = (door: Door, machine: string) => (door.target.user + '@' + machine).slice(0, 60)
export const doorHint = (door: Door) => tr('Login comum, com a chave de {{machine}}', { machine: door.from.name })
