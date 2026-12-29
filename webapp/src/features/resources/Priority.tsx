import { Check, ChevronDown, FolderGit2, Gauge } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuSub } from '@/components/ui/menu'
import { attempt } from '@/features/shell/feedback'
import { useT } from '@/lib/i18n'
import type { Session } from '@/lib/types'
import { cn } from '@/lib/utils'
import type { Priority } from '../../../../shared/resources'
import { prefer, priorities, priorityInfo } from './data'

/** As quatro prioridades, com o que cada uma faz. follow: a de uma conversa pode seguir a do projeto. */
function Choices({ value, onPick, follow }: { value: Priority | null; onPick(value: Priority | null): void; follow?: Priority }) {
  const t = useT()
  return <>
    {priorities.map(item => <MenuItem key={item.id} icon={item.icon} checked={value === item.id} hint={t(item.hint)} onSelect={() => onPick(item.id)}>{t(item.label)}</MenuItem>)}
    {follow === undefined ? null : <MenuItem icon={FolderGit2} checked={value === null} hint={t('Agora: {{name}}', { name: t(priorityInfo(follow).label) })} onSelect={() => onPick(null)}>{t('A do projeto')}</MenuItem>}
  </>
}
/** No menu de uma conversa. Uma máquina que ainda não tem prioridades não mostra nada. */
export function PrioritySub({ pc, session, disabled }: { pc: string; session: Pick<Session, 'id' | 'priority' | 'ownPriority' | 'kind'>; disabled?: boolean }) {
  const t = useT()
  if (!session.priority || disabled) return null
  const general = session.kind === 'general', own = session.ownPriority ?? (general ? session.priority : null)
  return <MenuSub icon={Gauge} label={t('Prioridade')} hint={t(priorityInfo(session.priority).label)}>
    <Choices value={own} follow={general || own !== null ? undefined : session.priority} onPick={value => void attempt(() => prefer(pc, value, { sessions: [session.id] }))} />
    {!general && own !== null ? <MenuItem icon={FolderGit2} onSelect={() => void attempt(() => prefer(pc, null, { sessions: [session.id] }))}>{t('A do projeto')}</MenuItem> : null}
  </MenuSub>
}
/** Um botão com a prioridade de agora, que abre as outras. */
export function PriorityButton({ label, value, own, onPick, follow, named }: { label: string; value: Priority; /** A escolhida só para isto; null segue o projeto. */ own?: Priority | null; onPick(value: Priority | null): void; follow?: boolean; /** Escreve também do que é: fora de uma linha que já diz. */ named?: boolean }) {
  const t = useT(), info = priorityInfo(value), Icon = info.icon
  return <Menu label={label} trigger={<Button size="sm" variant="ghost" aria-label={label + ': ' + t(info.label)} className="shrink-0 gap-1.5 px-2"><Icon aria-hidden className={cn(value === 'now' ? 'text-accent' : 'text-muted')} /><span>{named ? label + ': ' : null}{t(info.label)}</span><ChevronDown aria-hidden className="size-3.5 text-muted" /></Button>}>
    <Choices value={own === undefined ? value : own} onPick={onPick} />
    {follow && own ? <MenuItem icon={Check} onSelect={() => onPick(null)}>{t('A do projeto')}</MenuItem> : null}
  </Menu>
}
/** A normal é o esperado e não aparece. */
export function PriorityMark({ value }: { value?: Priority }) {
  const t = useT()
  if (!value || value === 'normal') return null
  const { icon: Icon, label } = priorityInfo(value)
  return <span className="inline-flex shrink-0 items-center gap-1"><Icon className={cn('size-3.5', value === 'now' && 'text-accent')} aria-hidden /><span className="sr-only">{t('Prioridade')}: </span>{t(label)}</span>
}
