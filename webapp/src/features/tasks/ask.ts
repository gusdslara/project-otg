import { newSession } from '@/features/sessions/NewSession'
import type { MachineView } from '@/live/machines'

/** Quem pode levar uma dúvida da máquina a uma IA: precisa de conversa geral naquela máquina, ligada e na v3. */
export const mayAsk = (machine: Pick<MachineView, 'state' | 'outdated' | 'can'>) => machine.state === 'online' && !machine.outdated && machine.can.includes('sessions.write') && machine.can.includes('sessions.general')
/** Abre "Pedir algo" naquela máquina, com a pergunta e o fim da saída já escritos. Nada é enviado antes de a pessoa mandar. */
export function askAi(pc: string, question: string, output = '', lines = 60) {
  const tail = output.trimEnd().split('\n').slice(-lines).join('\n').slice(-6000)
  newSession({ pc, general: true, text: tail ? question + '\n\n```\n' + tail + '\n```' : question })
}
