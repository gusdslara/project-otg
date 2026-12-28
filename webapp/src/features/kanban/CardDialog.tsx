import { Archive, CircleAlert, CircleCheck, Circle, CircleStop, Ellipsis, ExternalLink, Eye, GitPullRequest, GitPullRequestArrow, Hand, MessageSquareReply, MoveRight, PackageCheck, Pause, Pencil, Play, Power, Rocket, RotateCcw, SquareTerminal, Undo2, type LucideIcon } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { SessionLink } from '@/components/CardLink'
import { Origin } from '@/components/Origin'
import { Badge, Empty, Mono, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Menu, MenuItem } from '@/components/ui/menu'
import { Markdown } from '@/features/chat/Markdown'
import { CardAddress } from '@/features/dev/DevAddress'
import { mayCommand } from '@/features/commands/commands'
import { CommandsBody } from '@/features/commands/CommandsSheet'
import { attempt, confirmDialog, infoDialog, toast } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { agentFullNames, effortLabel, modelLabel } from '@/lib/agents'
import { errorText } from '@/lib/api'
import { heard } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import { ago, when } from '@/lib/time'
import type { AgentPick, Card, CardAction, CardEvent, KanbanProject } from '@/lib/types'
import { cn, safeUrl } from '@/lib/utils'
import { useMachine } from '@/live/machines'
import { needsForce, useCard, useKanban } from './api'
import { cardMachine } from './away'
import { CardForm } from './CardForm'
import { CardRequests, CardSummary } from './CardSummary'
import { MoveMenu } from './CardTile'
import { actionsFor, awaitsAnswer, columnLabel, ownUrl, priorityLabel, type ActionId } from './model'
import { Timeline } from './Timeline'

export function CardDialog({ id, projects, onClose }: { id: string; projects: KanbanProject[]; onClose(): void }) {
  const t = useT()
  const query = useCard(id)
  const [editing, setEditing] = useState(false)
  const actions = useKanban()
  const card = query.data?.card
  if (!card) return <Dialog wide title={t('Card')} onClose={onClose}>{query.error ? <Empty icon={CircleAlert} title={t('Não foi possível abrir o card')} action={<Button onClick={() => void query.refetch()}>{t('Tentar de novo')}</Button>}>{errorText(query.error)}</Empty> : <Skeletons />}</Dialog>
  if (editing) return (
    <Dialog wide title={t('Editar card #{{number}}', { number: card.number })} onClose={() => setEditing(false)}>
      {card.origin !== 'session' && ['coding', 'ready', 'review'].includes(card.column) ? <p className="mb-4 rounded-lg bg-warn-soft px-3 py-2 text-sm">{t('A IA continua com o texto antigo até você escolher Tentar de novo ou Retomar.')}</p> : null}
      <CardForm card={card} projects={projects.length ? projects : [card.project]} submitLabel={t('Salvar')} onCancel={() => setEditing(false)} onSubmit={async body => { await actions.update(card, body); toast(tr('Card salvo.')); setEditing(false) }} />
    </Dialog>
  )
  return <Dialog wide className="sm:max-w-5xl" onClose={onClose} title={<span className="flex items-baseline gap-2"><Mono className="shrink-0">#{card.number}</Mono><span className="min-w-0 [overflow-wrap:anywhere]">{card.title}</span></span>}><CardBody card={card} project={projects.find(p => p.id === card.project.id)} events={query.data!.events} onEdit={() => setEditing(true)} onClose={onClose} /></Dialog>
}

const pickText = (pick?: AgentPick) => pick ? [agentFullNames[pick.agent] ?? pick.agent, pick.model ? modelLabel(pick.model) : '', pick.effort ? effortLabel(pick.effort) : ''].filter(Boolean).join(' · ') : tr('Padrão do projeto')
const deployState: Record<string, string> = { pending: msg('Aguardando'), queued: msg('Na fila'), running: msg('Publicando'), publishing: msg('Publicando'), done: msg('No ar'), live: msg('No ar'), success: msg('No ar'), published: msg('No ar'), failed: msg('Falhou'), error: msg('Falhou') }
const prState: Record<string, string> = { open: msg('aberto'), merged: msg('mergeado'), closed: msg('fechado') }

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
    conclude: { label: tr('Concluir'), icon: PackageCheck, done: tr('Card concluído.') },
    reopen: { label: tr('Reabrir'), icon: Undo2, done: tr('Card reaberto.') },
    start: { label: tr('Programar agora'), icon: Play, done: tr('Card liberado para a IA.') },
    approve: { label: tr('Aprovar'), icon: CircleCheck, done: tr('Aprovado. O card continua daqui.') },
    retry: { label: tr('Tentar de novo'), icon: RotateCcw, done: tr('Tentando de novo.') },
    resume: { label: card.hold === 'limit' || card.hold === 'quota' ? tr('Tentar agora') : tr('Retomar'), icon: Play, done: tr('Card retomado.') },
    pause: { label: tr('Pausar'), icon: Pause, done: tr('Card pausado.') },
    publish: { label: tr('Publicar'), icon: Rocket, done: tr('Publicação iniciada.'), ask: [tr('Publicar agora?'), host ? tr('{{project}} vai para o ar em {{address}} com o que está na branch de destino.', { project: card.project.name, address: new URL(host).host }) : tr('{{project}} vai para o ar com o que está na branch de destino.', { project: card.project.name }), tr('Publicar')] },
    take_over: { label: tr('Assumir'), icon: Hand, done: tr('O card é seu. A automação não mexe mais nele.'), ask: [tr('Assumir este card?'), tr('A automação para e você continua a tarefa na conversa.'), tr('Assumir')] },
    cancel: { label: tr('Cancelar execução'), icon: CircleStop, done: tr('Execução cancelada.'), ask: [tr('Cancelar a execução?'), tr('O agente para e o card volta para Ideias. Branch, pasta e PR são mantidos.'), tr('Cancelar execução'), true] },
    archive: { label: tr('Arquivar'), icon: Archive, done: tr('Card arquivado.'), ask: [tr('Arquivar card?'), card.origin === 'session' ? tr('Ele sai do quadro. A conversa continua existindo.') : tr('Ele sai do quadro.'), tr('Arquivar')] },
  }
}
const sent: Partial<Record<ActionId, CardAction>> = { approve: 'resume' }

function CardBody({ card, project, events, onEdit, onClose }: { card: Card; project?: KanbanProject; events: CardEvent[]; onEdit(): void; onClose(): void }) {
  const t = useT()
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
  const machine = cardMachine(card)
  const place = useMachine(card.session?.host ?? '')
  const run = (id: Exclude<ActionId, 'answer' | 'review'>) => attempt(async () => {
    const { done } = table[id]
    // Concluir com um pedido da IA em aberto pede uma confirmação: o pedido ficaria sem resposta.
    const ask: Act['ask'] = id === 'conclude' && asking ? [tr('Concluir mesmo assim?'), tr('A IA ainda espera sua resposta nesta conversa. Concluir o card não responde o pedido.'), tr('Concluir')] : table[id].ask
    if (ask && !await confirmDialog(...ask)) return
    setBusy(id)
    const action = sent[id] ?? id as CardAction
    // O servidor recusa concluir com pedido aberto e pausar no meio da publicação, que ficaria pela metade (409 com force). Quem já confirmou aqui vai com force;
    // se a tela não sabia do pedido, a recusa vira a mesma pergunta, com o motivo que o servidor deu.
    const send = async (force: boolean): Promise<boolean> => {
      try { await actions.action(card, action, force); return true }
      catch (error) {
        const question = id === 'conclude' ? [tr('Concluir mesmo assim?'), tr('Concluir')] as const : id === 'pause' ? [tr('Parar a publicação no meio?'), tr('Parar no meio')] as const : undefined
        if (force || !question || !needsForce(error)) throw error
        return await confirmDialog(question[0], errorText(error), question[1]) && send(true)
      }
    }
    try { if (await send(id === 'conclude' && asking)) { toast(done); if (id === 'archive') onClose() } } finally { setBusy('') }
  })
  const button = (id: ActionId, first: boolean) => {
    // Pausar e assumir tiram o card da IA: nunca são o botão em destaque.
    // Nem concluir enquanto a IA espera uma resposta: o destaque fica com o pedido.
    const variant = first && id !== 'pause' && id !== 'take_over' && !(id === 'conclude' && asking) ? 'primary' : 'outline'
    if (id === 'answer') return <Button key={id} size="sm" variant={variant} icon={MessageSquareReply} onClick={() => { comment.current?.scrollIntoView({ block: 'center' }); comment.current?.focus() }}>{t('Responder')}</Button>
    if (id === 'review') return <Button key={id} size="sm" variant={variant} icon={GitPullRequestArrow} onClick={() => actions.move(card, 'review')}>{t('Autorizar review e merge')}</Button>
    return <Button key={id} size="sm" variant={variant} icon={table[id].icon} busy={busy === id} onClick={() => void run(id)}>{table[id].label}</Button>
  }
  return (
    <div className="grid gap-5">
      <CardSummary card={card} project={project} />
      <CardRequests card={card} />
      <CardAddress card={card} pc={machine} />
      {project && !project.enabled && !follows && ['todo', 'coding', 'ready', 'review'].includes(card.column) ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-warn-soft px-3.5 py-2.5 text-sm"><span className="min-w-0 flex-1">{project.pausedReason ? t('A automação de {{project}} está desligada. {{reason}}', { project: project.name, reason: heard(project.pausedReason) }) : t('A automação de {{project}} está desligada, então a IA não pega este card.', { project: project.name })}</span><Button size="sm" icon={Power} onClick={() => void attempt(async () => { await actions.project(project.id, { enabled: true }); toast(tr('Automação ligada em {{project}}.', { project: project.name })) })}>{t('Ligar automação')}</Button></div> : null}
      <div role="group" aria-label={t('Ações do card')} className="flex flex-wrap items-center gap-2">
        {main.map((id, index) => button(id, index === 0))}
        {card.session ? <SessionLink pc={card.session.host} session={card.session.id} className="border border-line-strong text-[0.82rem]" /> : null}
        {follows ? null : <MoveMenu card={card} onMove={to => actions.move(card, to)} trigger={<Button size="sm" icon={MoveRight}>{t('Mover para')}</Button>} />}
        <Button size="sm" icon={Pencil} onClick={onEdit}>{t('Editar')}</Button>
        <Menu label={t('Mais ações')} trigger={<IconButton icon={Ellipsis} label={t('Mais ações')} />}>
          {card.session && mayCommand(place) ? <MenuItem icon={SquareTerminal} onSelect={() => void infoDialog(tr('Continuar no terminal'), <CommandsBody pc={place.id} item={'s/' + card.session!.id} />)}>{t('Continuar no terminal')}</MenuItem> : null}
          {card.reviewSession ? <MenuItem icon={Eye} onSelect={() => void navigate(chatPath(card.reviewSession!.host, card.reviewSession!.id))}>{t('Abrir conversa da revisão')}</MenuItem> : null}
          {more.map(id => id === 'cancel' || id === 'archive' ? <MenuItem key={id} icon={table[id].icon} danger={id === 'cancel'} onSelect={() => void run(id)}>{table[id].label}</MenuItem> : null)}
        </Menu>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem] lg:gap-8">
        <div className="grid min-w-0 content-start gap-6">
          <section aria-label={t('Descrição')} className="grid gap-2"><h3>{t('Descrição')}</h3>{card.spec ? <Markdown text={card.spec} /> : <p className="text-sm text-muted">{follows ? t('Sem descrição. O que foi pedido e feito está na conversa e na linha do tempo.') : t('Sem descrição. Quanto melhor o card explica, melhor a IA programa.')}</p>}</section>
          {card.acceptance?.length ? <section aria-label={t('Critérios de aceite')} className="grid gap-2"><h3>{t('Critérios de aceite')}</h3><ul className="grid gap-1">{card.acceptance.map((item, index) => (
            <li key={index}><button type="button" role="checkbox" aria-checked={item.done} className="flex min-h-8 w-full items-start gap-2.5 rounded-lg py-1 text-left text-sm hover:bg-surface-2 pointer-coarse:min-h-11 pointer-coarse:items-center"
              onClick={() => void attempt(() => actions.update(card, { acceptance: card.acceptance!.map((a, i) => i === index ? { ...a, done: !a.done } : a) }))}>{item.done ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />}<span className={cn(item.done && 'text-muted')}>{item.text}</span></button></li>))}</ul></section> : null}
          <Timeline card={card} events={events} field={comment} />
        </div>
        <dl aria-label={t('Detalhes')} className="h-fit divide-y border-y">
          <Row label={t('Coluna')}><Badge>{columnLabel(card.column)}</Badge></Row>
          {machine ? <Row label={t('Máquina')}><Origin pc={machine} /></Row> : null}
          <Row label={t('Projeto')}>{card.project.name}{card.project.repo ? <Mono className="block break-all text-xs">{card.project.repo}</Mono> : null}</Row>
          <Row label={t('Origem')}>{!follows ? t('Criado no quadro') : card.titleBy === 'ai' ? t('Criado de uma conversa, com nome dado pela IA') : t('Criado de uma conversa')}</Row>
          <Row label={t('Ambiente')}>{card.environment === 'dev' ? 'dev' + (project?.dev?.branch ? ' (branch ' + project.dev.branch + ')' : '') : 'main'}</Row>
          {url ? <Row label={t('Publicado em')}><Out href={url} icon={ExternalLink}>{bare(url)}</Out></Row> : projectUrl ? <Row label={t('Endereço do projeto')}><Out href={projectUrl} icon={ExternalLink}>{bare(projectUrl)}</Out></Row> : null}
          {card.deployment ? <Row label={t('Publicação')}><span className={cn(card.deployment.healthy === false && 'text-danger')}>{t(deployState[card.deployment.state] ?? card.deployment.state)}{card.deployment.healthy === true ? ', ' + t('respondendo') : card.deployment.healthy === false ? ', ' + t('sem resposta') : ''}</span>{card.deployment.sha ? <Mono className="ml-2 text-xs">{card.deployment.sha.slice(0, 7)}</Mono> : null}{card.deployment.checkedAt ? <span className="block text-xs text-muted">{t('conferido {{when}}', { when: ago(card.deployment.checkedAt) })}</span> : null}</Row> : null}
          {card.pr && prUrl ? <Row label="PR"><Out href={prUrl} icon={GitPullRequest}>#{card.pr.number}</Out> <span className="text-muted">{t(prState[card.pr.state] ?? card.pr.state)}</span></Row> : null}
          {card.branch ? <Row label={t('Branch')}><Mono className="break-all">{card.branch}</Mono></Row> : null}
          <Row label={t('Prioridade')}>{t(priorityLabel[card.priority])}</Row>
          <Row label={t('Programa')}>{pickText(card.coder)}{card.inherits?.coder ? <span className="text-muted"> ({t('do projeto')})</span> : null}</Row>
          {follows ? null : <>
            <Row label={t('Revisa')}>{pickText(card.reviewer)}{card.inherits?.reviewer ? <span className="text-muted"> ({t('do projeto')})</span> : null}</Row>
            <Row label={t('Automação')}>{[card.automation?.review ? t('review sozinha') : t('review espera você'), card.automation?.publish ? t('publica sozinha') : t('publicação espera você')].join(' · ')}</Row>
          </>}
          <Row label={t('Atualizado')}><span title={when(card.updatedAt)}>{ago(card.updatedAt)}</span></Row>
        </dl>
      </div>
    </div>
  )
}
