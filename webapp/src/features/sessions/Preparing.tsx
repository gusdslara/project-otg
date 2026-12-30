import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { Hint } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { openSheet } from '@/features/shell/sheets'
import { ongoing, stepLook } from '@/features/tasks/look'
import { request, said } from '@/lib/api'
import type { Task, TaskDetail } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useDevice } from '@/live/hooks'
import { keys } from '@/live/live'

/** A máquina baixa o projeto, instala e começa a conversa. Ela segue sozinha: fechar só deixa de acompanhar. */
export function Preparing({ pc, first, onStarted, onBack, onLeave }: { pc: string; first: Task; onStarted(id: string): void; onBack(): void; onLeave?(): void }) {
  const t = useT(), device = useDevice(pc)
  const { data } = useQuery({
    queryKey: keys.task(pc, first.id), enabled: Boolean(device), retry: false, refetchOnMount: 'always',
    queryFn: ({ signal }) => request<TaskDetail>(device!, 'tasks/' + encodeURIComponent(first.id), undefined, { signal }),
    // O evento do fim se perde quando o OTG da máquina reinicia no meio.
    refetchInterval: query => query.state.data && !ongoing(query.state.data) ? false : 2000,
  })
  const task: Task = data ?? first, begun = task.session, started = useRef(onStarted)
  useEffect(() => { started.current = onStarted })
  useEffect(() => { if (begun) started.current(begun) }, [begun])
  const over = !ongoing(task) && !begun, reason = task.error ? said(task.error) : ''
  return (
    <div className="grid gap-3">
      <section aria-label={said(task.title)} className="grid gap-3 rounded-xl border bg-surface px-3.5 py-3">
        <h3 className="text-sm">{said(task.title)}</h3>
        <ol className="grid gap-2">{task.steps.map((step, index) => { const { icon: Icon, look, label } = stepLook[step.state]; return <li key={index} className="flex items-start gap-2 text-sm"><Icon className={cn('mt-0.5 size-4 shrink-0', look)} role="img" aria-label={t(label)} /><span className={step.state === 'pending' ? 'text-muted' : ''}>{said(step.what)}</span></li> })}</ol>
        {over ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger [overflow-wrap:anywhere]">{reason || t('A conversa não começou.')}</p> : <Hint role="status">{t('Pode sair desta tela: o pedido continua.')}</Hint>}
      </section>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => { onLeave?.(); openSheet('tarefa', pc + '/' + task.id) }}>{t('Ver a saída')}</Button>
        {over ? <Button variant="primary" onClick={onBack}>{t('Voltar o texto para o campo')}</Button> : onLeave ? <Button onClick={onLeave}>{t('Fechar')}</Button> : null}
      </div>
    </div>
  )
}
