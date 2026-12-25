import { Activity, Bot, CircleDot, ExternalLink, Eye, FlaskConical, GitMerge, GitPullRequest, ImageIcon, ImagePlus, ListChecks, MessageSquareText, Milestone, OctagonAlert, Rocket, SendHorizontal, User, Workflow, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { MicButton } from '@/components/MicButton'
import { Gallery } from '@/components/Thumb'
import { Tabs, Textarea } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { kanbanDevice } from '@/features/auth/access'
import { Markdown } from '@/features/chat/Markdown'
import { errorText } from '@/lib/api'
import { evidenceImage } from '@/lib/images'
import type { ToneName } from '@/lib/situations'
import { drafts } from '@/lib/store'
import { ago, when } from '@/lib/time'
import type { Card, CardEvent } from '@/lib/types'
import { cn, plural, safeUrl, uuid } from '@/lib/utils'
import { useVoicePc } from '@/live/hooks'
import { useKanban } from './api'
import { deliveryText, mergeEvidence, messageBlocked } from './model'
import { isPicture, MAX_PICTURES } from './pictures'

const kinds: Record<string, { label: string; icon: LucideIcon; tone?: ToneName }> = {
  comment: { label: 'Comentário', icon: MessageSquareText }, plan: { label: 'Plano', icon: ListChecks }, decision: { label: 'Decisão', icon: Milestone },
  blocker: { label: 'Bloqueio', icon: OctagonAlert, tone: 'blocked' }, state: { label: 'Atividade', icon: Activity }, pr: { label: 'PR', icon: GitPullRequest },
  tests: { label: 'Testes', icon: FlaskConical }, review: { label: 'Review', icon: Eye }, merge: { label: 'Merge', icon: GitMerge, tone: 'ok' },
  publish: { label: 'Publicação', icon: Rocket, tone: 'ok' }, evidence: { label: 'Print', icon: ImageIcon },
}
// Um tipo que este console ainda não conhece aparece assim, em vez de sumir ou quebrar a lista.
const unknown = { label: 'Registro', icon: CircleDot, tone: undefined }
const authors = { user: { name: 'Você', icon: User }, coder: { name: 'IA programadora', icon: Bot }, reviewer: { name: 'IA revisora', icon: Bot }, system: { name: 'OTG', icon: Workflow } }

/** O que o motor rodou: o resultado em cima e a saída do terminal como ela é, recolhida. Como Markdown as linhas se juntavam num parágrafo só. */
function TestRun({ text }: { text: string }) {
  const cut = text.indexOf('\n\n')
  const output = cut < 0 ? '' : text.slice(cut).replace(/^\n+|\s+$/g, '')
  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <p className="whitespace-pre-line [overflow-wrap:anywhere]">{cut < 0 ? text : text.slice(0, cut)}</p>
      {output ? <details className="min-w-0"><summary className="flex min-h-9 w-fit cursor-pointer items-center rounded-md text-accent hover:underline pointer-coarse:min-h-11">Ver a saída dos testes</summary>
        <pre tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2 font-mono text-[0.78rem] leading-relaxed">{output}</pre></details> : null}
    </div>
  )
}

interface Picture { key: string; file: File; url: string; sent?: string }
interface Note { ok: boolean; text: string }

/** Tudo o que a IA e o dono registraram no card, e o campo para comentar, ditar e anexar prints. */
export function Timeline({ card, events, field }: { card: Card; events: CardEvent[]; field: RefObject<HTMLTextAreaElement | null> }) {
  const { comment, evidence } = useKanban()
  const key = 'otg-comment/' + card.id
  const [filter, setFilter] = useState<'important' | 'all'>('important')
  const [text, setText] = useState(() => drafts.get(key))
  const [wanted, setWanted] = useState(true)
  const [pictures, setPictures] = useState<Picture[]>([])
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<Note | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const held = useRef(pictures)
  const voice = useVoicePc(card.session?.host ?? card.project.host)
  const device = kanbanDevice()
  const blocked = messageBlocked(card)
  const toAgent = wanted && !blocked
  const merged = mergeEvidence(events)
  const shown = merged.filter(e => filter === 'all' || e.important || e.author === 'user' || e.kind === 'tests' || e.kind === 'review' || e.images?.length)
  const write = (value: string) => { setText(value); drafts.set(key, value) }
  useEffect(() => { held.current = pictures }, [pictures])
  useEffect(() => () => held.current.forEach(picture => URL.revokeObjectURL(picture.url)), [])
  const add = (files: File[]) => {
    const images = files.filter(isPicture)
    if (images.length < files.length) setNote({ ok: false, text: 'Só imagens PNG, JPEG, WebP ou GIF podem ser anexadas.' })
    else if (pictures.length + images.length > MAX_PICTURES) setNote({ ok: false, text: 'Cada comentário leva até ' + MAX_PICTURES + ' imagens.' })
    setPictures(list => [...list, ...images.map(file => ({ key: uuid(), file, url: URL.createObjectURL(file) }))].slice(0, MAX_PICTURES))
  }
  const remove = (picture: Picture) => { URL.revokeObjectURL(picture.url); setPictures(list => list.filter(item => item.key !== picture.key)) }
  const send = async () => {
    const body = text.trim()
    if (!body && !pictures.length) return
    const sent = pictures
    setSending(true); setNote(null)
    // O campo esvazia na hora do envio: o que a pessoa escrever enquanto espera é do próximo comentário.
    write('')
    try {
      const ids: string[] = []
      for (const picture of sent) {
        // Numa nova tentativa, o que já subiu não sobe de novo.
        const id = picture.sent ?? (await evidence(card, picture.file)).id
        if (!picture.sent) setPictures(list => list.map(item => item.key === picture.key ? { ...item, sent: id } : item))
        ids.push(id)
      }
      if (body) setNote({ ok: true, text: deliveryText(await comment(card, body, toAgent, ids), card) })
      else setNote({ ok: true, text: plural(ids.length, 'print guardado', 'prints guardados') + ' no card.' + (blocked ? '' : ' Para a IA ver, escreva uma mensagem junto.') })
      sent.forEach(picture => URL.revokeObjectURL(picture.url))
      setPictures(list => list.filter(item => !sent.some(picture => picture.key === item.key)))
    } catch (error) {
      // Falhou: o texto volta, antes do que foi escrito nesse meio tempo.
      const typed = field.current?.value ?? ''
      write(body && typed.trim() ? body + '\n' + typed : body || typed)
      setNote({ ok: false, text: errorText(error) })
    } finally { setSending(false) }
  }
  return (
    <section aria-label="Linha do tempo" className="grid gap-3">
      <div className="flex items-center justify-between gap-3"><h3>Linha do tempo</h3><Tabs<'important' | 'all'> label="Filtro da linha do tempo" value={filter} onChange={setFilter} items={[{ id: 'important', label: 'Importantes' }, { id: 'all', label: 'Tudo' }]} /></div>
      {shown.length ? <ol className="grid gap-4">{shown.map(event => {
        const kind = kinds[event.kind] ?? unknown
        const author = card.origin === 'session' && event.author === 'coder' ? { name: 'IA', icon: Bot } : authors[event.author] ?? authors.system
        const url = safeUrl(event.url)
        return (
          <li key={event.seq} data-kind={event.kind} className="grid grid-cols-[1.75rem_1fr] gap-2.5">
            <span data-tone={kind.tone} className={cn('grid size-7 place-items-center rounded-full', kind.tone ? 'bg-tone-soft text-tone-ink' : 'bg-surface-2 text-muted')}><kind.icon className="size-3.5" aria-hidden /></span>
            <div className="grid min-w-0 gap-1.5">
              <p className="flex min-h-7 flex-wrap items-center gap-x-2 text-xs text-muted">
                <span className="inline-flex items-center gap-1 font-medium text-ink"><author.icon className="size-3.5" aria-hidden />{author.name}</span>
                <span>{kind.label}</span><time dateTime={new Date(event.at).toISOString()} title={ago(event.at)}>{when(event.at)}</time>
              </p>
              {!event.text ? null : event.kind === 'tests' && event.author === 'system' ? <TestRun text={event.text} /> : <div className="text-sm"><Markdown text={event.text} /></div>}
              {event.images?.length && device ? <Gallery label={'Prints de ' + author.name + ', ' + when(event.at)} images={event.images.map(image => evidenceImage(device, image))} /> : null}
              {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="hit inline-flex max-w-full items-center gap-1.5 text-sm text-accent hover:underline"><ExternalLink className="size-4 shrink-0" aria-hidden /><span className="min-w-0 break-all">{url.replace(/^https?:\/\//, '')}</span></a> : null}
            </div>
          </li>
        )
      })}</ol> : <p className="text-sm text-muted">{merged.length ? 'Nada importante ainda. Veja Tudo para acompanhar cada passo.' : 'Os passos da IA e os seus comentários aparecem aqui.'}</p>}
      <form className="grid gap-2" onSubmit={event => { event.preventDefault(); void send() }}>
        <Textarea ref={field} rows={2} className="field-sizing-content max-h-60 min-h-18" aria-label="Comentário" placeholder={blocked ? 'Comentar' : 'Comentar ou orientar a IA'} value={text} onChange={event => write(event.target.value)}
          onPaste={event => { const files = [...event.clipboardData.files]; if (files.length) { event.preventDefault(); add(files) } }}
          onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send() } }} />
        {pictures.length ? <ul aria-label="Prints a enviar" className="flex flex-wrap gap-2">{pictures.map(picture => (
          <li key={picture.key} className="relative"><img src={picture.url} alt={picture.file.name || 'Print colado'} className="size-16 rounded-lg border object-cover" />
            <IconButton icon={X} label={'Remover ' + (picture.file.name || 'print')} variant="outline" disabled={sending} className="absolute -right-2 -top-2 size-6 rounded-full pointer-coarse:size-8 pointer-coarse:before:absolute pointer-coarse:before:-inset-2 [&_svg]:size-3.5" onClick={() => remove(picture)} /></li>
        ))}</ul> : null}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <MicButton field={field} value={text} onChange={write} device={voice.device} transcription={voice.transcription} disabled={sending} />
          <IconButton icon={ImagePlus} label="Anexar print" disabled={sending || pictures.length >= MAX_PICTURES} onClick={() => picker.current?.click()} />
          <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden aria-label="Escolher prints" onChange={event => { add([...event.target.files ?? []]); event.target.value = '' }} />
          {blocked ? <span className="min-w-0 flex-1 text-xs text-muted">{blocked}</span>
            : <label className="flex min-h-9 items-center gap-2 text-sm pointer-coarse:min-h-11"><input type="checkbox" className="size-4 accent-accent" checked={wanted} onChange={event => setWanted(event.target.checked)} />Enviar para a IA</label>}
          <Button type="submit" size="sm" variant="primary" icon={SendHorizontal} busy={sending} disabled={!text.trim() && !pictures.length} className="ml-auto">Comentar</Button>
        </div>
        {note ? <p role={note.ok ? 'status' : 'alert'} data-tone={note.ok ? 'ok' : 'danger'} className="rounded-lg bg-tone-soft px-3 py-2 text-sm">{note.text}</p> : <p className="text-xs text-muted">Cole um print com Ctrl+V. Texto é mascarado; imagem não: confira antes de enviar.</p>}
      </form>
    </section>
  )
}
