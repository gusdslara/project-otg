import { useMemo } from 'react'
import { useBoard } from '@/features/kanban/api'
import { useLanguage } from '@/lib/i18n'
import { useNow } from '@/lib/time'
import type { Fleet } from '@/live/hooks'
import { buildInbox } from './model'

/** O que espera, roda e terminou na frota recebida: a tela passa a filtrada; os selos do menu, a de todas as máquinas (useFleet(true)). */
export function useInbox(fleet: Fleet) {
  const board = useBoard()
  const now = useNow(60)
  const cards = board.data?.cards
  const { sessions, pending, offline } = fleet
  const language = useLanguage()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as frases saem traduzidas daqui: o idioma da conta pode chegar depois
  return useMemo(() => buildInbox({ sessions, pending, cards: cards ?? [], offline, now }), [sessions, pending, cards, offline, now, language])
}
