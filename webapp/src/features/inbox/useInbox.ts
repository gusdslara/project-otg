import { useMemo } from 'react'
import { useBoard } from '@/features/kanban/api'
import { useNow } from '@/lib/time'
import type { Fleet } from '@/live/hooks'
import { buildInbox } from './model'

/** A Entrada pronta, com os PCs já filtrados: a tela e os selos do menu contam pela mesma lista. */
export function useInbox(fleet: Fleet) {
  const board = useBoard()
  const now = useNow(60)
  const cards = board.data?.cards
  const { sessions, pending, offline } = fleet
  return useMemo(() => buildInbox({ sessions, pending, cards: cards ?? [], offline, now }), [sessions, pending, cards, offline, now])
}
