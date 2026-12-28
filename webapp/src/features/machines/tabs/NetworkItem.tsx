import { Globe } from 'lucide-react'
import type { ReactNode } from 'react'
import { Origin } from '@/components/Origin'
import { Dot, Mono, type Tone } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { copy } from '@/features/shell/feedback'
import { useT } from '@/lib/i18n'
import { safeUrl } from '@/lib/utils'

export const validPort = (value: number) => Number.isSafeInteger(value) && value >= 1 && value <= 65535

export function UrlActions({ url, label }: { url?: string; label?: string }) {
  const t = useT()
  const safe = safeUrl(url)
  return safe ? <><LinkButton size="sm" variant="tonal" icon={Globe} href={safe} target="_blank" rel="noopener noreferrer">{label ?? t('Abrir')}</LinkButton><Button size="sm" variant="ghost" onClick={() => void copy(safe)}>{t('Copiar')}</Button></> : null
}
/** Uma linha da aba Rede: o que é, de onde, e o que dá para fazer. */
export function Item({ pc, tone, title, badges, lines, error, actions }: { pc: string; tone: Tone; title: ReactNode; badges?: ReactNode; lines?: (string | undefined)[]; error?: string; actions?: ReactNode }) {
  return (
    <li className="grid min-w-0 gap-x-4 gap-y-2 py-3 md:grid-cols-[1fr_auto] md:items-center">
      <div className="min-w-0"><div className="flex min-w-0 flex-wrap items-center gap-2"><Dot tone={tone} />{title}{badges}</div>
        <Origin pc={pc} className="pl-4" />
        {lines?.filter(Boolean).map(line => <Mono key={line} className="block truncate pl-4 text-xs" title={line}>{line}</Mono>)}{error ? <p className="pl-4 text-sm text-danger">{error}</p> : null}</div>
      <div className="flex flex-wrap gap-1.5 pl-4 empty:hidden md:justify-end md:pl-0">{actions}</div>
    </li>
  )
}
