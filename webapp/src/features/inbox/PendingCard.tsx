import { CircleHelp, SendHorizontal, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Expires } from '@/components/ui/basics'
import { Button, IconButton, type ButtonProps } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { chatPath } from '@/features/shell/nav'
import { toast } from '@/features/shell/feedback'
import { errorText, request } from '@/lib/api'
import type { Pending, Question } from '@/lib/types'
import { cn } from '@/lib/utils'
import { queryClient } from '@/features/auth/access'
import { keys } from '@/live/live'

type Answer = Record<string, unknown>
const kindVariant: Record<string, ButtonProps['variant']> = { once: 'primary', session: 'tonal', always: 'tonal', deny: 'danger' }
const isDeny = (o: { id: string; kind?: string }) => o.kind === 'deny' || /deny|decline|reject|negar/i.test(o.id)
const isAllow = (o: { id: string; label: string }) => /allow|accept|aprov|permit/i.test(o.id + o.label)

export function PendingCard({ item, pc, caption, className }: { item: Pending; pc: string; caption?: { title: string; where: string }; className?: string }) {
  const [sending, setSending] = useState(false)
  const permission = item.kind === 'permission'
  const decide = async (values: object) => {
    const live = liveFor(pc)
    if (!live) return
    setSending(true)
    try {
      await request(live.device, 'decision', { pending: item.id, ...values })
      await Promise.all([queryClient.invalidateQueries({ queryKey: keys.inventory(pc) }), queryClient.invalidateQueries({ queryKey: keys.session(pc, item.session) })])
    } catch (error) { toast(errorText(error), 'error') }
    finally { setSending(false) }
  }
  const Icon = permission ? ShieldCheck : CircleHelp
  const first = item.questions?.[0]?.question
  const heading = permission ? item.title || 'Permissão' : item.title && item.title !== first ? item.title : 'Pergunta'
  const incomplete = !item.options && !item.questions && !item.schema
  return (
    <article aria-label={heading} aria-busy={sending} className={cn('grid content-start gap-3 rounded-xl border border-warn/45 bg-warn-soft p-3.5', className)}>
      <header className="flex items-start gap-2.5">
        <Icon className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        <div className="min-w-0 flex-1"><h3>{heading}</h3>{caption ? <Link to={chatPath(pc, item.session)} className="block truncate text-sm text-muted hover:text-ink hover:underline">{caption.title} · {caption.where}</Link> : null}</div>
        {item.expiry ? <Expires until={item.expiry} skew={liveFor(pc)?.skew} /> : null}
      </header>
      <fieldset disabled={sending} className="grid min-w-0 content-start gap-3 disabled:opacity-60">
        {incomplete ? <Link className="text-sm font-medium text-accent underline" to={chatPath(pc, item.session)}>Responder na conversa</Link>
          : permission ? <PermissionBody item={item} decide={decide} />
          : item.kind === 'question' ? <QuestionBody questions={item.questions ?? []} decide={decide} />
          : <SchemaBody item={item} decide={decide} />}
      </fieldset>
    </article>
  )
}

function PermissionBody({ item, decide }: { item: Pending; decide(values: object): void }) {
  const options = item.options ?? []
  return (
    <>
      {item.summary ? <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-bg px-3 py-2 font-mono text-[0.8rem]">{item.summary}</pre> : null}
      {item.detail && item.detail !== item.summary ? <details><summary className="w-fit text-sm font-medium text-muted hover:text-ink">Ver detalhes</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-bg px-3 py-2 font-mono text-[0.78rem]">{item.detail}</pre></details> : null}
      {options.length ? null : <p className="text-sm text-muted">Sem opções de aprovação por aqui. Você pode negar o pedido ou revisar no PC.</p>}
      <div className="flex flex-wrap gap-2">
        {options.map(option => <Button key={option.id} size="sm" variant={kindVariant[option.kind ?? ''] ?? (isDeny(option) ? 'danger' : isAllow(option) ? 'primary' : 'outline')} onClick={() => decide({ option: option.id })}>{option.label}</Button>)}
        {options.some(isDeny) ? null : <Button size="sm" variant="danger" onClick={() => decide({ cancelled: true })}>Negar</Button>}
      </div>
    </>
  )
}

function QuestionBody({ questions, decide }: { questions: Question[]; decide(values: object): void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  // Uma pergunta de escolha única responde no primeiro toque.
  const instant = questions.length === 1 && !questions[0]!.multiSelect
  const answers = () => {
    const result: Answer = {}
    for (const q of questions) {
      const text = other[q.question]?.trim()
      const chosen = picked[q.question] ?? []
      if (!text && !chosen.length) { toast('Responda a todas as perguntas.', 'error'); return }
      result[q.question] = text || (q.multiSelect ? chosen : chosen[0])
    }
    return result
  }
  const submit = () => { const value = answers(); if (value) decide({ answers: value }) }
  return (
    <>
      {questions.map(q => (
        <div key={q.question} className="grid gap-2">
          <p className="font-medium">{q.header ? <span className="mr-2 text-sm font-normal text-muted">{q.header}</span> : null}{q.question}</p>
          {q.options?.length ? <div className="grid gap-1.5" role="group" aria-label={q.question}>{q.options.map(option => {
            const on = picked[q.question]?.includes(option.label) ?? false
            return (
              <button key={option.label} type="button" aria-pressed={instant ? undefined : on}
                className={cn('grid min-h-11 content-center rounded-lg border bg-surface px-3 py-2 text-left text-sm transition-colors hover:border-accent', on ? 'border-accent bg-accent-soft' : 'border-line-strong')}
                onClick={() => {
                  if (instant) return decide({ answers: { [q.question]: option.label } })
                  setOther(current => ({ ...current, [q.question]: '' }))
                  setPicked(current => {
                    const list = current[q.question] ?? []
                    return { ...current, [q.question]: list.includes(option.label) ? list.filter(l => l !== option.label) : q.multiSelect ? [...list, option.label] : [option.label] }
                  })
                }}><strong className="font-medium">{option.label}</strong>{option.description ? <span className="text-muted">{option.description}</span> : null}</button>
            )
          })}</div> : null}
          <form className="flex gap-1.5" onSubmit={event => { event.preventDefault(); if (instant) { if (other[q.question]?.trim()) submit() } }}>
            <input className="field" aria-label="Outra resposta" placeholder={q.options?.length ? 'Outra resposta…' : 'Sua resposta'} value={other[q.question] ?? ''} onChange={event => setOther(current => ({ ...current, [q.question]: event.target.value }))} />
            {instant ? <IconButton type="submit" variant="primary" icon={SendHorizontal} label="Enviar resposta" /> : null}
          </form>
        </div>
      ))}
      <div className="flex gap-2">{instant ? null : <Button size="sm" variant="primary" onClick={submit}>Enviar resposta</Button>}<Button size="sm" variant="ghost" onClick={() => decide({ cancelled: true })}>Dispensar</Button></div>
    </>
  )
}

function SchemaBody({ item, decide }: { item: Pending; decide(values: object): void }) {
  const fields = Object.entries(item.schema?.properties ?? {})
  return (
    <form className="grid gap-3" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const answers: Answer = {}
      for (const [key, field] of fields) {
        const value = String(data.get(key) ?? '')
        if (value === '') continue
        answers[key] = field.type === 'boolean' ? value === 'true' : field.type === 'integer' || field.type === 'number' ? Number(value) : value
      }
      decide({ answers })
    }}>
      {fields.map(([key, field]) => {
        const choices = field.enum ?? (field.type === 'boolean' ? [true, false] : [])
        const required = item.schema?.required?.includes(key)
        const numeric = field.type === 'integer' || field.type === 'number'
        return (
          <label key={key} className="grid gap-1 text-sm">{field.title || key}
            {choices.length ? <select className="field" name={key} required={required} defaultValue=""><option value="" />{choices.map(c => <option key={String(c)} value={String(c)}>{field.type === 'boolean' ? (c ? 'Sim' : 'Não') : String(c)}</option>)}</select>
              : <input className="field" name={key} required={required} type={numeric ? 'number' : 'text'} step={field.type === 'number' ? 'any' : undefined} />}
          </label>
        )
      })}
      <div className="flex gap-2"><Button type="submit" size="sm" variant="primary">Enviar resposta</Button><Button size="sm" variant="ghost" onClick={() => decide({ cancelled: true })}>Dispensar</Button></div>
    </form>
  )
}
