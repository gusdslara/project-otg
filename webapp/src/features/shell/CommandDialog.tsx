import { CircleAlert } from 'lucide-react'
import { Fragment, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { MicButton } from '@/components/MicButton'
import { Field, Hint, Input, Textarea } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { createStore, useStore } from '@/lib/store'
import { pcFilter, useVoicePc } from '@/live/hooks'
import { interpret, type Proposal } from './command'

const request = createStore<{ text: string } | null>(null)
/** Abre o comando rápido, por texto ou por voz, de qualquer tela. */
export const openCommand = (text = '') => request.set({ text })

export function CommandHost() {
  const options = useStore(request)
  const navigate = useNavigate()
  if (!options) return null
  return <CommandDialog initial={options.text} go={path => void navigate(path)} onClose={() => request.set(null)} />
}

/** Dois passos: dizer o que quer; depois conferir o que a IA entendeu antes de qualquer coisa ser criada. */
function CommandDialog({ initial, go, onClose }: { initial: string; go(path: string): void; onClose(): void }) {
  const t = useT()
  const [text, setText] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [proposal, setProposal] = useState<Proposal | null>(null)
  /** Os campos da proposta como a pessoa os deixou. */
  const [values, setValues] = useState<Record<string, string>>({})
  const field = useRef<HTMLTextAreaElement>(null)
  const voice = useVoicePc(useStore(pcFilter) || undefined)
  const guard = async (action: () => Promise<void>) => { setBusy(true); setError(''); try { await action() } catch (failure) { setError(errorText(failure)) } finally { setBusy(false) } }
  const understand = () => guard(async () => { const next = await interpret(text.trim(), go); if (!next) return onClose(); setValues(Object.fromEntries((next.fields ?? []).map(field => [field.id, field.value]))); setProposal(next) })
  const problem = error ? <p role="alert" className="flex items-start gap-2 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{error}</p> : null
  return (
    <Dialog title={t('Comando rápido')} onClose={onClose}>
      {proposal ? (
        <section aria-label={t('O que foi entendido')} className="grid gap-4">
          <div><Hint>{t('Entendi isto. Confira antes de confirmar.')}</Hint><h3 className="mt-1">{proposal.title}</h3></div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            {proposal.facts.map(([label, value]) => <Fragment key={label}><dt className="text-muted">{label}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd></Fragment>)}
          </dl>
          {proposal.fields?.map(field => {
            const props = { value: values[field.id] ?? '', maxLength: field.maxLength, onChange: (event: { target: { value: string } }) => setValues(current => ({ ...current, [field.id]: event.target.value })) }
            return <Field key={field.id} label={field.label}>{field.multiline ? <Textarea rows={4} {...props} /> : <Input {...props} />}</Field>
          })}
          {proposal.note ? <Hint>{proposal.note}</Hint> : null}
          {problem}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => { setProposal(null); setError('') }}>{t('Voltar')}</Button>
            {proposal.adjust ? <Button disabled={busy} onClick={() => { onClose(); proposal.adjust!.run(values) }}>{proposal.adjust.label}</Button> : null}
            <Button variant="primary" busy={busy} onClick={() => void guard(async () => { await proposal.run(values); onClose() })}>{proposal.confirm}</Button>
          </div>
        </section>
      ) : (
        <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (text.trim() && !busy) void understand() }}>
          <div className="grid gap-1.5">
            <Field label={t('O que você quer fazer?')}><Textarea ref={field} rows={4} autoFocus value={text} onChange={event => setText(event.target.value)} /></Field>
            <Hint className="text-xs">{t('Ex.: “iniciar Codex no site com: corrigir o menu”, “criar card no Project OTG: exportar conversa”, “abrir o Project OTG”.')}</Hint>
          </div>
          {problem}
          <div className="flex flex-wrap items-center gap-2">
            <MicButton field={field} value={text} onChange={setText} device={voice.device} transcription={voice.transcription} className="flex-auto" />
            <span className="ml-auto flex shrink-0 gap-2">
              <Button variant="ghost" onClick={onClose}>{t('Cancelar')}</Button>
              <Button type="submit" variant="primary" busy={busy} disabled={!text.trim()}>{t('Interpretar')}</Button>
            </span>
          </div>
        </form>
      )}
    </Dialog>
  )
}
