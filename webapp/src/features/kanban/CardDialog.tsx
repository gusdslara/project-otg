import { Archive, CircleAlert, CircleCheck, Circle, CircleStop, Ellipsis, ExternalLink, Eye, GitPullRequest, GitPullRequestArrow, Hand, MessageSquareReply, MoveRight, PackageCheck, Pause, Pencil, Play, Power, Rocket, RotateCcw, Undo2, type LucideIcon } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { SessionLink } from '@/components/CardLink'
import { Badge, Empty, Mono, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Menu, MenuItem } from '@/components/ui/menu'
import { Markdown } from '@/features/chat/Markdown'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { agentFullNames, effortLabel, modelLabel } from '@/lib/agents'
import { errorText } from '@/lib/api'
import { ago, when } from '@/lib/time'
import type { AgentPick, Card, CardAction, CardEvent, KanbanProject } from '@/lib/types'
import { cn, safeUrl } from '@/lib/utils'
import { needsForce, useCard, useKanban } from './api'
import { CardForm } from './CardForm'
import { CardRequests, CardSummary } from './CardSummary'
import { MoveMenu } from './CardTile'
import { actionsFor, awaitsAnswer, columnLabel, ownUrl, priorityLabel, type ActionId } from './model'
import { Timeline } from './Timeline'

export function CardDialog({ id, projects, onClose }: { id: string; projects: KanbanProject[]; onClose(): void }) {
  const query = useCard(id)
  const [editing, setEditing] = useState(false)
  const actions = useKanban()
  const card = query.data?.card
  if (!card) return <Dialog wide title="Card" onClose={onClose}>{query.error ? <Empty icon={CircleAlert} title="Não foi possível abrir o card" action={<Button onClick={() => void query.refetch()}>Tentar de novo</Button>}>{query.error.message}</Empty> : <Skeletons />}</Dialog>
  if (editing) return (
    <Dialog wide title={'Editar card #' + card.number} onClose={() => setEditing(false)}>
      {card.origin !== 'session' && ['coding', 'ready', 'review'].includes(card.column) ? <p className="mb-4 rounded-lg bg-warn-soft px-3 py-2 text-sm">A IA continua com o texto antigo até você escolher Tentar de novo ou Retomar.</p> : null}
      <CardForm card={card} projects={projects.length ? projects : [card.project]} submitLabel="Salvar" onCancel={() => setEditing(false)} onSubmit={async body => { await actions.update(card, body); toast('Card salvo.'); setEditing(false) }} />
    </Dialog>
  )
  return <Dialog wide className="sm:max-w-5xl" onClose={onClose} title={<span className="flex items-baseline gap-2"><Mono className="shrink-0">#{card.number}</Mono><span className="min-w-0 [overflow-wrap:anywhere]">{card.title}</span></span>}><CardBody card={card} project={projects.find(p => p.id === card.project.id)} events={query.data!.events} onEdit={() => setEditing(true)} onClose={onClose} /></Dialog>
}

const pickText = (pick?: AgentPick) => pick ? [agentFullNames[pick.agent] ?? pick.agent, pick.model ? modelLabel(pick.model) : '', pick.effort ? effortLabel(pick.effort) : ''].filter(Boolean).join(' · ') : 'Padrão do projeto'
const deployState: Record<string, string> = { pending: 'Aguardando', queued: 'Na fila', running: 'Publicando', publishing: 'Publicando', done: 'No ar', live: 'No ar', success: 'No ar', published: 'No ar', failed: 'Falhou', error: 'Falhou' }
const prState: Record<string, string> = { open: 'aberto', merged: 'mergeado', closed: 'fechado' }

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid grid-cols-[6.5rem_1fr] items-baseline gap-2 py-1.5 text-sm"><dt className="text-muted">{label}</dt><dd className="min-w-0">{children}</dd></div>
}
const Out = ({ href, icon: Icon, children }: { href: string; icon: LucideIcon; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer" className="hit inline-flex max-w-full items-center gap-1.5 text-accent hover:underline"><Icon className="size-4 shrink-0" aria-hidden /><span className="min-w-0 break-all">{children}</span></a>
const bare = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

interface Act { label: string; icon: LucideIcon; done: string; ask?: [title: string, message: string, confirm: string, danger?: boolean] }
/** As ações que vão ao relay como estão; responder e mandar para Review são tratadas no próprio modal. */
function acts(card: Card): Record<Exclude<ActionId, 'answer' | 'review'>, Act> {
  const host = safeUrl(ownUrl(card) ?? card.url)
  return {
    conclude: { label: 'Concluir', icon: PackageCheck, done: 'Card concluído.' },
    reopen: { label: 'Reabrir', icon: Undo2, done: 'Card reaberto.' },
    start: { label: 'Programar agora', icon: Play, done: 'Card liberado para a IA.' },
    approve: { label: 'Aprovar', icon: CircleCheck, done: 'Aprovado. O card continua daqui.' },
    retry: { label: 'Tentar de novo', icon: RotateCcw, done: 'Tentando de novo.' },
    resume: { label: card.hold === 'limit' || card.hold === 'quota' ? 'Tentar agora' : 'Retomar', icon: Play, done: 'Card retomado.' },
    pause: { label: 'Pausar', icon: Pause, done: 'Card pausado.' },
    publish: { label: 'Publicar', icon: Rocket, done: 'Publicação iniciada.', ask: ['Publicar agora?', card.project.name + ' vai para o ar' + (host ? ' em ' + new URL(host).host : '') + ' com o que está na branch de destino.', 'Publicar'] },
    take_over: { label: 'Assumir', icon: Hand, done: 'O card é seu. A automação não mexe mais nele.', ask: ['Assumir este card?', 'A automação para e você continua a tarefa na conversa.', 'Assumir'] },
    cancel: { label: 'Cancelar execução', icon: CircleStop, done: 'Execução cancelada.', ask: ['Cancelar a execução?', 'O agente para e o card volta para Ideias. Branch, pasta e PR são mantidos.', 'Cancelar execução', true] },
    archive: { label: 'Arquivar', icon: Archive, done: 'Card arquivado.', ask: ['Arquivar card?', card.origin === 'session' ? 'Ele sai do quadro. A conversa continua existindo.' : 'Ele sai do quadro.', 'Arquivar'] },
  }
}
const sent: Partial<Record<ActionId, CardAction>> = { approve: 'resume' }

function CardBody({ card, project, events, onEdit, onClose }: { card: Card; project?: KanbanProject; events: CardEvent[]; onEdit(): void; onClose(): void }) {
  const actions = useKanban()
  const navigate = useNavigate()
  const [busy, setBusy] = useState('')
  const comment = useRef<HTMLTextAreaElement>(null)
  const url = safeUrl(ownUrl(card))
  const projectUrl = safeUrl(card.url)
  const prUrl = safeUrl(card.pr?.url)
  const follows = card.origin === 'session'
  const { main, more } = actionsFor(card, project)
  const table = acts(card)
  const asking = awaitsAnswer(card)
  const run = (id: Exclude<ActionId, 'answer' | 'review'>) => attempt(async () => {
    const { done } = table[id]
    // Concluir com um pedido da IA em aberto pede uma confirmação: o pedido ficaria sem resposta.
    const ask: Act['ask'] = id === 'conclude' && asking ? ['Concluir mesmo assim?', 'A IA ainda espera sua resposta nesta conversa. Concluir o card não responde o pedido.', 'Concluir'] : table[id].ask
    if (ask && !await confirmDialog(...ask)) return
    setBusy(id)
    const action = sent[id] ?? id as CardAction
    // O servidor recusa concluir com pedido aberto (409 com force). Quem já confirmou aqui vai com force;
    // se a tela não sabia do pedido, a recusa vira a mesma pergunta, com o motivo que o servidor deu.
    const send = async (force: boolean): Promise<boolean> => {
      try { await actions.action(card, action, force); return true }
      catch (error) {
        if (force || id !== 'conclude' || !needsForce(error)) throw error
        return await confirmDialog('Concluir mesmo assim?', errorText(error), 'Concluir') && send(true)
      }
    }
    try { if (await send(id === 'conclude' && asking)) { toast(done); if (id === 'archive') onClose() } } finally { setBusy('') }
  })
  const button = (id: ActionId, first: boolean) => {
    // Pausar e assumir tiram o card da IA: nunca são o botão em destaque.
    // Nem concluir enquanto a IA espera uma resposta: o destaque fica com o pedido.
    const variant = first && id !== 'pause' && id !== 'take_over' && !(id === 'conclude' && asking) ? 'primary' : 'outline'
    if (id === 'answer') return <Button key={id} size="sm" variant={variant} icon={MessageSquareReply} onClick={() => { comment.current?.scrollIntoView({ block: 'center' }); comment.current?.focus() }}>Responder</Button>
    if (id === 'review') return <Button key={id} size="sm" variant={variant} icon={GitPullRequestArrow} onClick={() => actions.move(card, 'review')}>Autorizar review e merge</Button>
    return <Button key={id} size="sm" variant={variant} icon={table[id].icon} busy={busy === id} onClick={() => void run(id)}>{table[id].label}</Button>
  }
  return (
    <div className="grid gap-5">
      <CardSummary card={card} project={project} />
      <CardRequests card={card} />
      {project && !project.enabled && !follows && ['todo', 'coding', 'ready', 'review'].includes(card.column) ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-warn-soft px-3.5 py-2.5 text-sm"><span className="min-w-0 flex-1">A automação de {project.name} está desligada{project.pausedReason ? '. ' + project.pausedReason : ', então a IA não pega este card.'}</span><Button size="sm" icon={Power} onClick={() => void attempt(async () => { await actions.project(project.id, { enabled: true }); toast('Automação ligada em ' + project.name + '.') })}>Ligar automação</Button></div> : null}
      <div role="group" aria-label="Ações do card" className="flex flex-wrap items-center gap-2">
        {main.map((id, index) => button(id, index === 0))}
        {card.session ? <SessionLink pc={card.session.host} session={card.session.id} className="border border-line-strong text-[0.82rem]" /> : null}
        {follows ? null : <MoveMenu card={card} onMove={to => actions.move(card, to)} trigger={<Button size="sm" icon={MoveRight}>Mover para</Button>} />}
        <Button size="sm" icon={Pencil} onClick={onEdit}>Editar</Button>
        <Menu label="Mais ações" trigger={<IconButton icon={Ellipsis} label="Mais ações" />}>
          {card.reviewSession ? <MenuItem icon={Eye} onSelect={() => void navigate(chatPath(card.reviewSession!.host, card.reviewSession!.id))}>Abrir conversa da revisão</MenuItem> : null}
          {more.map(id => id === 'cancel' || id === 'archive' ? <MenuItem key={id} icon={table[id].icon} danger={id === 'cancel'} onSelect={() => void run(id)}>{table[id].label}</MenuItem> : null)}
        </Menu>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem] lg:gap-8">
        <div className="grid min-w-0 content-start gap-6">
          <section aria-label="Descrição" className="grid gap-2"><h3>Descrição</h3>{card.spec ? <Markdown text={card.spec} /> : <p className="text-sm text-muted">{follows ? 'Sem descrição. O que foi pedido e feito está na conversa e na linha do tempo.' : 'Sem descrição. Quanto melhor o card explica, melhor a IA programa.'}</p>}</section>
          {card.acceptance?.length ? <section aria-label="Critérios de aceite" className="grid gap-2"><h3>Critérios de aceite</h3><ul className="grid gap-1">{card.acceptance.map((item, index) => (
            <li key={index}><button type="button" role="checkbox" aria-checked={item.done} className="flex min-h-8 w-full items-start gap-2.5 rounded-lg py-1 text-left text-sm hover:bg-surface-2 pointer-coarse:min-h-11 pointer-coarse:items-center"
              onClick={() => void attempt(() => actions.update(card, { acceptance: card.acceptance!.map((a, i) => i === index ? { ...a, done: !a.done } : a) }))}>{item.done ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />}<span className={cn(item.done && 'text-muted')}>{item.text}</span></button></li>))}</ul></section> : null}
          <Timeline card={card} events={events} field={comment} />
        </div>
        <dl aria-label="Detalhes" className="h-fit divide-y border-y">
          <Row label="Coluna"><Badge>{columnLabel(card.column)}</Badge></Row>
          <Row label="Projeto">{card.project.name}{card.project.repo ? <Mono className="block break-all text-xs">{card.project.repo}</Mono> : null}</Row>
          <Row label="Origem">{follows ? 'Criado de uma conversa' + (card.titleBy === 'ai' ? ', com nome dado pela IA' : '') : 'Criado no quadro'}</Row>
          <Row label="Ambiente">{card.environment === 'dev' ? 'dev' + (project?.dev?.branch ? ' (branch ' + project.dev.branch + ')' : '') : 'main'}</Row>
          {url ? <Row label="Publicado em"><Out href={url} icon={ExternalLink}>{bare(url)}</Out></Row> : projectUrl ? <Row label="Endereço do projeto"><Out href={projectUrl} icon={ExternalLink}>{bare(projectUrl)}</Out></Row> : null}
          {card.deployment ? <Row label="Publicação"><span className={cn(card.deployment.healthy === false && 'text-danger')}>{deployState[card.deployment.state] ?? card.deployment.state}{card.deployment.healthy === true ? ', respondendo' : card.deployment.healthy === false ? ', sem resposta' : ''}</span>{card.deployment.sha ? <Mono className="ml-2 text-xs">{card.deployment.sha.slice(0, 7)}</Mono> : null}{card.deployment.checkedAt ? <span className="block text-xs text-muted">conferido {ago(card.deployment.checkedAt)}</span> : null}</Row> : null}
          {card.pr && prUrl ? <Row label="PR"><Out href={prUrl} icon={GitPullRequest}>#{card.pr.number}</Out> <span className="text-muted">{prState[card.pr.state] ?? card.pr.state}</span></Row> : null}
          {card.branch ? <Row label="Branch"><Mono className="break-all">{card.branch}</Mono></Row> : null}
          <Row label="Prioridade">{priorityLabel[card.priority]}</Row>
          <Row label="Programa">{pickText(card.coder)}{card.inherits?.coder ? <span className="text-muted"> (do projeto)</span> : null}</Row>
          {follows ? null : <>
            <Row label="Revisa">{pickText(card.reviewer)}{card.inherits?.reviewer ? <span className="text-muted"> (do projeto)</span> : null}</Row>
            <Row label="Automação">{[card.automation?.review ? 'review sozinha' : 'review espera você', card.automation?.publish ? 'publica sozinha' : 'publicação espera você'].join(' · ')}</Row>
          </>}
          <Row label="Atualizado"><span title={when(card.updatedAt)}>{ago(card.updatedAt)}</span></Row>
        </dl>
      </div>
    </div>
  )
}
