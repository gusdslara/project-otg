import { Archive, Bot, CircleAlert, CircleCheck, Circle, CircleStop, Clock3, Ellipsis, ExternalLink, Eye, FlaskConical, GitBranch, GitMerge, GitPullRequest, Hand, MessageSquareText, MoveRight, Pause, Pencil, Play, Power, Rocket, RotateCcw, SendHorizontal, Settings2, User, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { Badge, Dot, Empty, Mono, Skeletons, Tabs, Textarea } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Menu, MenuItem } from '@/components/ui/menu'
import { Markdown } from '@/features/chat/Markdown'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { agentFullNames, effortLabel, modelLabel } from '@/lib/agents'
import { drafts } from '@/lib/store'
import { ago, when } from '@/lib/time'
import type { AgentPick, Card, CardEvent, KanbanProject } from '@/lib/types'
import { cn, money, safeUrl } from '@/lib/utils'
import { useCard, useKanban } from './api'
import { CardForm } from './CardForm'
import { MoveMenu, StateChip } from './CardTile'
import { canApprove, cardUrl, columnLabel, flagLabel, isWorking, priorityLabel, stageLabel, stageTone } from './model'

export function CardDialog({ id, projects, onClose }: { id: string; projects: KanbanProject[]; onClose(): void }) {
  const query = useCard(id)
  const [editing, setEditing] = useState(false)
  const actions = useKanban()
  const card = query.data?.card
  if (!card) return <Dialog wide title="Card" onClose={onClose}>{query.error ? <Empty icon={CircleAlert} title="Não foi possível abrir o card" action={<Button onClick={() => void query.refetch()}>Tentar de novo</Button>}>{query.error.message}</Empty> : <Skeletons />}</Dialog>
  if (editing) return (
    <Dialog wide title={'Editar card #' + card.number} onClose={() => setEditing(false)}>
      {['coding', 'ready', 'review'].includes(card.column) ? <p className="mb-4 rounded-lg bg-warn-soft px-3 py-2 text-sm">A IA continua com o texto antigo até você escolher Tentar de novo ou Retomar.</p> : null}
      <CardForm card={card} projects={projects.length ? projects : [card.project]} submitLabel="Salvar" onCancel={() => setEditing(false)} onSubmit={async body => { await actions.update(card, body); toast('Card salvo.'); setEditing(false) }} />
    </Dialog>
  )
  return <Dialog wide className="sm:max-w-5xl" onClose={onClose} title={<span className="flex items-baseline gap-2"><Mono>#{card.number}</Mono><span className="min-w-0">{card.title}</span></span>}><CardBody card={card} project={projects.find(p => p.id === card.project.id)} events={query.data!.events} onEdit={() => setEditing(true)} onClose={onClose} /></Dialog>
}

const pickText = (pick?: AgentPick) => pick ? [agentFullNames[pick.agent] ?? pick.agent, pick.model ? modelLabel(pick.model) : '', pick.effort ? effortLabel(pick.effort) : ''].filter(Boolean).join(' · ') : 'Padrão do projeto'
const deployState: Record<string, string> = { pending: 'Aguardando', queued: 'Na fila', running: 'Publicando', publishing: 'Publicando', done: 'No ar', live: 'No ar', success: 'No ar', published: 'No ar', failed: 'Falhou', error: 'Falhou' }
const outcome: Record<string, string> = { passed: 'passou', failed: 'falhou', running: 'em execução', pending: 'pendente', approved: 'aprovado', changes_requested: 'pediu mudanças', rejected: 'reprovado' }

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid grid-cols-[6.5rem_1fr] items-baseline gap-2 py-1.5 text-sm"><dt className="text-muted">{label}</dt><dd className="min-w-0">{children}</dd></div>
}
const Out = ({ href, icon: Icon, children }: { href: string; icon: LucideIcon; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 text-accent hover:underline"><Icon className="size-4 shrink-0" aria-hidden /><span className="min-w-0 break-all">{children}</span></a>

function CardBody({ card, project, events, onEdit, onClose }: { card: Card; project?: KanbanProject; events: CardEvent[]; onEdit(): void; onClose(): void }) {
  const actions = useKanban()
  const navigate = useNavigate()
  const [busy, setBusy] = useState('')
  const url = safeUrl(cardUrl(card))
  const prUrl = safeUrl(card.pr?.url)
  const run = (action: string, done: string, ask?: [string, string, string, boolean?]) => attempt(async () => {
    if (ask && !await confirmDialog(...ask)) return
    setBusy(action)
    try { await actions.action(card, action); toast(done); if (action === 'archive') onClose() } finally { setBusy('') }
  })
  const openChat = (session: { host: string; id: string }) => void navigate(chatPath(session.host, session.id))
  const working = isWorking(card) || card.stage === 'queued'
  const inWork = ['coding', 'ready', 'review'].includes(card.column)
  const merged = card.pr?.state === 'merged'
  const stopped = card.flag === 'needs_you' || card.flag === 'paused'
  const canStart = project?.enabled !== false && card.column === 'todo' && !card.flag && card.stage !== 'queued'
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_19rem] lg:gap-8">
      <div className="grid min-w-0 content-start gap-6">
        {card.flag ? <p role="status" className={cn('flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-sm', card.flag === 'failed' ? 'bg-danger-soft' : 'bg-warn-soft')}><CircleAlert className={cn('mt-0.5 size-4 shrink-0', card.flag === 'failed' ? 'text-danger' : 'text-warn')} aria-hidden /><span><strong className="font-semibold">{flagLabel[card.flag]}</strong>{card.flagReason ? '. ' + card.flagReason : ''}{card.hold === 'question' ? ' Responda em um comentário para a conversa da IA.' : card.hold === 'pending' ? ' Responda na conversa.' : ''}</span></p> : null}
        {project && !project.enabled && ['todo', 'coding', 'ready', 'review'].includes(card.column) ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-warn-soft px-3.5 py-2.5 text-sm"><span className="min-w-0 flex-1">A automação de {project.name} está desligada{project.pausedReason ? '. ' + project.pausedReason : ', então a IA não pega este card.'}</span><Button size="sm" icon={Power} onClick={() => void attempt(async () => { await actions.project(project.id, { enabled: true }); toast('Automação ligada em ' + project.name + '.') })}>Ligar automação</Button></div> : null}
        {card.edited && !card.flag ? <p className="text-sm text-muted">O card mudou depois que a IA começou. Antes do merge ela vai pedir a sua decisão.</p> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm lg:hidden"><Badge>{columnLabel(card.column)}</Badge><span className="inline-flex items-center gap-1.5"><Dot tone={stageTone(card)} />{stageLabel[card.stage] ?? card.stage}</span>
          {url ? <Out href={url} icon={ExternalLink}>{new URL(url).host}</Out> : null}{card.pr && prUrl ? <Out href={prUrl} icon={GitPullRequest}>#{card.pr.number}</Out> : null}</div>
        <div className="flex flex-wrap gap-2">
          {card.session ? <Button size="sm" variant="primary" icon={MessageSquareText} onClick={() => openChat(card.session!)}>Abrir conversa</Button> : null}
          {canStart ? <Button size="sm" variant="primary" icon={Play} busy={busy === 'start'} onClick={() => void run('start', 'Card liberado para a IA.')}>Programar agora</Button> : null}
          {card.flag === 'failed' || (card.flag === 'needs_you' && card.hold !== 'pending') ? <Button size="sm" variant={card.session ? 'outline' : 'primary'} icon={RotateCcw} busy={busy === 'retry'} onClick={() => void run('retry', 'Tentando de novo.')}>Tentar de novo</Button> : null}
          {canApprove(card) ? <Button size="sm" variant="primary" icon={CircleCheck} busy={busy === 'resume'} onClick={() => void run('resume', 'Aprovado. O card continua daqui.')}>Aprovar</Button>
            : stopped && card.hold !== 'pending' ? <Button size="sm" icon={Play} busy={busy === 'resume'} onClick={() => void run('resume', 'Card retomado.')}>Retomar</Button>
            : working ? <Button size="sm" icon={Pause} busy={busy === 'pause'} onClick={() => void run('pause', 'Card pausado.')}>Pausar</Button> : null}
          {(card.session || card.worktree) && inWork && !merged && card.hold !== 'taken_over' ? <Button size="sm" icon={Hand} busy={busy === 'take_over'} onClick={() => void run('take_over', 'O card é seu. A automação não mexe mais nele.', ['Assumir este card?', 'A automação para e você continua a tarefa na conversa.', 'Assumir'])}>Assumir</Button> : null}
          {card.stage === 'waiting_publish' ? <Button size="sm" variant="primary" icon={Rocket} busy={busy === 'publish'} onClick={() => void run('publish', 'Publicação iniciada.', ['Publicar agora?', card.project.name + ' vai para o ar' + (url ? ' em ' + new URL(url).host : '') + ' com o que está na branch de destino.', 'Publicar'])}>Publicar</Button> : null}
          <MoveMenu card={card} onMove={to => actions.move(card, to)} trigger={<Button size="sm" icon={MoveRight}>Mover para</Button>} />
          <Button size="sm" icon={Pencil} onClick={onEdit}>Editar</Button>
          <Menu label="Mais ações" trigger={<IconButton icon={Ellipsis} label="Mais ações" />}>
            {card.reviewSession ? <MenuItem icon={Eye} onSelect={() => openChat(card.reviewSession!)}>Abrir conversa da revisão</MenuItem> : null}
            {(inWork || card.column === 'todo') && !merged ? <MenuItem icon={CircleStop} danger onSelect={() => void run('cancel', 'Execução cancelada.', ['Cancelar a execução?', 'O agente para e o card volta para Ideias. Branch, pasta e PR são mantidos.', 'Cancelar execução', true])}>Cancelar execução</MenuItem> : null}
            <MenuItem icon={Archive} onSelect={() => void run('archive', 'Card arquivado.', ['Arquivar card?', 'Ele sai do quadro.', 'Arquivar'])}>Arquivar</MenuItem>
          </Menu>
        </div>
        <section aria-label="Descrição" className="grid gap-2"><h3>Descrição</h3>{card.spec ? <Markdown text={card.spec} /> : <p className="text-sm text-muted">Sem descrição. Quanto melhor o card explica, melhor a IA programa.</p>}</section>
        {card.acceptance?.length ? <section aria-label="Critérios de aceite" className="grid gap-2"><h3>Critérios de aceite</h3><ul className="grid gap-1">{card.acceptance.map((item, index) => (
          <li key={index}><button type="button" role="checkbox" aria-checked={item.done} className="flex min-h-8 w-full items-start gap-2.5 rounded-lg py-1 text-left text-sm hover:bg-surface-2 pointer-coarse:min-h-11 pointer-coarse:items-center"
            onClick={() => void attempt(() => actions.update(card, { acceptance: card.acceptance!.map((a, i) => i === index ? { ...a, done: !a.done } : a) }))}>{item.done ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />}<span className={cn(item.done && 'text-muted')}>{item.text}</span></button></li>))}</ul></section> : null}
        <Timeline card={card} events={events} />
      </div>
      <dl className="h-fit divide-y border-y">
        <Row label="Situação"><span className="flex flex-wrap items-center gap-2"><Badge>{columnLabel(card.column)}</Badge><span className="inline-flex items-center gap-1.5"><Dot tone={stageTone(card)} />{stageLabel[card.stage] ?? card.stage}</span></span></Row>
        {url ? <Row label="Publicado em"><Out href={url} icon={ExternalLink}>{url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</Out></Row> : null}
        {card.deployment ? <Row label="Publicação"><span className={cn(card.deployment.healthy === false && 'text-danger')}>{deployState[card.deployment.state] ?? card.deployment.state}{card.deployment.healthy === true ? ', respondendo' : card.deployment.healthy === false ? ', sem resposta' : ''}</span>{card.deployment.sha ? <Mono className="ml-2 text-xs">{card.deployment.sha.slice(0, 7)}</Mono> : null}{card.deployment.checkedAt ? <span className="block text-xs text-muted">conferido {ago(card.deployment.checkedAt)}</span> : null}</Row> : null}
        {card.pr && prUrl ? <Row label="PR"><Out href={prUrl} icon={GitPullRequest}>#{card.pr.number}</Out> <span className="text-muted">{({ open: 'aberto', merged: 'mergeado', closed: 'fechado' } as Record<string, string>)[card.pr.state] ?? card.pr.state}</span></Row> : null}
        {card.branch ? <Row label="Branch"><Mono className="break-all">{card.branch}</Mono></Row> : null}
        {card.tests ? <Row label="Testes"><StateChip label={outcome[card.tests.state] ?? card.tests.state} state={card.tests.state} />{card.tests.summary ? <span className="block text-xs text-muted">{card.tests.summary}</span> : null}</Row> : null}
        {card.review ? <Row label="Review"><StateChip label={outcome[card.review.state] ?? card.review.state} state={card.review.state} />{card.review.summary ? <span className="block text-xs text-muted">{card.review.summary}</span> : null}</Row> : null}
        <Row label="Projeto">{card.project.name}{card.project.repo ? <Mono className="block break-all text-xs">{card.project.repo}</Mono> : null}</Row>
        <Row label="Prioridade">{priorityLabel[card.priority]}</Row>
        <Row label="Programa">{pickText(card.coder)}{card.inherits?.coder ? <span className="text-muted"> (do projeto)</span> : null}</Row>
        <Row label="Revisa">{pickText(card.reviewer)}{card.inherits?.reviewer ? <span className="text-muted"> (do projeto)</span> : null}</Row>
        <Row label="Automação">{[card.automation?.review ? 'revisa sozinho' : '', card.automation?.publish ? 'publica sozinho' : ''].filter(Boolean).join(', ') || 'espera você em cada passo'}</Row>
        {card.attempt ? <Row label="Tentativa">{card.attempt}{card.maxAttempts ? ' de ' + card.maxAttempts : ''}</Row> : null}
        {card.costUsd !== undefined ? <Row label="Custo"><Mono>{money(card.costUsd)}</Mono></Row> : null}
        <Row label="Atualizado"><span title={when(card.updatedAt)}>{ago(card.updatedAt)}</span></Row>
      </dl>
    </div>
  )
}

const eventIcon: Record<CardEvent['kind'], LucideIcon> = { comment: MessageSquareText, plan: Clock3, decision: CircleCheck, blocker: CircleAlert, state: Settings2, pr: GitPullRequest, tests: FlaskConical, review: Eye, merge: GitMerge, publish: Rocket }
const authorName = { user: 'Você', coder: 'IA programadora', reviewer: 'IA revisora', system: 'OTG' }
const AuthorIcon = ({ author }: { author: CardEvent['author'] }) => author === 'user' ? <User className="size-3.5" aria-hidden /> : author === 'system' ? <GitBranch className="size-3.5" aria-hidden /> : <Bot className="size-3.5" aria-hidden />

function Timeline({ card, events }: { card: Card; events: CardEvent[] }) {
  const { comment } = useKanban()
  const key = 'otg-comment/' + card.id
  const [filter, setFilter] = useState<'important' | 'all'>('important')
  const [text, setText] = useState(() => drafts.get(key))
  const [toSession, setToSession] = useState(true)
  const [sending, setSending] = useState(false)
  const shown = events.filter(e => filter === 'all' || e.important || e.author === 'user')
  const write = (value: string) => { setText(value); drafts.set(key, value) }
  const send = () => attempt(async () => {
    if (!text.trim()) return
    setSending(true)
    try { await comment(card, text.trim(), toSession && Boolean(card.session)); write('') } finally { setSending(false) }
  })
  return (
    <section aria-label="Linha do tempo" className="grid gap-3">
      <div className="flex items-center justify-between gap-3"><h3>Linha do tempo</h3><Tabs<'important' | 'all'> label="Filtro da linha do tempo" value={filter} onChange={setFilter} items={[{ id: 'important', label: 'Importantes' }, { id: 'all', label: 'Tudo' }]} /></div>
      {shown.length ? <ol className="grid gap-4">{shown.map(event => {
        const Icon = eventIcon[event.kind] ?? MessageSquareText
        const url = safeUrl(event.url)
        return (
          <li key={event.seq} className="grid grid-cols-[1.75rem_1fr] gap-2.5">
            <span className={cn('grid size-7 place-items-center rounded-full bg-surface-2 text-muted', event.kind === 'blocker' && 'bg-warn-soft text-warn', (event.kind === 'publish' || event.kind === 'merge') && 'bg-accent-soft text-accent')}><Icon className="size-3.5" aria-hidden /></span>
            <div className="grid min-w-0 gap-1"><p className="flex min-h-7 flex-wrap items-center gap-x-2 text-xs text-muted"><span className="inline-flex items-center gap-1 font-medium text-ink"><AuthorIcon author={event.author} />{authorName[event.author]}</span><time title={when(event.at)}>{ago(event.at)}</time></p>
              <div className="text-sm"><Markdown text={event.text} /></div>{url ? <Out href={url} icon={ExternalLink}>{url.replace(/^https?:\/\//, '')}</Out> : null}</div>
          </li>
        )
      })}</ol> : <p className="text-sm text-muted">{events.length ? 'Nada importante ainda. Veja Tudo para acompanhar cada passo.' : 'Os passos da IA e os seus comentários aparecem aqui.'}</p>}
      <form className="grid gap-2" onSubmit={event => { event.preventDefault(); void send() }}>
        <Textarea rows={2} aria-label="Comentário" placeholder="Comentar ou orientar a IA" value={text} onChange={event => write(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send() } }} />
        <div className="flex flex-wrap items-center gap-3">
          {card.session ? <label className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11"><input type="checkbox" className="size-4 accent-accent" checked={toSession} onChange={event => setToSession(event.target.checked)} />Enviar também para a conversa da IA</label> : null}
          <Button type="submit" size="sm" variant="primary" icon={SendHorizontal} busy={sending} disabled={!text.trim()} className="ml-auto">Comentar</Button>
        </div>
      </form>
    </section>
  )
}
