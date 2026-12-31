import { MessagesSquare, PackageCheck, Play } from 'lucide-react'
import { useState } from 'react'
import { Button, LinkButton } from '@/components/ui/button'
import { chatPath } from '@/features/shell/nav'
import { useT } from '@/lib/i18n'
import type { Card } from '@/lib/types'
import { useMachine } from '@/live/machines'
import { goOn } from './actions'
import { finish } from './over'

/** As duas saídas de uma conversa que parou: abrir, para responder ou resolver o que deu errado lá dentro, ou concluir, porque já terminou. */
export function StopActions({ pc, id, card, waits, quiet }: { pc: string; id: string; card?: Card; /** Ela já ia continuar sozinha: dá para não esperar. */ waits?: boolean; /** Numa lista longa, sem o destaque. */ quiet?: boolean }) {
  const t = useT(), machine = useMachine(pc), [busy, setBusy] = useState<'go' | 'end' | null>(null)
  const may = machine.can.includes('sessions.write') && machine.state === 'online'
  const run = (what: 'go' | 'end', act: () => Promise<unknown>) => { setBusy(what); void act().finally(() => setBusy(null)) }
  return <>
    <LinkButton size="sm" variant={quiet ? 'tonal' : 'primary'} icon={MessagesSquare} href={'#' + chatPath(pc, id)}>{t('Abrir conversa')}</LinkButton>
    {may && waits ? <Button size="sm" icon={Play} busy={busy === 'go'} disabled={busy === 'end'} onClick={() => run('go', () => goOn(pc, id))}>{t('Continuar agora')}</Button> : null}
    {may ? <Button size="sm" icon={PackageCheck} busy={busy === 'end'} disabled={busy === 'go'} title={t('Não avisar mais desta conversa')} onClick={() => run('end', () => finish(pc, id, card))}>{t('Concluir')}</Button> : null}
  </>
}
