import { OctagonPause, Play } from 'lucide-react'
import { useState } from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { confirmLight } from '@/features/ops/confirm'
import { attempt, toast } from '@/features/shell/feedback'
import { tr, useT } from '@/lib/i18n'
import type { Board } from '@/lib/types'
import { useKanban } from './api'

/** Parada geral: impede a automação de começar qualquer coisa nova, em todas as máquinas. */
export function useStopAll(controls: Board['controls'] | undefined) {
  const { controls: save } = useKanban()
  const [busy, setBusy] = useState(false)
  const paused = Boolean(controls?.paused)
  const change = () => attempt(async () => {
    if (!paused && !await confirmLight({ title: tr('Parar toda a automação?'), verb: tr('Parar tudo'), message: tr('Nenhum card novo começa, nada é revisado, mergeado ou publicado até você retomar.') })) return
    setBusy(true)
    try { await save({ paused: !paused }); toast(paused ? tr('Automação retomada.') : tr('Automação parada.'), paused ? 'info' : 'warn') } finally { setBusy(false) }
  })
  return { paused, busy, change, icon: paused ? Play : OctagonPause, label: paused ? tr('Retomar automação') : tr('Parada geral') }
}
/** compact: menor. bare: só o ícone, para a barra lateral. */
export function StopAll({ controls, compact, bare }: { controls: Board['controls']; compact?: boolean; bare?: boolean }) {
  useT()
  const { paused, busy, change, icon, label } = useStopAll(controls)
  if (bare) return <IconButton icon={icon} label={label} busy={busy} variant={paused ? 'primary' : 'ghost'} className={paused ? undefined : 'text-danger hover:text-danger'} onClick={() => void change()} title={controls.reason || label} />
  return <Button size={compact ? 'sm' : 'md'} variant={paused ? 'primary' : 'danger'} icon={icon} busy={busy} onClick={() => void change()} title={controls.reason || undefined}>{label}</Button>
}
