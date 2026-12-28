import { agentChoice } from '@/lib/agents'
import { msg, tr } from '@/lib/i18n'
import type { AgentInfo, AttachmentKind, Inventory } from '@/lib/types'

const KINDS: Record<AttachmentKind, string> = { image: msg('imagem'), audio: msg('áudio'), video: msg('vídeo'), pdf: 'PDF', file: msg('arquivo') }
/** O nome de um tipo de anexo, como a tela escreve. */
export const kindName = (kind: AttachmentKind): string => tr(KINDS[kind] ?? kind)
/** "imagem, PDF e arquivo". */
export const listed = (items: string[]) => items.length > 1 ? tr('{{list}} e {{last}}', { list: items.slice(0, -1).join(', '), last: items.at(-1) }) : items[0] ?? ''

/** O que um agente recebe nesta máquina, e o que vídeo e som viram para ele. */
export interface Accepts { agent: string; kinds: AttachmentKind[]; video?: string; audio?: string }
/**
 * O Claude não vê vídeo nem ouve: a máquina manda até 8 quadros e a fala por escrito (src/uploads.ts). A fala só vai quando a
 * transcrição está ligada; uma máquina que não informa isso não ganha promessa nenhuma. undefined: OTG antigo, nada a barrar.
 */
export function acceptsOf(agent: AgentInfo | undefined, inventory: Pick<Inventory, 'settings' | 'capabilities'> | undefined): Accepts | undefined {
  if (!agent?.capabilities) return undefined
  const base = { agent: agent.name, kinds: agent.capabilities.attachments }
  const speech = inventory?.settings?.effective?.transcription
  if (agent.id !== 'claude' || speech === undefined) return base
  const of = { agent: 'Claude' }, deaf = tr('{{agent}} recebe só o arquivo, sem a fala: esta máquina não transcreve áudio.', of)
  // Sem o ffmpeg não há quadros nem fala.
  if (inventory?.capabilities?.images?.ready === false) return { ...base, video: tr('{{agent}} recebe só o arquivo: falta o ffmpeg nesta máquina para tirar quadros.', of), audio: deaf }
  return speech === null ? { ...base, video: tr('{{agent}} recebe até 8 quadros, sem a fala: esta máquina não transcreve áudio.', of), audio: deaf }
    : { ...base, video: tr('{{agent}} recebe até 8 quadros e a fala por escrito.', of), audio: tr('{{agent}} recebe a fala por escrito.', of) }
}

/**
 * O que o agente escolhido faz nesta máquina, em uma linha, para a pessoa saber antes de começar.
 * Uma máquina antiga não informa capabilities: aí não há o que dizer e nada é inventado.
 */
export function capabilityNote(agent: AgentInfo | undefined): string | undefined {
  const capabilities = agent?.capabilities
  if (!agent || !capabilities) return undefined
  const choice = agentChoice(agent)
  if (!choice.enabled) return tr('{{agent}} nesta máquina: {{what}}', { agent: agent.name, what: choice.reason })
  const cards = capabilities.cards.coder && capabilities.cards.reviewer ? tr('programa e revisa cards') : capabilities.cards.coder ? tr('programa cards') : capabilities.cards.reviewer ? tr('revisa cards') : tr('não trabalha em cards') + (capabilities.cards.reason ? ' (' + capabilities.cards.reason.replace(/\.$/, '') + ')' : '')
  return tr('{{agent}} nesta máquina: {{what}}', { agent: agent.name, what: [
    capabilities.attachments.length ? tr('recebe {{list}}', { list: listed(capabilities.attachments.map(kindName)) }) : tr('não recebe anexos'),
    capabilities.questions ? tr('faz perguntas') : tr('não faz perguntas por aqui'),
    capabilities.plan ? tr('planeja antes de mexer') : tr('sem modo de plano'),
    cards,
  ].join(' · ') + '.' })
}
