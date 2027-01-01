import { Check, Copy as CopyIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '@/lib/i18n'
import { cn, copyText } from '@/lib/utils'

/**
 * Um texto que se copia com um toque. A resposta fica no próprio lugar e não muda a medida de nada: o ícone de copiar vira o de certo,
 * o texto pisca em verde e "Copiado" só é dito ao leitor de tela. Se o navegador não deixar copiar, o texto inteiro aparece selecionado,
 * com "Selecione e copie".
 *
 *   <Copy value="https://lojamodelo.exemplo.com">lojamodelo.exemplo.com</Copy>
 *
 * Dentro de um cartão clicável ele fica por cima da área de toque do cartão (z-1).
 */
export function Copy({ value, label, title, children, className }: { value: string; label?: string; /** A dica, para quem mostra o texto encurtado. */ title?: string; children?: ReactNode; className?: string }) {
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
  const done = state === 'done', Icon = done ? Check : CopyIcon
  return <>
    <button type="button" data-copy={value} data-copied={done || undefined} title={title} aria-label={label ?? t('Copiar {{text}}', { text: value })} onClick={event => { event.preventDefault(); event.stopPropagation(); void copyText(value).then(copied => setState(copied ? 'done' : 'manual')) }}
      className={cn('hit relative z-1 inline-flex min-w-0 max-w-full items-center gap-1 rounded text-left hover:text-ink', done && 'animate-copied', className)}>
      {children ?? <span className="min-w-0 truncate">{value}</span>}
      <Icon className={cn('size-3 shrink-0', done && 'text-accent')} aria-hidden />
    </button>
    {/* Fora do botão, que tem nome próprio, e sempre na página: o leitor de tela só anuncia o que muda numa região que já existia. */}
    <span aria-live="polite" className="sr-only">{done ? t('Copiado') : ''}</span>
  </>
}
