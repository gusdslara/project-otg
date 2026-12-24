import { Button } from '@/components/ui/button'
import { Popover } from '@/components/ui/menu'
import type { Usage } from '@/lib/types'
import { cn, compact, money } from '@/lib/utils'

/** Custo null é "o agente não informa" (agy, Codex): dito assim, nunca como zero. */
const cost = (value: number | null) => value === null ? 'Não informado' : money(value)

export function UsageMeter({ usage, model }: { usage: Usage; model: string }) {
  const share = usage.contextTokens !== undefined && usage.contextWindow ? Math.min(1, usage.contextTokens / usage.contextWindow) : undefined
  const percent = share === undefined ? undefined : Math.round(share * 100)
  const tone = share !== undefined && share > 0.85 ? 'text-danger' : share !== undefined && share > 0.7 ? 'text-warn' : 'text-accent'
  const rows: [string, string][] = [
    ...(usage.contextTokens !== undefined ? [['Contexto', compact(usage.contextTokens) + (usage.contextWindow ? ' de ' + compact(usage.contextWindow) : '')] as [string, string]] : []),
    ...(usage.inputTokens !== undefined ? [['Entrada', compact(usage.inputTokens) + ' tokens'] as [string, string]] : []),
    ...(usage.outputTokens !== undefined ? [['Saída', compact(usage.outputTokens) + ' tokens'] as [string, string]] : []),
    ...(usage.costUsd !== undefined ? [['Custo da conversa', cost(usage.costUsd)] as [string, string]] : []),
  ]
  if (!rows.length) return null
  return (
    <Popover trigger={<Button size="sm" className="border-transparent bg-transparent font-mono text-xs text-muted hover:text-ink" aria-label={'Uso: ' + rows.map(r => r.join(' ')).join(', ')}>
      {share !== undefined ? <svg viewBox="0 0 20 20" className={cn('-rotate-90', tone)} aria-hidden><circle cx="10" cy="10" r="8" fill="none" strokeWidth="3" className="stroke-line-strong" /><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray={share * 50.27 + ' 50.27'} /></svg> : null}
      {percent !== undefined ? percent + '%' : usage.costUsd != null ? money(usage.costUsd) : 'Uso'}</Button>}>
      <h2 className="mb-2 text-sm">Uso · {model}</h2>
      <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">{rows.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted">{label}</dt><dd className="text-right font-mono text-[0.8rem]">{value}</dd></div>)}</dl>
      {share !== undefined && share > 0.7 ? <p className="mt-2.5 max-w-56 text-xs text-muted">O contexto está enchendo. Comece uma conversa nova para tarefas diferentes.</p> : null}
    </Popover>
  )
}
