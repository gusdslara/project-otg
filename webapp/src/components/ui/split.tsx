import { useRef } from 'react'

/**
 * Divisória ajustável por mouse, toque ou setas do teclado. O pai guarda a largura.
 * No toque a área de arrasto é uma alça de 44 px no meio da altura, com uma marca: de alto a baixo ela cobria os
 * botões encostados na divisória (fechar a conversa, enviar).
 */
export function Splitter({ label, value, min, max, onChange, invert }: { label: string; value: number; min: number; max: number; onChange(value: number): void; invert?: boolean }) {
  const start = useRef({ x: 0, value: 0 })
  const clamp = (next: number) => Math.round(Math.min(max, Math.max(min, next)))
  const direction = invert ? -1 : 1
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
      className="relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-line transition-colors before:absolute before:-inset-x-1.5 before:inset-y-0 pointer-coarse:before:-inset-x-5.5 pointer-coarse:before:inset-y-auto pointer-coarse:before:top-1/2 pointer-coarse:before:h-24 pointer-coarse:before:-translate-y-1/2 pointer-coarse:after:absolute pointer-coarse:after:left-1/2 pointer-coarse:after:top-1/2 pointer-coarse:after:h-10 pointer-coarse:after:w-1 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 pointer-coarse:after:rounded-full pointer-coarse:after:bg-control hover:bg-accent focus-visible:bg-accent"
      onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); start.current = { x: event.clientX, value }; document.body.classList.add('dragging-split') }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onChange(clamp(start.current.value + (event.clientX - start.current.x) * direction)) }}
      onLostPointerCapture={() => document.body.classList.remove('dragging-split')}
      onKeyDown={event => {
        const step = event.key === 'ArrowRight' ? 24 : event.key === 'ArrowLeft' ? -24 : 0
        if (step) { event.preventDefault(); onChange(clamp(value + step * direction)) }
      }} />
  )
}
