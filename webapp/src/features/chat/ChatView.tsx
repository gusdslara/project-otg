import { Archive, ArchiveRestore, ArrowDown, ArrowLeft, Bot, CircleAlert, Clock3, Copy, Ellipsis, FileDiff, Files, ListChecks, LoaderCircle, MessageSquareText, PanelRight, Pencil, Pin, PinOff, Sparkles, Square, SquareKanban, SquareTerminal, Wrench, X } from 'lucide-react'
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { CardLink, cardPath } from '@/components/CardLink'
import { ProgressBar } from '@/components/Progress'
import { SituationIcon } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { Elapsed, Empty, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { PendingCard } from '@/features/inbox/PendingCard'
import { useBoard } from '@/features/kanban/api'
import { interrupt, sessionAction } from '@/features/sessions/actions'
import { progressSaid, sessionCard, sessionProgress, type ShownProgress } from '@/features/sessions/progress'
import { sessionView, stamp, type SessionView } from '@/features/sessions/view'
import { attempt, copy, confirmDialog } from '@/features/shell/feedback'
import { goBack } from '@/features/shell/nav'
import { sharedToChat } from '@/features/shell/share'
import { activityLabel, agentNames, modelLabel, pickChoice, resolveAgents, sendMode } from '@/lib/agents'
import { request } from '@/lib/api'
import { createStore, saved, useStore } from '@/lib/store'
import { clock, dayName, when } from '@/lib/time'
import type { Attachment, CardRef, Device, Message, Mode, Session, SessionDetail, Situation } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useInventory, useOlderMessages, usePcStatus, useProjectName, useSessionDetail } from '@/live/hooks'
import { keys } from '@/live/live'
import { Attachments } from './AttachmentView'
import { CopyButton } from './CodeBlock'
import { Composer, type LocalCommand } from './Composer'
import { followsEnd } from './follow'
import { Markdown } from './Markdown'
import { QueueList } from './QueueList'
import { ModeMenu, RunMenu } from './RunMenu'
import { buildTimeline, withoutStopEcho } from './timeline'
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
  // Fechar o painel devolve o foco ao botão que o abre: o painel some da tela e o foco não pode ficar no vazio.
  const panelToggle = useRef<HTMLButtonElement>(null)
  const closePanel = useCallback(() => { setPanel(null); panelToggle.current?.focus() }, [])
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null)
  const addFiles = useRef<((files: Iterable<File>, text?: string) => void) | null>(null)
  const onReady = useCallback((add: (files: Iterable<File>, text?: string) => void) => { addFiles.current = add }, [])
  // O que foi compartilhado de outro app para esta conversa entra no campo de mensagem, para revisar antes de enviar.
  const shared = useStore(sharedToChat)
  useEffect(() => {
    if (!shared || shared.pc !== pc || shared.session !== id || !addFiles.current) return
    addFiles.current(shared.files, shared.text)
    sharedToChat.set(null)
  }, [shared, pc, id])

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
  // A linha da lista e o detalhe recebem os mesmos eventos; a lista cobre o que um detalhe antigo não traz.
  const shown: Session = { ...row, ...session }
  const offline = status.error === 'PC offline' || status.link === 'offline'
  const view = sessionView(shown, { pending: data.pending, offline, activity: data.activity })
  const board = useBoard().data
  const linked = { ...shown, card: data.card ?? shown.card }
  const onBoard = sessionCard(board?.cards, pc, linked)
  const cardId = shown.cardRef?.id ?? onBoard?.id ?? linked.card
  const progress = sessionProgress(linked, onBoard, Boolean(board))
  const card: CardRef | undefined = shown.cardRef ?? (onBoard && { id: onBoard.id, number: onBoard.number, title: onBoard.title })
  // Com o PC desligado nada do que depende dele é oferecido: o botão não teria efeito.
  const canStop = data.running && mode === 'message' && !offline
  // A mensagem otimista some quando a verdadeira chega ou quando o PC a colocou na fila.
  const shownOptimistic = optimistic && !data.messages.some(m => m.role === 'user' && m.sequence > optimistic.after) ? optimistic : null
  // Parada sem terminar: o aviso com o motivo fica acima do campo de mensagem, e o mesmo texto não se repete na conversa.
  const stopped = !data.running && !shownOptimistic
  const stopReason = stopped ? stopText(view, shown.stoppedBy) : undefined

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
    ...(canStop ? [{ name: 'parar', description: 'Interrompe o agente', run: () => void interrupt(pc, id) }] : []),
  ]
  const trouble = status.error ?? (failure ? failure.message : status.link === 'reconnecting' ? 'Reconectando' : undefined)
  const note = trouble ? (trouble === 'PC offline' ? 'PC offline.' : trouble === 'Reconectando' ? 'Conexão perdida.' : 'Sem conexão com o PC.') + ' Tentando de novo…'
    : mode === 'fork' ? 'Aberta no terminal do PC. Enviar cria uma cópia desta conversa.'
    : mode === 'resume' ? 'Histórico do PC. Enviar continua esta conversa pelo OTG.' : undefined

  return (
    <div className="@container flex h-full min-w-0 flex-col" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); addFiles.current?.(event.dataTransfer.files) } }}>
      <header className="flex min-h-14 shrink-0 items-center gap-1 border-b px-1.5 pt-[env(safe-area-inset-top)] short:min-h-11 lg:pl-4">
        <IconButton icon={ArrowLeft} label="Voltar" className="lg:hidden" onClick={() => goBack('/sessoes')} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[0.95rem] font-semibold tracking-normal">{session.title}</h1>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <SituationIcon value={view.situation} decorative className="size-3.5" /><span className="truncate"><span data-situation={view.situation} className={cn(view.info.needsYou && 'font-medium text-ink')}>{view.info.label}{view.at ? ' ' + stamp(view.at) : ''}</span>{[agentNames[session.agent], projectName(session.project), inventory?.machine.name, data.branch].filter(Boolean).map(part => ' · ' + part).join('')}</span>
            {view.since ? <Elapsed since={view.since} skew={skew} /> : null}
          </p>
        </div>
        {canStop ? <Button size="sm" variant="danger" icon={Square} className="hidden @md:inline-flex" onClick={() => void interrupt(pc, id)}>Interromper</Button> : null}
        <IconButton ref={panelToggle} icon={PanelRight} label={panel ? 'Fechar painel' : 'Abrir painel'} aria-pressed={Boolean(panel)} disabled={offline && !panel} onClick={() => setPanel(panel ? null : 'changes')} />
        <Menu label="Ações da conversa" trigger={<IconButton icon={Ellipsis} label="Ações da conversa" />}>
          {panelTabs.map(t => <MenuItem key={t.id} icon={t.icon} disabled={offline} onSelect={() => setPanel(t.id)}>{t.label}</MenuItem>)}
          <MenuSeparator />
          <MenuItem icon={Pencil} disabled={offline} onSelect={() => void sessionAction(pc, session, 'rename')}>Renomear</MenuItem>
          <MenuItem icon={pinned ? PinOff : Pin} disabled={offline} onSelect={() => void sessionAction(pc, session, pinned ? 'unpin' : 'pin')}>{pinned ? 'Desafixar' : 'Fixar'}</MenuItem>
          <MenuItem icon={archived ? ArchiveRestore : Archive} disabled={offline} onSelect={() => void sessionAction(pc, session, archived ? 'unarchive' : 'archive')}>{archived ? 'Desarquivar' : 'Arquivar'}</MenuItem>
          {cardId ? <MenuItem icon={SquareKanban} onSelect={() => void navigate(cardPath(cardId))}>Abrir card</MenuItem> : null}
          {data.cwd ?? session.cwd ? <MenuItem icon={Copy} onSelect={() => void copy(String(data.cwd ?? session.cwd), 'Caminho copiado.')}>Copiar caminho da pasta</MenuItem> : null}
          {canStop ? <MenuItem icon={Square} danger onSelect={() => void interrupt(pc, id)}>Interromper</MenuItem> : null}
        </Menu>
        {several ? <IconButton icon={X} label="Fechar conversa" onClick={onClose} /> : null}
      </header>
      <Progress view={view} session={shown} card={card} shown={progress} />
      <div className="relative flex min-h-0 flex-1">
        {/* Na tela estreita o painel cobre a conversa: o que ficou por baixo sai do teclado e do leitor de tela. */}
        <div className={cn('flex min-w-0 flex-1 flex-col', panel && '@max-3xl:invisible')}>
          <Feed pc={pc} id={id} device={device} data={data} view={view} optimistic={shownOptimistic} skew={skew} stopReason={stopReason} />
          <div className="mx-auto grid max-h-[70%] w-full max-w-3xl shrink-0 gap-2 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] short:max-h-1/2 short:pb-[max(0.375rem,env(safe-area-inset-bottom))] sm:px-4 [&:has([role=listbox])]:overflow-visible">
            {data.pending.map(item => <PendingCard key={item.id} item={item} pc={pc} offline={offline} />)}
            {stopped ? <StopNotice view={view} stoppedBy={shown.stoppedBy} onAct={mode === 'hook' || mode === 'blocked' || offline ? undefined : text => attempt(() => send({ text, attachments: [], now: false }))} /> : null}
            {data.queue.length ? <QueueList pc={pc} device={device} session={id} items={data.queue} /> : null}
            {mode === 'hook' ? <p className="rounded-xl border bg-side px-3.5 py-2.5 text-sm text-muted">Esta conversa roda no terminal do PC. Por aqui você responde permissões e perguntas; para conversar, use o terminal.</p> : (
              <Composer draftKey={'otg-draft/' + key} device={device} target={{ session: id }} commands={agent?.commands} localCommands={localCommands} onReady={onReady}
                label="Mensagem" placeholder={mode === 'fork' ? 'Continuar em uma cópia…' : 'Mensagem para ' + (agentNames[session.agent] ?? 'o agente')} sendLabel={mode === 'fork' ? 'Enviar em uma cópia' : 'Enviar'}
                busy={canStop} onStop={() => void interrupt(pc, id)} autoFocus={!several} accepts={agent?.capabilities && { agent: agent.name, kinds: agent.capabilities.attachments }}
                blocked={offline ? 'O PC está desligado. O que você escrever fica guardado aqui e dá para enviar quando ele ligar.' : mode === 'blocked' ? 'Esta sessão já está rodando fora do OTG. Encerre no PC para continuar daqui.' : undefined} note={note}
                controls={agent ? <>
                  <RunMenu agent={agent} model={model} effort={effort} onModel={value => { choose({ model: value }); saved.set('otg-model/' + agent.id, value) }} onEffort={value => { choose({ effort: value }); saved.set('otg-effort/' + agent.id, value) }} note={data.running ? 'Vale a partir da próxima mensagem.' : undefined} />
                  <ModeMenu agent={agent} value={runMode} onChange={value => choose({ mode: value })} />
                  {data.usage ? <UsageMeter usage={data.usage} model={modelLabel(session.model ?? model)} /> : null}
                </> : null}
                onSend={send} />
            )}
          </div>
        </div>
        {panel ? <Suspense fallback={<div className="absolute inset-0 bg-bg p-4 @3xl:static @3xl:w-96"><Skeletons /></div>}><SidePanel tab={panel} onTab={setPanel} onClose={closePanel} pc={pc} device={device} data={data} /></Suspense> : null}
      </div>
    </div>
  )
}

/**
 * Logo abaixo do título, em qualquer largura: quanto falta e em que tarefa a IA está, como foram os testes e o card da conversa.
 * Um número só: o do card do motor, com as tarefas ao lado em palavras; sem card do motor, o das tarefas, com a conta dita.
 */
function Progress({ view, session, card, shown }: { view: SessionView; session: Session; card?: CardRef; shown: ShownProgress }) {
  const working = view.situation === 'working'
  const progress = shown.progress && (working || shown.percent !== null || shown.tasks) ? shown.progress : null
  if (!progress && !session.tests && !card) return null
  return (
    <section aria-label="Andamento" className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 short:flex-nowrap short:py-1 lg:px-4">
      {progress ? <ProgressBar progress={progress} text={progressSaid(shown, true)} label="Progresso da conversa" tone={view.info.tone} waiting={working} className="min-w-0 flex-1 basis-64" /> : null}
      <TestsChip tests={session.tests} />
      <CardLink card={card} compact className="ml-auto @lg:hidden" /><CardLink card={card} className="ml-auto hidden max-w-80 @lg:inline-flex" />
    </section>
  )
}

/** O que dizer e o que oferecer quando a conversa parou sem terminar. */
const STOPS: Partial<Record<Situation, { text: string; action?: string; message?: string }>> = {
  interrupted: { text: 'A IA parou antes de terminar.', action: 'Continuar', message: 'Continue de onde parou.' },
  error: { text: 'A IA parou por causa de um erro.', action: 'Tentar de novo', message: 'Tente de novo.' },
  blocked: { text: 'A IA não consegue continuar sozinha.', action: 'Tentar de novo', message: 'Tente de novo.' },
  offline: { text: 'O PC está desligado.' },
}
const STOPPED_BY: Record<string, string> = { user: 'Você interrompeu a IA.', restart: 'O OTG foi reiniciado no PC e a IA parou no meio.', agent: 'A IA parou sozinha, sem terminar.' }

/** O motivo da parada como o aviso mostra; undefined quando a conversa não está parada. */
const stopText = (view: SessionView, stoppedBy: Session['stoppedBy']) => {
  const stop = STOPS[view.situation]
  return stop && (view.text || (view.situation === 'interrupted' && stoppedBy ? STOPPED_BY[stoppedBy] : undefined) || stop.text)
}

/** Impedida, falhou, interrompida ou PC desligado: o motivo por extenso e, quando dá para escrever, a ação que retoma. */
function StopNotice({ view, stoppedBy, onAct }: { view: SessionView; stoppedBy: Session['stoppedBy']; onAct?(message: string): Promise<unknown> }) {
  const [sending, setSending] = useState(false)
  const stop = STOPS[view.situation]
  if (!stop) return null
  const { action, message } = stop
  return (
    <section aria-label={view.info.label} data-tone={view.info.tone} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-tone bg-tone-soft px-3.5 py-3">
      <SituationIcon value={view.situation} decorative className="self-start mt-0.5" />
      <div className="min-w-0 flex-1 basis-56"><h3>{view.info.label}</h3><p className="whitespace-pre-wrap text-sm">{stopText(view, stoppedBy)}</p></div>
      {action && message && onAct ? <Button size="sm" variant="tonal" busy={sending} onClick={() => { setSending(true); void onAct(message).finally(() => setSending(false)) }}>{action}</Button> : null}
    </section>
  )
}

const phaseIcon: Record<string, typeof Wrench> = { starting: Clock3, thinking: Sparkles, tool: Wrench, writing: Pencil }

function Feed({ pc, id, device, data, view, optimistic, skew, stopReason }: { pc: string; id: string; device: Device; data: SessionDetail; view: SessionView; optimistic: Optimistic | null; skew: number; stopReason?: string }) {
  const { items, children } = useMemo(() => buildTimeline(withoutStopEcho(data.messages, stopReason)), [data.messages, stopReason])
  const loadOlder = useOlderMessages(pc, id)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [away, setAway] = useState(false)
  const [fresh, setFresh] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const lastTop = useRef(0)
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
    const follows = followsEnd(stick.current, lastTop.current, element)
    stick.current = follows
    lastTop.current = element.scrollTop
    if (follows) feedScroll.delete(memory); else feedScroll.set(memory, element.scrollTop)
    setAway(!follows)
    if (follows) setFresh(false)
  }
  const older = async () => {
    setLoadingOlder(true)
    anchor.current = box.current!.scrollHeight - box.current!.scrollTop
    stick.current = false
    try { await loadOlder() } catch { anchor.current = null } finally { setLoadingOlder(false) }
  }
  // Com o PC desligado ninguém sabe se a ação ainda roda: nada gira nem conta o tempo até ele voltar.
  const live = data.running && view.situation !== 'offline'
  const working = (live || optimistic) && !data.pending.length
  const activity = data.activity ?? { phase: 'starting', since: 0 }
  const Phase = phaseIcon[activity.phase] ?? Sparkles
  // Só o que terminou bem ganha a linha de fecho; o que parou sem terminar tem o aviso com o motivo, logo acima do campo de mensagem.
  const ended = !data.running && !session.external && view.at && view.situation === 'done'

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={box} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain" role="log" aria-label="Conversa" aria-live="polite" tabIndex={0}>
        <div ref={list} className="mx-auto grid max-w-3xl gap-4 px-3 py-5 sm:px-4">
          {data.before !== null ? <Button variant="link" size="sm" busy={loadingOlder} className="mx-auto" onClick={() => void older()}>Mensagens anteriores</Button> : null}
          {items.map(item => item.kind === 'day' ? <div key={item.key} className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{dayName(item.at)}</div>
            : item.kind === 'tools' ? <ToolGroup key={item.key} messages={item.messages} nested={children} pc={pc} device={device} live={live} />
            : <Bubble key={item.key} message={item.message} device={device} />)}
          {!items.length && !optimistic && !data.running && !STOPS[view.situation] ? <Empty icon={MessageSquareText} title="Conversa vazia">Envie a primeira mensagem para começar.</Empty> : null}
          {optimistic ? <div className="opacity-60"><Bubble device={device} message={{ sequence: -1, role: 'user', text: optimistic.text, attachments: optimistic.attachments }} /></div> : null}
          {data.draft ? <div className="streaming min-w-0"><Markdown text={data.draft} /></div> : null}
          {working ? <p className="flex items-center gap-2.5 px-2 text-sm text-muted"><LoaderCircle className="size-4 animate-spin text-busy" aria-hidden /><Phase className="size-4" aria-hidden /><span className="min-w-0 truncate">{activityLabel(activity)}</span>{activity.since ? <Elapsed since={activity.since} skew={skew} /> : null}</p>
            : ended && items.length ? <p data-situation={view.situation} className="flex items-center gap-2 px-2 text-xs text-muted"><SituationIcon value={view.situation} decorative className="size-3.5" />{view.info.label + ' ' + when(view.at!)}</p> : null}
        </div>
      </div>
      {away ? <Button size="sm" variant={fresh ? 'primary' : 'outline'} icon={ArrowDown} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lift" aria-label="Ir para o fim"
        onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{fresh ? 'Mensagens novas' : 'Fim'}</Button> : null}
    </div>
  )
}

const Bubble = memo(function Bubble({ message, device }: { message: Message; device: Device }) {
  const attachments = message.attachments?.length ? <Attachments items={message.attachments} device={device} end={message.role === 'user'} /> : null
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
