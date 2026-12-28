import { Globe } from 'lucide-react'
import { useState } from 'react'
import { Origin } from '@/components/Origin'
import { Button } from '@/components/ui/button'
import { kanban } from '@/features/kanban/api'
import { attempt, toast } from '@/features/shell/feedback'
import { tr, useT } from '@/lib/i18n'
import type { Card } from '@/lib/types'
import { usePerson } from '@/live/machines'
import { useNames, type NameRequest } from './data'
import { usePlan } from './PlanDialog'

/** O pedido de endereço que a IA deste card fez e ainda espera. O caderno é relido quando o card muda. */
export function useAddressRequest(card: Pick<Card, 'id' | 'flag' | 'hold'>): NameRequest | undefined {
  const asks = card.flag === 'needs_you' && card.hold === 'question'
  return useNames(asks).data?.requests.find(item => asks && item.card === card.id)
}
/** O que o topo do card diz enquanto espera a aprovação. A frase do quadro vem pronta em português, e fala de comentar, que aqui não aprova nada. */
export function AddressWait({ request }: { request: NameRequest }) {
  const t = useT()
  return <p className="text-sm [overflow-wrap:anywhere]">{t('A IA pediu o endereço {{name}}. Aprove, ou deixe o card seguir sem ele.', { name: request.name })}</p>
}
/** O nome, para onde aponta e, à parte, o que a IA escreveu. Aprovar abre a prévia que o painel calcula na hora; o texto da IA nunca entra nela. */
export function AddressRequest({ card, request }: { card: Card; request: NameRequest }) {
  const t = useT()
  const plan = usePlan()
  const person = usePerson()
  const [busy, setBusy] = useState(false)
  const reason = request.reason.trim()
  const why = reason ? <Reason text={reason} /> : null
  const skip = () => attempt(async () => { setBusy(true); try { await kanban('cards/' + card.id + '/action', { action: 'resume' }); toast(tr('O card segue sem o endereço.')) } finally { setBusy(false) } })
  return (
    <div data-address-request={request.id} className="grid gap-2">
      <p className="flex min-w-0 items-start gap-1.5 text-sm"><Globe className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><span className="min-w-0"><span className="block text-[0.8rem] text-muted">{t('Endereço pedido')}</span><strong className="font-mono text-[0.85rem] font-medium [overflow-wrap:anywhere]">{request.name}</strong></span></p>
      <div className="grid gap-0.5 text-[0.8rem] text-muted">{t('Aponta para')}<Origin pc={request.machine} /></div>
      {why}
      <div className="relative z-1 mt-1 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void plan({ action: 'approve', request: request.id }, { verb: t('Aprovar'), done: t('Endereço aprovado. O card continua sozinho.'), pc: request.machine, children: why })}>{t('Aprovar')}</Button>
        {person.can('cards.manage') ? <Button size="sm" busy={busy} onClick={() => void skip()}>{t('Seguir sem o endereço')}</Button> : null}
      </div>
    </div>
  )
}
function Reason({ text }: { text: string }) {
  const t = useT()
  return <figure className="grid gap-0.5 border-l-2 pl-2.5"><figcaption className="text-[0.75rem] text-muted">{t('O que a IA escreveu')}</figcaption><blockquote className="line-clamp-4 text-sm [overflow-wrap:anywhere]">{text}</blockquote></figure>
}
