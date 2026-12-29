import { Code, Laptop, PowerOff, Rocket, Smartphone, Unplug, type LucideIcon } from 'lucide-react'
import { Copy } from '@/components/Copy'
import { awayLabel, isAsleep } from '@/features/cloud/moment'
import type { MachineRole } from '@/lib/contract'
import { msg, useT } from '@/lib/i18n'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import { useMachine, type MachineView } from '@/live/machines'

export const machineRoles: Record<MachineRole, { label: string; icon: LucideIcon }> = {
  dev: { label: msg('Desenvolvimento'), icon: Code }, deploy: { label: msg('Deploy'), icon: Rocket }, other: { label: msg('Outra'), icon: Laptop }, phone: { label: msg('Celular'), icon: Smartphone },
}
/** IPv6 mostra os dois primeiros grupos e o último; copiar leva o endereço inteiro. */
export function shortAddress(address: string): string {
  if (!address.includes(':')) return address
  const groups = address.split(':').filter(Boolean)
  return groups.length > 3 ? groups[0] + ':' + groups[1] + ':…:' + groups.at(-1) : address
}
type Where = Pick<MachineView, 'name' | 'role' | 'state' | 'user' | 'address' | 'can' | 'power'>
export const fullAddress = (machine: Pick<Where, 'user' | 'address'>) => (machine.user ? machine.user + '@' : '') + (machine.address ?? '')

/** O endereço em texto, para dicas e menus, já com a escolha de esconder. Vazio para quem não pode ver ou quando a máquina não informa. */
export const whereText = (machine: Where, hide: boolean) => !machine.can.includes('machines.view') || !machine.address ? '' : (machine.user ? machine.user + '@' : '') + (hide ? '•••' : shortAddress(machine.address))

/** usuário@IP, para copiar. Quem não tem machines.view não recebe o endereço, e nada aparece no lugar. */
export function Address({ machine, still, className }: { machine: Where; still?: boolean; className?: string }) {
  const t = useT()
  const { hideAddresses } = usePrefs()
  if (!machine.can.includes('machines.view')) return null
  const look = cn('font-mono text-[0.76rem] text-muted', className)
  const user = machine.user ? <span className="min-w-0 truncate">{machine.user}</span> : null
  if (!machine.address) return <span className={cn('inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5', look)}>{machine.user ? <span className="truncate">{machine.user}@</span> : null}<span className="font-sans">{t('endereço não informado')}</span></span>
  const shown = hideAddresses ? '•••' : shortAddress(machine.address)
  if (still) return <span className={cn('inline-flex min-w-0 max-w-full items-center', look)}>{user}<span className="shrink-0">{machine.user ? '@' : ''}{shown}</span></span>
  return (
    <Copy value={fullAddress(machine)} label={hideAddresses ? t('Copiar o endereço de {{machine}}', { machine: machine.name }) : undefined} className={look}>
      {user}<span className={cn('shrink-0', machine.user && '-ml-1')}>{machine.user ? '@' : ''}{shown}</span>
    </Copy>
  )
}

/** O nome da máquina com o ícone do papel, para onde só o nome cabe: barra lateral, abas e listas de escolha. */
export function MachineName({ machine, className }: { machine: Pick<Where, 'name' | 'role' | 'state'> & Pick<MachineView, 'power'>; className?: string }) {
  const t = useT()
  const role = machineRoles[machine.role] ?? machineRoles.other
  const away = machine.state !== 'online'
  const Icon = away ? isAsleep(machine) ? PowerOff : Unplug : role.icon
  return (
    <span className={cn('inline-flex max-w-full shrink-0 items-center gap-1.5 font-medium', className)}>
      <Icon className="size-3.5 shrink-0 text-muted" role="img" aria-label={t(role.label)} /><span className="min-w-0 truncate">{machine.name}</span>
      {away ? <span className="shrink-0 whitespace-nowrap font-normal text-muted">{t(awayLabel(machine))}</span> : null}
    </span>
  )
}

/**
 * De onde é um item: máquina, usuário e IP. Todo cartão tem um.
 *
 *   <Origin pc={row.pc} />            // pela máquina, com o que o relay e o host contam dela
 *   <Origin machine={machine} />
 *
 * still: só leitura, para o cartão que já tem o próprio botão de copiar o ssh; dois "copiar" lado a lado confundem.
 * Quando não cabe, o endereço desce para a linha de baixo; só o usuário é cortado, nunca o IP nem o nome da máquina.
 */
export function Origin({ pc, machine, still, className }: { still?: boolean; className?: string } & ({ pc: string; machine?: undefined } | { machine: Where; pc?: undefined })) {
  return machine ? <Badge machine={machine} still={still} className={className} /> : <Known pc={pc!} still={still} className={className} />
}
const Known = ({ pc, ...rest }: { pc: string; still?: boolean; className?: string }) => <Badge machine={useMachine(pc)} {...rest} />
const Badge = ({ machine, still, className }: { machine: Where; still?: boolean; className?: string }) => (
  <span data-origin={machine.name} className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.8rem]', className)}><MachineName machine={machine} /><Address machine={machine} still={still} /></span>
)
