import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Brand } from '@/components/Brand'
import { Origin } from '@/components/Origin'
import type { sheetLink } from '@/features/shell/sheets'
import { cn, safeUrl } from '@/lib/utils'
import { changeOf } from '../../../shared/forge'

/**
 * A moldura de todo cartão de item: placa com o logo à esquerda, título em até 2 linhas, e o resto em linhas próprias.
 * O toque em qualquer ponto abre o item; o que tem ação própria (copiar, menu, links) fica por cima, com relative z-1.
 */
export function ItemCard({ to, plate, title, state, menu, children, urgent, className, ...props }: {
  /** O endereço, ou o sheetLink() de quem abre no painel lateral. */
  to: string | ReturnType<typeof sheetLink>; plate: ReactNode; title: string; /** À direita do título. */ state?: ReactNode; menu?: ReactNode; children?: ReactNode
  /** Borda âmbar: só para o que expira. */
  urgent?: boolean; className?: string; onContextMenu?(event: React.MouseEvent): void; 'data-situation'?: string
}) {
  return (
    <article aria-label={title} {...props} className={cn('@container relative min-w-0 rounded-xl border bg-surface p-3 transition-colors hover:border-line-strong', urgent && 'border-warn/60 hover:border-warn', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {plate}
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
          <div className="flex min-w-0 items-start gap-2">
            <Link {...(typeof to === 'string' ? { to } : to)} className="line-clamp-2 min-w-0 flex-1 rounded font-medium leading-snug [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-xl">{title}</Link>
            {state}{menu ? <span className="relative z-1 -my-1.5 -mr-1.5">{menu}</span> : null}
          </div>
          {children}
        </div>
      </div>
    </article>
  )
}
/** A linha de contexto: projeto, branch, card, PR. */
export const Facts = ({ children }: { children: ReactNode }) => <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[0.8rem] text-muted [&>*+*]:before:mr-1.5 [&>*+*]:before:content-['·']">{children}</p>
/** De onde é o item e, do outro lado, o PR dele: assim, no toque, um alvo não fica em cima do outro. No cabeçalho estreito fica só o ícone, e o usuário da máquina aparece inteiro; no mínimo, da conversa lado a lado, nem o ícone. */
export function Whence({ pc, pr }: { pc: string; pr?: { number: number; url: string } | null }) {
  const url = safeUrl(pr?.url)
  if (!pr || !url) return <Origin pc={pc} />
  const change = changeOf(pr)
  return (
    <div className="flex min-w-0 items-start justify-between gap-3 @max-[15rem]:gap-1"><Origin pc={pc} />
      <a href={url} target="_blank" rel="noopener noreferrer" className="hit relative z-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[0.8rem] text-muted hover:text-ink hover:underline @max-[15rem]:mr-3 @max-[9rem]:hidden"><Brand id={change.provider} title="" className="size-3.5" /><span className="@max-[15rem]:sr-only">{change.label}</span></a>
    </div>
  )
}
