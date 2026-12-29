import { Pause, Play, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/features/chat/Continuity'
import { attempt } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import type { Session } from '@/lib/types'
import { holdNames, proceed } from './data'

/** Acima do campo de uma conversa que espera a vez ou foi pausada: por quê, e como seguir agora. */
export function HoldNotice({ pc, session, act }: { pc: string; session: Session; act: boolean }) {
  const t = useT(), [busy, setBusy] = useState(false), { hold } = session
  if (!hold) return null
  return (
    <Notice label={hold.started && hold.why !== 'person' ? t('Pausada por enquanto') : t(holdNames[hold.why])} tone={hold.why === 'person' ? 'paused' : 'busy'} icon={<Pause className="mt-0.5 size-5 shrink-0 self-start text-tone" aria-hidden />} text={heard(session.situationText ?? '')}>
      <div className="flex flex-wrap gap-2">
        {act ? <Button size="sm" variant="tonal" icon={Play} busy={busy} onClick={() => { setBusy(true); void attempt(() => proceed(pc, session.id)).finally(() => setBusy(false)) }}>{hold.started ? t('Continuar agora') : t('Começar agora')}</Button> : null}
        <Button size="sm" variant="ghost" icon={SlidersHorizontal} onClick={() => openSheet('recursos', pc)}>{t('Ver a vez')}</Button>
      </div>
    </Notice>
  )
}
