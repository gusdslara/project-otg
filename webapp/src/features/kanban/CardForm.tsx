import { Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { MicButton } from '@/components/MicButton'
import { Field, Hint, Input, Select, Textarea } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { boardOnce } from '@/lib/sameProject'
import { drafts } from '@/lib/store'
import type { Card, KanbanProject } from '@/lib/types'
import { useVoicePc } from '@/live/hooks'
import { useMachines } from '@/live/machines'
import { AgentPicker, pickBody } from './AgentPicker'
import { afterChoices, priorityLabel } from './model'
import { boardPlace, ProjectFields } from './ProjectFields'
import { AfterSelect } from './Sequence'

const choice = (value: string) => value === 'null' ? null : value === 'true'
interface Draft { title: string; spec: string; acceptance: { text: string; done: boolean }[] }
const readDraft = (key: string): Draft | null => {
  try { const value = JSON.parse(drafts.get(key) || 'null') as Partial<Draft> | null; return value && typeof value.title === 'string' && typeof value.spec === 'string' && Array.isArray(value.acceptance) ? value as Draft : null } catch { return null }
}

export function CardForm({ card, projects, cards = [], project: initialProject, submitLabel, onSubmit, onCancel }: {
  card?: Card; projects: KanbanProject[]; /** Os do quadro: um card novo pode nascer depois de um deles. */ cards?: Card[]; project?: string; submitLabel: string; onSubmit(body: Record<string, unknown>): Promise<unknown>; onCancel(): void
}) {
  const t = useT()
  // O texto (escrito ou ditado) fica guardado enquanto não é salvo: fechar o diálogo com Esc ou um toque fora não o apaga.
  const draftKey = 'otg-card-form/' + (card ? card.id + '/' + card.version : 'novo')
  const [kept] = useState(() => readDraft(draftKey))
  const [restored, setRestored] = useState(Boolean(kept))
  const [title, setTitle] = useState(kept?.title ?? card?.title ?? '')
  const [spec, setSpec] = useState(kept?.spec ?? card?.spec ?? '')
  const [acceptance, setAcceptance] = useState(() => (kept?.acceptance ?? card?.acceptance ?? []).map((a, index) => ({ ...a, key: index })))
  const saved = JSON.stringify({ title: card?.title ?? '', spec: card?.spec ?? '', acceptance: (card?.acceptance ?? []).map(a => ({ text: a.text, done: a.done })) } satisfies Draft)
  const current = JSON.stringify({ title, spec, acceptance: acceptance.map(a => ({ text: a.text, done: a.done })) } satisfies Draft)
  useEffect(() => { drafts.set(draftKey, current === saved ? '' : current) }, [draftKey, current, saved])
  const discard = () => { setTitle(card?.title ?? ''); setSpec(card?.spec ?? ''); setAcceptance((card?.acceptance ?? []).map((a, index) => ({ ...a, key: index }))); setRestored(false) }
  const { machines } = useMachines()
  const [project, setProject] = useState(() => {
    if (card) return card.project.id
    // Quem vem de um projeto recebe a melhor máquina dele, não a que estava no endereço.
    const from = projects.some(item => item.id === initialProject) ? initialProject : projects[0]?.id, chosen = boardOnce(projects).find(item => item.places.some(place => place.id === from))
    return chosen ? boardPlace(chosen.places, machines).id : ''
  })
  const [priority, setPriority] = useState(card?.priority ?? 'normal')
  const [column, setColumn] = useState('ideas')
  const [after, setAfter] = useState('')
  // Um relay antigo não manda o campo, e criaria o card solto.
  const before = card || !cards.some(item => item.after !== undefined) ? [] : afterChoices(cards)
  const [coder, setCoder] = useState(card?.inherits?.coder ? undefined : card?.coder)
  const [reviewer, setReviewer] = useState(card?.inherits?.reviewer ? undefined : card?.reviewer)
  // null herda do projeto, em cada opção separadamente.
  const [review, setReview] = useState<boolean | null>(card && !card.inherits?.review ? card.automation?.review ?? null : null)
  const [publish, setPublish] = useState<boolean | null>(card && !card.inherits?.publish ? card.automation?.publish ?? null : null)
  // O projeto só pode mudar antes de a IA começar.
  const fixed = Boolean(card && (!['ideas', 'todo'].includes(card.column) || card.branch))
  // Um card de conversa segue a conversa: o relay recusa trocar projeto, agentes e automação.
  const follows = card?.origin === 'session'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const titleField = useRef<HTMLInputElement>(null)
  const specField = useRef<HTMLTextAreaElement>(null)
  const chosen = projects.find(p => p.id === project)
  const host = chosen?.host ?? card?.project.host
  const voice = useVoicePc(host)
  const submit = async () => {
    setBusy(true); setError('')
    try {
      await onSubmit({
        title: title.trim(), spec: spec.trim(), acceptance: acceptance.filter(a => a.text.trim()).map(a => ({ text: a.text.trim(), done: a.done })), priority,
        ...(follows ? {} : { ...(card ? (project !== card.project.id ? { project } : {}) : { project, column, ...(after ? { after } : {}) }), coder: pickBody(coder), reviewer: pickBody(reviewer), automation: { review, publish } }),
      })
      drafts.set(draftKey, '')
    } catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return (
    <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void submit() }}>
      {restored ? <p role="status" className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-surface-2 px-3 py-1.5 text-sm">{t('Recuperamos o que você tinha escrito e não salvou.')}<Button size="sm" variant="link" onClick={discard}>{t('Descartar rascunho')}</Button></p> : null}
      {/* O motivo de o ditado não funcionar é longo: desce para a linha de baixo em vez de apertar o campo. */}
      <div className="flex min-w-0 flex-wrap items-end gap-1.5">
        <Field label={t('Título')} className="min-w-[55%] flex-1"><Input ref={titleField} value={title} onChange={event => setTitle(event.target.value)} required autoFocus maxLength={200} /></Field>
        <div role="group" aria-label={t('Falar o nome do card')} className="flex max-w-full"><MicButton field={titleField} value={title} onChange={setTitle} device={voice.device} transcription={voice.transcription} /></div>
      </div>
      {follows ? <Hint>{t('Este card acompanha uma conversa: o agente e o andamento são os dela. Aqui você muda o nome, a descrição, os critérios e a prioridade.')}</Hint> : null}
      <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
        {follows ? null : <ProjectFields projects={projects} value={project} disabled={fixed} onChange={setProject} />}
        <Field label={t('Prioridade')}><Select value={priority} onChange={event => setPriority(event.target.value as Card['priority'])}>{Object.entries(priorityLabel).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}</Select></Field>
        {card ? null : <Field label={t('Começa em')}><Select value={column} onChange={event => setColumn(event.target.value)}><option value="ideas">{t('Ideias')}</option><option value="todo">{t('A fazer')}</option></Select></Field>}
      </div>
      {before.length ? <AfterSelect cards={before} project={project} value={after} onChange={setAfter} /> : null}
      {!card && column === 'todo' ? <Hint>{chosen?.enabled === false ? t('A automação deste projeto está desligada: o card espera em A fazer até você ligar.') : after ? t('Ele começa sozinho quando o card escolhido for concluído.') : t('Em A fazer ele começa sozinho quando chegar a vez.')}</Hint> : null}
      <div className="grid gap-1">
        <Field label={t('Descrição')}><Textarea ref={specField} rows={7} value={spec} onChange={event => setSpec(event.target.value)} /></Field>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div role="group" aria-label={t('Falar os detalhes do card')} className="flex max-w-full"><MicButton field={specField} value={spec} onChange={setSpec} device={voice.device} transcription={voice.transcription} /></div>
          <Hint className="min-w-[55%] flex-1 text-xs">{t('Explique como para um colega: contexto, o que mudar e o que não mexer.')}</Hint>
        </div>
      </div>
      <fieldset className="grid gap-2"><legend className="mb-1 text-sm font-medium text-muted">{t('Critérios de aceite')}</legend>
        {acceptance.map((item, index) => (
          <div key={item.key} className="flex items-center gap-1.5">
            <Input aria-label={t('Critério {{number}}', { number: index + 1 })} value={item.text} autoFocus={!item.text && item.key >= (card?.acceptance?.length ?? 0)} onChange={event => setAcceptance(list => list.map(a => a.key === item.key ? { ...a, text: event.target.value } : a))} />
            <IconButton icon={X} label={t('Remover critério {{number}}', { number: index + 1 })} onClick={() => setAcceptance(list => list.filter(a => a.key !== item.key))} />
          </div>
        ))}
        <Button size="sm" variant="ghost" icon={Plus} className="justify-self-start" onClick={() => setAcceptance(list => [...list, { text: '', done: false, key: Math.max(-1, ...list.map(a => a.key)) + 1 }])}>{t('Adicionar critério')}</Button>
      </fieldset>
      {follows ? null : <>
        <div className="grid gap-3 sm:grid-cols-2">
          <AgentPicker label={t('Quem programa')} role="coder" value={coder} onChange={setCoder} host={host} repo={chosen?.repo} inherits />
          <AgentPicker label={t('Quem revisa')} role="reviewer" value={reviewer} onChange={setReviewer} host={host} repo={chosen?.repo} inherits />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Review e merge')}><Select value={String(review)} onChange={event => setReview(choice(event.target.value))}><option value="null">{t('Padrão do projeto') + (chosen ? ' (' + (chosen.autoReview ? t('automático') : t('espera você')) + ')' : '')}</option><option value="true">{t('Automático, ao chegar em Pronto')}</option><option value="false">{t('Só quando eu mover para Review')}</option></Select></Field>
          <Field label={t('Publicação')}><Select value={String(publish)} onChange={event => setPublish(choice(event.target.value))}><option value="null">{t('Padrão do projeto') + (chosen ? ' (' + (chosen.autoPublish ? t('automática') : t('espera você')) + ')' : '')}</option><option value="true">{t('Automática, depois do merge')}</option><option value="false">{t('Só quando eu mandar publicar')}</option></Select></Field>
        </div>
        {chosen?.dev?.enabled && !card ? <Hint>{t('Este projeto usa o ambiente de dev: o card nasce da branch {{branch}} e faz merge nela.', { branch: chosen.dev.branch })}</Hint> : null}
      </>}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex justify-end gap-2 border-t bg-surface px-4 py-3 sm:-mx-5 sm:px-5"><Button variant="ghost" onClick={() => { drafts.set(draftKey, ''); onCancel() }}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy} disabled={!title.trim() || (!follows && !project)}>{submitLabel}</Button></div>
    </form>
  )
}
