import { useState } from 'react'
import type { ButtonProps } from '@/components/ui/button'
import { liveFor, queryClient } from '@/features/auth/access'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { errorText, request } from '@/lib/api'
import { heard } from '@/lib/heard'
import { tr } from '@/lib/i18n'
import type { Pending } from '@/lib/types'
import { keys } from '@/live/live'

export interface Option { id: string; label: string; kind?: string }
const variants: Record<string, ButtonProps['variant']> = { once: 'primary', session: 'tonal', always: 'tonal', deny: 'danger' }
export const isDeny = (o: Option) => o.kind === 'deny' || /deny|decline|reject|negar/i.test(o.id)
const isAllow = (o: Option) => /allow|accept|aprov|permit/i.test(o.id + o.label)
export const optionVariant = (option: Option): ButtonProps['variant'] => variants[option.kind ?? ''] ?? (isDeny(option) ? 'danger' : isAllow(option) ? 'primary' : 'outline')

/** Responder a um pedido da IA. A mesma regra no cartão curto do Painel e no completo da conversa. */
export function useDecide(item: Pending, pc: string) {
  const [sending, setSending] = useState(false)
  const decide = async (values: object) => {
    const live = liveFor(pc)
    if (!live) return
    setSending(true)
    try {
      await request(live.device, 'decision', { pending: item.id, ...values })
      await Promise.all([queryClient.invalidateQueries({ queryKey: keys.inventory(pc) }), queryClient.invalidateQueries({ queryKey: keys.session(pc, item.session) })])
    } catch (error) { toast(errorText(error), 'error') }
    finally { setSending(false) }
  }
  // Liberar para sempre não tem volta fácil pelo celular: um toque sem querer não pode bastar.
  const choose = (option: Option) => attempt(async () => {
    if (option.kind === 'always' && !await confirmDialog(tr(option.label) + '?', item.summary ? tr('A IA não vai mais pedir isto: {{command}}. Vale também para as próximas conversas.', { command: item.summary.slice(0, 160) }) : tr('A IA não vai mais pedir isto. Vale também para as próximas conversas.'), tr(option.label))) return
    await decide({ option: option.id })
  })
  return { sending, decide, choose }
}
/** O título de um pedido: o que o agente mandou ou, sem isso, o tipo. */
export const askTitle = (item: Pending) => { const first = item.questions?.[0]?.question; return item.kind === 'permission' ? heard(item.title ?? '') || tr('Permissão') : item.title && item.title !== first ? heard(item.title) : tr('Pergunta') }
