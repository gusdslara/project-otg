import { OctagonPause, Play } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { Board } from '@/lib/types'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { useKanban } from './api'

/** Parada geral: impede a automação de começar qualquer coisa nova, em todos os PCs. */
export function StopAll({ controls, compact }: { controls: Board['controls']; compact?: boolean }) {
  const { controls: save } = useKanban()
  const [busy, setBusy] = useState(false)
  const change = () => attempt(async () => {
    if (!controls.paused && !await confirmDialog('Parar toda a automação?', 'Nenhum card novo começa, nada é revisado, mergeado ou publicado até você retomar.', 'Parar tudo', true)) return
    setBusy(true)
    try { await save({ paused: !controls.paused }); toast(controls.paused ? 'Automação retomada.' : 'Automação parada.', controls.paused ? 'info' : 'warn') } finally { setBusy(false) }
  })
  return (
    <Button size={compact ? 'sm' : 'md'} variant={controls.paused ? 'primary' : 'danger'} icon={controls.paused ? Play : OctagonPause} busy={busy} onClick={() => void change()} title={controls.reason || undefined}>
      {controls.paused ? 'Retomar automação' : compact ? 'Parada geral' : 'Parada geral'}
    </Button>
  )
}
