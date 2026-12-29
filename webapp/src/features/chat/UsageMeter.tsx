import { useQuery } from '@tanstack/react-query'
import { ChevronDown, LoaderCircle } from 'lucide-react'
import type { SessionUsageDetail, Tokens, UsageTurn } from '../../../../shared/usage'
import { Button } from '@/components/ui/button'
import { Popover } from '@/components/ui/menu'
import { effortLabel, modelLabel } from '@/lib/agents'
import { request } from '@/lib/api'
import type { Device, Usage } from '@/lib/types'
import { compact, money } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { cn } from '@/lib/utils'
import { ContextPanel, type Compacting } from './ContextPanel'

/** Quanto do contexto já foi usado, de 0 a 1; undefined quando o agente não informa. */
export const usageShare = (usage: Usage) => usage.contextTokens !== undefined && usage.contextWindow ? Math.min(1, usage.contextTokens / usage.contextWindow) : undefined

/** Todas as linhas, sempre: o que o agente não informa é dito assim, e nunca como zero. */
export function usageRows(usage: Usage): [name: string, value: string][] {
  const tokens = (value: number | null | undefined) => value == null ? tr('Não informado') : tr('{{total}} tokens', { total: compact(value) })
  const { cacheReadTokens: read, cacheWriteTokens: written } = usage
  return [
    [tr('Contexto'), usage.contextTokens === undefined ? tr('Não informado') : usage.contextWindow ? tr('{{used}} de {{total}}', { used: compact(usage.contextTokens), total: compact(usage.contextWindow) }) : tr('{{used}}, limite não informado', { used: compact(usage.contextTokens) })],
    [tr('Entrada'), tokens(usage.inputTokens)],
    [tr('Lido do cache'), tokens(read)],
    ...(written ? [[tr('Gravado no cache'), tokens(written)] as [string, string]] : []),
    [tr('Saída'), tokens(usage.outputTokens)],
    [tr('Custo da conversa'), usage.costUsd == null ? tr('Não informado') : money(usage.costUsd)],
  ]
}
const modelName = (item: { model: string | null; label: string | null }) => item.label ?? (item.model ? modelLabel(item.model) : tr('Modelo não informado'))
const flow = (tokens: Tokens) => tr('entrada {{input}}, saída {{output}}', { input: compact(tokens.input + tokens.cacheRead + tokens.cacheWrite), output: compact(tokens.output) })

/** Só é buscado quando alguém abre. */
function Detail({ device, session }: { device: Device; session: string }) {
  const t = useT()
  const { data, isPending } = useQuery({ queryKey: ['session-usage', device.id, session], queryFn: ({ signal }) => request<Partial<SessionUsageDetail>>(device, 'sessions/' + encodeURIComponent(session) + '?usage=1', undefined, { signal }), retry: false, staleTime: 5000 })
  if (isPending) return <p className="mt-3 border-t pt-2.5 text-xs text-muted" role="status">{t('Carregando…')}</p>
  if (!data?.turns?.length) return <p className="mt-3 border-t pt-2.5 text-xs text-muted">{data?.why ? t(data.why.text, data.why.params) : t('O detalhe por resposta não está disponível.')}</p>
  const turn = (item: UsageTurn) => (
    <li key={item.at} className="grid gap-0.5"><span className="flex justify-between gap-3"><span>{when(item.at)}</span><span className="min-w-0 truncate text-muted">{item.models.map(model => [modelName(model), model.effort ? effortLabel(model.effort) : ''].filter(Boolean).join(' · ')).join(', ')}</span></span>
      <span className="text-muted">{flow(item.tokens)}{item.helpers.calls ? ' · ' + t('ajudantes: {{flow}}', { flow: flow(item.helpers) }) : ''}</span></li>
  )
  return (
    <div className="mt-3 grid gap-2.5 border-t pt-2.5 text-xs">
      <section className="grid gap-1.5"><h3 className="text-xs">{t('Por modelo')}</h3><ul className="grid gap-1.5">{data.models?.map(item => <li key={String(item.model)} className="grid gap-0.5"><span className="font-medium">{modelName(item)}</span><span className="text-muted">{flow(item.tokens)}</span></li>)}</ul></section>
      <details><summary className="min-h-8 cursor-pointer content-center font-medium pointer-coarse:min-h-11">{t('Por pedido ({{total}})', { total: data.turnsTotal ?? data.turns.length })}</summary><ul className="mt-1 grid gap-2">{data.turns.map(turn)}</ul>
        {(data.turnsTotal ?? 0) > data.turns.length ? <p className="mt-2 text-muted">{t('Só os {{total}} mais recentes.', { total: data.turns.length })}</p> : null}</details>
    </div>
  )
}

/** O uso da conversa, sempre à vista ao lado do modelo. Tocar abre o contexto, com o que dá para fazer com ele, e a conta inteira. */
export function UsageMeter({ open, onOpen, usage = {}, model, device, session, narrow, compacting = null, write = false }: { /** Para abrir também por um comando. */ open?: boolean; onOpen?(open: boolean): void; usage?: Usage; model: string; device?: Device; session?: string; narrow?: boolean; compacting?: Compacting; /** Pode compactar e escolher quando. */ write?: boolean }) {
  const t = useT()
  const share = usageShare(usage)
  const percent = share === undefined ? undefined : Math.round(share * 100)
  const tone = share !== undefined && share > 0.85 ? 'text-danger' : share !== undefined && share > 0.7 ? 'text-warn' : 'text-accent'
  const rows = usageRows(usage), [context, ...spent] = rows
  return (
    <Popover open={open} onOpenChange={onOpen} className="w-[min(25rem,calc(100vw-1rem))] max-w-none p-4 max-h-[min(43rem,var(--radix-popper-available-height,43rem))]" align={narrow ? 'end' : 'start'} trigger={<Button size="sm" className={cn('shrink-0 border-transparent bg-transparent font-mono text-xs text-muted hover:text-ink', narrow && 'gap-1 px-1 pointer-coarse:px-1')} aria-label={t('Uso: {{list}}', { list: rows.map(r => r.join(' ')).join(', ') })}>
      {compacting === 'now' ? <LoaderCircle className="animate-spin text-busy" aria-hidden /> : share !== undefined ? <svg viewBox="0 0 20 20" className={cn('-rotate-90', tone)} aria-hidden><circle cx="10" cy="10" r="8" fill="none" strokeWidth="3" className="stroke-line-strong" /><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray={share * 50.27 + ' 50.27'} /></svg> : null}
      {percent !== undefined ? percent + '%' : usage.contextTokens !== undefined ? compact(usage.contextTokens) : t('Uso')}</Button>}>
      <header className="mb-2.5 grid gap-0.5"><div className="flex items-baseline justify-between gap-3"><h2 className="text-sm">{t('Contexto')}</h2><span className="min-w-0 truncate text-xs text-muted">{model}</span></div>
        <p className="flex items-baseline gap-2"><span className={cn(usage.contextTokens === undefined ? 'text-sm text-muted' : 'text-lg font-semibold tracking-tight')}>{context![1]}</span>{percent !== undefined ? <span className={cn('text-sm font-medium', tone)}>{percent}%</span> : null}</p></header>
      {device && session ? <ContextPanel device={device} session={session} {...(usage.contextTokens === undefined ? {} : { size: usage.contextTokens })} compacting={compacting} write={write} /> : null}
      <details className="group mt-3.5 border-t pt-1.5"><summary className="flex min-h-9 items-center gap-1 text-[0.82rem] font-medium pointer-coarse:min-h-11">{t('Uso e custo')}<ChevronDown className="size-3.5 text-muted transition-transform group-open:rotate-180" aria-hidden /><span className="ml-auto font-mono text-xs font-normal text-muted">{usage.costUsd == null ? '' : money(usage.costUsd)}</span></summary>
        <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-[0.82rem]">{spent.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted">{label}</dt><dd className="text-right font-mono text-xs">{value}</dd></div>)}</dl>
        {device && session ? <Detail device={device} session={session} /> : null}
      </details>
    </Popover>
  )
}
