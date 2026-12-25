import { SendHorizontal } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { CardLink } from '@/components/CardLink'
import { MicButton } from '@/components/MicButton'
import { SituationIcon } from '@/components/Situation'
import { Expires } from '@/components/ui/basics'
import { Button, IconButton, type ButtonProps } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { chatPath } from '@/features/shell/nav'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { errorText, request } from '@/lib/api'
import type { CardRef, Pending, Question } from '@/lib/types'
import { cn } from '@/lib/utils'
import { queryClient } from '@/features/auth/access'
import { useVoicePc } from '@/live/hooks'
import { keys } from '@/live/live'

type Answer = Record<string, unknown>
const kindVariant: Record<string, ButtonProps['variant']> = { once: 'primary', session: 'tonal', always: 'tonal', deny: 'danger' }
const isDeny = (o: { id: string; kind?: string }) => o.kind === 'deny' || /deny|decline|reject|negar/i.test(o.id)
const isAllow = (o: { id: string; label: string }) => /allow|accept|aprov|permit/i.test(o.id + o.label)

type Voice = ReturnType<typeof useVoicePc>

/**
 * Um pedido da IA (permissão, pergunta ou formulário) pronto para responder. card é o card da mesma conversa, quando há.
 * Com o PC desligado (offline) o pedido fica à vista, mas sem botões: a resposta não teria para onde ir.
 */
export function PendingCard({ item, pc, caption, card, offline, className }: { item: Pending; pc: string; caption?: { title: string; where: string }; card?: CardRef | null; offline?: boolean; className?: string }) {
  const [sending, setSending] = useState(false)
  const voice = useVoicePc(pc)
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
  const first = item.questions?.[0]?.question
  const heading = permission ? item.title || 'Permissão' : item.title && item.title !== first ? item.title : 'Pergunta'
  const incomplete = !item.options && !item.questions && !item.schema
  return (
    <article aria-label={heading} aria-busy={sending} className={cn('grid content-start gap-3 rounded-xl border border-warn/45 bg-warn-soft p-3.5', className)}>
      <header className="flex items-start gap-2.5">
        <SituationIcon value={permission ? 'permission' : 'question'} decorative className="mt-0.5" />
        <div className="min-w-0 flex-1"><h3>{heading}</h3>{caption ? <Link to={chatPath(pc, item.session)} className="hit block text-sm text-muted hover:text-ink hover:underline"><span className="block truncate">{caption.title} · {caption.where}</span></Link> : null}</div>
        <div className="grid shrink-0 justify-items-end gap-0.5">{item.expiry ? <Expires until={item.expiry} skew={liveFor(pc)?.skew} /> : null}<CardLink card={card} compact className="-mr-2 min-h-7" /></div>
      </header>
      {offline ? <p role="status" className="text-sm font-medium">O PC está desligado. Dá para responder quando ele ligar.</p> : null}
      <fieldset disabled={sending || offline} className="grid min-w-0 content-start gap-3 disabled:opacity-60">
        {incomplete ? <Link className="hit w-fit text-sm font-medium text-accent underline" to={chatPath(pc, item.session)}>Responder na conversa</Link>
          : permission ? <PermissionBody item={item} decide={decide} />
          : item.kind === 'question' ? <QuestionBody questions={item.questions ?? []} decide={decide} voice={voice} disabled={sending || offline} />
          : <SchemaBody item={item} decide={decide} />}
      </fieldset>
    </article>
  )
}

function PermissionBody({ item, decide }: { item: Pending; decide(values: object): void }) {
  const options = item.options ?? []
  // Liberar para sempre não tem volta fácil pelo celular: um toque sem querer não pode bastar.
  const choose = (option: { id: string; label: string; kind?: string }) => attempt(async () => {
    if (option.kind === 'always' && !await confirmDialog(option.label + '?', 'A IA não vai mais pedir isto' + (item.summary ? ': ' + item.summary.slice(0, 160) : '') + '. Vale também para as próximas conversas.', option.label)) return
    decide({ option: option.id })
  })
  return (
    <>
      {item.summary ? <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-bg px-3 py-2 font-mono text-[0.8rem]">{item.summary}</pre> : null}
      {item.detail && item.detail !== item.summary ? <details><summary className="hit w-fit text-sm font-medium text-muted hover:text-ink">Ver detalhes</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-bg px-3 py-2 font-mono text-[0.78rem]">{item.detail}</pre></details> : null}
      {options.length ? null : <p className="text-sm text-muted">Sem opções de aprovação por aqui. Você pode negar o pedido ou revisar no PC.</p>}
      <div className="flex flex-wrap gap-2">
        {options.map(option => <Button key={option.id} size="sm" variant={kindVariant[option.kind ?? ''] ?? (isDeny(option) ? 'danger' : isAllow(option) ? 'primary' : 'outline')} onClick={() => void choose(option)}>{option.label}</Button>)}
        {options.some(isDeny) ? null : <Button size="sm" variant="danger" onClick={() => decide({ cancelled: true })}>Negar</Button>}
      </div>
    </>
  )
}

/** Resposta escrita ou ditada, para quando nenhuma opção serve. */
function OtherAnswer({ value, onChange, placeholder, voice, disabled, submit, onSubmit }: { value: string; onChange(value: string): void; placeholder: string; voice: Voice; disabled?: boolean; submit: boolean; onSubmit(): void }) {
  const field = useRef<HTMLInputElement>(null)
  return (
    <form className="flex flex-wrap items-center gap-1.5" onSubmit={event => { event.preventDefault(); onSubmit() }}>
      <input ref={field} className="field min-w-[55%] flex-1" aria-label="Outra resposta" placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)} />
      <MicButton field={field} value={value} onChange={onChange} device={voice.device} transcription={voice.transcription} disabled={disabled} className="max-w-full" />
      {submit ? <IconButton type="submit" className="ml-auto" variant="primary" icon={SendHorizontal} label="Enviar resposta" /> : null}
    </form>
  )
}

function QuestionBody({ questions, decide, voice, disabled }: { questions: Question[]; decide(values: object): void; voice: Voice; disabled?: boolean }) {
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
      // Várias respostas: as opções marcadas e o que foi escrito vão juntos. Uma só: vale o texto, que desmarca a opção.
      result[q.question] = q.multiSelect && chosen.length ? (text ? [...chosen, text] : chosen) : text || chosen[0]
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
                  if (!q.multiSelect) setOther(current => ({ ...current, [q.question]: '' }))
                  setPicked(current => {
                    const list = current[q.question] ?? []
                    return { ...current, [q.question]: list.includes(option.label) ? list.filter(l => l !== option.label) : q.multiSelect ? [...list, option.label] : [option.label] }
                  })
                }}><strong className="font-medium">{option.label}</strong>{option.description ? <span className="text-muted">{option.description}</span> : null}</button>
            )
          })}</div> : null}
          <OtherAnswer value={other[q.question] ?? ''} placeholder={q.options?.length ? (q.multiSelect ? 'Acrescentar outra resposta…' : 'Outra resposta…') : 'Sua resposta'}
            onChange={text => {
              setOther(current => ({ ...current, [q.question]: text }))
              // Escolha única: a resposta escrita toma o lugar da opção, e a opção aparece desmarcada.
              if (!q.multiSelect && text.trim()) setPicked(current => current[q.question]?.length ? { ...current, [q.question]: [] } : current)
            }}
            voice={voice} disabled={disabled} submit={instant} onSubmit={() => { if (instant && other[q.question]?.trim()) submit() }} />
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
