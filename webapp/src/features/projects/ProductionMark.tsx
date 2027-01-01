import { CircleDot, CircleQuestionMark, CirclePause, CircleX, Rocket, type LucideIcon } from 'lucide-react'
import { useMemo } from 'react'
import { useBoard } from '@/features/kanban/api'
import { said } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import { airs, boardProjects, productionOf, type Air, type Production } from './production'
import { publicationOf, type Publication } from './published'
import type { Entry } from './useProjects'

const icons: Record<Air, LucideIcon> = { up: CircleDot, down: CircleX, stopped: CirclePause, unknown: CircleQuestionMark }

/** A publicação de cada projeto da lista, pela chave dele. O quadro pode faltar (sem acesso ou sem banco): vale só o que as máquinas contam. */
export function useProductions(entries: Entry[], machines: MachineView[]): Map<string, { publication: Publication; production?: Production }> {
  const board = useBoard().data
  return useMemo(() => new Map(entries.map(entry => {
    const publication = publicationOf(entry, boardProjects(entry, board?.projects ?? [])), production = productionOf(entry, board, machines, publication)
    // Um OTG antigo não conta o tipo, mas o que tem endereço na web é um site.
    if (production && !publication.kinds.includes('web')) publication.kinds.unshift('web')
    return [entry.key, { publication, ...(production ? { production } : {}) }] as const
  })), [entries, board, machines])
}

/** Quem disse o estado, em poucas palavras. */
export function useProductionNote() {
  const t = useT()
  return (production: Production, machines: Pick<MachineView, 'id' | 'name'>[]): string => {
    const machine = machines.find(item => item.id === production.machine)?.name
    if (production.why) return production.at ? t('{{why}} Conferido {{when}}.', { why: said(production.why), when: when(production.at) }) : said(production.why)
    if (production.by === 'check' || production.by === 'site') return t('conferido {{when}}', { when: when(production.at!) })
    if (production.by === 'machine') return machine ? t('segundo {{machine}}', { machine }) : ''
    return machine ? t('{{machine}} está sem conexão', { machine }) : t('ninguém conferiu se responde')
  }
}

/** No ar, fora do ar, parado ou sem conferência: ícone, cor e palavra, nunca só a cor. */
export function AirState({ production, className }: { production: Production; className?: string }) {
  const t = useT()
  const { label, tone } = airs[production.air], Icon = icons[production.air]
  return <span data-air={production.air} data-tone={tone} title={production.air === 'unknown' ? t('O OTG não sabe se este endereço responde: a máquina que o serve não conta, e nenhuma publicação foi conferida.') : undefined} className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[0.8rem] font-medium text-tone-ink', className)}><Icon className="size-3.5 text-tone" aria-hidden />{t(label)}</span>
}

/** "Em produção", com quem disse como está. */
export function ProductionMark({ production, machines, className }: { production: Production; machines: Pick<MachineView, 'id' | 'name'>[]; className?: string }) {
  const t = useT()
  // Quando é a máquina que conta, a coluna "Onde" já diz qual.
  const said = useProductionNote()(production, machines), note = production.by === 'machine' ? '' : said
  return <span data-production className={cn('inline-flex min-w-0 flex-wrap items-center gap-x-1.5 text-[0.8rem] text-muted', className)}><span className="inline-flex shrink-0 items-center gap-1 font-medium text-ink"><Rocket className="size-3.5 text-muted" aria-hidden />{t('Em produção')}</span>{note ? <span className="min-w-0">{note}</span> : null}</span>
}
