import { Ban, CircleAlert, CircleCheck, CircleX, ExternalLink, FileCode, FileQuestion, LoaderCircle, MessageSquareReply, RefreshCw, Sparkles, SquarePlus, Undo2 } from 'lucide-react'
import { useState } from 'react'
import type { Analysis } from '../../../../shared/github'
import { Problem } from '@/components/Problem'
import { Badge, Field, Hint, Mono, Skeletons, Textarea } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Markdown } from '@/features/chat/Markdown'
import { toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { agentFullNames, cardAgents, resolveAgents } from '@/lib/agents'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { ago } from '@/lib/time'
import { cn, safeUrl } from '@/lib/utils'
import { useInventory } from '@/live/hooks'
import { useMachine } from '@/live/machines'
import { useIssue, useIssues, type IssueView } from './api'
import { useDecide } from './decide'
import { kinds, levels, verdicts } from './labels'
import { CardChip, SourceLink } from './parts'

/** lado=issue:<projeto>/<issue>: a issue inteira, a opinião da IA e a decisão. Responder e fechar só saem daqui com a pessoa confirmando. */
export default function IssueSheet({ item: ref }: SheetProps) {
  const t = useT(), [project = '', id = ''] = ref.split('/'), { data, error, refetch } = useIssue(project, id), inbox = useIssues()
  if (!data || data.contentId !== id) return <Sheet title={t('Issue')}>{error ? <Problem error={error} retry={refetch} /> : <Skeletons />}</Sheet>
  return <Issue key={id} issue={data} host={inbox.data?.projects.find(item => item.id === project)?.host} manage={inbox.data?.canManage === true} />
}

function Issue({ issue, host, manage }: { issue: IssueView; host?: string; manage: boolean }) {
  const t = useT(), { busy, run, send, base, decide, restore, next } = useDecide(issue)
  const [answering, setAnswering] = useState(false), [text, setText] = useState(''), [closing, setClosing] = useState(false)
  const url = safeUrl(issue.url), open = issue.state === 'open', undecided = !issue.decision && open, where = issue.repo + '#' + issue.number
  const write = (suggestion: string) => { setText(current => current.trim() ? current : suggestion); setAnswering(true) }
  const publish = () => run('reply', async () => { await send({ route: 'POST github/issues', body: { ...base, action: 'reply', text } }); toast(t('Resposta publicada no GitHub.')); setText(''); setAnswering(false) })
  const close = (reason: 'completed' | 'not_planned') => run('close', async () => { await send({ route: 'POST github/issues', body: { ...base, action: 'close', reason } }); setClosing(false); toast(t('Issue fechada no GitHub.'), 'info', { label: t('Reabrir'), run: () => void restore(true) }); next() })
  return (
    <Sheet title={issue.title} origin={<SourceLink source={{ ...issue, board: null }} full className="justify-self-start font-mono text-xs text-muted" />}
      footer={!manage ? undefined : undecided ? <><Button icon={Ban} busy={busy === 'ignore'} onClick={() => decide('ignore')}>{t('Ignorar')}</Button><Button variant="primary" icon={SquarePlus} busy={busy === 'card'} onClick={() => decide('card')}>{t('Virar card')}</Button></>
        : issue.decision && issue.decision !== 'card' ? <Button icon={Undo2} busy={busy === 'restore'} onClick={() => run('restore', () => restore())}>{t('Voltar para a entrada')}</Button> : undefined}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted">{issue.author ? <span>{t('De {{name}}', { name: issue.author })}</span> : null}<span>{t('mexida {{when}}', { when: ago(issue.updatedAt) })}</span>{open ? null : <Badge>{t('Fechada')}</Badge>}{issue.labels.map(label => <Badge key={label}>{label}</Badge>)}</div>
      {issue.card ? <section aria-label={t('Card no Kanban')} className="grid justify-items-start gap-2 rounded-xl border p-3"><CardChip card={issue.card} />{issue.card.changed ? <><p className="text-sm">{issue.card.fresh ? t('O texto mudou no GitHub depois que o card foi criado.') : t('O texto mudou no GitHub, mas a IA já começou este card com o de antes.')}</p>{issue.card.fresh && manage ? <Button size="sm" icon={RefreshCw} busy={busy === 'refresh'} onClick={() => run('refresh', async () => { await send({ route: 'POST github/issues', body: { ...base, action: 'refresh' } }); toast(t('Texto do card atualizado.')) })}>{t('Atualizar o texto do card')}</Button> : null}</> : null}</section>
        : issue.decision ? <p className="text-sm">{issue.decision === 'ignored' ? t('Ignorada no OTG. No GitHub ela continua como está.') : t('Fechada por aqui.')} {issue.decidedBy ? <span className="text-muted">{issue.decidedBy}{issue.decidedAt ? ', ' + ago(issue.decidedAt) : ''}</span> : null}</p> : null}
      <Opinion issue={issue} host={host} manage={manage} busy={busy === 'analyze'} ask={() => run('analyze', () => send({ route: 'POST github/issues', body: { ...base, action: 'analyze' } }))} write={write} />
      <section aria-label={t('Descrição')} className="grid gap-2"><h3>{t('Descrição')}</h3>{issue.body.trim() ? <Markdown text={issue.body} /> : <Hint>{t('Sem descrição.')}</Hint>}</section>
      {issue.comments.length ? <section aria-label={t('Comentários')} className="grid gap-3"><h3>{t('Comentários')}</h3>{issue.comments.map((comment, index) => <article key={index} className="grid gap-1 rounded-xl border p-3 text-sm"><p className="text-xs text-muted">{comment.author} · {ago(comment.at)}</p><Markdown text={comment.text.replace(/<!--[\s\S]*?-->/g, '')} /></article>)}</section> : null}
      {manage ? answering ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); if (text.trim()) publish() }}>
        <Field label={t('Resposta')} hint={t('Fica pública no GitHub, com o nome da conta conectada.')}><Textarea rows={5} autoFocus value={text} onChange={event => setText(event.target.value)} /></Field>
        <div className="flex flex-wrap justify-end gap-2"><Button variant="ghost" onClick={() => setAnswering(false)}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy === 'reply'} disabled={!text.trim()}>{t('Publicar resposta em {{where}}', { where })}</Button></div>
      </form> : <div className="flex flex-wrap gap-2"><Button size="sm" icon={MessageSquareReply} onClick={() => setAnswering(true)}>{t('Responder')}</Button>{open && issue.canClose ? <Button size="sm" variant="danger" icon={CircleX} onClick={() => setClosing(true)}>{t('Fechar issue')}</Button> : null}{url ? <LinkButton href={url} target="_blank" rel="noopener noreferrer" size="sm" variant="ghost" icon={ExternalLink}>{t('Abrir no GitHub')}</LinkButton> : null}</div> : null}
      {closing ? <Dialog title={t('Fechar {{where}} no GitHub?', { where })} description={issue.card ? t('Quem acompanha a issue é avisado. Se o card dela ainda não começou, ele segue a issue.') : t('Quem acompanha a issue é avisado.')} onClose={() => setClosing(false)} footer={<Button variant="ghost" onClick={() => setClosing(false)}>{t('Cancelar')}</Button>}>
        <div className="grid gap-2"><Button className="justify-start" icon={CircleCheck} busy={busy === 'close'} onClick={() => close('completed')}>{t('Fechar como concluída')}</Button><Button className="justify-start" icon={CircleX} disabled={busy === 'close'} onClick={() => close('not_planned')}>{t('Fechar sem fazer')}</Button></div>
      </Dialog> : null}
    </Sheet>
  )
}

/** O que a IA achou, com cada estado dito. Quem não tem agente conectado lê isso antes de pedir. */
function Opinion({ issue, host, manage, busy, ask, write }: { issue: IssueView; host?: string; manage: boolean; busy: boolean; ask(): void; write(text: string): void }) {
  const t = useT(), machine = useMachine(host ?? ''), inventory = useInventory(host), { analysis } = issue
  const online = machine.state === 'online', ready = cardAgents(resolveAgents(inventory.data), 'reviewer').some(choice => choice.enabled && choice.agent.capabilities && ['claude', 'antigravity', 'codex'].includes(choice.agent.id))
  const why = !host ? '' : !online ? t('A máquina deste projeto está sem conexão, e é nela que a IA lê o código.') : inventory.data && !ready ? t('Nenhum agente conectado nesta máquina. A análise precisa de Claude Code, Antigravity ou Codex.') : ''
  const running = analysis?.state === 'running' || analysis?.state === 'queued'
  return (
    <section aria-label={t('Opinião da IA')} className="grid gap-3 rounded-xl border bg-side p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="inline-flex items-center gap-2"><Sparkles className="size-4 text-accent" aria-hidden />{t('Opinião da IA')}</h3>{manage && !running ? <Button size="sm" variant={analysis ? 'outline' : 'tonal'} busy={busy} disabled={Boolean(why)} onClick={ask}>{analysis ? t('Analisar de novo') : t('Analisar com a IA')}</Button> : null}</div>
      {why && !running ? <div className="grid justify-items-start gap-1.5"><p className="flex gap-2 text-sm"><CircleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />{why}</p>{online ? <LinkButton href="#/ajustes/contas" size="sm">{t('Conectar um agente')}</LinkButton> : null}</div> : null}
      {running ? <p role="status" className="flex items-center gap-2 text-sm"><LoaderCircle className="size-4 animate-spin" aria-hidden />{t('{{agent}} está lendo o código. Leva alguns minutos.', { agent: agentFullNames[analysis.agent ?? ''] ?? t('A IA') })}</p>
        : analysis?.state === 'failed' ? <p className="text-sm text-danger">{heard(analysis.reason ?? '') || t('A análise falhou')}</p>
        : analysis?.result ? <Result analysis={analysis} write={manage ? write : undefined} />
        : why ? null : <Hint>{t('A IA lê a issue e o código e diz se é defeito ou se a melhoria vale a pena. Ela não muda nada.')}</Hint>}
    </section>
  )
}
function Result({ analysis, write }: { analysis: Analysis; write?(text: string): void }) {
  const t = useT(), result = analysis.result!, kind = kinds[result.kind], verdict = verdicts[result.verdict]
  return (
    <div className="grid gap-3 text-sm">
      <p className="flex flex-wrap items-center gap-2"><Badge><kind.icon aria-hidden />{t(kind.label)}</Badge><span data-tone={verdict.tone} className="rounded-full bg-tone-soft px-2 py-0.5 text-xs font-semibold text-tone-ink">{t(verdict.label)}</span></p>
      {analysis.stale ? <p className="text-warn">{t('A issue mudou depois desta análise.')}</p> : null}
      <p className="whitespace-pre-line [overflow-wrap:anywhere]">{result.summary}</p>
      {result.places.length ? <div className="grid gap-1.5"><h4 className="text-xs font-semibold text-muted">{t('Onde')}</h4><ul className="grid gap-1.5">{result.places.map((place, index) => { const Icon = place.found ? FileCode : FileQuestion; return <li key={index} className="flex gap-2"><Icon className={cn('mt-0.5 size-4 shrink-0', place.found ? 'text-accent' : 'text-warn')} aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]"><Mono className="text-ink">{place.file}{place.line ? ':' + place.line : ''}</Mono>{place.found ? null : <span className="text-warn"> {t('não encontrado no projeto')}</span>}{place.why ? <span className="block text-muted">{place.why}</span> : null}</span></li> })}</ul></div> : null}
      {result.reproduce.length ? <div className="grid gap-1.5"><h4 className="text-xs font-semibold text-muted">{t('Como reproduzir')}</h4><ol className="grid list-decimal gap-1 pl-5">{result.reproduce.map((step, index) => <li key={index} className="[overflow-wrap:anywhere]">{step}</li>)}</ol></div> : null}
      <p className="text-muted">{t('Esforço {{effort}}, risco {{risk}}', { effort: t(levels[result.effort]), risk: t(levels[result.risk]) })}</p>
      {result.reply && write ? <Button size="sm" className="justify-self-start" icon={MessageSquareReply} onClick={() => write(result.reply)}>{t('Usar a resposta sugerida')}</Button> : null}
      <p className="text-xs text-muted">{t('Só leitura')} · {agentFullNames[analysis.agent ?? ''] ?? analysis.agent}{result.commit ? <> · <Mono className="text-xs">{result.commit}</Mono></> : null} · {ago(analysis.at)}</p>
    </div>
  )
}
