import { X } from 'lucide-react'
import { Dialog as Radix } from 'radix-ui'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { IconButton } from './button'

/**
 * Devolve o foco a quem abriu. Os diálogos daqui abrem por estado ou por rota, sem o gatilho da Radix, e sem isto
 * o foco cairia no body ao fechar. Use em onCloseAutoFocus: <Radix.Content onCloseAutoFocus={useReturnFocus(open)}>.
 * Quem chegou por um link direto, sem nada focado antes, vai para o conteúdo principal.
 * Uma camada que troca de conteúdo sem fechar passa um texto que diz o que está aberto: vale quem abriu o último, se foi algo fora dela.
 */
export function useReturnFocus(open: boolean | string) {
  const [opener, setOpener] = useState<HTMLElement | null>(null)
  const [was, setWas] = useState<boolean | string>(false)
  if (open !== was) {
    setWas(open)
    const active = document.activeElement
    const from = active instanceof HTMLElement && active !== document.body ? active : null
    if (open && (!was || from && !from.closest('[data-sheet], [role=menu]'))) setOpener(from)
  }
  return (event: Event) => {
    const target = opener?.isConnected ? opener : document.getElementById('conteudo')
    if (!target) return
    event.preventDefault()
    target.focus()
    if (document.activeElement === target) return
    // Quem abriu ficou desabilitado, como o Enviar com o campo já vazio. No celular o campo não ganha o foco: abriria o teclado.
    const field = window.matchMedia('(pointer: fine)').matches ? target.closest('form')?.querySelector('textarea') : null
    ;(field ?? document.getElementById('conteudo'))?.focus()
  }
}

/** Diálogos nossos que estão abertos, do de baixo para o de cima. */
const stack: { close(): void }[] = []

/**
 * Esc e toque fora valem só para o diálogo de cima. A Radix cuida disso, mas só duas tarefas depois de a camada nova
 * montar: nesse intervalo o Esc (ou o voltar do Android) ainda chegava ao diálogo de baixo e fechava o card inteiro
 * com o print aberto junto. Aqui a pilha é atualizada na montagem, e o diálogo de baixo repassa o Esc ao de cima.
 *
 *   <Radix.Content {...useTopLayer(open, onClose)}>
 */
export function useTopLayer(open: boolean, onClose: () => void) {
  const layer = useRef({ close: onClose })
  useLayoutEffect(() => { layer.current.close = onClose })
  useLayoutEffect(() => {
    if (!open) return
    const mine = layer.current
    stack.push(mine)
    return () => { stack.splice(stack.indexOf(mine), 1) }
  }, [open])
  return {
    onEscapeKeyDown: (event: KeyboardEvent) => {
      const top = stack.at(-1)
      if (!top || top === layer.current) return
      event.preventDefault()
      top.close()
    },
    onInteractOutside: (event: Event) => { if (stack.at(-1) !== layer.current) event.preventDefault() },
  }
}

/**
 * Diálogo acessível da Radix, sem o Overlay dela: ele injeta uma tag <style> (trava de rolagem) que a CSP bloqueia.
 * A página não rola por trás porque o body já é fixo.
 */
export function Dialog({ open = true, onClose, title, description, wide, children, footer, className }: {
  open?: boolean; onClose(): void; title: ReactNode; description?: string; wide?: boolean; children?: ReactNode; footer?: ReactNode; className?: string
}) {
  const t = useT()
  const returnFocus = useReturnFocus(open)
  const top = useTopLayer(open, onClose)
  return (
    <Radix.Root open={open} onOpenChange={next => { if (!next) onClose() }}>
      <Radix.Portal>
        <div aria-hidden className="fixed inset-0 z-40 bg-black/45" />
        <Radix.Content {...(description ? {} : { 'aria-describedby': undefined })} {...top} onCloseAutoFocus={returnFocus}
          className={cn('fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] animate-sheet flex-col overflow-hidden rounded-t-2xl border bg-surface shadow-lift outline-none',
            'sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[min(88dvh,60rem)] sm:w-[calc(100%-2rem)] sm:animate-pop sm:rounded-2xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg', className)}>
          <header className="flex items-start gap-3 border-b px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1 self-center"><Radix.Title className="text-base font-semibold">{title}</Radix.Title>
              {description ? <Radix.Description className="text-sm text-muted">{description}</Radix.Description> : null}</div>
            <Radix.Close asChild><IconButton icon={X} label={t('Fechar')} className="-mr-1.5" /></Radix.Close>
          </header>
          {/* has-[.sticky]: com um rodapé fixo dentro do conteúdo (o formulário de card), o campo que recebe o foco para acima dele, e não atrás. */}
          {children ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 has-[.sticky]:scroll-pb-20 sm:px-5">{children}</div> : null}
          {footer ? <footer className="flex flex-wrap justify-end gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">{footer}</footer> : null}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
