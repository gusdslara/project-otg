import { useT } from '@/lib/i18n'
import type { Card } from '@/lib/types'
import { bare, serverFor, useDev } from './data'
import { AddressRequest, useAddressRequest } from './AddressRequest'
import { OpenAddress } from './OpenAddress'

/** Na conversa: o endereço do servidor de dev dela, em um toque. Só aparece com ele ligado; sem espaço, fica só o ícone. */
export function SessionAddress({ pc, project, session, card }: { pc: string; project?: string; session: string; card?: string }) {
  const t = useT()
  const server = serverFor(useDev(pc).data?.items, { project, session, card })
  return server ? <><OpenAddress pc={pc} server={server} compact className="@max-[22rem]:hidden @md:hidden" /><OpenAddress pc={pc} server={server} className="hidden @md:inline-flex">{t('Abrir dev')}</OpenAddress></> : null
}
/** No card: o endereço do servidor que a IA dele ligou, e o pedido de um novo quando ela o fez. */
export function CardAddress({ card, pc }: { card: Card; pc: string | undefined }) {
  const t = useT()
  const server = useDev(pc ?? '', Boolean(pc)).data?.items.find(item => item.card === card.id && item.url), request = useAddressRequest(card)
  return (
    <>
      {request ? <section aria-label={t('A IA pediu um endereço')} className="rounded-xl border border-warn/60 p-3.5"><AddressRequest card={card} request={request} /></section> : null}
      {pc && server ? <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm"><span className="text-muted">{t('Servidor de dev deste card')}</span><OpenAddress pc={pc} server={server} className="max-w-full"><span className="min-w-0 truncate font-mono text-[0.78rem]">{bare(server.url!)}</span></OpenAddress></div> : null}
    </>
  )
}
