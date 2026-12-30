import type { ComponentProps } from 'react'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { situationInfo, type SituationInfo } from '@/lib/situations'
import { cn } from '@/lib/utils'

/**
 * Estado de uma sessão ou de um card, com o ícone, o texto e a cor da tabela única (shared/situations.json).
 * A cor nunca vai sozinha: o chip sempre tem ícone e rótulo, e o ícone solto tem nome acessível.
 *
 *   <SituationChip value={sessionSituation(session)} />                       // "Em andamento"
 *   <SituationChip value={cardSituation(card)} short detail={card.situationText} />  // "Publicar", com o motivo na dica
 *   <SituationIcon value="blocked" />                                         // só o ícone, lido como "Impedida"
 */
export function SituationIcon({ value, info = situationInfo(value), decorative, className, ...props }: { value: unknown; /** Quando a tela tem um nome melhor que o da tabela (sessions/view awaiting). */ info?: SituationInfo; decorative?: boolean } & Omit<ComponentProps<'svg'>, 'ref'>) {
  const t = useT()
  const Icon = info.icon
  return (
    <Icon data-tone={info.tone} data-situation={info.id} strokeWidth={2} {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': t(info.label) })}
      className={cn('size-4 shrink-0 text-tone', info.spin && 'animate-spin', className)} {...props} />
  )
}

export function SituationChip({ value, info = situationInfo(value), short, detail, solid, iconOnly, className, ...props }: {
  value: unknown
  info?: SituationInfo
  /** Rótulo curto ("Permissão" em vez de "Pede permissão"), para listas estreitas. */
  short?: boolean
  /** A frase do servidor (situationText): vira a dica do chip. */
  detail?: string | null
  /** Num cartão com menos de 22rem fica só o ícone; o rótulo continua para o leitor de tela. */
  iconOnly?: boolean
  /** Fundo cheio, para o que precisa do dono se destacar numa lista. */
  solid?: boolean
} & ComponentProps<'span'>) {
  const t = useT()
  return (
    <span data-tone={info.tone} data-situation={info.id} title={(detail && heard(detail)) || (iconOnly ? t(info.label) : undefined)}
      className={cn('inline-flex h-6 w-fit max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[0.78rem] font-semibold', solid ? 'bg-tone text-bg' : 'bg-tone-soft text-tone-ink', className)} {...props}>
      <SituationIcon value={info.id} info={info} decorative className={cn('size-3.5', solid ? 'text-bg' : 'text-tone-ink')} />
      <span className={cn('truncate', iconOnly && '@max-[22rem]:sr-only')}>{t(short ? info.short : info.label)}</span>
    </span>
  )
}
