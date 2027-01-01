import { CircleAlert, Clock, KeyRound, RefreshCw, ShieldAlert, Unplug, type LucideIcon } from 'lucide-react'
import type { CardSource, HubProblem, LinkedCard } from '../../../../shared/github'
import { Link } from 'react-router'
import { Brand } from '@/components/Brand'
import { cardPath } from '@/components/CardLink'
import { SituationChip } from '@/components/Situation'
import { Empty } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { columnLabel } from '@/features/kanban/model'
import { runOp } from '@/features/ops/run'
import { ApiError, errorText } from '@/lib/api'
import { heard } from '@/lib/heard'
import { msg, useT } from '@/lib/i18n'
import { clock } from '@/lib/time'
import { cn, safeUrl } from '@/lib/utils'
import { useMachines } from '@/live/machines'
import { problemKind } from './api'

/** "dono/app #12", ou o que um rascunho tem no lugar. */
export const whereOf = ({ repo, number }: Pick<CardSource, 'repo' | 'number'>) => repo ? repo + (number ? ' #' + number : '') : ''
/** De onde o card veio: o ícone do GitHub e o endereço de lá. Um rascunho leva ao quadro. */
export function SourceLink({ source, full, plain, className }: { source: CardSource; full?: boolean; /** Só o nome: numa linha que já abre o painel, onde está o link. */ plain?: boolean; className?: string }) {
  const t = useT(), url = plain ? undefined : safeUrl(source.url ?? source.board?.url), said = source.number ? '#' + source.number : t('Rascunho'), name = full ? whereOf(source) || t('Rascunho') : said
  const content = <><Brand id="github" className="size-3.5" /><span className="min-w-0 truncate">{name}</span></>
  const look = cn('inline-flex min-w-0 items-center gap-1', className)
  return url ? <a href={url} target="_blank" rel="noopener noreferrer" className={cn(look, 'hit relative z-1 rounded hover:text-ink hover:underline')} aria-label={t('Abrir {{name}} no GitHub', { name: whereOf(source) || source.title })} title={whereOf(source) || source.title}>{content}</a> : <span className={look}>{content}</span>
}
/** O card daqui que vale por uma issue ou um item de lá. */
export function CardChip({ card, className }: { card: LinkedCard; className?: string }) {
  const t = useT()
  return (
    <Link to={cardPath(card.id)} aria-label={t('Abrir o card {{number}}: {{title}}', { number: card.number, title: card.title })} className={cn('hit relative z-1 inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg text-xs text-muted hover:text-ink hover:underline pointer-coarse:min-h-11', className)}>
      <SituationChip value={card.situation} short /><span className="whitespace-nowrap">#{card.number} · {columnLabel(card.column)}</span>
    </Link>
  )
}

const looks: Record<HubProblem, { icon: LucideIcon; title: string }> = {
  scope: { icon: ShieldAlert, title: msg('Falta autorizar os quadros do GitHub') }, login: { icon: KeyRound, title: msg('O GitHub não está conectado') }, limit: { icon: Clock, title: msg('O GitHub pediu uma pausa') },
  network: { icon: Unplug, title: msg('Sem resposta do GitHub') }, outdated: { icon: RefreshCw, title: msg('Atualize o OTG desta máquina') }, missing: { icon: CircleAlert, title: msg('O GitHub não achou este quadro') }, other: { icon: CircleAlert, title: msg('Não deu para abrir o GitHub') },
}
export interface Trouble { machine: string | null; kind: HubProblem; text: string; retryAt?: number | null }
export const troubleOf = (error: unknown): Trouble => ({ machine: null, kind: problemKind(error) ?? 'other', text: errorText(error), retryAt: error instanceof ApiError && typeof error.body.retryAt === 'number' ? error.body.retryAt : null })
/** O que mais precisa da pessoa vem primeiro: sem a permissão não adianta tentar de novo. */
const order: HubProblem[] = ['scope', 'login', 'outdated', 'limit', 'network', 'missing', 'other']
/** Os quadros não abriram: por quê, máquina por máquina, e o que fazer agora. Não fala do que já funciona, as issues. */
export function GithubTrouble({ problems, retry }: { problems: Trouble[]; retry(): unknown }) {
  const t = useT(), { machines } = useMachines()
  const first = [...problems].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0] ?? { machine: null, kind: 'login' as const, text: '' }
  const { icon, title } = looks[first.kind], sign = first.kind === 'scope' || first.kind === 'login'
  const able = machines.filter(machine => machine.state === 'online' && machine.can.includes('tools.manage') && (!problems.some(item => item.machine) || problems.some(item => item.machine === machine.id && item.kind === first.kind)))
  return (
    <div className="grid justify-items-center gap-3 px-4 pb-10">
      <Empty icon={icon} title={t(title)} className="pb-0">{first.text ? heard(first.text) : t('Entre com a conta do GitHub em uma das suas máquinas para ver os quadros daqui.')}{first.retryAt ? ' ' + t('Tente de novo depois das {{time}}.', { time: clock(first.retryAt) }) : ''}</Empty>
      {sign ? <p className="max-w-md text-center text-sm text-muted">{t('O botão abre o site do GitHub, onde você vê e aceita a permissão. Issues, PRs e cards seguem funcionando sem ela.')}</p> : null}
      <div className="flex flex-wrap justify-center gap-2">
        {sign ? able.slice(0, 4).map((machine, index) => <Button key={machine.id} variant={index ? 'outline' : 'primary'} icon={KeyRound} onClick={() => void runOp(machine, 'agent.connect', { agent: 'github', method: 'account', projects: true })}>{able.length > 1 ? t('Autorizar em {{machine}}', { machine: machine.name }) : t('Autorizar no GitHub')}</Button>) : null}
        <Button icon={RefreshCw} onClick={() => void retry()}>{t('Tentar de novo')}</Button>
      </div>
      {sign && !able.length ? <p className="max-w-md text-center text-sm text-muted">{t('Quem administra a máquina precisa autorizar.')}</p> : null}
      {problems.length > 1 ? <ul className="grid gap-1 text-sm text-muted">{problems.map((item, index) => <li key={index}><strong className="font-medium text-ink">{item.machine ? machines.find(machine => machine.id === item.machine)?.name ?? item.machine : t('Painel')}</strong>: {heard(item.text)}</li>)}</ul> : null}
    </div>
  )
}
/** Uma faixa no topo da lista: o que já foi lido continua na tela. */
export const Notice = ({ tone = 'warn', children }: { tone?: 'warn' | 'info'; children: React.ReactNode }) => <div role="status" className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl px-3.5 py-2.5 text-sm', tone === 'warn' ? 'bg-warn-soft' : 'bg-side text-muted')}>{children}</div>
