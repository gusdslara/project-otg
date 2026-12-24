import { agentChoice } from '@/lib/agents'
import type { AgentInfo, AttachmentKind } from '@/lib/types'

const KINDS: Record<AttachmentKind, string> = { image: 'imagem', audio: 'áudio', video: 'vídeo', pdf: 'PDF', file: 'arquivo' }
/** O nome de um tipo de anexo, como a tela escreve. */
export const kindName = (kind: AttachmentKind): string => KINDS[kind] ?? kind
/** "imagem, PDF e arquivo". */
export const listed = (items: string[]) => items.length > 1 ? items.slice(0, -1).join(', ') + ' e ' + items.at(-1) : items[0] ?? ''

/**
 * O que o agente escolhido faz neste PC, em uma linha, para a pessoa saber antes de começar.
 * Um PC antigo não informa capabilities: aí não há o que dizer e nada é inventado.
 */
export function capabilityNote(agent: AgentInfo | undefined): string | undefined {
  const capabilities = agent?.capabilities
  if (!agent || !capabilities) return undefined
  const choice = agentChoice(agent)
  if (!choice.enabled) return agent.name + ' neste PC: ' + choice.reason
  const cards = capabilities.cards.coder && capabilities.cards.reviewer ? 'programa e revisa cards' : capabilities.cards.coder ? 'programa cards' : capabilities.cards.reviewer ? 'revisa cards' : 'não trabalha em cards' + (capabilities.cards.reason ? ' (' + capabilities.cards.reason.replace(/\.$/, '') + ')' : '')
  return agent.name + ' neste PC: ' + [
    capabilities.attachments.length ? 'recebe ' + listed(capabilities.attachments.map(kindName)) : 'não recebe anexos',
    capabilities.questions ? 'faz perguntas' : 'não faz perguntas por aqui',
    capabilities.plan ? 'planeja antes de mexer' : 'sem modo de plano',
    cards,
  ].join(' · ') + '.'
}
