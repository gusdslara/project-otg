import { ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { FileDiff } from '@/lib/types'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Counts } from './Counts'
import { parsePatch } from './diff'

const PAGE = 400
export function Patch({ patch }: { patch: string }) {
  const t = useT()
  const lines = useMemo(() => parsePatch(patch), [patch])
  const [limit, setLimit] = useState(PAGE)
  if (!lines.length) return <p className="px-3 py-2 text-sm text-muted">{patch.trim() ? patch.trim().slice(0, 400) : t('Sem diferenças de texto.')}</p>
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t('Diferenças')}>
      <table className="w-full border-collapse font-mono text-[0.78rem] leading-[1.55]">
        <tbody>
          {lines.slice(0, limit).map((line, index) => line.kind === 'hunk'
            ? <tr key={index} className="bg-surface-2 text-muted"><td colSpan={3} className="px-3 py-0.5">{line.text || '⋯'}</td></tr>
            : <tr key={index} className={cn(line.kind === 'add' && 'bg-add-soft', line.kind === 'remove' && 'bg-danger-soft')}>
                <td className="w-px select-none whitespace-nowrap px-2 text-right text-muted">{line.new ?? line.old}</td>
                <td className={cn('w-px select-none', line.kind === 'add' ? 'text-accent' : 'text-danger')}><span aria-label={line.kind === 'add' ? t('adicionada') : line.kind === 'remove' ? t('removida') : undefined}>{line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ''}</span></td>
                <td className="whitespace-pre pl-2 pr-3">{line.text || ' '}</td>
              </tr>)}
        </tbody>
      </table>
      {lines.length > limit ? <Button variant="link" size="sm" onClick={() => setLimit(limit + 2000)}>{t('Mostrar mais {{count}} linhas', { count: lines.length - limit })}</Button> : null}
    </div>
  )
}
export default function DiffView({ files, open: initial }: { files: FileDiff[]; open?: boolean }) {
  return <div className="grid gap-2">{files.map(file => (
    <details key={file.path} open={initial ?? files.length <= 2} className="group min-w-0 overflow-hidden rounded-xl border bg-bg">
      <summary className="flex min-h-9 items-center gap-2 px-2.5 py-1 pointer-coarse:min-h-11"><ChevronRight className="size-3.5 shrink-0 text-muted transition-transform group-open:rotate-90" aria-hidden /><span className="min-w-0 flex-1 truncate font-mono text-[0.8rem]" title={file.path}>{file.path}</span><Counts added={file.added} removed={file.removed} /></summary>
      <div className="border-t"><Patch patch={file.patch} /></div>
    </details>
  ))}</div>
}
