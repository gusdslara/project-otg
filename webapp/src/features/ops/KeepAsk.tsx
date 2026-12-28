import { ShieldQuestionMark } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { TaskInput } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { useNow } from '@/lib/time'

/**
 * A pergunta de quem mexeu no firewall ou no ssh: a máquina ainda responde? Quem desfaz é ela, no fim do prazo, então fechar a tela
 * ou perder a conexão tem o mesmo efeito de não responder. skew: a diferença entre o relógio dela e o daqui.
 */
export function KeepAsk({ until, skew = 0, act, lost }: { until: number; skew?: number; act(body: TaskInput): Promise<unknown>; /** A máquina parou de responder: não dá para mandar a resposta. */ lost?: boolean }) {
  const t = useT()
  // O relógio comum pode estar parado há segundos quando ninguém o usava: a contagem nunca começa atrás da hora em que abriu.
  const [opened] = useState(() => Date.now())
  const now = Math.max(useNow(), opened) + skew
  const [sending, setSending] = useState<'keep' | 'undo'>()
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  const send = async (action: 'keep' | 'undo') => { setSending(action); try { await act({ action }) } finally { setSending(undefined) } }
  return (
    <section aria-label={t('Você ainda está conectado?')} className="grid gap-3 rounded-xl border border-warn/60 bg-warn-soft p-4">
      <div role="alert" className="grid gap-1"><p className="flex items-center gap-2 font-semibold"><ShieldQuestionMark className="size-5 shrink-0 text-warn" aria-hidden />{lost ? t('A máquina parou de responder') : t('Você ainda está conectado?')}</p>
        <p className="text-sm">{lost ? t('Se foi por causa da mudança, ela desfaz sozinha no fim do prazo e a máquina volta.') : t('Se ninguém responder, ou se você fechar a tela, a mudança é desfeita.')}</p></div>
      {/* A contagem não é anunciada a cada segundo: o prazo já foi dito na prévia. */}
      <p role="timer" aria-live="off" className="text-lg font-semibold tabular-nums">{seconds ? t('Desfazendo em {{seconds}} s', { seconds }) : t('Desfazendo…')}</p>
      {lost ? null : <div className="flex flex-wrap gap-2"><Button variant="primary" busy={sending === 'keep'} disabled={!seconds || Boolean(sending)} onClick={() => void send('keep')}>{t('Manter')}</Button><Button busy={sending === 'undo'} disabled={Boolean(sending)} onClick={() => void send('undo')}>{t('Desfazer agora')}</Button></div>}
    </section>
  )
}
