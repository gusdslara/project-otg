import { ChevronRight, Gauge } from 'lucide-react'
import { useId, useState } from 'react'
import { allTokens, type Period, type Tokens } from '../../../../shared/usage'
import { Brand } from '@/components/Brand'
import { Bar } from '@/components/Meter'
import { Hint, Skeletons, Tabs } from '@/components/ui/basics'
import { compact, percent } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { createStore, saved, useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { limitsOf, quotas, sum, tightest, totals, type GroupBy } from './totals'
import { LimitBar, UsageMini, UsageStrip } from './UsageStrip'
import { useUsage } from './useUsage'

const Flow = ({ tokens }: { tokens: Tokens }) => {
  const t = useT()
  return <>{t('entrada {{input}} · cache {{cache}} · saída {{output}}', { input: compact(tokens.input + tokens.cacheWrite), cache: compact(tokens.cacheRead), output: compact(tokens.output) })}</>
}
/** O total por período, por modelo, máquina ou projeto. Com project, só o dele. */
export function UsagePanel({ pc, project, className }: { pc?: string; project?: string; className?: string }) {
  const t = useT()
  const [period, setPeriod] = useState<Period>('today')
  const [chosen, setBy] = useState<GroupBy>('model')
  const { reports, loading, missing, reading } = useUsage(pc)
  if (loading && !reports.length) return <Skeletons count={2} />
  const groups = [{ id: 'model' as const, label: t('Modelo') }, ...(pc === undefined ? [{ id: 'machine' as const, label: t('Máquina') }] : []), ...(project === undefined ? [{ id: 'project' as const, label: t('Projeto') }] : [])]
  const by = groups.some(item => item.id === chosen) ? chosen : 'model'
  const list = totals(reports, period, by, project), all = sum(list), most = list[0] ? allTokens(list[0].tokens) : 0
  const progress = reports.map(item => item.report.reading).filter(item => item !== null)
  const scoped = project === undefined ? limitsOf(reports).filter(item => !quotas(item.limits) && item.limits.length > tightest(item.limits).length) : []
  return (
    <div className={cn('@container/usage grid min-w-0 gap-3', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs<Period> label={t('Período')} className="max-sm:w-full" value={period} onChange={setPeriod} items={[{ id: 'today', label: t('Hoje') }, { id: 'week', label: t('7 dias') }, { id: 'month', label: t('30 dias') }]} />
        {groups.length > 1 ? <Tabs<GroupBy> label={t('Somar por')} className="max-sm:w-full" value={by} onChange={setBy} items={groups} /> : null}
        {list.length ? <p className="min-w-0 text-sm @min-[52rem]/usage:ml-auto @min-[52rem]/usage:text-right"><strong className="font-semibold">{t('{{total}} tokens', { total: compact(allTokens(all)) })}</strong> <span className="text-muted">{t('em {{count}} respostas', { count: all.calls })}<br /><Flow tokens={all} /></span></p> : null}
      </div>
      {list.length ? <ul className="grid gap-x-6 gap-y-3 @min-[34rem]/usage:grid-cols-2 @min-[56rem]/usage:grid-cols-3">{list.map(item => (
          <li key={item.key} data-tone="busy" className="grid min-w-0 gap-1 text-sm">
            <span className="flex min-w-0 items-center gap-2">{item.agent ? <Brand id={item.agent} title="" /> : null}<span className="min-w-0 truncate font-medium">{item.name}</span><span className="ml-auto shrink-0 font-mono text-[0.8rem]">{compact(allTokens(item.tokens))} · {percent(allTokens(item.tokens) / Math.max(1, allTokens(all)) * 100)}</span></span>
            <Bar percent={allTokens(item.tokens) / Math.max(1, most) * 100} /><span className="text-xs text-muted"><Flow tokens={item.tokens} /></span>
          </li>
        ))}</ul>
      : reports.length ? <p className="text-sm text-muted">{reading ? t('Lendo o histórico dos agentes…') : t('Nenhum uso registrado neste período.')}</p> : <p className="text-sm text-muted">{t('Uso não informado por nenhuma máquina agora.')}</p>}
      {scoped.length ? <section className="grid gap-3"><h3 className="text-sm">{t('Todos os limites')}</h3>{scoped.map((item, index) => <div key={item.agent + index} className="grid gap-2"><span className="flex items-center gap-1.5 text-sm"><Brand id={item.agent} />{item.name}</span><div className="grid gap-x-4 gap-y-2.5 @min-[34rem]/usage:grid-cols-2 @min-[56rem]/usage:grid-cols-3">{item.limits.map(limit => <LimitBar key={limit.id} limit={limit} scope />)}</div></div>)}</section> : null}
      <div className="grid gap-1">
        {progress.length ? <Hint>{t('Lendo o histórico: {{done}} de {{total}} arquivos. Os totais ainda vão crescer.', { done: progress.reduce((n, item) => n + item.done, 0), total: progress.reduce((n, item) => n + item.total, 0) })}</Hint> : null}
        {missing.length ? <Hint>{t('Sem o uso de {{names}}.', { names: missing.join(', ') })}</Hint> : null}
        {reports.some(item => !item.report.whole) ? <Hint>{t('Só o uso dos projetos que você alcança.')}</Hint> : null}
        <Hint>{t('O custo por período não é informado pelos agentes.')}</Hint>
      </div>
    </div>
  )
}

// Outro nome que o de antes: quem abriu quando os limites não se recolhiam também começa no resumo.
const OPEN = 'otg-usage-details'
const opened = createStore(saved.get(OPEN) === '1')
/** Começa recolhido, em uma linha: quanto cada agente já usou. Em um toque, no mesmo lugar, os limites com as janelas e a hora de renovar e os totais de tokens. Sem nenhuma máquina que conte, não aparece. */
export function UsageBox({ pc, project, className }: { pc?: string; project?: string; className?: string }) {
  const t = useT(), id = useId()
  const open = useStore(opened)
  const { reports } = useUsage(pc)
  if (!reports.length) return null
  const today = sum(totals(reports, 'today', 'model', project))
  return (
    <section aria-label={t('Uso dos agentes')} className={cn('grid min-w-0 gap-2', className)}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => { saved.set(OPEN, open ? '' : '1'); opened.set(!open) }} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-lg px-1 py-1 text-left text-sm">
        <span className="inline-flex items-center gap-2 whitespace-nowrap font-semibold"><ChevronRight className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-90')} aria-hidden /><Gauge className="size-4 shrink-0 text-muted" aria-hidden />{t('Uso dos agentes')}</span>
        {project === undefined ? <UsageMini reports={reports} /> : null}
        <span className="ml-auto min-w-0 truncate text-xs text-muted max-md:hidden">{today.calls ? t('hoje: {{total}} tokens', { total: compact(allTokens(today)) }) : t('nenhum uso hoje')}</span>
      </button>
      <div id={id} hidden={!open} className="grid min-w-0 gap-2 [&[hidden]]:hidden">{open ? <>{project === undefined ? <UsageStrip pc={pc} /> : null}<UsagePanel pc={pc} project={project} className="rounded-xl border bg-surface p-3.5 sm:p-4" /></> : null}</div>
    </section>
  )
}
