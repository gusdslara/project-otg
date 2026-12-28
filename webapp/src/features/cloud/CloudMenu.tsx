import { CircleDollarSign, Cloud, Power, RotateCw, ScrollText, Square } from 'lucide-react'
import { MenuItem, MenuSeparator } from '@/components/ui/menu'
import { usePowerDialog } from '@/features/ops/PowerPreview'
import { attempt } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { tr, useT } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'
import { PROVIDER, startMachine, useCloudSend } from './data'
import { forcesRestart, isBilled, isResting } from './moment'

/** O provedor reinicia esta máquina, para esta pessoa: o menu não mostra dois "Reiniciar". */
export const cloudRestarts = ({ power }: Pick<MachineView, 'power'>) => Boolean(power?.provider) && power!.can.restart.reason !== null
/** Ligar, parar, reiniciar e ver o log do provedor, no menu do bloco. O que a pessoa não pode não aparece; o que não dá agora diz por quê. Sem provedor, só a oferta de conectar. */
export function CloudMenu({ machine }: { machine: MachineView }) {
  const t = useT(), send = useCloudSend(), ask = usePowerDialog(), { power } = machine
  if (!power) return null
  if (!power.provider) return machine.can.includes('machines.manage') && machine.role !== 'phone' ? <MenuItem icon={Cloud} onSelect={() => openSheet('nuvem', machine.id)}>{t('Conectar provedor')}</MenuItem> : null
  const { start, stop, restart, log } = power.can, why = (reason?: string | null) => reason ? tr(reason) : undefined, resting = isResting(power)
  return (
    <>
      {log.ready ? <MenuItem icon={ScrollText} onSelect={() => openSheet('logs', machine.id + '/' + PROVIDER)}>{t('Ver log do provedor')}</MenuItem> : null}
      {stop.reason === null && restart.reason === null && start.reason === null ? null : <MenuSeparator />}
      {resting && start.reason !== null ? <MenuItem icon={Power} disabled={!start.ready} hint={why(start.reason)} onSelect={() => void attempt(() => startMachine(send, machine))}>{t('Ligar a máquina')}</MenuItem> : null}
      {isBilled(power) && stop.reason !== null ? <MenuItem icon={CircleDollarSign} disabled={!stop.ready} hint={why(stop.reason)} onSelect={() => void ask(machine, 'stop')}>{t('Liberar a máquina')}</MenuItem> : null}
      {resting ? null : <>
        {restart.reason === null ? null : <MenuItem icon={RotateCw} danger disabled={!restart.ready} hint={why(restart.reason)} onSelect={() => void ask(machine, 'restart')}>{forcesRestart(machine) ? t('Forçar reinício') : t('Reiniciar a máquina')}</MenuItem>}
        {stop.reason === null ? null : <MenuItem icon={Square} danger disabled={!stop.ready} hint={why(stop.reason)} onSelect={() => void ask(machine, 'stop')}>{t('Parar a máquina')}</MenuItem>}
      </>}
    </>
  )
}
