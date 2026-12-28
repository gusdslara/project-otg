import { Archive, ArchiveRestore, ArrowDown, ArrowLeft, BookOpenText, Bot, CircleAlert, Clock3, Copy, Ellipsis, FileDiff, Files, ListChecks, LoaderCircle, MessageSquareText, PanelRight, Pencil, Pin, PinOff, Sparkles, Square, SquareKanban, SquareTerminal, Wrench, X } from 'lucide-react'
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Brand } from '@/components/Brand'
import { CardLink, cardPath } from '@/components/CardLink'
import { Whence } from '@/components/ItemCard'
import { ProgressBar } from '@/components/Progress'
import { SituationIcon } from '@/components/Situation'
import { TestsChip } from '@/components/TestsChip'
import { Elapsed, Empty, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { SessionAddress } from '@/features/dev/DevAddress'
import { isAsleep, isAway, momentOf } from '@/features/cloud/moment'
import { useCloudSend } from '@/features/cloud/data'
import { PowerLine } from '@/features/cloud/PowerLine'
import { PendingCard } from '@/features/inbox/PendingCard'
import { CommandMenu } from '@/features/commands/CommandMenu'
import { mayCommand, openCommands } from '@/features/commands/commands'
import { useBoard } from '@/features/kanban/api'
import { useLast } from '@/features/power/data'
import { JobCard, useGiveBack } from '@/features/power/Jobs'
import { askWake, turnOn, useWaiting, waysOf, type Way } from '@/features/power/wake'
import { askForDocs, interrupt, sessionAction, toCard } from '@/features/sessions/actions'
import { acceptsOf } from '@/features/sessions/capabilities'
import { newSession } from '@/features/sessions/NewSession'
import { progressSaid, sessionCard, sessionProgress, type ShownProgress } from '@/features/sessions/progress'
import { sessionView, stamp, type SessionView } from '@/features/sessions/view'
import { attempt, copy, confirmDialog } from '@/features/shell/feedback'
import { goBack } from '@/features/shell/nav'
import { sharedToChat } from '@/features/shell/share'
import { activityLabel, agentNames, resolveAgents, sendMode } from '@/lib/agents'
import { errorText, request } from '@/lib/api'
import { heard } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import { createStore, useStore } from '@/lib/store'
import { clock, dayName, when } from '@/lib/time'
import type { Attachment, CardRef, Device, Message, Mode, Session, SessionDetail, Situation } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useInventory, useOlderMessages, usePcStatus, useProjectName, useSessionDetail } from '@/live/hooks'
import { GONE, keys } from '@/live/live'
import { useMachine, type MachineView } from '@/live/machines'
import { Attachments } from './AttachmentView'
import { CopyButton } from './CodeBlock'
import { Composer, type LocalCommand } from './Composer'
import { ContinuityNotice, Notice, ResumedNote, unsettled } from './Continuity'
import { followsEnd } from './follow'
import { Markdown } from './Markdown'
import { QueueList } from './QueueList'
import { afterQueue, agentIn, changeNotices, nameOf, outgoing, queuedRun, sessionRun, strayed, type Pick } from './model'
import { ModeMenu, RunMenu, RunNotice } from './RunMenu'
import { buildTimeline, withoutStopEcho } from './timeline'
import { ToolGroup } from './ToolView'
import { UsageMeter } from './UsageMeter'

const SidePanel = lazy(() => import('./SidePanel'))
export type PanelTab = 'changes' | 'plan' | 'files' | 'terminal' | 'agents'
export const panelTabs: { id: PanelTab; label: string; icon: typeof FileDiff }[] = [
  { id: 'changes', label: msg('Mudanças'), icon: FileDiff }, { id: 'plan', label: msg('Plano'), icon: ListChecks }, { id: 'files', label: msg('Arquivos'), icon: Files },
  { id: 'terminal', label: msg('Terminal'), icon: SquareTerminal }, { id: 'agents', label: msg('Subagentes'), icon: Bot },
]
interface RunChoice { model?: string; effort?: string; wanted?: string; mode?: Mode }
// Escolhas ainda não enviadas sobrevivem a trocar de conversa.
const choices = createStore(new Map<string, RunChoice>())
const feedScroll = new Map<string, number>()

export function ChatView({ pc, id, several, bare, onClose, onReplaced }: { pc: string; id: string; several: boolean; /** No painel lateral, que já mostra o título e de onde é. */ bare?: boolean; onClose(): void; onReplaced(id: string): void }) {
  const t = useT()
  const device = useDevice(pc)
  const detail = useSessionDetail(pc, id)
  const navigate = useNavigate()
  const machine = useMachine(pc)
  if (!device) return <Problem title={t('Máquina não encontrada')} message={t('Esta máquina não está pareada com este navegador.')} onClose={onClose} />
  if (detail.data) return <Conversation pc={pc} id={id} device={device} data={detail.data} failure={detail.error} several={several} bare={bare} onClose={onClose} onReplaced={onReplaced} />
  // Ligada, ela conecta e a conversa abre sozinha: não há o que tentar de novo.
  const asleep = isAsleep(machine), write = machine.can.includes('sessions.write')
  if (detail.error && write && waysOf(machine).length) return <Asleep pc={pc} id={id} device={device} machine={machine} onClose={several ? onClose : () => void navigate('/sessoes')} />
  if (detail.error) return <Problem title={asleep ? t('A conversa abre quando a máquina ligar') : t('Não foi possível abrir a conversa')} message={isAway(machine) ? <div className="text-left"><PowerLine machine={machine} /></div> : errorText(detail.error)} retry={asleep ? undefined : () => void detail.refetch()} onClose={several ? onClose : () => void navigate('/sessoes')} />
  return <div className="flex h-full flex-col"><div className="h-14 border-b" /><div className="mx-auto w-full max-w-3xl p-5"><Skeletons count={4} /></div></div>
}
function Problem({ title, message, retry, onClose }: { title: string; message: ReactNode; retry?(): void; onClose(): void }) {
  const t = useT()
  return <div className="flex h-full flex-col"><div className="flex h-14 items-center border-b px-2"><IconButton icon={ArrowLeft} label={t('Voltar')} onClick={onClose} /></div>
    <Empty icon={CircleAlert} title={title} action={retry ? <Button variant="primary" onClick={retry}>{t('Tentar de novo')}</Button> : null}>{message}</Empty></div>
}

/** A conversa mora na máquina, e ela não está no ar: o que o painel guardou dela é o título. Ainda dá para mandar a próxima mensagem. */
function Asleep({ pc, id, device, machine, onClose }: { pc: string; id: string; device: Device; machine: MachineView; onClose(): void }) {
  const t = useT(), { data } = useLast(pc), kept = data?.sessions.find(item => item.id === id), agent = kept ? agentNames[kept.agent] ?? kept.agent : ''
  return (
    <div className="flex h-full flex-col"><header className="flex min-h-14 shrink-0 items-center gap-2 border-b px-2"><IconButton icon={ArrowLeft} label={t('Voltar')} onClick={onClose} />{kept ? <><Brand id={kept.agent} title={agent} className="size-4.5" /><h1 className="min-w-0 truncate text-[0.95rem] font-semibold tracking-normal">{kept.title}</h1></> : null}</header>
      <div className="min-h-0 flex-1 overflow-y-auto"><Empty icon={MessageSquareText} title={t('A conversa abre quando a máquina ligar')}>{data ? t('O painel guarda o título e o estado, nunca as mensagens. Visto {{when}}.', { when: when(data.at) }) : t('O painel guarda o título e o estado, nunca as mensagens.')}</Empty></div>
      <div className="mx-auto grid max-h-[70%] w-full max-w-3xl shrink-0 gap-2 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"><AwayMessage pc={pc} id={id} device={device} machine={machine} agent={agent} /></div></div>
  )
}
/** O campo de mensagem com a máquina fora do ar, quando nem a conversa se pôde ler. */
function AwayMessage({ pc, id, device, machine, agent }: { pc: string; id: string; device: Device; machine: MachineView; agent: string }) {
  const t = useT(), fill = useRef<((files: Iterable<File>, text?: string) => void) | null>(null), onReady = useCallback((add: (files: Iterable<File>, text?: string) => void) => { fill.current = add }, []), away = useAway(machine, id, fill)
  return <>{away.line ? <PowerLine machine={machine} quiet /> : null}{away.jobs}<Composer draftKey={'otg-draft/' + pc + '/' + id} device={device} label={t('Mensagem')} placeholder={agent ? t('Mensagem para {{agent}}', { agent }) : t('Mensagem')} onReady={onReady} away={away.offer} onSend={() => Promise.reject(new Error(t('A máquina está sem conexão.')))} /></>
}
/** O que esta conversa espera da máquina e as formas de mandar a próxima mensagem com ela fora do ar. O que não chegou volta para o campo. */
function useAway(machine: MachineView, session: string, fill: { readonly current: ((files: Iterable<File>, text?: string) => void) | null }, options: Record<string, unknown> = {}) {
  const send = useCloudSend(), ways = waysOf(machine), jobs = useWaiting(machine).filter(job => job.state !== 'done' && job.call?.body.session === session)
  useGiveBack(jobs, useCallback((text: string) => fill.current?.([], text), [fill]))
  return {
    /** O cartão do pedido já diz que ela está ligando: a linha do provedor só volta se algo der errado. */
    line: isAway(machine) && !(momentOf(machine) === 'moving' && machine.power?.flow?.action === 'start' && jobs.some(job => job.state === 'starting')),
    jobs: jobs.map(job => <JobCard key={job.id} machine={machine} job={job} onText={text => fill.current?.([], text)} />),
    offer: ways.length ? { ways, onSend: async (text: string, way: Way) => { await askWake(send, machine.id, way, { route: 'POST message', body: { session, text, ...options } }) }, onStart: (way: Way) => turnOn(send, machine, way) } : undefined,
  }
}

interface Optimistic { text: string; attachments: Attachment[]; after: number }

function Conversation({ pc, id, device, data, failure, several, bare, onClose, onReplaced }: {
  pc: string; id: string; device: Device; data: SessionDetail; failure: Error | null; several: boolean; bare?: boolean; onClose(): void; onReplaced(id: string): void
}) {
  const t = useT()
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
  // No celular, quem desce lendo ganha espaço: o cabeçalho fica com o título, o estado e o nome da máquina.
  const [reading, setReading] = useState(false)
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
  const known = resolveAgents(inventory).find(a => a.id === session.agent)
  const agent = known && agentIn(known, inventory?.projects.find(p => p.id === session.project))
  const key = pc + '/' + id
  const choice = useStore(choices).get(key) ?? {}
  const choose = (change: RunChoice) => choices.set(map => new Map(map).set(key, { ...choice, ...change }))
  // A linha da lista e o detalhe recebem o uso por caminhos diferentes; o mais novo vale.
  const latest: Session = { ...afterQueue(session, data.queue, data.running), used: [session.used, inventory?.sessions.find(s => s.id === id)?.used].reduce((a, b) => (b?.at ?? 0) > (a?.at ?? 0) ? b : a) }
  const run = agent && sessionRun(agent, latest, choice, data.running)
  const sends = agent && run && outgoing(agent, latest, run, Boolean(choice.model))
  const notices = agent && run ? changeNotices(agent, run, { running: data.running, usage: data.usage, wanted: choice.wanted }) : []
  const away = agent && strayed(agent, latest)
  const undo = () => choices.set(map => new Map(map).set(key, { ...(choice.mode ? { mode: choice.mode } : {}) }))
  const pickRun = (pick: Pick) => {
    if (!agent || !run) return
    if (pick.model === run.base.model?.id && pick.effort === run.base.effort) return undo()
    // O esforço que a pessoa queria, para dizer quando o modelo novo não o aceita.
    choose({ ...pick, wanted: pick.model === run.model?.id ? undefined : choice.wanted ?? run.effort })
  }
  const runMode: Mode = choice.mode ?? data.mode ?? 'default'
  const machine = useMachine(pc)
  const write = machine.can.includes('sessions.write')
  // Uma conversa geral não tem repositório: sem mudanças para ver, e o plano só aparece quando a IA faz um.
  const general = session.kind === 'general'
  const tabs = panelTabs.filter(tab => tab.id === 'terminal' ? machine.can.includes('terminal.open') : tab.id === 'files' ? machine.can.includes('files.read') : tab.id === 'changes' ? !general && machine.can.includes('files.read') : tab.id !== 'plan' || !general || Boolean(data.todos?.length))
  const row = inventory?.sessions.find(s => s.id === id)
  const pinned = session.pinned ?? row?.pinned
  const archived = session.archived ?? row?.archived
  // A linha da lista e o detalhe recebem os mesmos eventos; a lista cobre o que um detalhe antigo não traz.
  const shown: Session = { ...row, ...session }
  const offline = status.error === GONE || status.link === 'offline'
  const asleep = isAsleep(machine), view = sessionView(shown, { pending: data.pending, offline, asleep, activity: data.activity })
  const board = useBoard().data
  const linked = { ...shown, card: data.card ?? shown.card }
  const onBoard = sessionCard(board?.cards, pc, linked)
  const cardId = shown.cardRef?.id ?? onBoard?.id ?? linked.card
  const progress = sessionProgress(linked, onBoard, Boolean(board))
  const card: CardRef | undefined = shown.cardRef ?? (onBoard && { id: onBoard.id, number: onBoard.number, title: onBoard.title })
  // Com a máquina sem conexão nada do que depende dela é oferecido: o botão não teria efeito.
  const canStop = write && data.running && mode === 'message' && !offline
  // A mensagem otimista some quando a verdadeira chega ou quando a máquina a colocou na fila.
  const shownOptimistic = optimistic && !data.messages.some(m => m.role === 'user' && m.sequence > optimistic.after) ? optimistic : null
  // Parada sem terminar: o aviso com o motivo fica acima do campo de mensagem, e o mesmo texto não se repete na conversa.
  const stopped = !data.running && !shownOptimistic
  const stopReason = stopped ? stopText(view, shown.stoppedBy) : undefined

  useEffect(() => { if (!several && !bare) document.title = session.title + ' · Project OTG'; return () => { document.title = 'Project OTG' } }, [session.title, several, bare])

  const send = async ({ text, attachments, now }: { text: string; attachments: Attachment[]; now: boolean }) => {
    const options = {
      ...(attachments.length ? { attachments: attachments.map(a => a.id) } : {}),
      ...sends, ...(choice.mode ? { mode: choice.mode } : {}),
    }
    if (mode === 'resume' && session.status === 'atividade desconhecida'
      && !await confirmDialog(tr('Continuar pelo OTG?'), tr('Confirme que nenhum turno desta conversa está em execução na IDE ou no terminal da máquina.'), tr('Continuar'))) throw new Error(tr('Envio cancelado.'))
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
      void queries.invalidateQueries({ queryKey: ['session-usage', pc, id] })
      queries.setQueryData<SessionDetail>(keys.session(pc, id), d => d && { ...d, session: { ...d.session, ...(result.session && !result.queued ? { model: result.session.model, effort: result.session.effort } : {}) }, mode: runMode, running: d.running || !result.queued })
      if (status.link !== 'live' || result.queued) await queries.invalidateQueries({ queryKey: keys.session(pc, id) })
    } catch (error) { setOptimistic(null); throw error }
  }

  const localCommands: LocalCommand[] = [
    ...tabs.map(tab => ({ name: t(tab.label).toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''), description: t('Abre o painel {{name}}', { name: t(tab.label) }), run: () => setPanel(tab.id) })),
    { name: 'planejar', description: t('Muda para o modo de plano'), run: () => choose({ mode: 'plan' }) },
    ...(session.agent === 'antigravity' ? [] : [{ name: 'automatico', description: t('Muda para o modo automático'), run: () => choose({ mode: 'auto' }) }]),
    { name: 'renomear', description: t('Muda o título da conversa'), run: () => void sessionAction(pc, session, 'rename') },
    { name: 'arquivar', description: t('Tira a conversa da lista'), run: () => void sessionAction(pc, session, 'archive') },
    ...(canStop ? [{ name: 'parar', description: t('Interrompe o agente'), run: () => void interrupt(pc, id) }] : []),
  ]
  // Só uma mensagem espera na fila: retomar ou copiar uma conversa do terminal se faz com a máquina ligada.
  const waiting = useAway(machine, id, addFiles, { ...sends, ...(choice.mode ? { mode: choice.mode } : {}) }), offer = mode === 'message' && !data.folderProblem ? waiting.offer : undefined
  const lost = !status.error && !failure && status.link === 'reconnecting'
  const note = asleep ? undefined : status.error || failure || lost ? (status.error === GONE ? t('Máquina sem conexão. Tentando de novo…') : lost ? t('Conexão perdida. Tentando de novo…') : t('Sem conexão com a máquina. Tentando de novo…'))
    : mode === 'fork' ? session.openAt?.tty ? t('Aberta no terminal {{tty}} da máquina. Enviar cria uma cópia desta conversa.', { tty: session.openAt.tty }) : t('Aberta no terminal da máquina. Enviar cria uma cópia desta conversa.')
    : mode === 'resume' ? t('Histórico da máquina. Enviar continua esta conversa pelo OTG.') : undefined
  const agentName = agentNames[session.agent] ?? session.agent
  const facts = [general ? t('Conversa geral') : projectName(session.project), general ? t('não vira card') : data.branch].filter(Boolean)

  return (
    <div className="@container flex h-full min-w-0 flex-col" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); addFiles.current?.(event.dataTransfer.files) } }}>
      <header className="flex min-h-14 shrink-0 items-center gap-1 border-b px-1.5 pt-[env(safe-area-inset-top)] short:min-h-11 lg:pl-4">
        <IconButton icon={ArrowLeft} label={t('Voltar')} className={cn('lg:hidden', bare && 'hidden')} onClick={() => goBack('/sessoes')} />
        <div className="@container min-w-0 flex-1 py-1 lg:py-2">
          {bare ? null : <div className="flex min-w-0 items-center gap-2"><Brand id={session.agent} title={agentName} className="size-4.5" /><h1 className="min-w-0 truncate text-[0.95rem] font-semibold tracking-normal">{session.title}</h1></div>}
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <SituationIcon value={view.situation} info={view.info} decorative className="size-3.5" /><span className="truncate"><span data-situation={view.situation} className={cn(view.info.needsYou && 'font-medium text-ink')}>{t(view.info.label)}{view.at ? ' ' + stamp(view.at) : ''}</span>{facts.map(part => ' · ' + part).join('')}{bare ? null : <span className={cn('hidden', reading && 'max-lg:inline', 'short:inline')}>{' · ' + machine.name}</span>}</span>
            {view.since ? <Elapsed since={view.since} skew={skew} /> : null}
          </p>
          {bare ? null : <div className={cn('short:hidden', reading && 'max-lg:hidden')}><Whence pc={pc} pr={onBoard?.pr} /></div>}
        </div>
        {canStop ? <Button size="sm" variant="danger" icon={Square} className="hidden @md:inline-flex" onClick={() => void interrupt(pc, id)}>{t('Interromper')}</Button> : null}
        {general ? null : <SessionAddress pc={pc} project={session.project} session={id} card={cardId ?? undefined} />}
        <CommandMenu machine={machine} session={shown} path={data.cwd ?? session.cwd} running={data.running} />
        {tabs.length ? <IconButton ref={panelToggle} icon={PanelRight} label={panel ? t('Fechar painel') : t('Abrir painel')} aria-pressed={Boolean(panel)} disabled={offline && !panel} onClick={() => setPanel(panel ? null : tabs[0]!.id)} /> : null}
        <Menu label={t('Ações da conversa')} trigger={<IconButton icon={Ellipsis} label={t('Ações da conversa')} />}>
          {tabs.map(tab => <MenuItem key={tab.id} icon={tab.icon} disabled={offline} onSelect={() => setPanel(tab.id)}>{t(tab.label)}</MenuItem>)}
          {mayCommand(machine) ? <MenuItem icon={SquareTerminal} onSelect={() => openCommands(pc, { session: id })}>{t('Continuar no terminal')}</MenuItem> : null}
          <MenuSeparator />
          {write ? <>
          {general && !cardId && machine.can.includes('cards.create') ? <MenuItem icon={SquareKanban} disabled={offline} onSelect={() => void toCard(pc, id)}>{t('Transformar em card')}</MenuItem> : null}
          {!general && (mode === 'message' || mode === 'resume') ? <MenuItem icon={BookOpenText} disabled={offline} onSelect={() => askForDocs(pc, id)}>{t('Pedir documentação do que foi feito')}</MenuItem> : null}
          <MenuItem icon={Pencil} disabled={offline} onSelect={() => void sessionAction(pc, session, 'rename')}>{t('Renomear')}</MenuItem>
          <MenuItem icon={pinned ? PinOff : Pin} disabled={offline} onSelect={() => void sessionAction(pc, session, pinned ? 'unpin' : 'pin')}>{pinned ? t('Desafixar') : t('Fixar')}</MenuItem>
          <MenuItem icon={archived ? ArchiveRestore : Archive} disabled={offline} onSelect={() => void sessionAction(pc, session, archived ? 'unarchive' : 'archive')}>{archived ? t('Desarquivar') : t('Arquivar')}</MenuItem>
          </> : null}
          {cardId ? <MenuItem icon={SquareKanban} onSelect={() => void navigate(cardPath(cardId))}>{t('Abrir o card')}</MenuItem> : null}
          {data.cwd ?? session.cwd ? <MenuItem icon={Copy} onSelect={() => void copy(String(data.cwd ?? session.cwd), t('Caminho copiado.'))}>{t('Copiar caminho da pasta')}</MenuItem> : null}
          {canStop ? <MenuItem icon={Square} danger onSelect={() => void interrupt(pc, id)}>{t('Interromper')}</MenuItem> : null}
        </Menu>
        {several ? <IconButton icon={X} label={t('Fechar conversa')} onClick={onClose} /> : null}
      </header>
      <div className={cn('shrink-0', reading && 'max-lg:hidden')}><Progress view={view} session={shown} card={card} shown={progress} /></div>
      <div className="relative flex min-h-0 flex-1">
        {/* Na tela estreita o painel cobre a conversa: o que ficou por baixo sai do teclado e do leitor de tela. */}
        <div className={cn('flex min-w-0 flex-1 flex-col', panel && '@max-3xl:invisible')}>
          <Feed pc={pc} id={id} device={device} data={data} view={view} optimistic={shownOptimistic} skew={skew} stopReason={stopReason} onReading={setReading} />
          {/* Com o teclado aberto ou o celular deitado, o texto com um anexo cabe inteiro; com um pedido aberto, sobra mais conversa para ler e esta parte rola. */}
          <div className={cn('mx-auto grid max-h-[70%] w-full max-w-3xl shrink-0 scroll-pb-16 gap-2 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] short:pb-[max(0.375rem,env(safe-area-inset-bottom))] sm:px-4 [&:has([role=listbox])]:content-end [&:has([role=listbox])]:overflow-visible', data.pending.length ? 'short:max-h-1/2' : 'short:max-h-3/5')}>
            {waiting.line ? <PowerLine machine={machine} quiet={Boolean(offer)} /> : null}
            {waiting.jobs}
            {data.pending.map(item => <PendingCard key={item.id} item={item} pc={pc} offline={offline} />)}
            {unsettled(shown, data) && !offline ? <ContinuityNotice pc={pc} session={shown} view={view} folderProblem={data.folderProblem} cwd={data.cwd} skew={skew} act={write && mode === 'message'} /> : stopped && !(asleep && view.situation === 'offline') ? <StopNotice view={view} stoppedBy={shown.stoppedBy} onAct={!write || mode === 'hook' || mode === 'blocked' || offline ? undefined : text => attempt(() => send({ text, attachments: [], now: false }))} /> : null}
            {data.queue.length && write ? <QueueList pc={pc} device={device} session={id} items={data.queue} runOf={item => agent && queuedRun(agent, session, item)} /> : null}
            {write && agent && run ? <RunNotice agent={agent} run={run} notices={notices} onUndo={undo} onNew={() => newSession({ pc, ...(general ? { general: true } : { project: session.project }), agent: session.agent })} /> : null}
            {write && agent && !notices.length && !data.running && away ? <p className="px-1 text-xs text-muted">{t('Você pediu {{asked}}, mas a última resposta usou {{used}}.', { ...away })}{sends && run?.model ? ' ' + t('A próxima vai com {{model}}.', { model: nameOf(run.model) }) : ''}</p> : null}
            {!write ? <p className="rounded-xl border bg-side px-3.5 py-2.5 text-sm text-muted">{t('Você pode ler esta conversa, mas não escrever nela.')}</p>
              : mode === 'hook' ? <p className="rounded-xl border bg-side px-3.5 py-2.5 text-sm text-muted">{t('Esta conversa roda no terminal da máquina. Por aqui você responde permissões e perguntas; para conversar, use o terminal.')}</p> : (
              <Composer draftKey={'otg-draft/' + key} device={device} target={{ session: id }} commands={agent?.commands} localCommands={localCommands} onReady={onReady}
                label={t('Mensagem')} placeholder={mode === 'fork' ? t('Continuar em uma cópia…') : t('Mensagem para {{agent}}', { agent: agentName })} sendLabel={mode === 'fork' ? t('Enviar em uma cópia') : t('Enviar')}
                busy={canStop} onStop={() => void interrupt(pc, id)} autoFocus={!several} accepts={acceptsOf(agent, inventory)}
                away={offer} blocked={offer ? undefined : asleep ? t('A máquina não está ligada agora. O que você escrever fica guardado aqui e dá para enviar quando ela voltar.') : offline ? t('A máquina está sem conexão. O que você escrever fica guardado aqui e dá para enviar quando ela voltar.') : mode === 'blocked' ? session.openAt?.tty ? t('Aberta no terminal {{tty}} da máquina. Feche lá para continuar daqui.', { tty: session.openAt.tty }) : t('Esta sessão já está rodando fora do OTG. Encerre na máquina para continuar daqui.') : data.folderProblem ? t('A pasta desta conversa não existe mais.') : undefined} note={note}
                controls={agent ? narrow => {
                  const onMode = (value: Mode) => choose({ mode: value })
                  return <>
                    <RunMenu agent={agent} run={run!} onChange={pickRun} existing note={data.running ? t('Vale a partir da próxima mensagem.') : undefined} {...(narrow ? { mode: runMode, onMode } : {})} />
                    {narrow ? null : <ModeMenu agent={agent} value={runMode} onChange={onMode} />}
                    <UsageMeter usage={data.usage} model={run!.base.model ? nameOf(run!.base.model) : t('Modelo não informado')} device={device} session={id} narrow={narrow} />
                  </>
                } : null}
                onSend={send} />
            )}
          </div>
        </div>
        {panel ? <Suspense fallback={<div className="absolute inset-0 bg-bg p-4 @3xl:static @3xl:w-96"><Skeletons /></div>}><SidePanel tabs={tabs} tab={panel} onTab={setPanel} onClose={closePanel} pc={pc} device={device} data={data} /></Suspense> : null}
      </div>
    </div>
  )
}

/**
 * Logo abaixo do título, em qualquer largura: quanto falta e em que tarefa a IA está, como foram os testes e o card da conversa.
 * Um número só: o do card do motor, com as tarefas ao lado em palavras; sem card do motor, o das tarefas, com a conta dita.
 */
function Progress({ view, session, card, shown }: { view: SessionView; session: Session; card?: CardRef; shown: ShownProgress }) {
  const t = useT()
  const working = view.situation === 'working'
  const progress = shown.progress && (working || shown.percent !== null || shown.tasks) ? shown.progress : null
  if (!progress && !session.tests && !card) return null
  return (
    <section aria-label={t('Andamento')} className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 short:flex-nowrap short:py-1 lg:px-4">
      {progress ? <ProgressBar progress={progress} text={progressSaid(shown, true)} label={t('Progresso da conversa')} tone={view.info.tone} waiting={working} className="min-w-0 flex-1 basis-64" /> : null}
      <TestsChip tests={session.tests} />
      <CardLink card={card} compact className="ml-auto @lg:hidden" /><CardLink card={card} className="ml-auto hidden max-w-80 @lg:inline-flex" />
    </section>
  )
}

/** O que dizer e o que oferecer quando a conversa parou sem terminar. */
const STOPS: Partial<Record<Situation, { text: string; action?: string; message?: string }>> = {
  interrupted: { text: msg('A IA parou antes de terminar.'), action: msg('Continuar'), message: msg('Continue de onde parou.') },
  error: { text: msg('A IA parou por causa de um erro.'), action: msg('Tentar de novo'), message: msg('Tente de novo.') },
  blocked: { text: msg('A IA não consegue continuar sozinha.'), action: msg('Tentar de novo'), message: msg('Tente de novo.') },
  offline: { text: msg('A máquina está sem conexão.') },
}
const STOPPED_BY: Record<string, string> = { user: msg('Você interrompeu a IA.'), restart: msg('O OTG foi reiniciado na máquina e a IA parou no meio.'), agent: msg('A IA parou sozinha, sem terminar.') }

/** O motivo da parada como o aviso mostra; undefined quando a conversa não está parada. */
const stopText = (view: SessionView, stoppedBy: Session['stoppedBy']) => {
  const stop = STOPS[view.situation]
  return stop && (view.text || tr((view.situation === 'interrupted' && stoppedBy ? STOPPED_BY[stoppedBy] : undefined) || stop.text))
}

/** Impedida, falhou, interrompida ou máquina sem conexão: o motivo por extenso e, quando dá para escrever, a ação que retoma. */
function StopNotice({ view, stoppedBy, onAct }: { view: SessionView; stoppedBy: Session['stoppedBy']; onAct?(message: string): Promise<unknown> }) {
  const t = useT()
  const [sending, setSending] = useState(false)
  const stop = STOPS[view.situation]
  if (!stop) return null
  const { action, message } = stop
  return (
    <Notice label={t(view.info.label)} tone={view.info.tone} icon={<SituationIcon value={view.situation} decorative className="self-start mt-0.5" />} text={stopText(view, stoppedBy)}>
      {action && message && onAct ? <Button size="sm" variant="tonal" busy={sending} onClick={() => { setSending(true); void onAct(t(message)).finally(() => setSending(false)) }}>{t(action)}</Button> : null}
    </Notice>
  )
}

const phaseIcon: Record<string, typeof Wrench> = { starting: Clock3, thinking: Sparkles, tool: Wrench, writing: Pencil }

function Feed({ pc, id, device, data, view, optimistic, skew, stopReason, onReading }: { pc: string; id: string; device: Device; data: SessionDetail; view: SessionView; optimistic: Optimistic | null; skew: number; stopReason?: string; /** Descendo a leitura (true); subindo ou no fim (false). */ onReading(value: boolean): void }) {
  const t = useT()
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
    const moved = element.scrollTop - lastTop.current
    stick.current = follows
    lastTop.current = element.scrollTop
    if (follows || moved < -8) onReading(false); else if (moved > 8) onReading(true)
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
  // Com a máquina sem conexão ninguém sabe se a ação ainda roda: nada gira nem conta o tempo até ela voltar.
  const live = data.running && view.situation !== 'offline'
  const working = (live || optimistic) && !data.pending.length
  const activity = data.activity ?? { phase: 'starting', since: 0 }
  const Phase = phaseIcon[activity.phase] ?? Sparkles
  // Só o que terminou bem ganha a linha de fecho; o que parou sem terminar tem o aviso com o motivo, logo acima do campo de mensagem.
  const ended = !data.running && !session.external && view.at && view.situation === 'done'

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={box} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain" role="log" aria-label={t('Conversa')} aria-live="polite" tabIndex={0}>
        <div ref={list} className="mx-auto grid max-w-3xl gap-4 px-3 py-5 sm:px-4">
          {data.before !== null ? <Button variant="link" size="sm" busy={loadingOlder} className="mx-auto" onClick={() => void older()}>{t('Mensagens anteriores')}</Button> : null}
          {items.map(item => item.kind === 'day' ? <div key={item.key} className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{dayName(item.at)}</div>
            : item.kind === 'tools' ? <ToolGroup key={item.key} messages={item.messages} nested={children} pc={pc} device={device} live={live} />
            : <Bubble key={item.key} message={item.message} device={device} />)}
          {!items.length && !optimistic && !data.running && !STOPS[view.situation] ? <Empty icon={MessageSquareText} title={t('Conversa vazia')}>{t('Envie a primeira mensagem para começar.')}</Empty> : null}
          {optimistic ? <div className="opacity-60"><Bubble device={device} message={{ sequence: -1, role: 'user', text: optimistic.text, attachments: optimistic.attachments }} /></div> : null}
          {data.draft ? <div className="streaming min-w-0"><Markdown text={data.draft} /></div> : null}
          {working ? <p className="flex items-center gap-2.5 px-2 text-sm text-muted"><LoaderCircle className="size-4 animate-spin text-busy" aria-hidden /><Phase className="size-4" aria-hidden /><span className="min-w-0 truncate">{activityLabel(activity)}</span>{activity.since ? <Elapsed since={activity.since} skew={skew} /> : null}</p>
            : ended && items.length ? <p data-situation={view.situation} className="flex items-center gap-2 px-2 text-xs text-muted"><SituationIcon value={view.situation} decorative className="size-3.5" />{t(view.info.label) + ' ' + when(view.at!)}</p> : null}
        </div>
      </div>
      {away ? <Button size="sm" variant={fresh ? 'primary' : 'outline'} icon={ArrowDown} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lift" aria-label={t('Ir para o fim')}
        onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{fresh ? t('Mensagens novas') : t('Fim')}</Button> : null}
    </div>
  )
}

const Bubble = memo(function Bubble({ message, device }: { message: Message; device: Device }) {
  const t = useT()
  const attachments = message.attachments?.length ? <Attachments items={message.attachments} device={device} end={message.role === 'user'} /> : null
  if (message.resumed) return <ResumedNote message={message} />
  if (message.role === 'system') return <p className="flex items-start gap-2.5 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm"><CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /><span className="min-w-0 whitespace-pre-wrap">{heard(message.text)}</span></p>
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
      <div className="flex min-h-7 items-center gap-1 text-xs text-muted">{message.at ? <time title={when(message.at)}>{clock(message.at)}</time> : null}<CopyButton text={message.text} label={t('Copiar resposta')} className="lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100" /></div>
    </div>
  )
})
