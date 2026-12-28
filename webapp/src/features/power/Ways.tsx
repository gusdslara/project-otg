import { Clock3, HandHelping, Power, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { msg, useT } from '@/lib/i18n'
import type { Way } from './wake'

const looks: Record<Way, { icon: LucideIcon; label: string; said: string }> = {
  start: { icon: Power, label: msg('Ligar e começar'), said: msg('O pedido vai assim que a máquina ligar.') },
  later: { icon: Clock3, label: msg('Enviar quando voltar'), said: msg('A máquina não está no ar. O pedido pode esperar por ela, por até 12 h.') },
  ask: { icon: HandHelping, label: msg('Pedir para ligar'), said: msg('A máquina está desligada. O pedido espera por ela, por até 12 h, e quem administra é avisado.') },
}
/** No campo de mensagem, no lugar de enviar. Com anexos, primeiro a máquina: eles só existem neste navegador até ela receber. */
export function Ways({ ways, files, ready, sending, onSend, onStart }: { ways: Way[]; files: boolean; ready: boolean; sending?: Way; onSend(way: Way): void; /** Só ligar, sem mandar nada. */ onStart?(way: Way): void }) {
  const t = useT(), first = ways[0]!
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-3.5 py-2.5">
      <p className="min-w-0 flex-1 basis-56 text-xs text-muted">{files ? first === 'later' ? t('Os anexos só sobem com a máquina no ar. Envie quando ela voltar, ou tire os anexos.') : t('Os anexos só sobem com a máquina ligada. Eles esperam aqui: ligue-a e envie depois.') : t(looks[first].said)}</p>
      <div className="flex flex-wrap gap-2 empty:hidden">{files ? first !== 'later' && onStart ? <Button size="sm" variant="primary" icon={looks[first].icon} busy={sending === first} disabled={Boolean(sending)} onClick={() => onStart(first)}>{first === 'start' ? t('Ligar a máquina') : t('Pedir para ligar')}</Button> : null
        : ways.map((way, index) => { const { icon, label } = looks[way]; return <Button key={way} size="sm" variant={index ? 'outline' : 'primary'} icon={icon} busy={sending === way} disabled={!ready || Boolean(sending)} onClick={() => onSend(way)}>{t(label)}</Button> })}</div>
    </div>
  )
}
