import { cliCommand, sshCliCommand, sshCommand, type Command, type SshPlace, type Talk } from '../../../../shared/commands'
import { openSheet } from '@/features/shell/sheets'
import { copy, toast } from '@/features/shell/feedback'
import { said } from '@/lib/heard'
import { msg, tr } from '@/lib/i18n'
import type { Session } from '@/lib/types'
import type { MachineView } from '@/live/machines'

/** Os comandos para ir ao terminal. Quem os monta e confere é shared/commands.ts; aqui eles só recebem o que a tela sabe da máquina e da conversa. */
type Where = Pick<MachineView, 'user' | 'address' | 'sshPort' | 'role'>
export const sshPlace = (machine: Where): SshPlace & { phone: boolean } => ({ user: machine.user, address: machine.address, port: machine.sshPort, phone: machine.role === 'phone' })
/** Quem não pode abrir um terminal da máquina também não recebe os comandos dela. */
export const mayCommand = (machine: Pick<MachineView, 'can'>) => machine.can.includes('terminal.open')

export interface Commands { /** Entrar na máquina, ir à pasta e abrir a conversa. */ direct: Command; /** O mesmo, para quem já está na máquina. */ inside: Command; ssh: Command }
export const commandsOf = (machine: Where, talk: Talk): Commands => ({ direct: sshCliCommand(sshPlace(machine), talk), inside: cliCommand(talk), ssh: sshCommand(sshPlace(machine)) })
export function sessionCommands(machine: Where, session: Pick<Session, 'agent' | 'providerId'>, path: string | null | undefined, running: boolean): Commands {
  // Sem o id, o comando abriria outra conversa, e não esta.
  if (!session.providerId) { const none = { why: { text: msg('A IA ainda não respondeu nesta conversa, então a CLI não a conhece.') } }; return { direct: none, inside: none, ssh: sshCommand(sshPlace(machine)) } }
  return commandsOf(machine, { agent: session.agent, path, id: session.providerId, ...(running ? { busy: tr('A IA trabalha nesta conversa pelo OTG. Enter abre mesmo assim; Ctrl+C desiste.') } : {}) })
}
export const whyNot = (command: Command) => 'why' in command ? said(command.why) : undefined
export function copyCommand(command: Command, running = false) {
  if ('why' in command) return toast(said(command.why), 'error')
  void copy(command.command, running ? tr('Copiado. A IA ainda trabalha nesta conversa pelo OTG: espere ela terminar.') : undefined)
}
export const openCommands = (pc: string, of?: { session: string } | { project: string }) => openSheet('comandos', pc + (!of ? '' : 'session' in of ? '/s/' + of.session : '/p/' + of.project))
