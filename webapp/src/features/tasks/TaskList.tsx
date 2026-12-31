import { ChevronRight, Wrench } from 'lucide-react'
import { useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { Badge, Elapsed } from '@/components/ui/basics'
import { liveFor } from '@/features/auth/access'
import { sheetLink } from '@/features/shell/sheets'
import { said } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useTasks } from '@/live/reads'
import { ongoing, taskLook } from './look'

/** O que está sendo instalado, atualizado ou reiniciado nesta máquina agora. Sem nada, não ocupa lugar. */
export function RunningTasks({ pc }: { pc: string }) {
  const t = useT()
  const location = useLocation()
  const { data, refetch } = useTasks(pc)
  const items = data?.items.filter(ongoing) ?? [], some = items.length > 0
  // Com algo em andamento a lista é relida: o evento do fim se perde quando o OTG da máquina reinicia no meio.
  useEffect(() => { if (!some) return; const timer = setInterval(() => { if (!document.hidden) void refetch() }, 15_000); return () => clearInterval(timer) }, [some, refetch])
  if (!items.length) return null
  return (
    <ul aria-label={t('Tarefas em andamento')} className="grid gap-1.5">{items.map(task => (
      <li key={task.id}><Link {...sheetLink(location, 'tarefa', pc + '/' + task.id)} className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-lg border bg-surface px-3 py-1.5 text-sm transition-colors hover:border-line-strong">
        <Wrench className="size-4 shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1 basis-20">{said(task.title)}</span>
        {task.state === 'waiting' ? <Badge tone="warn">{t(taskLook.waiting.label)}</Badge> : <Elapsed since={task.startedAt} skew={liveFor(pc)?.skew} />}<ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
      </Link></li>
    ))}</ul>
  )
}
