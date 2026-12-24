import type { ComponentProps } from 'react'
import { situationInfo } from '@/lib/situations'
import { cn } from '@/lib/utils'

/**
 * Estado de uma sessão ou de um card, com o ícone, o texto e a cor da tabela única (shared/situations.json).
 * A cor nunca vai sozinha: o chip sempre tem ícone e rótulo, e o ícone solto tem nome acessível.
 *
 *   <SituationChip value={sessionSituation(session)} />                       // "Trabalhando"
 *   <SituationChip value={cardSituation(card)} short detail={card.situationText} />  // "Publicar", com o motivo na dica
 *   <SituationIcon value="blocked" />                                         // só o ícone, lido como "Impedida"
 */
export function SituationIcon({ value, decorative, className, ...props }: { value: unknown; decorative?: boolean } & Omit<ComponentProps<'svg'>, 'ref'>) {
  const info = situationInfo(value)
  const Icon = info.icon
  return (
    <Icon data-tone={info.tone} data-situation={info.id} strokeWidth={2} {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': info.label })}
      className={cn('size-4 shrink-0 text-tone', info.spin && 'animate-spin', className)} {...props} />
  )
}

export function SituationChip({ value, short, detail, solid, className, ...props }: {
  value: unknown
  /** Rótulo curto ("Permissão" em vez de "Pede permissão"), para listas estreitas. */
  short?: boolean
  /** A frase do servidor (situationText): vira a dica do chip. */
  detail?: string | null
  /** Fundo cheio, para o que precisa do dono se destacar numa lista. */
  solid?: boolean
} & ComponentProps<'span'>) {
  const info = situationInfo(value)
  return (
    <span data-tone={info.tone} data-situation={info.id} title={detail || undefined}
      className={cn('inline-flex h-6 w-fit max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[0.78rem] font-semibold', solid ? 'bg-tone text-bg' : 'bg-tone-soft text-tone-ink', className)} {...props}>
      <SituationIcon value={info.id} decorative className={cn('size-3.5', solid ? 'text-bg' : 'text-tone-ink')} />
      <span className="truncate">{short ? info.short : info.label}</span>
    </span>
  )
}
