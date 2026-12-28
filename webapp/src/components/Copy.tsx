import { Check, Copy as CopyIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '@/lib/i18n'
import { cn, copyText } from '@/lib/utils'

/**
 * Um texto que se copia com um toque, com a resposta junto dele e não num aviso do canto. Se o navegador não deixar copiar,
 * o texto inteiro aparece selecionado, com "Selecione e copie".
 *
 *   <Copy value="https://lojamodelo.exemplo.com">lojamodelo.exemplo.com</Copy>
 *
 * Dentro de um cartão clicável ele fica por cima da área de toque do cartão (z-1).
 */
export function Copy({ value, label, children, className }: { value: string; label?: string; children?: ReactNode; className?: string }) {
  const t = useT()
  const [state, setState] = useState<'idle' | 'done' | 'manual'>('idle')
  const text = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (state === 'manual' && text.current) getSelection()?.selectAllChildren(text.current)
    if (state !== 'done') return
    const timer = setTimeout(() => setState('idle'), 2000)
    return () => clearTimeout(timer)
  }, [state])
  if (state === 'manual') return (
    <span className={cn('relative z-1 inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5', className)}>
      <span ref={text} className="select-all break-all">{value}</span><span role="status" className="font-sans text-xs text-muted">{t('Selecione e copie')}</span>
    </span>
  )
  return (
    <button type="button" data-copy={value} aria-label={label ?? t('Copiar {{text}}', { text: value })} onClick={event => { event.preventDefault(); event.stopPropagation(); void copyText(value).then(done => setState(done ? 'done' : 'manual')) }}
      className={cn('hit relative z-1 inline-flex min-w-0 max-w-full items-center gap-1 rounded text-left hover:text-ink', className)}>
      {children ?? <span className="min-w-0 truncate">{value}</span>}
      {state === 'done' ? <><Check className="size-3 shrink-0 text-accent" aria-hidden /><span role="status" className="shrink-0 font-sans text-xs text-accent">{t('Copiado')}</span></> : <CopyIcon className="size-3 shrink-0" aria-hidden />}
    </button>
  )
}
