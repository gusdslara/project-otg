import { Archive, ArchiveRestore, ArrowDown, ArrowLeft, Bot, CircleAlert, CircleCheck, Clock3, Copy, Ellipsis, FileDiff, Files, ListChecks, LoaderCircle, MessageSquareText, PanelRight, Pencil, Pin, PinOff, Sparkles, Square, SquareKanban, SquareTerminal, Wrench, X } from 'lucide-react'
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Badge, Dot, Elapsed, Empty, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { PendingCard } from '@/features/inbox/PendingCard'
import { interrupt, sessionAction } from '@/features/sessions/actions'
import { copy, confirmDialog } from '@/features/shell/feedback'
import { goBack } from '@/features/shell/nav'
import { activityLabel, agentNames, describe, modelLabel, pickChoice, resolveAgents, sendMode } from '@/lib/agents'
import { request } from '@/lib/api'
import { createStore, saved, useStore } from '@/lib/store'
import { clock, dayName, when } from '@/lib/time'
import type { Attachment, Device, Message, Mode, Session, SessionDetail } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useInventory, useOlderMessages, usePcStatus, useProjectName, useSessionDetail } from '@/live/hooks'
import { keys } from '@/live/live'
import { AttachmentView } from './AttachmentView'
import { CopyButton } from './CodeBlock'
import { Composer, type LocalCommand } from './Composer'
import { Markdown } from './Markdown'
import { QueueList } from './QueueList'
import { ModeMenu, RunMenu } from './RunMenu'
import { buildTimeline } from './timeline'
import { ToolGroup } from './ToolView'
import { UsageMeter } from './UsageMeter'

const SidePanel = lazy(() => import('./SidePanel'))
export type PanelTab = 'changes' | 'plan' | 'files' | 'terminal' | 'agents'
export const panelTabs: { id: PanelTab; label: string; icon: typeof FileDiff }[] = [
  { id: 'changes', label: 'Mudanças', icon: FileDiff }, { id: 'plan', label: 'Plano', icon: ListChecks }, { id: 'files', label: 'Arquivos', icon: Files },
  { id: 'terminal', label: 'Terminal', icon: SquareTerminal }, { id: 'agents', label: 'Subagentes', icon: Bot },
]
interface RunChoice { model?: string; effort?: string; mode?: Mode }
// Escolhas ainda não enviadas sobrevivem a trocar de conversa.
const choices = createStore(new Map<string, RunChoice>())
const feedScroll = new Map<string, number>()

export function ChatView({ pc, id, several, onClose, onReplaced }: { pc: string; id: string; several: boolean; onClose(): void; onReplaced(id: string): void }) {
  const device = useDevice(pc)
  const detail = useSessionDetail(pc, id)
  const navigate = useNavigate()
  if (!device) return <Problem title="PC não encontrado" message="Este PC não está pareado com este navegador." onClose={onClose} />
  if (detail.data) return <Conversation pc={pc} id={id} device={device} data={detail.data} failure={detail.error} several={several} onClose={onClose} onReplaced={onReplaced} />
  if (detail.error) return <Problem title="Não foi possível abrir a conversa" message={detail.error.message} retry={() => void detail.refetch()} onClose={several ? onClose : () => void navigate('/sessoes')} />
  return <div className="flex h-full flex-col"><div className="h-14 border-b" /><div className="mx-auto w-full max-w-3xl p-5"><Skeletons count={4} /></div></div>
}
function Problem({ title, message, retry, onClose }: { title: string; message: string; retry?(): void; onClose(): void }) {
  return <div className="flex h-full flex-col"><div className="flex h-14 items-center border-b px-2"><IconButton icon={ArrowLeft} label="Voltar" onClick={onClose} /></div>
    <Empty icon={CircleAlert} title={title} action={retry ? <Button variant="primary" onClick={retry}>Tentar de novo</Button> : null}>{message}</Empty></div>
}

interface Optimistic { text: string; attachments: Attachment[]; after: number }

function Conversation({ pc, id, device, data, failure, several, onClose, onReplaced }: {
  pc: string; id: string; device: Device; data: SessionDetail; failure: Error | null; several: boolean; onClose(): void; onReplaced(id: string): void
}) {
  const { session } = data
  const queries = useQueryClient()
  const navigate = useNavigate()
  const inventory = useInventory(pc).data
  const status = usePcStatus(pc)
  const projectName = useProjectName(pc)
  const skew = liveFor(pc)?.skew ?? 0
  const [panel, setPanel] = useState<PanelTab | null>(null)
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null)
  const addFiles = useRef<((files: Iterable<File>) => void) | null>(null)
  const onReady = useCallback((add: (files: Iterable<File>) => void) => { addFiles.current = add }, [])

  const mode = sendMode(session)
  const agent = resolveAgents(inventory).find(a => a.id === session.agent)
  const key = pc + '/' + id
  const choice = useStore(choices).get(key) ?? {}
  const choose = (change: RunChoice) => choices.set(map => new Map(map).set(key, { ...choice, ...change }))
  const model = agent ? pickChoice(agent.models, choice.model, session.model, agent.defaultModel) : ''
  const effort = agent ? pickChoice(agent.efforts, choice.effort, session.effort, agent.defaultEffort) : ''
  const runMode: Mode = choice.mode ?? data.mode ?? 'default'
  const row = inventory?.sessions.find(s => s.id === id)
  const pinned = session.pinned ?? row?.pinned
  const archived = session.archived ?? row?.archived
  const info = describe(session, data.pending.length > 0, data.activity)
  const card = data.card ?? session.card
  // A mensagem otimista some quando a verdadeira chega ou quando o PC a colocou na fila.
  const shownOptimistic = optimistic && !data.messages.some(m => m.role === 'user' && m.sequence > optimistic.after) ? optimistic : null

  useEffect(() => { if (!several) document.title = session.title + ' · Project OTG'; return () => { document.title = 'Project OTG' } }, [session.title, several])

  const send = async ({ text, attachments, now }: { text: string; attachments: Attachment[]; now: boolean }) => {
    const options = {
      ...(attachments.length ? { attachments: attachments.map(a => a.id) } : {}),
      ...(choice.model ? { model: choice.model } : {}), ...(choice.effort ? { effort: choice.effort } : {}), ...(choice.mode ? { mode: choice.mode } : {}),
    }
    if (mode === 'resume' && session.status === 'atividade desconhecida'
      && !await confirmDialog('Continuar pelo OTG?', 'Confirme que nenhum turno desta conversa está em execução na IDE ou no terminal do PC.', 'Continuar')) throw new Error('Envio cancelado.')
    const queued = data.running && !now
    if (!queued) setOptimistic({ text, attachments, after: data.messages.at(-1)?.sequence ?? -1 })
    try {
      if (mode === 'resume' || mode === 'fork') {
        const result = await request<{ session: Session }>(device, 'resume', { session: id, text, closedOnPc: true, fork: mode === 'fork', ...options })
        void queries.invalidateQueries({ queryKey: keys.inventory(pc) })
        onReplaced(result.session.id)
        return
      }
      const result = await request<{ queued?: boolean; session?: Session }>(device, 'message', { session: id, text, ...(now ? { now: true } : {}), ...options })
      if (result.queued) setOptimistic(null)
      choices.set(map => { const next = new Map(map); next.delete(key); return next })
      queries.setQueryData<SessionDetail>(keys.session(pc, id), d => d && { ...d, session: { ...d.session, ...(choice.model ? { model: choice.model } : {}), ...(choice.effort ? { effort: choice.effort } : {}) }, mode: runMode, running: d.running || !result.queued })
      if (status.link !== 'live' || result.queued) await queries.invalidateQueries({ queryKey: keys.session(pc, id) })
    } catch (error) { setOptimistic(null); throw error }
  }

  const localCommands: LocalCommand[] = [
    ...panelTabs.map(t => ({ name: t.label.toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''), description: 'Abre o painel ' + t.label, run: () => setPanel(t.id) })),
    { name: 'planejar', description: 'Muda para o modo de plano', run: () => choose({ mode: 'plan' }) },
    ...(session.agent === 'antigravity' ? [] : [{ name: 'automatico', description: 'Muda para o modo automático', run: () => choose({ mode: 'auto' }) }]),
    { name: 'renomear', description: 'Muda o título da conversa', run: () => void sessionAction(pc, session, 'rename') },
    { name: 'arquivar', description: 'Tira a conversa da lista', run: () => void sessionAction(pc, session, 'archive') },
    ...(data.running ? [{ name: 'parar', description: 'Interrompe o agente', run: () => void interrupt(pc, id) }] : []),
  ]
  const trouble = status.error ?? (failure ? failure.message : status.link === 'reconnecting' ? 'Reconectando' : undefined)
  const note = trouble ? (trouble === 'PC offline' ? 'PC offline.' : trouble === 'Reconectando' ? 'Conexão perdida.' : 'Sem conexão com o PC.') + ' Tentando de novo…'
    : mode === 'fork' ? 'Aberta no terminal do PC. Enviar cria uma cópia desta conversa.'
    : mode === 'resume' ? 'Histórico do PC. Enviar continua esta conversa pelo OTG.' : undefined

  return (
    <div className="@container flex h-full min-w-0 flex-col" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); addFiles.current?.(event.dataTransfer.files) } }}>
      <header className="flex min-h-14 shrink-0 items-center gap-1 border-b px-1.5 pt-[env(safe-area-inset-top)] lg:pl-4">
        <IconButton icon={ArrowLeft} label="Voltar" className="lg:hidden" onClick={() => goBack('/sessoes')} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[0.95rem] font-semibold tracking-normal">{session.title}</h1>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <Dot tone={info.tone} className="size-1.5 ring-0" /><span className="truncate">{[info.tone === 'done' ? 'Concluída ' + info.label : info.label, agentNames[session.agent], projectName(session.project), inventory?.machine.name, data.branch].filter(Boolean).join(' · ')}</span>
            {info.since ? <Elapsed since={info.since} skew={skew} /> : null}
          </p>
        </div>
        {card ? <Link to={'/kanban/' + card} className="hidden @lg:block"><Badge tone="done"><SquareKanban aria-hidden />Card</Badge></Link> : null}
        {data.running && mode === 'message' ? <Button size="sm" variant="danger" icon={Square} className="hidden @md:inline-flex" onClick={() => void interrupt(pc, id)}>Interromper</Button> : null}
        <IconButton icon={PanelRight} label={panel ? 'Fechar painel' : 'Abrir painel'} aria-pressed={Boolean(panel)} onClick={() => setPanel(panel ? null : 'changes')} />
        <Menu label="Ações da conversa" trigger={<IconButton icon={Ellipsis} label="Ações da conversa" />}>
          {panelTabs.map(t => <MenuItem key={t.id} icon={t.icon} onSelect={() => setPanel(t.id)}>{t.label}</MenuItem>)}
          <MenuSeparator />
          <MenuItem icon={Pencil} onSelect={() => void sessionAction(pc, session, 'rename')}>Renomear</MenuItem>
          <MenuItem icon={pinned ? PinOff : Pin} onSelect={() => void sessionAction(pc, session, pinned ? 'unpin' : 'pin')}>{pinned ? 'Desafixar' : 'Fixar'}</MenuItem>
          <MenuItem icon={archived ? ArchiveRestore : Archive} onSelect={() => void sessionAction(pc, session, archived ? 'unarchive' : 'archive')}>{archived ? 'Desarquivar' : 'Arquivar'}</MenuItem>
          {card ? <MenuItem icon={SquareKanban} onSelect={() => void navigate('/kanban/' + card)}>Abrir card</MenuItem> : null}
          {data.cwd ?? session.cwd ? <MenuItem icon={Copy} onSelect={() => void copy(String(data.cwd ?? session.cwd), 'Caminho copiado.')}>Copiar caminho da pasta</MenuItem> : null}
          {data.running && mode === 'message' ? <MenuItem icon={Square} danger onSelect={() => void interrupt(pc, id)}>Interromper</MenuItem> : null}
        </Menu>
        {several ? <IconButton icon={X} label="Fechar conversa" onClick={onClose} /> : null}
      </header>
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <Feed pc={pc} id={id} device={device} data={data} optimistic={shownOptimistic} skew={skew} />
          <div className="mx-auto grid max-h-[70%] w-full max-w-3xl shrink-0 gap-2 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 [&:has([role=listbox])]:overflow-visible">
            {data.pending.map(item => <PendingCard key={item.id} item={item} pc={pc} />)}
            {data.queue.length ? <QueueList pc={pc} device={device} session={id} items={data.queue} /> : null}
            {mode === 'hook' ? <p className="rounded-xl border bg-side px-3.5 py-2.5 text-sm text-muted">Esta conversa roda no terminal do PC. Por aqui você responde permissões e perguntas; para conversar, use o terminal.</p> : (
              <Composer draftKey={'otg-draft/' + key} device={device} target={{ session: id }} commands={agent?.commands} localCommands={localCommands} onReady={onReady}
                label="Mensagem" placeholder={mode === 'fork' ? 'Continuar em uma cópia…' : 'Mensagem para ' + (agentNames[session.agent] ?? 'o agente')} sendLabel={mode === 'fork' ? 'Enviar em uma cópia' : 'Enviar'}
                busy={data.running && mode === 'message'} onStop={() => void interrupt(pc, id)} autoFocus={!several}
                blocked={mode === 'blocked' ? 'Esta sessão já está rodando fora do OTG. Encerre no PC para continuar daqui.' : undefined} note={note}
                controls={agent ? <>
                  <RunMenu agent={agent} model={model} effort={effort} onModel={value => { choose({ model: value }); saved.set('otg-model/' + agent.id, value) }} onEffort={value => { choose({ effort: value }); saved.set('otg-effort/' + agent.id, value) }} note={data.running ? 'Vale a partir da próxima mensagem.' : undefined} />
                  <ModeMenu agent={session.agent} value={runMode} onChange={value => choose({ mode: value })} />
                  {data.usage ? <UsageMeter usage={data.usage} model={modelLabel(session.model ?? model)} /> : null}
                </> : null}
                onSend={send} />
            )}
          </div>
        </div>
        {panel ? <Suspense fallback={<div className="absolute inset-0 bg-bg p-4 @3xl:static @3xl:w-96"><Skeletons /></div>}><SidePanel tab={panel} onTab={setPanel} onClose={() => setPanel(null)} pc={pc} device={device} data={data} /></Suspense> : null}
      </div>
    </div>
  )
}

const phaseIcon: Record<string, typeof Wrench> = { starting: Clock3, thinking: Sparkles, tool: Wrench, writing: Pencil }

function Feed({ pc, id, device, data, optimistic, skew }: { pc: string; id: string; device: Device; data: SessionDetail; optimistic: Optimistic | null; skew: number }) {
  const { items, children } = useMemo(() => buildTimeline(data.messages), [data.messages])
  const loadOlder = useOlderMessages(pc, id)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [away, setAway] = useState(false)
  const [fresh, setFresh] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const anchor = useRef<number | null>(null)
  const { session } = data
  const memory = pc + '/' + id

  // Quem está no fim acompanha a resposta; quem subiu para ler não é puxado de volta.
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const kept = feedScroll.get(memory)
    if (kept !== undefined) { element.scrollTop = kept; stick.current = false } else element.scrollTop = element.scrollHeight
  }, [memory])
  useEffect(() => {
    const element = box.current, content = list.current
    if (!element || !content) return
    let height = content.offsetHeight
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight
      if (anchor.current !== null) { element.scrollTop = element.scrollHeight - anchor.current; anchor.current = null }
      else if (stick.current) element.scrollTop = element.scrollHeight
      else if (next > height) setFresh(true)
      height = next
    })
    observer.observe(content)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { if (optimistic && box.current) { stick.current = true; box.current.scrollTop = box.current.scrollHeight } }, [optimistic])
  const onScroll = () => {
    const element = box.current!
    const near = element.scrollHeight - element.scrollTop - element.clientHeight < 120
    stick.current = near
    if (near) feedScroll.delete(memory); else feedScroll.set(memory, element.scrollTop)
    setAway(!near)
    if (near) setFresh(false)
  }
  const older = async () => {
    setLoadingOlder(true)
    anchor.current = box.current!.scrollHeight - box.current!.scrollTop
    stick.current = false
    try { await loadOlder() } catch { anchor.current = null } finally { setLoadingOlder(false) }
  }
  const working = (data.running || optimistic) && !data.pending.length
  const activity = data.activity ?? { phase: 'starting', since: 0 }
  const Phase = phaseIcon[activity.phase] ?? Sparkles
  const failed = session.status === 'erro'

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={box} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain" role="log" aria-label="Conversa" aria-live="polite" tabIndex={0}>
        <div ref={list} className="mx-auto grid max-w-3xl gap-4 px-3 py-5 sm:px-4">
          {data.before !== null ? <Button variant="link" size="sm" busy={loadingOlder} className="mx-auto" onClick={() => void older()}>Mensagens anteriores</Button> : null}
          {items.map(item => item.kind === 'day' ? <div key={item.key} className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{dayName(item.at)}</div>
            : item.kind === 'tools' ? <ToolGroup key={item.key} messages={item.messages} nested={children} pc={pc} />
            : <Bubble key={item.key} message={item.message} device={device} />)}
          {!items.length && !optimistic && !data.running ? <Empty icon={MessageSquareText} title="Conversa vazia">Envie a primeira mensagem para começar.</Empty> : null}
          {optimistic ? <div className="opacity-60"><Bubble device={device} message={{ sequence: -1, role: 'user', text: optimistic.text, attachments: optimistic.attachments }} /></div> : null}
          {data.draft ? <div className="streaming min-w-0"><Markdown text={data.draft} /></div> : null}
          {working ? <p className="flex items-center gap-2.5 px-2 text-sm text-muted"><LoaderCircle className="size-4 animate-spin text-busy" aria-hidden /><Phase className="size-4" aria-hidden /><span className="min-w-0 truncate">{activityLabel(activity)}</span>{activity.since ? <Elapsed since={activity.since} skew={skew} /> : null}</p>
            : !data.running && session.finished && !session.external && items.length ? <p className={cn('flex items-center gap-2 px-2 text-xs', failed ? 'text-danger' : 'text-muted')}>{failed ? <CircleAlert className="size-3.5" aria-hidden /> : <CircleCheck className="size-3.5" aria-hidden />}{(failed ? 'Falhou ' : session.status === 'interrompida' ? 'Interrompida ' : 'Concluída ') + when(session.finished)}</p> : null}
        </div>
      </div>
      {away ? <Button size="sm" variant={fresh ? 'primary' : 'outline'} icon={ArrowDown} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lift" aria-label="Ir para o fim"
        onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{fresh ? 'Mensagens novas' : 'Fim'}</Button> : null}
    </div>
  )
}

const Bubble = memo(function Bubble({ message, device }: { message: Message; device: Device }) {
  const attachments = message.attachments?.length ? <div className={cn('flex flex-wrap gap-2', message.role === 'user' && 'justify-end')}>{message.attachments.map(item => <AttachmentView key={item.id} item={item} device={device} />)}</div> : null
  if (message.role === 'system') return <p className="flex items-start gap-2.5 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm"><CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /><span className="min-w-0 whitespace-pre-wrap">{message.text}</span></p>
  if (message.role === 'user') return (
    <div className="ml-auto grid min-w-0 max-w-[88%] justify-items-end gap-1.5">
      {attachments}
      {message.text ? <p className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-user px-3.5 py-2">{message.text}</p> : null}
      {message.at ? <time className="text-xs text-muted" title={when(message.at)}>{clock(message.at)}</time> : null}
    </div>
  )
  return (
    <div className="group grid min-w-0 gap-1.5">
      <Markdown text={message.text} />{attachments}
      <div className="flex min-h-7 items-center gap-1 text-xs text-muted">{message.at ? <time title={when(message.at)}>{clock(message.at)}</time> : null}<CopyButton text={message.text} label="Copiar resposta" className="lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100" /></div>
    </div>
  )
})
