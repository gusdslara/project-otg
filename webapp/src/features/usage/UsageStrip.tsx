import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import type { PlanLimit } from '../../../../shared/usage'
import { Brand } from '@/components/Brand'
import { Bar } from '@/components/Meter'
import { language, msg, tr, useT } from '@/lib/i18n'
import { clock, isToday } from '@/lib/time'
import { cn } from '@/lib/utils'
import { brief, byAgent, connected, limitsOf, quotas, stale, tightest, type AgentLimits, type MachineReport } from './totals'
import { useUsage } from './useUsage'

/** Os motivos que a máquina manda, para eles terem tradução. */
export const REASONS = [msg('Esta conta do Claude não usa limites de plano.'), msg('O Claude Code não informou os limites agora.'), msg('O Antigravity não informou os limites agora.'), msg('O Codex não informou os limites desta conta.'), msg('O agente não respondeu sobre os limites.'),
  msg('Perguntando ao agente…'), msg('Os limites são da conta inteira. Só quem vê a máquina toda vê.'), msg('O agente não está instalado nesta máquina.'), msg('As conversas daqui usam uma chave de API, que não tem limite de plano.'), msg('Nenhum uso registrado nos últimos 30 dias.'),
  msg('A contagem de uso está desligada nesta máquina.'), msg('O histórico do agente não traz o uso desta conversa.'), msg('Conecte o Codex desta máquina em Ajustes, Contas e Drive.')]

const windowName = (limit: PlanLimit) => limit.window === '5h' ? tr('5 horas') : limit.window === 'week' ? tr('Semana') : tr('Limite')
/** Onde a barra é estreita. O nome inteiro continua para o leitor de tela. */
const windowShort = (limit: PlanLimit) => limit.window === '5h' ? tr('5 h') : limit.window === 'week' ? tr('Sem.') : tr('Limite')
/** "às 14:10", ou "seg. às 14:10" quando é outro dia. */
const renewal = (at: number) => isToday(at) ? tr('renova às {{time}}', { time: clock(at) }) : tr('renova {{day}} às {{time}}', { day: new Intl.DateTimeFormat(language(), { weekday: 'short', day: '2-digit' }).format(at), time: clock(at) })
/** O mesmo, em poucas letras: "14:10" ou "seg 14:10". A de 5 horas dispensa o dia: ela renova sempre nas próximas horas. */
const shortly = ({ window }: PlanLimit, at: number) => (window === '5h' || isToday(at) ? '' : new Intl.DateTimeFormat(language(), { weekday: 'short' }).format(at).replace('.', '') + ' ') + clock(at)
const toneOf = (used: number) => used >= 90 ? 'danger' : used >= 75 ? 'warn' : 'busy'

export function LimitBar({ limit, scope }: { limit: PlanLimit; scope?: boolean }) {
  const old = stale(limit), used = old ? null : limit.used
  const name = windowName(limit) + (scope && limit.scope ? ' · ' + limit.scope : '')
  const value = used === null ? tr('Não informado') : Math.round(used) + '%'
  const when = old ? tr('renovou desde a última leitura') : limit.resetsAt ? renewal(limit.resetsAt) : ''
  return (
    <div data-tone={used === null ? 'muted' : toneOf(used)} className="@container/bar grid min-w-0 content-start gap-1 text-xs">
      <span className="flex min-w-0 items-baseline gap-1">
        {scope ? <span className="min-w-0 truncate text-muted">{name}</span> : <><span className="shrink-0 text-muted @max-[12.5rem]/bar:sr-only">{name}</span><span aria-hidden className="shrink-0 text-muted @min-[12.5rem]/bar:hidden">{windowShort(limit)}</span></>}
        {when ? <span title={when} className="inline-flex min-w-0 items-center gap-0.5 text-[0.7rem] text-muted"><RefreshCw className="size-2.5 shrink-0 @max-[7rem]/bar:hidden" aria-hidden /><span className="sr-only">{when}</span><span aria-hidden className="truncate">{old ? when : shortly(limit, limit.resetsAt!)}</span></span> : null}
        <strong className="ml-auto shrink-0 font-semibold">{value}</strong>
      </span>
      {used === null ? null : <span role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)} aria-valuetext={[value, when].filter(Boolean).join(', ')}><Bar percent={used} /></span>}
    </div>
  )
}
/** "Gemini Models" vira "Gemini", e "Claude and GPT models", "Claude/GPT": o nome inteiro fica no grupo. */
const briefly = (scope: string) => scope.replace(/ models$/i, '').replace(/ (and|e) /i, '/')
/** O rótulo à esquerda das janelas quando há largura, e em cima delas quando não há. */
const Windows = ({ label, limits }: { label: ReactNode; limits: PlanLimit[] }) => (
  <div className="grid min-w-0 grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-center gap-x-2.5 gap-y-1 @min-[19rem]/account:grid-cols-[4.4rem_minmax(0,5fr)_minmax(0,7fr)]">
    <span className="col-span-2 min-w-0 truncate text-xs font-medium @min-[19rem]/account:col-span-1">{label}</span>
    {limits.map(limit => <div key={limit.id} className="min-w-0 only-of-type:col-span-2"><LimitBar limit={limit} /></div>)}
  </div>
)
function Account({ item }: { item: AgentLimits }) {
  const t = useT()
  const limits = tightest(item.limits), groups = quotas(item.limits)
  const title = <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium"><Brand id={item.agent} />{item.name}{item.where ? <span title={item.where} className="min-w-0 truncate text-xs font-normal text-muted">{item.where}</span> : null}</span>
  // Uma cota só, sem máquina a dizer: o nome do agente é o rótulo da linha.
  if (!groups && limits.length && !item.where) return <div className="@container/account min-w-0"><Windows label={title} limits={limits} /></div>
  return (
    <div className="@container/account grid min-w-0 content-start gap-1.5">
      {title}
      {groups ? groups.map(group => <div key={group.scope} role="group" aria-label={group.scope} data-quota={group.scope} title={group.scope}><Windows label={briefly(group.scope)} limits={group.limits} /></div>)
        : limits.length ? <div className={cn('grid gap-x-3', limits.length > 1 && 'grid-cols-[minmax(0,5fr)_minmax(0,7fr)]')}>{limits.map(limit => <LimitBar key={limit.id} limit={limit} />)}</div>
        : <p className="text-xs text-muted">{item.why ? t(item.why.text, item.why.params) : t('Limites não informados.')}</p>}
    </div>
  )
}
/**
 * Os limites do plano, um cartão por agente, lado a lado enquanto couberem. As contas do mesmo agente em máquinas diferentes ficam no
 * mesmo cartão, que ocupa a largura de todas. pc: só desta máquina; sem ele, de todas, e a mesma conta aparece uma vez. Sem nada para
 * mostrar, não ocupa lugar.
 */
export function UsageStrip({ pc }: { pc?: string }) {
  const t = useT()
  const { reports } = useUsage(pc)
  // Quem tem mais contas vai por último: os menores dividem a primeira linha.
  const list = byAgent(connected(limitsOf(reports))).sort((a, b) => a.length - b.length)
  if (!list.length) return null
  return <ul aria-label={t('Limites dos agentes')} className="flex min-w-0 flex-wrap gap-2">{list.map(accounts => (
    <li key={accounts[0]!.agent} style={{ flex: accounts.length + ' 1 ' + accounts.length * 15.5 + 'rem' }} className="grid min-w-0 content-start gap-x-5 gap-y-2.5 rounded-xl border bg-surface px-3 py-2.5 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
      {accounts.map((item, index) => <Account key={index} item={item} />)}
    </li>
  ))}</ul>
}
/** Uma linha: o logo de cada agente e a porcentagem do limite mais apertado dele, entre todas as contas. Quem tem cotas separadas, como o Antigravity, mostra uma por cota. Quem não informa mostra "–". */
export function UsageMini({ reports }: { reports: MachineReport[] }) {
  const t = useT()
  return <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">{byAgent(connected(limitsOf(reports))).map(accounts => {
    const { agent, name } = accounts[0]!
    return <span key={agent} data-agent={agent} className="inline-flex items-center gap-1.5 whitespace-nowrap"><Brand id={agent} className="size-3.5" />{brief(accounts).map(({ scope, most }) => {
      const said = most ? name + (scope ? ' ' + briefly(scope) : '') + ': ' + Math.round(most.used!) + '%, ' + windowName(most) : t('{{agent}}: limite não informado', { agent: name })
      return <span key={scope} title={said} data-tone={most ? toneOf(most.used!) : 'muted'} className="inline-flex items-center gap-1"><span className="sr-only">{said}</span>{scope ? <span aria-hidden className="text-muted">{briefly(scope).split('/')[0]}</span> : null}<span aria-hidden className={cn('font-semibold', most && most.used! >= 75 ? 'text-tone' : 'text-muted')}>{most ? Math.round(most.used!) + '%' : '–'}</span></span>
    })}</span>
  })}</span>
}
