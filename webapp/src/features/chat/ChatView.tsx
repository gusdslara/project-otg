import { Archive, ArchiveRestore, ChevronDown, ArrowDown, ArrowLeft, AudioLines, Undo2, BookOpenText, Bot, Bug, MessageCircleQuestionMark, PackageCheck, ScanSearch, CircleAlert, Clock3, Copy, Ellipsis, FileDiff, Files, FolderOutput, FoldVertical, GitFork, ListChecks, LoaderCircle, MessageSquareText, Mic, PanelRight, Pause, Pencil, Pin, PinOff, Sparkles, Split, Square, SquareKanban, SquareTerminal, Wrench, X, UsersRound } from 'lucide-react'
import type { Aside } from '../../../../shared/slash'
import { teamLine } from '@/features/team/look'
import { lazy, memo, Suspense, useCallback, use, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Brand } from '@/components/Brand'
import { CardLink, cardPath } from '@/components/CardLink'
import { Whence } from '@/components/ItemCard'
import { WorkLine } from '@/components/Progress'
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
import { Branches } from '@/features/resources/Branches'
import { pause } from '@/features/resources/data'
import { HoldNotice } from '@/features/resources/HoldNotice'
import { PrioritySub } from '@/features/resources/Priority'
import { askForDocs, interrupt, sessionAction, toCard } from '@/features/sessions/actions'
import { bring, finish, goOnText, isStopped } from '@/features/sessions/over'
import { acceptsOf } from '@/features/sessions/capabilities'
import { newSession } from '@/features/sessions/NewSession'
import { NewButton } from '@/features/shell/NewButton'
import { progressSaid, sessionCard, sessionProgress, type ShownProgress } from '@/features/sessions/progress'
import { sessionView, stamp, type SessionView } from '@/features/sessions/view'
import { attempt, copy, confirmDialog, toast } from '@/features/shell/feedback'
import { chatPath, goBack } from '@/features/shell/nav'
import { sharedToChat } from '@/features/shell/share'
import { activityLabel, agentNames, resolveAgents, sendMode } from '@/lib/agents'
import { errorText, request } from '@/lib/api'
import { rememberRun } from '@/lib/lastRun'
import { heard } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import { createStore, useStore } from '@/lib/store'
import { clock, dayName, when } from '@/lib/time'
import type { Attachment, CardRef, Device, Message, Mode, QueueItem, Session, SessionDetail, Situation } from '@/lib/types'
import { wasSpoken } from '@/lib/spokenText'
import { cn } from '@/lib/utils'
import { useDevice, useInventory, useOlderMessages, usePcStatus, useProjectName, useSessionDetail, useSpokenPcs } from '@/live/hooks'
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
import { ModeMenu, RunNotice } from './RunMenu'
import { RunPicker } from './RunPicker'
import { buildTimeline, withoutStopEcho } from './timeline'
import { askForAgents, isBusy, type AgentPick } from './Agents'
import { Team, useAgents } from './Team'
import { AsideDialog, putAside, useAsides } from './Aside'
import { CommandsDialog } from './CommandsDialog'
import { reviewCards, Talk, type TalkTools } from './makeCards'
import { ReviewCard } from './ReviewCard'
import { asideOf, findSlash, isReview, payFor, slashOf, useSlash, type Slash } from './slash'
import { OpenAgent, ToolGroup } from './ToolView'
import { openSound } from '@/features/voice/device'
import { UsageMeter } from './UsageMeter'

const SidePanel = lazy(() => import('./SidePanel'))
const SpokenPanel = lazy(async () => ({ default: (await import('@/features/voice/SpokenPanel')).SpokenPanel }))
export type PanelTab = 'changes' | 'plan' | 'files' | 'made' | 'terminal' | 'agents'
export const panelTabs: { id: PanelTab; label: string; icon: typeof FileDiff }[] = [
  { id: 'changes', label: msg('Mudanças'), icon: FileDiff }, { id: 'plan', label: msg('Plano'), icon: ListChecks }, { id: 'files', label: msg('Arquivos'), icon: Files }, { id: 'made', label: msg('Gerados'), icon: FolderOutput },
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
  return <div className="flex h-full flex-col"><div className="flex h-14 items-center justify-end border-b px-1.5"><NewButton /></div><div className="mx-auto w-full max-w-3xl p-5"><Skeletons count={4} /></div></div>
}
function Problem({ title, message, retry, onClose }: { title: string; message: ReactNode; retry?(): void; onClose(): void }) {
  const t = useT()
  return <div className="flex h-full flex-col"><div className="flex h-14 items-center justify-between border-b px-2"><IconButton icon={ArrowLeft} label={t('Voltar')} onClick={onClose} /><NewButton /></div>
    <Empty icon={CircleAlert} title={title} action={retry ? <Button variant="primary" onClick={retry}>{t('Tentar de novo')}</Button> : null}>{message}</Empty></div>
}

/** A conversa mora na máquina, e ela não está no ar: o que o painel guardou dela é o título. Ainda dá para mandar a próxima mensagem. */
function Asleep({ pc, id, device, machine, onClose }: { pc: string; id: string; device: Device; machine: MachineView; onClose(): void }) {
  const t = useT(), { data } = useLast(pc), kept = data?.sessions.find(item => item.id === id), agent = kept ? agentNames[kept.agent] ?? kept.agent : ''
  return (
    <div className="flex h-full flex-col"><header className="flex min-h-14 shrink-0 items-center gap-2 border-b px-2"><IconButton icon={ArrowLeft} label={t('Voltar')} onClick={onClose} />{kept ? <><Brand id={kept.agent} title={agent} className="size-4.5" /><h1 className="min-w-0 truncate text-[0.95rem] font-semibold tracking-normal">{kept.title}</h1></> : null}<NewButton className="ml-auto" /></header>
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

/** Sempre à mão, também com a IA trabalhando. O ponto diz que uma resposta chegou desde a última vez que abriu. */
function AsideButton({ items, open, onOpen }: { items: Aside[]; /** O que chega com ela aberta já foi visto. */ open: boolean; onOpen(): void }) {
  const t = useT(), last = items.findLast(item => item.state !== 'asking')?.id, [seen, setSeen] = useState<string | undefined | null>(null)
  if ((seen === null && items.length || open) && last !== seen) setSeen(last)
  const waiting = items.some(item => item.state === 'asking'), fresh = !waiting && seen !== null && last !== seen
  return <span className="relative inline-flex"><IconButton icon={waiting ? LoaderCircle : MessageCircleQuestionMark} label={fresh ? t('Perguntar à parte: há resposta nova') : t('Perguntar à parte')} className={cn('text-muted hover:text-ink', waiting && '[&_svg]:animate-spin [&_svg]:text-busy')} onClick={onOpen} />
    {fresh ? <span aria-hidden className="absolute right-1.5 top-1.5 size-2 rounded-full bg-accent" /> : null}</span>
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
  const [panel, setPanel] = useState<PanelTab | null>(null), [helper, setHelper] = useState<AgentPick>(null)
  // Pelo botão, pelo menu ou por /terminal, ele já abre; passar pela aba do painel não abre nada.
  const [direct, setDirect] = useState(false), onDirect = () => setDirect(false)
  const show = (tab: PanelTab) => { setDirect(tab === 'terminal'); setPanel(tab) }
  const openHelper = useCallback((tool: string) => { setHelper({ tool }); setPanel('agents') }, [])
  // #/s/pc/id?agente=<id>: a conversa já abre no subagente pedido (ou na lista deles, com "1"); é como a barra lateral e o Escritório chegam a ele.
  const wantedAgent = new URLSearchParams(useLocation().search).get('agente'), route = useParams()
  const asked = wantedAgent && route.pc === pc && route.id === id ? wantedAgent : null, [answered, setAnswered] = useState<string | null>(null)
  if (asked !== answered) { setAnswered(asked); if (asked) { setHelper(asked === '1' ? null : { id: asked }); setPanel('agents') } }
  // Fechar o painel devolve o foco ao botão que o abre: o painel some da tela e o foco não pode ficar no vazio.
  const panelToggle = useRef<HTMLButtonElement>(null), actions = useRef<HTMLButtonElement>(null)
  // No celular, quem desce lendo ganha espaço: o cabeçalho fica com o título, o estado e o nome da máquina.
  const [reading, setReading] = useState(false)
  // No celular o painel abre pelo menu de ações, que é onde o foco volta; o botão próprio só existe onde há largura.
  const closePanel = useCallback(() => { setPanel(null); panelToggle.current?.focus(); if (document.activeElement !== panelToggle.current) actions.current?.focus() }, [])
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
  // A máquina diz o estado de cada subagente; sem isso (agente que não guarda, máquina sem conexão), vale o que a conversa mostra.
  const made = data.messages.filter(message => message.tool?.kind === 'agent'), fronts = shown.team?.fronts ?? [], opened = inventory?.sessions.filter(item => item.parent === id && !item.archived && !fronts.some(front => front.session === item.id)) ?? []
  const inner = Math.max(made.length, session.subagentsCount ?? 0, session.subagents?.length ?? 0), agents = useAgents(pc, device, id, data.running, inner > 0 && !offline)
  const active = agents.items.length ? agents.items.filter(isBusy).length : data.running ? made.filter(message => message.tool!.state === 'running').length : 0
  const helpers = { total: opened.length + Math.max(inner, agents.items.length), busy: opened.filter(item => sessionView(item).situation === 'working').length + active }
  const card: CardRef | undefined = shown.cardRef ?? (onBoard && { id: onBoard.id, number: onBoard.number, title: onBoard.title })
  // Com a máquina sem conexão nada do que depende dela é oferecido: o botão não teria efeito.
  const canStop = write && data.running && mode === 'message' && !offline
  // A mensagem otimista some quando a verdadeira chega ou quando a máquina a colocou na fila.
  const shownOptimistic = optimistic && !data.messages.some(m => m.role === 'user' && m.sequence > optimistic.after) ? optimistic : null
  // Parada sem terminar: o aviso com o motivo fica acima do campo de mensagem, e o mesmo texto não se repete na conversa.
  const stopped = !data.running && !shownOptimistic
  const stopReason = stopped ? stopText(view, shown.stoppedBy) : undefined

  useEffect(() => { if (!several && !bare) document.title = session.title + ' · Project OTG'; return () => { document.title = 'Project OTG' } }, [session.title, several, bare])

  /** Põe um texto no campo, para a pessoa revisar antes de enviar. */
  const put = useCallback((text: string) => { sharedToChat.set({ files: [], pc, session: id, text }) }, [pc, id])
  // A conversa por voz desta tela: o som é aberto no toque, porque o navegador só deixa tocar depois de um gesto.
  const pcs = useSpokenPcs(pc), [speaking, setSpeaking] = useState<{ sound: AudioContext | null; ears: Device; mouth?: Device } | null>(null)
  const converse = () => {
    if (speaking) return setSpeaking(null)
    if (!pcs.ears) return toast(pcs.reason, 'warn')
    void request(pcs.ears, 'voice', { action: 'open' }).catch(() => {})
    setSpeaking({ sound: openSound(), ears: pcs.ears, mouth: pcs.mouth })
  }
  useEffect(() => () => void speaking?.sound?.close().catch(() => {}), [speaking])
  const [commanding, setCommanding] = useState(false), [asking, setAsking] = useState<string | null>(null), [tool, setTool] = useState<'run' | 'context' | null>(null)
  const slash = useSlash(device, agent?.id, { session: id }, !offline && !machine.outdated)
  const beside = write && !offline && !machine.outdated && mode === 'message', asides = useAsides(device, id, beside)
  /** O que o terminal faria com o comando, feito pela tela daqui. False: não há tela para ele aqui, e ele segue como mensagem. */
  const act = async (item: Slash, args = ''): Promise<boolean> => {
    if (item.run.by === 'terminal') {
      if (!mayCommand(machine)) throw new Error(tr('/{{name}} só existe no terminal do agente.', { name: item.name }))
      if (await confirmDialog(tr('/{{name}} só existe no terminal', { name: item.name }), tr('Este comando muda o programa aberto num terminal. Dá para continuar esta mesma conversa lá.'), tr('Continuar no terminal'))) openCommands(pc, { session: id })
      return true
    }
    if (item.run.by !== 'screen') return false
    const has = (tab: PanelTab) => tabs.some(item => item.id === tab)
    switch (item.run.screen) {
      case 'aside': if (!beside) return false; setAsking(args); return true
      case 'plan': choose({ mode: 'plan' }); toast(tr('Modo de plano ligado.')); if (args) put(args); return true
      case 'run': setTool('run'); return true
      case 'context': case 'usage': setTool('context'); return true
      case 'rename': if (!args) void sessionAction(pc, session, 'rename'); else await request(device, 'session', { session: id, action: 'rename', title: args.slice(0, 240) }); return true
      case 'new': newSession({ pc, ...(general ? { general: true } : { project: session.project }), agent: session.agent, ...(args ? { text: args } : {}) }); return true
      case 'changes': if (!has('changes')) return false; setPanel('changes'); return true
      case 'agents': if (!has('agents')) return false; setPanel('agents'); return true
      case 'tasks': if (!has('plan')) return false; setPanel('plan'); return true
      case 'sessions': void navigate('/sessoes'); return true
      case 'settings': void navigate('/ajustes'); return true
      case 'copy': { const last = data.messages.findLast(message => message.role === 'assistant'); if (last) await copy(last.text, tr('Resposta copiada.')); return true }
      case 'fork': {
        if (session.agent !== 'claude') return false
        const result = await request<{ session: Session }>(device, 'resume', { session: id, text: args, closedOnPc: true, fork: true, another: true })
        void queries.invalidateQueries({ queryKey: keys.inventory(pc) })
        onReplaced(result.session.id)
        return true
      }
      default: setCommanding(true); return true
    }
  }
  const pickCommand = (item: Slash) => {
    setCommanding(false)
    // Os que pedem um texto, e os que vão como mensagem, esperam no campo.
    if (item.run.by === 'agent' || item.name === 'rename') return put('/' + item.name + ' ')
    void attempt(() => act(item))
  }

  const send = async ({ text, attachments, now, voice = wasSpoken(text) }: { text: string; attachments: Attachment[]; now: boolean; /** Transcrito: a IA precisa saber que pode haver palavra trocada. */ voice?: boolean }) => {
    const question = attachments.length || !beside ? undefined : asideOf(text)
    // Com a pergunta já dita não falta nada: ela vai, e a tela abre esperando a resposta.
    if (question) {
      const { aside } = await request<{ aside: Aside }>(device, 'session', { session: id, action: 'ask', question })
      queries.setQueryData<Aside[] | null>(keys.asides(device.id, id), list => putAside(list ?? undefined, aside))
    }
    if (question !== undefined) return setAsking('')
    const asked = attachments.length ? undefined : slashOf(text), known = asked && findSlash(slash, asked.name)
    if (known && await act(known, asked.args)) return
    const price = await payFor(session.agent, text)
    if (!price) throw new Error(tr('Envio cancelado.'))
    const options = {
      ...(attachments.length ? { attachments: attachments.map(a => a.id) } : {}),
      ...(voice ? { voice: true } : {}), ...sends, ...(choice.mode ? { mode: choice.mode } : {}), ...price,
    }
    const queued = data.running && !now
    if (!queued) setOptimistic({ text, attachments, after: data.messages.at(-1)?.sequence ?? -1 })
    try {
      if (session.external) {
        const result = await bring(extra => request<{ session: Session }>(device, 'resume', { session: id, text, closedOnPc: true, take: true, ...options, ...extra }))
        void queries.invalidateQueries({ queryKey: keys.inventory(pc) })
        onReplaced(result.session.id)
        return
      }
      const result = await bring(extra => request<{ queued?: boolean; session?: Session }>(device, 'message', { session: id, text, ...(now ? { now: true } : {}), ...(mode === 'take' ? { take: true } : {}), ...options, ...extra }))
      if (result.queued) setOptimistic(null)
      // O que a pessoa usa aqui é também o que a próxima conversa nova com este agente oferece.
      if (choice.model && run?.model) rememberRun(session.agent, { model: run.model.id, effort: run.effort })
      choices.set(map => { const next = new Map(map); next.delete(key); return next })
      void queries.invalidateQueries({ queryKey: ['session-usage', pc, id] })
      queries.setQueryData<SessionDetail>(keys.session(pc, id), d => d && { ...d, session: { ...d.session, ...(result.session && !result.queued ? { model: result.session.model, effort: result.session.effort } : {}) }, mode: runMode, running: d.running || !result.queued })
      if (status.link !== 'live' || result.queued) await queries.invalidateQueries({ queryKey: keys.session(pc, id) })
    } catch (error) { setOptimistic(null); throw error }
  }

  // Numa cópia ou com a máquina fora do ar o pedido não chegaria a esta conversa.
  const divide = write && !offline && !data.folderProblem && (mode === 'message' || mode === 'resume') ? () => void attempt(() => askForAgents(text => send({ text, attachments: [], now: false }))) : undefined
  // Um pedido da fila que é de outra frente vira uma conversa própria, ligada a esta, e não espera a IA daqui.
  const branch = write && !offline && !general && mode === 'message' && shown.priority ? (item: QueueItem) => attempt(async () => {
    const made = await request<{ session: Session }>(device, 'start', { project: session.project, agent: session.agent, text: item.text, ...(wasSpoken(item.text) ? { voice: true } : {}), parent: id, model: item.run?.model ?? undefined, effort: item.run?.effort ?? undefined })
    await request(device, 'queue', { session: id, action: 'remove', id: item.id })
    void queries.invalidateQueries({ queryKey: keys.session(pc, id) })
    void queries.invalidateQueries({ queryKey: keys.inventory(pc) })
    toast(tr('Sub-sessão aberta.'), 'info', { label: tr('Abrir'), run: () => void navigate(chatPath(pc, made.session.id)) })
  }) : undefined
  const mayCards = write && !offline && mode === 'message' && machine.can.includes('cards.create')
  // O pedido vai pronto; a ferramenta que cria os cards a IA recebe da própria máquina.
  const hunt = mayCards && !general ? () => put(tr('Procure bugs neste projeto. Confirme cada um no código antes de contar com ele e, para cada bug confirmado, crie um card com a ferramenta create_cards: o que acontece, arquivo e linha, como reproduzir e o que se espera. Não corrija nada agora.')) : undefined
  const projects = inventory?.projects
  const talk = useMemo((): TalkTools => ({ pc, device, session: id, cards: mayCards, ...(general ? { projects: (projects ?? []).filter(item => item.available !== false).map(({ id, name }) => ({ id, name })) } : {}), ...(write && !offline && mode === 'message' ? { write: (text: string) => put(text) } : {}) }),
    [pc, device, id, mayCards, general, projects, write, offline, mode, put])
  const localCommands: LocalCommand[] = [
    ...(hunt ? [{ name: 'bugs', description: t('Procura bugs e cria um card para cada um'), run: hunt }] : []),
    ...(divide ? [{ name: 'dividir', description: t('Divide tarefas entre subagentes'), run: divide }] : []),
    ...tabs.map(tab => ({ name: t(tab.label).toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''), description: t('Abre o painel {{name}}', { name: t(tab.label) }), run: () => show(tab.id) })),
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
    : mode === 'take' ? session.openAt?.tty ? t('Aberta no terminal {{tty}} da máquina. Enviar traz a conversa para cá e fecha o programa de lá.', { tty: session.openAt.tty }) : t('Aberta no terminal da máquina. Enviar traz a conversa para cá e fecha o programa de lá.')
    : mode === 'resume' ? t('Histórico da máquina. Enviar continua esta conversa pelo OTG.') : undefined
  const agentName = agentNames[session.agent] ?? session.agent
  const facts = [general ? t('Conversa geral') : projectName(session.project), general ? t('não vira card') : data.branch].filter(Boolean)

  /** Um toque abre o terminal na pasta da conversa. Na conversa estreita (o celular, duas lado a lado) o cabeçalho não tem lugar para ele, e o botão fica no campo de mensagem. */
  const terminal = tabs.some(tab => tab.id === 'terminal')
  const terminalButton = (className: string) => terminal ? <IconButton icon={SquareTerminal} label={t('Terminal')} className={className} aria-pressed={panel === 'terminal'} disabled={offline && panel !== 'terminal'} onClick={() => { if (panel === 'terminal') closePanel(); else show('terminal') }} /> : null

  return (
    <div className="@container/conversa flex h-full min-w-0 flex-col" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); addFiles.current?.(event.dataTransfer.files) } }}>
      <header className="flex min-h-14 shrink-0 items-center gap-1 border-b px-1.5 pt-[env(safe-area-inset-top)] short:min-h-11 lg:pl-4">
        <IconButton icon={ArrowLeft} label={t('Voltar')} className={cn('lg:hidden', bare && 'hidden')} onClick={() => goBack('/sessoes')} />
        <div className="@container min-w-0 flex-1 py-1 lg:py-2">
          {bare ? null : <div className="flex min-w-0 items-center gap-2"><Brand id={session.agent} title={agentName} className="size-4.5" /><h1 className="min-w-0 truncate text-[0.95rem] font-semibold tracking-normal">{session.title}</h1></div>}
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <span data-project="" className="min-w-0 max-w-[50%] shrink-0 truncate font-medium text-ink">{facts[0]}</span><SituationIcon value={view.situation} info={view.info} decorative className="size-3.5" /><span className="truncate"><span data-situation={view.situation} className={cn(view.info.needsYou && 'font-medium text-ink')}>{t(view.info.label)}{view.at ? ' ' + stamp(view.at) : ''}</span>{facts.slice(1).map(part => ' · ' + part).join('')}{bare ? null : <span className={cn('hidden', reading && 'max-lg:inline', 'short:inline')}>{' · ' + machine.name}</span>}</span>
            {view.since ? <Elapsed since={view.since} skew={skew} /> : null}
          </p>
          {bare ? null : <div className={cn('short:hidden', reading && 'max-lg:hidden')}><Whence pc={pc} pr={onBoard?.pr} /></div>}
        </div>
        {canStop ? <Button size="sm" variant="danger" icon={Square} className="hidden @md:inline-flex" onClick={() => void interrupt(pc, id)}>{t('Interromper')}</Button> : null}
        {general ? null : <SessionAddress pc={pc} project={session.project} session={id} card={cardId ?? undefined} />}
        <CommandMenu machine={machine} session={shown} path={data.cwd ?? session.cwd} running={data.running} />
        {terminalButton('hidden @xl/conversa:inline-flex')}
        {tabs.length ? <IconButton ref={panelToggle} className="max-sm:hidden" icon={PanelRight} label={panel ? t('Fechar painel') : t('Abrir painel')} aria-pressed={Boolean(panel)} disabled={offline && !panel} onClick={() => setPanel(panel ? null : tabs[0]!.id)} /> : null}
        <Menu label={t('Ações da conversa')} trigger={<IconButton ref={actions} icon={Ellipsis} label={t('Ações da conversa')} />}>
          {tabs.map(tab => <MenuItem key={tab.id} icon={tab.icon} disabled={offline} onSelect={() => show(tab.id)}>{t(tab.label)}</MenuItem>)}
          {mayCommand(machine) ? <MenuItem icon={SquareTerminal} onSelect={() => openCommands(pc, { session: id })}>{t('Continuar no terminal')}</MenuItem> : null}
          <MenuSeparator />
          {write ? <>
          {general && !cardId && machine.can.includes('cards.create') ? <MenuItem icon={SquareKanban} disabled={offline} onSelect={() => void toCard(pc, id)}>{t('Transformar em card')}</MenuItem> : null}
          {hunt ? <MenuItem icon={Bug} onSelect={hunt}>{t('Procurar bugs e criar cards')}</MenuItem> : null}
          {divide ? <MenuItem icon={Split} onSelect={divide}>{t('Dividir entre subagentes')}</MenuItem> : null}
          {!general && (mode === 'message' || mode === 'resume') ? <MenuItem icon={BookOpenText} disabled={offline} onSelect={() => askForDocs(pc, id)}>{t('Pedir documentação do que foi feito')}</MenuItem> : null}
          <PrioritySub pc={pc} session={shown} disabled={offline} />
          {shown.priority && canStop && !cardId ? <MenuItem icon={Pause} onSelect={() => void attempt(() => pause(pc, session))}>{t('Pausar')}</MenuItem> : null}
          <MenuItem icon={Pencil} disabled={offline} onSelect={() => void sessionAction(pc, session, 'rename')}>{t('Renomear')}</MenuItem>
          <MenuItem icon={pinned ? PinOff : Pin} disabled={offline} onSelect={() => void sessionAction(pc, session, pinned ? 'unpin' : 'pin')}>{pinned ? t('Desafixar') : t('Fixar')}</MenuItem>
          <MenuItem icon={archived ? ArchiveRestore : Archive} disabled={offline} onSelect={() => void sessionAction(pc, session, archived ? 'unarchive' : 'archive')}>{archived ? t('Desarquivar') : t('Arquivar')}</MenuItem>
          </> : null}
          {cardId ? <MenuItem icon={SquareKanban} onSelect={() => void navigate(cardPath(cardId))}>{t('Abrir o card')}</MenuItem> : null}
          {data.cwd ?? session.cwd ? <MenuItem icon={Copy} onSelect={() => void copy(String(data.cwd ?? session.cwd), t('Caminho copiado.'))}>{t('Copiar caminho da pasta')}</MenuItem> : null}
          {canStop ? <MenuItem icon={Square} danger onSelect={() => void interrupt(pc, id)}>{t('Interromper')}</MenuItem> : null}
        </Menu>
        {bare ? null : <NewButton />}
        {several ? <IconButton icon={X} label={t('Fechar conversa')} onClick={onClose} /> : null}
      </header>
      <div className={cn('shrink-0', reading && 'max-lg:hidden')}><Progress view={view} session={shown} card={card} shown={progress} helpers={helpers} team={open => <Team id={open} pc={pc} agents={agents} known={session.subagents ?? []} lead={shown} opened={opened} onPick={pick => { setHelper(pick); setPanel('agents') }} />} /></div>
      {bare ? null : <Branches pc={pc} parent={shown.parent} front={shown.front} />}
      <div className="relative flex min-h-0 flex-1">
        {/* Na tela estreita o painel cobre a conversa: o que ficou por baixo sai do teclado e do leitor de tela. */}
        <div className={cn('flex min-w-0 flex-1 flex-col', panel && '@max-3xl:invisible')}>
          <OpenAgent value={openHelper}><Talk value={talk}><Feed pc={pc} id={id} device={device} data={data} view={view} optimistic={shownOptimistic} skew={skew} stopReason={stopReason} onReading={setReading} /></Talk></OpenAgent>
          {/* Com o teclado aberto ou o celular deitado, o texto com um anexo cabe inteiro; com um pedido aberto, sobra mais conversa para ler e esta parte rola. */}
          <div className={cn('mx-auto grid max-h-[70%] w-full max-w-3xl shrink-0 scroll-pb-16 gap-2 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] short:pb-[max(0.375rem,env(safe-area-inset-bottom))] sm:px-4 [&:has([role=listbox])]:content-end [&:has([role=listbox])]:overflow-visible', data.pending.length ? 'short:max-h-1/2' : 'short:max-h-3/5')}>
            {waiting.line ? <PowerLine machine={machine} quiet={Boolean(offer)} /> : null}
            {waiting.jobs}
            {data.pending.map(item => <PendingCard key={item.id} item={item} pc={pc} offline={offline} />)}
            {shown.hold && !offline && !data.folderProblem ? <HoldNotice pc={pc} session={shown} act={write} /> : unsettled(shown, data) && !offline ? <ContinuityNotice pc={pc} session={shown} view={view} folderProblem={data.folderProblem} cwd={data.cwd} skew={skew} act={write && mode === 'message'} /> : stopped && !(asleep && view.situation === 'offline') ? <StopNotice view={view} stoppedBy={shown.stoppedBy} check={shown.check} onEnd={write && !offline ? () => finish(pc, id) : undefined} onAct={!write || offline ? undefined : text => attempt(() => send({ text, attachments: [], now: false }))} /> : null}
            {data.queue.length && write ? <QueueList pc={pc} device={device} session={id} items={data.queue} stopped={!data.running && !shown.hold} runOf={item => agent && queuedRun(agent, session, item)} onBranch={branch} /> : null}
            {speaking && beside ? <Suspense fallback={null}><SpokenPanel {...speaking} data={data} asides={asides.items} onSend={(text, now) => send({ text, attachments: [], now, voice: true })}
              onAside={asides.known ? async text => {
                const { aside } = await request<{ aside: Aside }>(device, 'session', { session: id, action: 'ask', question: text })
                queries.setQueryData<Aside[] | null>(keys.asides(pc, id), list => list?.some(item => item.id === aside.id) ? list : putAside(list ?? undefined, aside))
                return aside.id
              } : undefined} onLost={put} onClose={() => setSpeaking(null)} /></Suspense> : null}
            {write && agent && run ? <RunNotice agent={agent} run={run} notices={notices} onUndo={undo} onNew={() => newSession({ pc, ...(general ? { general: true } : { project: session.project }), agent: session.agent })} /> : null}
            {write && agent && !notices.length && !data.running && away ? <p className="px-1 text-xs text-muted">{t('Você pediu {{asked}}, mas a última resposta usou {{used}}.', { ...away })}{sends && run?.model ? ' ' + t('A próxima vai com {{model}}.', { model: nameOf(run.model) }) : ''}</p> : null}
            {!write ? <p className="rounded-xl border bg-side px-3.5 py-2.5 text-sm text-muted">{t('Você pode ler esta conversa, mas não escrever nela.')}</p> : (
              <Composer draftKey={'otg-draft/' + key} device={device} target={{ session: id }} slash={slash} onSlash={item => void attempt(() => act(item))} onCommands={() => setCommanding(true)} localCommands={localCommands}
                asideRoom={!terminal ? undefined : beside ? 'pr-24 @max-xl/conversa:pr-36' : '@max-xl/conversa:pr-14'} aside={<>{terminalButton('text-muted hover:text-ink @xl/conversa:hidden')}{beside ? <><AsideButton items={asides.items} open={asking !== null} onOpen={() => setAsking('')} />
                  <IconButton icon={AudioLines} label={speaking ? t('Encerrar a conversa por voz') : pcs.ears ? t('Conversar por voz') : t('Conversa por voz indisponível: {{reason}}', { reason: pcs.reason })} aria-pressed={Boolean(speaking)} aria-disabled={!pcs.ears || undefined} className={cn('hover:text-ink', speaking ? 'text-accent' : 'text-muted')} onClick={converse} /></> : null}</>} onReady={onReady}
                label={t('Mensagem')} placeholder={t('Mensagem para {{agent}}', { agent: agentName })} sendLabel={t('Enviar')}
                busy={canStop} onStop={() => void interrupt(pc, id)} autoFocus={!several} accepts={acceptsOf(agent, inventory)}
                away={offer} blocked={offer ? undefined : asleep ? t('A máquina não está ligada agora. O que você escrever fica guardado aqui e dá para enviar quando ela voltar.') : offline ? t('A máquina está sem conexão. O que você escrever fica guardado aqui e dá para enviar quando ela voltar.') : data.folderProblem ? t('A pasta desta conversa não existe mais.') : undefined} note={note}
                controls={agent ? narrow => {
                  const onMode = (value: Mode) => choose({ mode: value })
                  return <>
                    <RunPicker pc={pc} open={tool === 'run'} onOpen={open => setTool(open ? 'run' : null)} agent={agent} run={run!} onRun={pickRun} existing note={data.running ? t('Vale a partir da próxima mensagem.') : undefined} {...(narrow ? { mode: runMode, onMode } : {})} />
                    {narrow ? null : <ModeMenu agent={agent} value={runMode} onChange={onMode} />}
                    <UsageMeter open={tool === 'context'} onOpen={open => setTool(open ? 'context' : null)} usage={data.usage} model={run!.base.model ? nameOf(run!.base.model) : t('Modelo não informado')} device={device} session={id} narrow={narrow} write={write && !offline && mode === 'message'}
                      compacting={data.activity?.phase === 'compacting' ? 'now' : data.queue.some(item => /^\/compact(\s|$)/.test(item.text)) ? 'queued' : null} />
                  </>
                } : null}
                onSend={send} />
            )}
          </div>
        </div>
        {asking !== null ? <AsideDialog device={device} session={id} {...asides} first={asking} onUse={text => { setAsking(null); put(text) }} onClose={() => setAsking(null)} /> : null}
        {commanding ? <CommandsDialog agent={agentName} items={slash} onPick={pickCommand} onClose={() => setCommanding(false)} /> : null}
        {panel ? <Suspense fallback={<div className="absolute inset-0 bg-bg p-4 @3xl:static @3xl:w-96"><Skeletons /></div>}><SidePanel tabs={tabs} tab={panel} onTab={setPanel} onClose={closePanel} pc={pc} device={device} data={data} agents={{ pick: helper, onPick: setHelper, onAsk: divide }} terminal={{ direct, onDirect }} /></Suspense> : null}
      </div>
    </div>
  )
}

/**
 * Logo abaixo do título, em qualquer largura: quanto falta e em que tarefa a IA está, como foram os testes e o card da conversa.
 * Um número só: o do card do motor, com as tarefas ao lado em palavras; sem card do motor, o das tarefas, com a conta dita.
 */
function Progress({ view, session, card, shown, helpers, team }: { view: SessionView; session: Session; card?: CardRef; shown: ShownProgress; helpers: { total: number; busy: number }; /** O que o botão de subagentes abre; recebe o id que o botão anuncia. */ team(id: string): ReactNode }) {
  const t = useT(), [open, setOpen] = useState(false), region = useId()
  const working = view.situation === 'working', line = session.team ? teamLine(session.team) : ''
  const progress = shown.progress && (working || shown.percent !== null || shown.tasks) ? shown.progress : null
  if (!progress && !session.tests && !card && !helpers.total && !line) return null
  return (
    <>
    <section aria-label={t('Andamento')} className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 short:flex-nowrap short:py-1 lg:px-4">
      {progress ? <div data-progress-row className="grid min-w-0 basis-full gap-0.5">
        <WorkLine working={working} progress={progress} text={progressSaid(shown, true)} label={t('Progresso da conversa')} tone={view.info.tone} />
        {progressSaid(shown, true) || progress.label ? <p className="truncate text-xs text-muted">{[progressSaid(shown, true), progress.label].filter(Boolean).join(' · ')}</p> : null}
      </div> : null}
      <TestsChip tests={session.tests} />
      {line ? <button type="button" aria-expanded={open} aria-controls={open ? region : undefined} onClick={() => setOpen(!open)} className="hit inline-flex min-h-7 min-w-0 items-center gap-1.5 rounded-lg border px-2 py-0.5 text-left text-xs font-medium hover:bg-surface-2 pointer-coarse:min-h-11"><UsersRound className="size-3.5 shrink-0 text-muted" aria-hidden /><span className="min-w-0">{[line, helpers.total ? t('{{count}} subagentes', { count: helpers.total }) : ''].filter(Boolean).join(' · ')}</span><ChevronDown className={cn('size-3.5 shrink-0 text-muted transition-transform motion-reduce:transition-none', open && 'rotate-180')} aria-hidden /></button> : helpers.total ? <button type="button" aria-label={helpers.busy ? t('{{busy}} de {{total}} subagentes trabalhando', helpers) : undefined} aria-expanded={open} aria-controls={open ? region : undefined} onClick={() => setOpen(!open)} className="hit inline-flex min-h-7 min-w-0 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium hover:bg-surface-2 pointer-coarse:min-h-11 short:pointer-coarse:min-h-7"><Bot className={cn('size-3.5 shrink-0', helpers.busy ? 'text-busy' : 'text-muted')} aria-hidden />{helpers.busy ? <><span className="truncate @lg:hidden">{t('{{busy}}/{{total}} subagentes', helpers)}</span><span className="hidden truncate @lg:inline">{t('{{busy}} de {{total}} subagentes trabalhando', helpers)}</span></> : <span className="truncate">{t('{{count}} subagentes', { count: helpers.total })}</span>}<ChevronDown className={cn('size-3.5 shrink-0 text-muted transition-transform motion-reduce:transition-none', open && 'rotate-180')} aria-hidden /></button> : null}
      <CardLink card={card} compact className="ml-auto @lg:hidden" /><CardLink card={card} className="ml-auto hidden max-w-80 @lg:inline-flex" />
    </section>
    {open && (helpers.total || line) ? team(region) : null}
    </>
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

/**
 * Impedida, falhou, interrompida ou máquina sem conexão: o motivo por extenso e, quando dá para escrever, a ação que retoma.
 * A IA que encerrou o trabalho não falhou: o que a conferência achou em aberto ela termina; no que depende da pessoa, só resta concluir.
 */
function StopNotice({ view, stoppedBy, check, onAct, onEnd }: { view: SessionView; stoppedBy: Session['stoppedBy']; check: Session['check']; onEnd?(): Promise<unknown>; onAct?(message: string): Promise<unknown> }) {
  const t = useT()
  const [sending, setSending] = useState(false)
  const stop = STOPS[view.situation]
  if (!stop) return null
  const ended = view.situation === 'blocked' && check && check.state !== 'complete'
  const { action, message } = !ended ? { action: stop.action, message: stop.message && t(stop.message) } : check.state === 'pending' && !check.owner ? { action: msg('Terminar o que falta'), message: goOnText({ check }) } : {}
  return (
    <Notice label={t(view.info.label)} tone={view.info.tone} icon={<SituationIcon value={view.situation} decorative className="self-start mt-0.5" />} text={stopText(view, stoppedBy)}>
      {action && message && onAct ? <Button size="sm" variant="tonal" busy={sending} onClick={() => { setSending(true); void onAct(message).finally(() => setSending(false)) }}>{t(action)}</Button> : null}
      {isStopped(view.situation) && onEnd ? <Button size="sm" variant={action ? 'ghost' : 'tonal'} icon={PackageCheck} disabled={sending} onClick={() => void onEnd()}>{t('Concluir')}</Button> : null}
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
            : item.kind === 'review' ? <ReviewCard key={item.key} message={item.message} review={item.review} />
            : item.kind === 'tools' ? <ToolGroup key={item.key} messages={item.messages} nested={children} pc={pc} device={device} live={live} />
            : <Bubble key={item.key} message={item.message} device={device} />)}
          {!items.length && !optimistic && !data.running && !STOPS[view.situation] ? <Empty icon={MessageSquareText} title={t('Conversa vazia')}>{t('Envie a primeira mensagem para começar.')}</Empty> : null}
          {optimistic ? <div className="opacity-60"><Bubble device={device} message={{ sequence: -1, role: 'user', text: optimistic.text, attachments: optimistic.attachments }} /></div> : null}
          {data.draft ? <div className="streaming min-w-0"><Markdown text={data.draft} /></div> : null}
          {working ? <p className="flex items-center gap-2.5 px-2 text-sm text-muted"><LoaderCircle className="size-4 animate-spin text-busy" aria-hidden /><Phase className="size-4" aria-hidden /><span className="min-w-0 truncate">{activityLabel(activity)}</span>{activity.since ? <Elapsed since={activity.since} skew={skew} /> : null}</p>
            : ended && items.length ? <p data-situation={view.situation} className="flex items-center gap-2 px-2 text-xs text-muted"><SituationIcon value={view.situation} decorative className="size-3.5" />{t(view.info.label) + ' ' + when(view.at!)}</p> : null}
        </div>
      </div>
      {away ? <Button data-over-scroll size="sm" variant={fresh ? 'primary' : 'outline'} icon={ArrowDown} className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lift" aria-label={t('Ir para o fim')}
        onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{fresh ? t('Mensagens novas') : t('Fim')}</Button> : null}
    </div>
  )
}

const Bubble = memo(function Bubble({ message, device }: { message: Message; device: Device }) {
  const t = useT()
  const talk = use(Talk), command = message.role === 'user' ? slashOf(message.text) : undefined
  const attachments = message.attachments?.length ? <Attachments items={message.attachments} device={device} end={message.role === 'user'} /> : null
  if (message.resumed) return <ResumedNote message={message} />
  if (message.compacted) return <p className="flex items-center gap-2.5 px-2 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line"><FoldVertical className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0">{heard(message.text)}</span></p>
  if (message.cards) return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border bg-side px-3.5 py-1.5 text-sm"><SquareKanban className="size-4 shrink-0 text-accent" aria-hidden /><span className="text-muted">{heard(message.text)}</span>{message.cards.map(card => <CardLink key={card.id} card={card} />)}</div>
  if (message.child) return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border bg-side px-3.5 py-1.5 text-sm"><GitFork className="size-4 shrink-0 text-accent" aria-hidden /><span className="text-muted">{heard(message.text)}</span>{talk ? <Link to={chatPath(talk.pc, message.child.id)} className="hit min-w-0 truncate font-medium hover:underline">{message.child.title}</Link> : <span className="min-w-0 truncate font-medium">{message.child.title}</span>}</div>
  if (message.role === 'system') return <p className="flex items-start gap-2.5 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm"><CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /><span className="min-w-0 whitespace-pre-wrap">{heard(message.text)}</span></p>
  if (message.role === 'user') return (
    <div className="ml-auto grid min-w-0 max-w-[88%] justify-items-end gap-1.5">
      {attachments}
      {!message.text ? null : command ? <p className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-user px-3.5 py-2 [overflow-wrap:anywhere]">{isReview(message.text) ? <ScanSearch className="mr-1.5 inline size-4 align-[-0.15em] text-accent" aria-hidden /> : null}<span className="font-mono text-[0.88em] font-medium text-accent">/{command.name}</span>{command.args ? ' ' + command.args : ''}</p>
        : <p className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-user px-3.5 py-2">{message.text}</p>}
      {message.at || message.how === 'voice' || message.over !== undefined ? <p className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 text-xs text-muted">{message.over !== undefined ? <span className="inline-flex items-center gap-1" title={t('A IA foi avisada de que o pedido anterior ficou pela metade, e volta a ele depois deste.')}><Undo2 className="size-3.5" aria-hidden />{t('Depois volta ao pedido anterior')}</span> : null}{message.how === 'voice' ? <span className="inline-flex items-center gap-1" title={t('A IA sabe que é uma transcrição e corrige pelo contexto do projeto.')}><Mic className="size-3.5" aria-hidden />{t('Falado')}</span> : null}{message.at ? <time title={when(message.at)}>{clock(message.at)}</time> : null}</p> : null}
    </div>
  )
  return (
    <div className="group grid min-w-0 gap-1.5">
      <Markdown text={message.text} />{attachments}
      <div className="flex min-h-7 items-center gap-1 text-xs text-muted">{message.at ? <time title={when(message.at)}>{clock(message.at)}</time> : null}<CopyButton text={message.text} label={t('Copiar resposta')} className="lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100" />
        {talk?.cards && message.text.length > 80 ? <IconButton icon={SquareKanban} label={t('Criar cards desta resposta')} className="size-7 pointer-coarse:size-11 lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100" onClick={() => void reviewCards(talk, message.sequence)} /> : null}</div>
    </div>
  )
})
