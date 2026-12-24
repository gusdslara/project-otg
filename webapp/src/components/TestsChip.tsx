import { isTestReport, testsInfo, testsText } from '@/lib/situations'
import { duration } from '@/lib/time'
import type { Card } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Resultado dos testes de um card ou de uma conversa, sempre com ícone e texto à vista (nada escondido em dica).
 *
 *   <TestsChip tests={card.tests} />             // "128 passaram" · "4 de 131 falharam" · "Testes rodando"
 *   <TestsChip tests={session.tests} details />  // com o comando, a duração e os testes que falharam logo abaixo
 *
 * Sem testes ainda (null) não desenha nada. source "agent" quer dizer que o resultado só foi visto na conversa;
 * o que vale para o merge é o do motor.
 */
export function TestsChip({ tests, details, className }: { tests: Card['tests'] | undefined; details?: boolean; className?: string }) {
  if (!tests) return null
  const info = testsInfo(tests.state)
  const Icon = info.icon
  const report = isTestReport(tests) ? tests : undefined
  const text = testsText(tests)
  const chip = (
    <span data-tone={info.tone} data-tests={tests.state}
      className={cn('inline-flex h-6 w-fit max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-tone-soft px-2 text-[0.78rem] font-semibold text-tone-ink', !details && className)}>
      <Icon aria-hidden className={cn('size-3.5 shrink-0', info.spin && 'animate-spin')} />
      <span className="truncate">{text === info.label ? null : <span className="sr-only">{info.label}: </span>}{text}</span>
    </span>
  )
  if (!details) return chip
  const facts = [report?.source === 'agent' ? 'Visto na conversa' : report ? 'Rodado pelo motor' : '', report?.durationMs ? duration(report.durationMs) : '', report?.skipped ? report.skipped + ' pulados' : ''].filter(Boolean)
  return (
    <div className={cn('grid min-w-0 justify-items-start gap-1.5', className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{chip}{facts.length ? <span className="text-xs text-muted">{facts.join(' · ')}</span> : null}</div>
      {tests.summary && tests.summary !== text ? <p className="text-sm text-muted">{tests.summary}</p> : null}
      {report?.failures.length ? <ul aria-label="Testes que falharam" className="grid gap-0.5 font-mono text-xs text-ink">{report.failures.map(name => <li key={name} className="truncate">{name}</li>)}</ul> : null}
      {report?.command ? <code className="max-w-full truncate rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-muted">{report.command}</code> : null}
    </div>
  )
}
