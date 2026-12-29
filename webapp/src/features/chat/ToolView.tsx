import { Bot, ChevronRight, CircleAlert, CircleStop, FilePen, FileText, Globe, ListChecks, LoaderCircle, Search, SquareTerminal, Wrench, type LucideIcon } from 'lucide-react'
import { createContext, lazy, Suspense, use, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { Elapsed } from '@/components/ui/basics'
import { duration } from '@/lib/time'
import { useT } from '@/lib/i18n'
import type { Device, Message, Todo, ToolCall, ToolKind } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Attachments } from './AttachmentView'
import { Counts } from './Counts'
import { CopyButton } from './CodeBlock'

/** Abre a conversa do subagente que uma ação criou. Falta onde não há painel para mostrá-la. */
export const OpenAgent = createContext<((tool: string) => void) | null>(null)

const DiffView = lazy(() => import('./DiffView'))
const icons: Record<ToolKind, LucideIcon> = { read: FileText, edit: FilePen, command: SquareTerminal, search: Search, web: Globe, agent: Bot, plan: ListChecks, other: Wrench }
const asText = (value: unknown): string => value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2)

/** Entrada legível: um comando aparece como comando, não como JSON. */
export function inputText(tool: ToolCall): string {
  const input = tool.input
  if (input && typeof input === 'object') { const command = (input as { command?: unknown }).command; if (typeof command === 'string') return command }
  return asText(input)
}
function Block({ label, copy, text, error }: { label: string; copy: string; text: string; error?: boolean }) {
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex items-center justify-between text-xs text-muted"><span>{label}</span><CopyButton text={text} label={copy} /></div>
      <pre tabIndex={0} className={cn('max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2 font-mono text-[0.78rem] leading-relaxed', error && 'text-danger')}>{text}</pre>
    </div>
  )
}
export function TodoList({ todos }: { todos: Todo[] }) {
  const t = useT()
  return <ul className="grid gap-1.5 text-sm">{todos.map((todo, index) => (
    <li key={index} className={cn('flex items-start gap-2.5', todo.state === 'completed' && 'text-muted')}>
      <span className={cn('mt-1 grid size-3.5 shrink-0 place-items-center rounded-full border', todo.state === 'completed' ? 'border-accent bg-accent' : todo.state === 'in_progress' ? 'border-busy bg-busy-soft' : 'border-line-strong')} role="img" aria-label={todo.state === 'completed' ? t('Feito') : todo.state === 'in_progress' ? t('Em andamento') : t('A fazer')}>{todo.state === 'in_progress' ? <span className="size-1.5 animate-pulse-dot rounded-full bg-busy" /> : null}</span>
      <span className={cn(todo.state === 'completed' && 'line-through decoration-line-strong', todo.state === 'in_progress' && 'font-medium')}>{todo.text}</span>
    </li>
  ))}</ul>
}

/** live diz se a IA ainda trabalha: uma ação "em execução" de uma conversa que parou aparece como parada, sem relógio. */
export function ToolRow({ message, nested = [], pc, live }: { message: Message; nested?: Message[]; pc: string; live: boolean }) {
  const t = useT()
  const tool = message.tool
  const [open, setOpen] = useState(false), openAgent = use(OpenAgent)
  // Uma máquina com OTG antigo só manda o resumo em texto.
  if (!tool) return <p className="flex min-h-8 items-center gap-2.5 px-2 text-sm text-muted"><Wrench className="size-4 shrink-0" aria-hidden /><span className="min-w-0 truncate">{message.text}</span></p>
  const Icon = icons[tool.kind] ?? Wrench
  const input = inputText(tool)
  const output = asText(tool.output)
  const added = tool.diff?.reduce((sum, f) => sum + f.added, 0)
  const removed = tool.diff?.reduce((sum, f) => sum + f.removed, 0)
  const running = tool.state === 'running' && live
  const stopped = tool.state === 'running' && !live
  return (
    <div className="min-w-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm hover:bg-surface-2 pointer-coarse:min-h-11">
        {running ? <LoaderCircle className="size-4 shrink-0 animate-spin text-busy" aria-label={t('Em execução')} /> : stopped ? <CircleStop className="size-4 shrink-0 text-muted" aria-label={t('Parou sem terminar')} /> : tool.state === 'error' ? <CircleAlert className="size-4 shrink-0 text-danger" aria-label={t('Falhou')} /> : <Icon className="size-4 shrink-0 text-muted" aria-hidden />}
        <span className={cn('min-w-0 flex-1 truncate', tool.kind === 'command' ? 'font-mono text-[0.8rem]' : '')}>{tool.title || message.text || tool.name}</span>
        {tool.diff?.length ? <Counts added={added} removed={removed} /> : null}
        {running && tool.startedAt ? <Elapsed since={tool.startedAt} skew={liveFor(pc)?.skew} /> : tool.startedAt && tool.endedAt ? <span className="font-mono text-xs text-muted">{duration(tool.endedAt - tool.startedAt)}</span> : null}
        <ChevronRight className={cn('size-3.5 shrink-0 text-muted transition-transform', open && 'rotate-90')} aria-hidden />
      </button>
      {open ? (
        <div className="mb-2 ml-4 mt-1 grid min-w-0 gap-3 border-l pl-4">
          {tool.kind === 'agent' && openAgent ? <Button size="sm" icon={Bot} className="justify-self-start" onClick={() => openAgent(tool.id)}>{t('Ver o que este subagente faz')}</Button> : null}
          {tool.todos?.length ? <TodoList todos={tool.todos} /> : null}
          {tool.diff?.length ? <Suspense fallback={<div className="skeleton h-20" />}><DiffView files={tool.diff} /></Suspense> : null}
          {input && !tool.todos?.length && !tool.diff?.length ? <Block label={tool.kind === 'command' ? t('Comando') : t('Entrada')} copy={tool.kind === 'command' ? t('Copiar comando') : t('Copiar entrada')} text={input} /> : null}
          {output ? <Block label={t('Saída')} copy={t('Copiar saída')} text={output} error={tool.state === 'error'} /> : running ? <p className="text-sm text-muted">{t('Ainda sem saída.')}</p> : stopped ? <p className="text-sm text-muted">{t('Parou antes de terminar, sem saída.')}</p> : null}
          {tool.truncated ? <p className="text-xs text-muted">{t('Saída cortada pela máquina por ser muito longa.')}</p> : null}
          {nested.length ? <div>{nested.map(m => <ToolRow key={m.sequence} message={m} pc={pc} live={live} />)}</div> : null}
        </div>
      ) : null}
    </div>
  )
}

/** Ações seguidas viram uma linha só; a última fica à vista e as outras abrem num toque. As imagens que elas produziram ficam sempre à vista. */
export function ToolGroup({ messages, nested, pc, device, live }: { messages: Message[]; nested: Map<string, Message[]>; pc: string; device: Device; live: boolean }) {
  const t = useT()
  const pictures = useMemo(() => messages.flatMap(m => m.attachments ?? []), [messages])
  return (
    <div className="grid min-w-0 gap-1.5">
      {messages.length === 1 ? <ToolRow message={messages[0]!} nested={messages[0]!.tool ? nested.get(messages[0]!.tool.id) : undefined} pc={pc} live={live} /> : <ToolList messages={messages} nested={nested} pc={pc} live={live} />}
      <Attachments items={pictures} device={device} label={t('Imagens da IA')} className="pl-8" />
    </div>
  )
}
function ToolList({ messages, nested, pc, live }: { messages: Message[]; nested: Map<string, Message[]>; pc: string; live: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const nestedOf = (m: Message) => m.tool ? nested.get(m.tool.id) : undefined
  const last = messages.at(-1)!
  const failed = messages.filter(m => m.tool?.state === 'error').length
  const running = live && messages.some(m => m.tool?.state === 'running')
  return (
    <div className="min-w-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm text-muted hover:bg-surface-2 pointer-coarse:min-h-11">
        {running ? <LoaderCircle className="size-4 shrink-0 animate-spin text-busy" aria-hidden /> : <Wrench className="size-4 shrink-0" aria-hidden />}
        <span className="shrink-0 font-medium text-ink">{t('{{count}} ações', { count: messages.length })}</span>{failed ? <span className="shrink-0 text-danger">{t('{{count}} falharam', { count: failed })}</span> : null}
        {open ? null : <span className="min-w-0 truncate">{last.tool?.title ?? last.text}</span>}
        <ChevronRight className={cn('ml-auto size-3.5 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden />
      </button>
      {open ? <div className="ml-4 border-l pl-2">{messages.map(m => <ToolRow key={m.sequence} message={m} nested={nestedOf(m)} pc={pc} live={live} />)}</div> : null}
    </div>
  )
}
