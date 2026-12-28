import { useQuery } from '@tanstack/react-query'
import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { cn, copyText } from '@/lib/utils'

/** O realce chega depois, em um arquivo separado; até lá (e se falhar) o código aparece sem cor. */
export function Highlighted({ code, language }: { code: string; language: string }) {
  const { data } = useQuery({ queryKey: ['highlight', language, code], enabled: Boolean(language), staleTime: Infinity, gcTime: 60_000, queryFn: async () => (await import('./highlight')).highlight(code, language) })
  return <>{data ? data.map((token, index) => token.className ? <span key={index} className={token.className}>{token.text}</span> : token.text) : code}</>
}

export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const t = useT()
  const [done, setDone] = useState(false)
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(false), 1800); return () => clearTimeout(timer) }, [done])
  return <Button size="sm" variant="ghost" icon={done ? Check : Copy} className={cn('min-h-7 px-2 text-xs', className)} aria-label={label ?? t('Copiar')} onClick={() => void copyText(text).then(setDone)}>{done ? t('Copiado') : t('Copiar')}</Button>
}

export function CodeBlock({ code, language = '', wrap, className }: { code: string; language?: string; wrap?: boolean; className?: string }) {
  const t = useT()
  return (
    <div className={cn('min-w-0 overflow-hidden rounded-xl border bg-bg', className)}>
      <div className="flex items-center justify-between border-b pl-3 pr-1 text-xs text-muted"><span className="font-mono">{language || t('texto')}</span><CopyButton text={code} label={t('Copiar código')} /></div>
      <pre tabIndex={0} className={cn('overflow-x-auto px-3 py-2.5 font-mono text-[0.8rem] leading-relaxed', wrap && 'whitespace-pre-wrap')}><code><Highlighted code={code} language={language} /></code></pre>
    </div>
  )
}
