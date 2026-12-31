import type { PlanLimit } from '../../../../shared/usage'
import { Brand } from '@/components/Brand'
import { Bar } from '@/components/Meter'
import { language, msg, tr, useT } from '@/lib/i18n'
import { clock, isToday } from '@/lib/time'
import { cn } from '@/lib/utils'
import { limitsOf, quotas, stale, tightest, type AgentLimits, type MachineReport } from './totals'
import { useUsage } from './useUsage'

/** Os motivos que a máquina manda, para eles terem tradução. */
export const REASONS = [msg('Esta conta do Claude não usa limites de plano.'), msg('O Claude Code não informou os limites agora.'), msg('O Antigravity não informou os limites agora.'), msg('O Codex não informou os limites desta conta.'), msg('O agente não respondeu sobre os limites.'),
  msg('Perguntando ao agente…'), msg('Os limites são da conta inteira. Só quem vê a máquina toda vê.'), msg('O agente não está instalado nesta máquina.'), msg('As conversas daqui usam uma chave de API, que não tem limite de plano.'), msg('Nenhum uso registrado nos últimos 30 dias.'),
  msg('A contagem de uso está desligada nesta máquina.'), msg('O histórico do agente não traz o uso desta conversa.'), msg('Conecte o Codex desta máquina em Ajustes, Contas e Drive.')]

const windowName = (limit: PlanLimit) => limit.window === '5h' ? tr('5 horas') : limit.window === 'week' ? tr('Semana') : tr('Limite')
/** "às 14:10", ou "seg. às 14:10" quando é outro dia. */
const renewal = (at: number) => isToday(at) ? tr('renova às {{time}}', { time: clock(at) }) : tr('renova {{day}} às {{time}}', { day: new Intl.DateTimeFormat(language(), { weekday: 'short', day: '2-digit' }).format(at), time: clock(at) })
const toneOf = (used: number) => used >= 90 ? 'danger' : used >= 75 ? 'warn' : 'busy'

export function LimitBar({ limit, scope }: { limit: PlanLimit; scope?: boolean }) {
  const old = stale(limit), used = old ? null : limit.used
  const name = windowName(limit) + (scope && limit.scope ? ' · ' + limit.scope : '')
  const value = used === null ? tr('Não informado') : Math.round(used) + '%'
  const when = old ? tr('renovou desde a última leitura') : limit.resetsAt ? renewal(limit.resetsAt) : ''
  return (
    <div data-tone={used === null ? 'muted' : toneOf(used)} className="grid min-w-0 content-start gap-1 text-xs">
      <span className="flex items-baseline justify-between gap-2"><span className="min-w-0 truncate text-muted">{name}</span><strong className="shrink-0 font-semibold">{value}</strong></span>
      {used === null ? null : <span role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)} aria-valuetext={[value, when].filter(Boolean).join(', ')}><Bar percent={used} /></span>}
      {when ? <span className="text-muted">{when}</span> : null}
    </div>
  )
}
function Agent({ item, stacked }: { item: AgentLimits; stacked?: boolean }) {
  const t = useT()
  const limits = tightest(item.limits), groups = quotas(item.limits)
  return (
    <li className={cn('grid min-w-0 content-start gap-1.5', !stacked && 'rounded-xl border bg-surface p-3')}>
      <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium"><Brand id={item.agent} />{item.name}{item.where ? <span className="min-w-0 truncate text-xs font-normal text-muted">{item.where}</span> : null}</span>
      {groups ? groups.map(group => <div key={group.scope} role="group" aria-label={group.scope} data-quota={group.scope} className="grid min-w-0 gap-1"><span className="truncate text-xs font-medium">{group.scope}</span><div className={cn('grid gap-x-4 gap-y-2', group.limits.length > 1 && 'grid-cols-2')}>{group.limits.map(limit => <LimitBar key={limit.id} limit={limit} />)}</div></div>)
        : limits.length ? <div className={cn('grid gap-x-4 gap-y-2', limits.length > 1 && 'grid-cols-2')}>{limits.map(limit => <LimitBar key={limit.id} limit={limit} />)}</div>
        : <p className="text-xs text-muted">{item.why ? t(item.why.text, item.why.params) : t('Limites não informados.')}</p>}
    </li>
  )
}
/**
 * Os limites do plano de cada agente: logo, barra e hora de renovar. pc: só desta máquina; sem ele, de todas, e a mesma conta aparece uma
 * vez. stacked: um embaixo do outro e sem moldura, para a barra lateral ou dentro de um cartão. Sem nada para mostrar, não ocupa lugar.
 */
export function UsageStrip({ pc, stacked, className }: { pc?: string; stacked?: boolean; className?: string }) {
  const t = useT()
  const { reports } = useUsage(pc)
  const list = limitsOf(reports)
  if (!list.length) return null
  return <ul aria-label={t('Limites dos agentes')} className={cn('grid min-w-0', stacked ? 'gap-3' : 'gap-2 sm:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]', className)}>{list.map((item, index) => <Agent key={item.agent + index} item={item} stacked={stacked} />)}</ul>
}
/** Só o logo e a porcentagem do limite mais apertado de cada agente, para caber em uma linha. Quem não informa mostra "–". */
export function UsageMini({ reports }: { reports: MachineReport[] }) {
  const t = useT()
  return <span className="flex shrink-0 items-center gap-2.5 text-xs">{limitsOf(reports).map((item, index) => {
    const [most] = item.limits.filter(limit => limit.used !== null && !stale(limit)).sort((a, b) => b.used! - a.used!)
    const said = most ? item.name + ': ' + Math.round(most.used!) + '%, ' + windowName(most) : t('{{agent}}: limite não informado', { agent: item.name })
    return <span key={item.agent + index} title={said} data-tone={most ? toneOf(most.used!) : 'muted'} className="inline-flex items-center gap-1"><Brand id={item.agent} className="size-3.5" /><span className="sr-only">{said}</span><span aria-hidden className={cn('font-semibold', most && most.used! >= 75 ? 'text-tone' : 'text-muted')}>{most ? Math.round(most.used!) + '%' : '–'}</span></span>
  })}</span>
}
