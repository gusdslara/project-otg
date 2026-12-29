import { FolderX, Play, RotateCw, Square } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { SituationIcon } from '@/components/Situation'
import { Button } from '@/components/ui/button'
import { goOn, moveFolder, stopWaiting } from '@/features/sessions/actions'
import type { SessionView } from '@/features/sessions/view'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { useNow } from '@/lib/time'
import type { Message, Session, SessionDetail } from '@/lib/types'

/** A faixa acima do campo de mensagem: o que houve com a conversa e o que dá para fazer. */
export function Notice({ label, tone, icon, text, children }: { label: string; tone: string; icon: ReactNode; text?: string; children?: ReactNode }) {
  return (
    <section aria-label={label} data-tone={tone} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-tone bg-tone-soft px-3.5 py-3">
      {icon}
      <div className="min-w-0 flex-1 basis-56"><h3>{label}</h3><p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{text}</p></div>
      {children}
    </section>
  )
}

/** A conversa espera para continuar sozinha, a pasta dela sumiu ou o turno parou de dar sinal. */
export const unsettled = (session: Session, data: Pick<SessionDetail, 'folderProblem'>) => Boolean(data.folderProblem || session.retry || session.silentSince)

export function ContinuityNotice({ pc, session, view, folderProblem, cwd, skew, act }: { pc: string; session: Session; view: SessionView; folderProblem?: string; cwd?: string | null; skew: number; /** Dá para escrever nela agora. */ act: boolean }) {
  const t = useT()
  const [busy, setBusy] = useState('')
  const now = useNow()
  const button = (id: string, label: string, icon: typeof Play, run: () => Promise<unknown>, quiet = false) =>
    act ? <Button size="sm" variant={quiet ? 'ghost' : 'tonal'} icon={icon} busy={busy === id} disabled={Boolean(busy)} onClick={() => { setBusy(id); void run().finally(() => setBusy('')) }}>{label}</Button> : null
  const { retry, silentSince } = session
  if (folderProblem) return (
    <Notice label={t('Pasta não encontrada')} tone="blocked" icon={<FolderX className="mt-0.5 size-5 shrink-0 self-start text-tone" aria-hidden />}
      text={(cwd ? t('A pasta {{path}} não existe mais nesta máquina.', { path: cwd }) : folderProblem) + ' ' + (session.card ? t('Retome o card, e o OTG prepara uma pasta nova.') : t('As mensagens continuam aqui, e a conversa pode seguir em outro projeto desta máquina.'))}>
      {session.card ? null : button('folder', t('Continuar em outra pasta'), Play, () => moveFolder(pc, session.id))}
    </Notice>
  )
  if (retry) return (
    <Notice label={retry.offline ? t('Esperando a internet') : t('Continua sozinha')} tone={view.situation === 'blocked' ? view.info.tone : 'busy'} icon={<SituationIcon value={view.situation} decorative className="mt-0.5 self-start" />}
      text={retry.offline ? t('A máquina não alcança o serviço da IA. A conversa segue de onde parou assim que ele responder.') : view.text}>
      <div className="flex flex-wrap gap-2">
        {view.situation === 'working' ? null : button('go', t('Continuar agora'), Play, () => goOn(pc, session.id))}
        {button('stop', t('Não continuar'), Square, () => stopWaiting(pc, session.id), true)}
      </div>
    </Notice>
  )
  if (!silentSince) return null
  return (
    <Notice label={t('Sem sinal há {{minutes}} min', { minutes: Math.max(1, Math.floor((now + skew - silentSince) / 60_000)) })} tone="warn" icon={<SituationIcon value="working" decorative className="mt-0.5 self-start" />}
      text={t('A IA pode estar em um passo demorado. Retomar encerra este turno e continua de onde ele parou.')}>
      {button('silent', t('Retomar'), RotateCw, () => goOn(pc, session.id))}
    </Notice>
  )
}

/** O registro de que a conversa continuou depois de uma queda, na altura em que isso aconteceu. */
export function ResumedNote({ message }: { message: Message }) {
  const t = useT()
  return <p className="flex items-start gap-2 px-2 text-xs text-muted"><RotateCw className="mt-px size-3.5 shrink-0" aria-hidden /><span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{heard(message.text)}</span></p>
}
