import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { LinkButton } from '@/components/ui/button'
import { attempt } from '@/features/shell/feedback'
import { useT } from '@/lib/i18n'
import { native } from '@/lib/native'
import { cn, safeUrl } from '@/lib/utils'
import { bare, openInApp, useDevAct, type DevServer } from './data'

/** O link do endereço de dev. É um link comum: dá para copiar, abrir em outra aba e segurar o dedo nele. */
export function OpenAddress({ pc, server, children, className, compact }: { pc: string; server: DevServer; children?: ReactNode; className?: string; /** Só o ícone, com o endereço para quem ouve a tela. */ compact?: boolean }) {
  const t = useT()
  const act = useDevAct(pc)
  const url = safeUrl(server.url)
  if (!url) return null
  const label = t('Abrir {{address}}', { address: bare(url) })
  return (
    <LinkButton size="sm" variant={compact ? 'ghost' : 'tonal'} icon={ExternalLink} href={url} target="_blank" rel="noopener noreferrer" aria-label={label} title={label} data-dev-address={server.id} className={cn(compact && 'px-0 min-w-9 min-h-9 text-accent', className)}
      onClick={event => { if (!native()) return; event.preventDefault(); event.stopPropagation(); void attempt(() => openInApp(server, act)) }}>{compact ? null : children ?? t('Abrir')}</LinkButton>
  )
}
