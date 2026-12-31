import { ClipboardCopy, Copy, SquareTerminal } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { useT } from '@/lib/i18n'
import type { Session } from '@/lib/types'
import type { MachineView } from '@/live/machines'
import { copyCommand, mayCommand, openCommands, sessionCommands, whyNot } from './commands'

/** No cabeçalho da conversa, quando ele é largo: copiar o que leva a ela no terminal, sem abrir mais nada. No estreito, o botão tomaria o lugar do endereço da máquina, e o caminho é o menu da conversa. */
export function CommandMenu({ machine, session, path, running }: { machine: MachineView; session: Session; path?: string | null; running: boolean }) {
  const t = useT()
  if (!mayCommand(machine)) return null
  const { direct, inside, ssh } = sessionCommands(machine, session, path, running), label = t('Continuar no terminal')
  const item = (text: string, command: typeof ssh) => <MenuItem icon={Copy} disabled={'why' in command} hint={whyNot(command)} onSelect={() => copyCommand(command, running)}>{text}</MenuItem>
  return (
    <Menu label={label} trigger={<IconButton icon={ClipboardCopy} label={label} className="hidden @xl:inline-flex" />}>
      {item(t('Copiar o ssh que já abre a conversa'), direct)}
      {item(t('Copiar o comando para quem está na máquina'), inside)}
      {item(t('Copiar o comando ssh'), ssh)}
      <MenuSeparator />
      <MenuItem icon={SquareTerminal} onSelect={() => openCommands(machine.id, { session: session.id })}>{t('Ver os comandos')}</MenuItem>
    </Menu>
  )
}
