import { ArrowDownToLine } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Cores e movimentos de cursor que os programas escrevem para o terminal; aqui seriam só sujeira. */
// eslint-disable-next-line no-control-regex
export const plain = (text: string) => text.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])/g, '').replace(/\r\n?/g, '\n')

/** Uma saída que cresce: acompanha o fim, para de acompanhar quando a pessoa sobe para ler, e oferece voltar. */
export function Output({ children, stamp, wrap = true, className }: { children: ReactNode; /** Muda quando chega texto novo. */ stamp: unknown; wrap?: boolean; className?: string }) {
  const t = useT()
  const box = useRef<HTMLPreElement>(null)
  const [follow, setFollow] = useState(true)
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight }, [stamp, follow])
  return (
    <div className="relative grid">
      <pre ref={box} tabIndex={0} aria-label={t('Saída')} onScroll={event => { const node = event.currentTarget; setFollow(node.scrollHeight - node.scrollTop - node.clientHeight < 24) }}
        className={cn('overflow-auto rounded-xl border bg-bg p-3 font-mono text-[0.78rem] leading-relaxed', wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre [overflow-wrap:normal]', className)}>{children}</pre>
      {follow ? null : <Button size="sm" icon={ArrowDownToLine} className="absolute bottom-3 right-3 shadow-lift" onClick={() => setFollow(true)}>{t('Ir para o fim')}</Button>}
    </div>
  )
}
