import { CheckCheck, Play, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useT, tr } from '@/lib/i18n'
import type { Card, Situation } from '@/lib/types'
import { useMachine } from '@/live/machines'
import { goOn } from './actions'
import { carryOn, finish, goOnText } from './over'

/** As duas saídas de uma conversa que parou: a IA continua, ou ela já terminou e não precisa mais aparecer. */
export function StopActions({ pc, id, situation, card, waits, primary = true }: { pc: string; id: string; situation: Situation; card?: Card; /** Ela já ia continuar sozinha. */ waits?: boolean; primary?: boolean }) {
  const t = useT(), machine = useMachine(pc), [busy, setBusy] = useState<'go' | 'end' | null>(null)
  if (!machine.can.includes('sessions.write') || machine.state !== 'online') return null
  const failed = !card?.check && (situation === 'error' || situation === 'blocked')
  const run = (what: 'go' | 'end', act: () => Promise<unknown>) => { setBusy(what); void act().finally(() => setBusy(null)) }
  return <>
    <Button size="sm" variant={primary ? 'primary' : 'outline'} icon={failed ? RotateCcw : Play} busy={busy === 'go'} disabled={busy === 'end'} onClick={() => run('go', () => waits ? goOn(pc, id) : carryOn(pc, id, failed ? tr('Tente de novo.') : goOnText(card)))}>{waits ? t('Continuar agora') : failed ? t('Tentar de novo') : card?.check ? t('Terminar o que falta') : t('Continuar')}</Button>
    <Button size="sm" icon={CheckCheck} busy={busy === 'end'} disabled={busy === 'go'} title={t('Não avisar mais desta conversa')} onClick={() => run('end', () => finish(pc, id, card))}>{t('Já terminou')}</Button>
  </>
}
