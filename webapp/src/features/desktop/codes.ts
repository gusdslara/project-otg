import { tr } from '@/lib/i18n'

/** Os motivos do fim do canal. Os números são os de src/channel/codes.ts, e um teste compara os dois. */
export const CLOSED = { lost: 1011, taken: 4001, idle: 4002, stopped: 4003, ended: 4005, limit: 4008, access: 4403 } as const

export interface Ending { title: string; text: string; /** Quem perdeu a permissão não reconecta. */ final?: boolean }
export function ending(code: number, reason: string, minutes: number): Ending {
  switch (code) {
    case CLOSED.taken: return { title: tr('{{name}} assumiu a área de trabalho', { name: reason || tr('Outra pessoa') }), text: tr('O que estava aberto continua aberto lá.') }
    case CLOSED.idle: return { title: tr('Desligada por falta de uso'), text: tr('Ficou {{minutes}} min sem teclado nem mouse. Ligar de novo abre uma tela nova.', { minutes }) }
    case CLOSED.stopped: return { title: tr('A área de trabalho foi desligada'), text: tr('Ligar de novo abre uma tela nova.') }
    case CLOSED.ended: return { title: tr('A sessão gráfica terminou'), text: reason || tr('Ligar de novo abre uma tela nova.') }
    case CLOSED.limit: return { title: tr('A conexão chegou a 8 horas'), text: tr('O que estava aberto continua aberto lá.') }
    case CLOSED.access: return { title: tr('Seu acesso a esta tela terminou'), text: tr('Peça a quem administra esta máquina.'), final: true }
    default: return { title: tr('A conexão caiu'), text: tr('O que estava aberto continua aberto lá.') }
  }
}
