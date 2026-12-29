import { clip, SHARP } from './messages.ts'

/** How the turn before ended with its request half done: another message went ahead of it, or the person pressed stop. */
export type Cut = 'next' | 'stop'

const MAX_EACH = 1500, MAX_REQUESTS = 5
const NEXT = [`Aviso do OTG, não da pessoa: a mensagem acima chegou com você ainda trabalhando e interrompeu o que estava em andamento. Interromper não é cancelar. Ficou pela metade:`,
  `Atenda primeiro a mensagem de agora. Depois volte ao que ficou pela metade e termine tudo, inclusive commit, push e publicação se foram pedidos, sem repetir o que já teve efeito. Só deixe de lado o que a mensagem de agora cancelar ou substituir, e diga isso na resposta.`] as const
const STOP = [`Aviso do OTG, não da pessoa: antes da mensagem acima ela parou o trabalho neste pedido:`,
  `Siga a mensagem de agora. Se ela pede para continuar, termine também esse pedido, sem repetir o que já teve efeito. Se ela trata de outra coisa, não retome o pedido parado por conta própria: diga no fim, em uma frase, o que ficou por fazer.`] as const

/** What the AI hears with a message that found a request half done. It goes like the instruction to sharpen: it is not the words of the person, and never comes back as if it were. */
export function unfinishedNote(requests: string[], cut: Cut): string {
  const [before, after] = cut === 'next' ? NEXT : STOP
  const said = requests.slice(-MAX_REQUESTS).map(text => '<pedido>\n' + clip(text.replaceAll(SHARP.close, ''), MAX_EACH).text + '\n</pedido>')
  return '\n\n' + SHARP.open + '\n' + [before, ...said, after].join('\n\n') + '\n' + SHARP.close
}
