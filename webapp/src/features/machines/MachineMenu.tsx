import { Copy, Ellipsis, ExternalLink, Monitor, Pencil, Power, RotateCw, ShieldCheck, SquareTerminal, Wrench } from 'lucide-react'
import { useNavigate } from 'react-router'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { CloudMenu, cloudRestarts } from '@/features/cloud/CloudMenu'
import { isAway } from '@/features/cloud/moment'
import { commandsOf, copyCommand, mayCommand, openCommands } from '@/features/commands/commands'
import { runOp } from '@/features/ops/run'
import { copy } from '@/features/shell/feedback'
import { machinePath } from '@/features/shell/nav'
import { openSheet } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'
import { lookDialog } from './look'
import { opsLock } from './UnitRow'

/** A área de trabalho abre daqui: a pessoa pode e a máquina tem uma, ligada. */
export const hasScreen = (machine: MachineView) => machine.state === 'online' && !isAway(machine) && machine.can.includes('desktop.open') && Boolean(machine.features?.desktop?.ready)

/** O menu de uma máquina, igual no Painel e na página dela. Quem só vê o nome não tem o que fazer aqui. compact: na fileira de ações do cartão. */
export function MachineMenu({ machine, compact }: { machine: MachineView; compact?: boolean }) {
  const t = useT()
  const navigate = useNavigate()
  if (!machine.can.includes('machines.view')) return null
  const label = t('Ações de {{title}}', { title: machine.name })
  const v3 = machine.state === 'online' && !machine.outdated
  const lock = opsLock(machine)
  const { ssh } = commandsOf(machine, { agent: '' })
  return (
    <Menu label={label} trigger={<IconButton icon={Ellipsis} label={label} className={compact ? '-mr-1.5 pointer-fine:size-8' : '-mr-1.5 pointer-fine:-mt-0.5'} />}>
      <MenuItem icon={ExternalLink} onSelect={() => void navigate(machinePath(machine.id))}>{t('Abrir a máquina')}</MenuItem>
      {hasScreen(machine) ? <MenuItem icon={Monitor} onSelect={() => void navigate(machinePath(machine.id) + '/tela')}>{t('Área de trabalho')}</MenuItem> : null}
      {machine.can.includes('machines.manage') ? <MenuItem icon={Pencil} onSelect={() => void lookDialog(machine)}>{t('Nome e ícone')}</MenuItem> : null}
      {machine.address || mayCommand(machine) ? <MenuSeparator /> : null}
      {machine.address ? <MenuItem icon={Copy} onSelect={() => void copy(machine.address!)}>{t('Copiar só o IP')}</MenuItem> : null}
      {mayCommand(machine) ? 'why' in ssh ? <MenuItem icon={SquareTerminal} onSelect={() => openCommands(machine.id)}>{t('Entrar por ssh')}</MenuItem>
        : <MenuItem icon={Copy} onSelect={() => copyCommand(ssh)}>{t('Copiar o comando ssh')}</MenuItem> : null}
      <MenuSeparator />
      {v3 ? <>
        <MenuItem icon={Wrench} onSelect={() => void navigate(machinePath(machine.id, 'ferramentas'))}>{t('Ferramentas')}</MenuItem>
        <MenuItem icon={ShieldCheck} onSelect={() => void navigate(machinePath(machine.id, 'seguranca'))}>{t('Segurança')}</MenuItem>
      </> : null}
      {isAway(machine) ? null : <MenuItem icon={RotateCw} onSelect={() => openSheet('conectar', machine.id)}>{machine.state === 'online' ? t('Atualizar o OTG') : t('Reconectar')}</MenuItem>}
      <CloudMenu machine={machine} />
      {v3 && machine.can.includes('system.manage') && !cloudRestarts(machine) ? <><MenuSeparator /><MenuItem icon={Power} danger disabled={Boolean(lock)} hint={lock} onSelect={() => void runOp(machine, 'machine.reboot', { when: 'now' })}>{t('Reiniciar a máquina')}</MenuItem></> : null}
    </Menu>
  )
}
