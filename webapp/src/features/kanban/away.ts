import { isAsleep } from '@/features/cloud/moment'
import { awaiting } from '@/features/sessions/view'
import { heard } from '@/lib/heard'
import { msg, useT } from '@/lib/i18n'
import { cardSituation, provenInfo } from '@/lib/situations'
import type { Card, Situation } from '@/lib/types'
import { useMachine } from '@/live/machines'

/** De qual máquina é um card: onde a conversa dele roda ou, antes disso, onde está a pasta do projeto. */
export const cardMachine = (card: Card) => card.session?.host ?? card.project.host
/** Como o quadro diz que a máquina está calada. Ele não sabe o nome dela nem se foi parada: quem sabe é esta tela. */
const SILENT = msg('A máquina não responde agora.')
/** O quadro corta o motivo em 140 letras. Inteiro ele se traduz, e quem o mostra já limita as linhas. */
const whole = ({ situationText: short, flagReason: full }: Card) => short && full && short.endsWith('…') && full.replace(/\s+/g, ' ').startsWith(short.slice(0, -1)) ? full : short ?? full
/** O estado de um card pronto para a tela, no quadro, no resumo e nas listas. Máquina parada, ligando ou parando não é "Sem conexão": o card espera por ela. */
export function useCardState(card: Card, situation: Situation = cardSituation(card)) {
  const t = useT(), machine = useMachine(cardMachine(card) ?? ''), asleep = isAsleep(machine), given = whole(card)
  const text = given?.includes(SILENT) && (asleep || machine.state === 'offline') ? given.replace(SILENT, () => asleep ? t('{{machine}} não está ligada agora.', { machine: machine.name }) : t('{{machine}} está sem conexão.', { machine: machine.name })) : given && heard(given)
  return { situation, info: situation === 'offline' && asleep ? awaiting : provenInfo(situation, card.check), text }
}
