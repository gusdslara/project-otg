import { useQuery } from '@tanstack/react-query'
import { ArrowUp, Camera, CircleAlert, File as FileIcon, FileText, Folder, ListPlus, Mic, Paperclip, Pause, Play, RotateCw, Square, Trash2, X, Zap } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { MicButton } from '@/components/MicButton'
import { Elapsed } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { toast } from '@/features/shell/feedback'
import { kindName, listed } from '@/features/sessions/capabilities'
import { kindOf, UploadList, type UploadItem } from '@/features/uploads/uploads'
import { errorText, request } from '@/lib/api'
import { drafts } from '@/lib/store'
import type { Attachment, AttachmentKind, Device } from '@/lib/types'
import { cn, fileSize } from '@/lib/utils'
import { useVoicePc } from '@/live/hooks'
import { startRecording, type Recording } from './recorder'
import { applySuggestion, findTrigger, splitPath, type Trigger } from './suggest'

export interface LocalCommand { name: string; description: string; run(): void }
export interface ComposerProps {
  initialFiles?: File[]; draftKey: string; initialText?: string; device?: Device; target?: { project: string } | { session: string }
  commands?: { name: string; description?: string }[]; localCommands?: LocalCommand[]
  placeholder: string; label: string; sendLabel?: string; sendWith?: 'enter' | 'ctrl'; minRows?: number; autoFocus?: boolean
  /** Motivo para não deixar enviar. */
  blocked?: string
  /** O que o agente da conversa recebe neste PC (capabilities.attachments). Sem isto (PC antigo), nada é barrado. */
  accepts?: { agent: string; kinds: AttachmentKind[] }
  /** O agente está ocupado: a mensagem entra na fila, ou interrompe e vai agora. */
  busy?: boolean; onStop?(): void
  controls?: ReactNode; note?: ReactNode
  onSend(message: { text: string; attachments: Attachment[]; now: boolean }): Promise<void>
  /** Recebe a função que põe no campo arquivos (soltos em qualquer ponto da conversa) e texto vindos de fora, sem enviar. */
  onReady?(add: (files: Iterable<File>, text?: string) => void): void
}
interface Entry { name: string; path: string; dir: boolean }
interface Option { key: string; label: string; hint?: string; dir?: boolean; choose(): void }
const fine = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? true
const kindOfFile = (file: Pick<File, 'type'>) => kindOf(file.type || 'application/octet-stream')

export function Composer(props: ComposerProps) {
  const { draftKey, device, target, placeholder, label, busy, blocked, accepts, sendWith = 'enter', minRows = 1 } = props
  const [text, setText] = useState(() => props.initialText || drafts.get(draftKey))
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [trigger, setTrigger] = useState<Trigger | null>(null)
  const [active, setActive] = useState(0)
  const [recording, setRecording] = useState<Recording | null>(null)
  const [over, setOver] = useState(false)
  const [uploads] = useState(() => new UploadList())
  const items = useSyncExternalStore(uploads.subscribe, uploads.snapshot)
  const area = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const listId = useId()
  const voice = useVoicePc(device?.id)

  /** Põe os arquivos na fila de envio. O que o agente não recebe fica de fora, com o motivo, em vez de falhar depois de enviado. */
  const accepted = useRef(accepts)
  useLayoutEffect(() => { accepted.current = accepts })
  const take = useCallback((list: Iterable<File>) => {
    const files = [...list], rule = accepted.current
    const fit = rule ? files.filter(file => rule.kinds.includes(kindOfFile(file))) : files
    for (const file of files) if (!fit.includes(file)) toast(rule!.agent + ' não recebe ' + kindName(kindOfFile(file)) + ' neste PC: ' + (file.name || 'o arquivo') + ' ficou de fora.', 'error')
    for (const reason of uploads.add(fit)) toast(reason, 'error')
  }, [uploads])
  const { initialFiles } = props
  useEffect(() => {
    uploads.use(device)
    // Arquivos compartilhados com o app entram uma vez só, quando já há um PC para recebê-los.
    if (device && initialFiles?.length) take(initialFiles.splice(0))
  }, [device, uploads, initialFiles, take])
  useLayoutEffect(() => {
    const element = area.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = Math.min(element.scrollHeight, Math.max(220, window.innerHeight * 0.35)) + 'px'
  }, [text])
  const write = (value: string) => { setText(value); drafts.set(draftKey, value) }
  const { onReady } = props
  useEffect(() => {
    onReady?.((list, extra) => {
      take(list)
      // Entra depois do que já estava escrito, para nada do rascunho se perder.
      if (extra) setText(current => { const next = current.trim() ? current.trimEnd() + '\n' + extra : extra; drafts.set(draftKey, next); return next })
    })
  }, [onReady, draftKey, take])
  useEffect(() => () => recording?.cancel(), [recording])

  const path = trigger?.kind === 'file' ? splitPath(trigger.query) : null
  const listing = useQuery({
    queryKey: ['files', device?.id, target, path?.dir ?? ''], enabled: Boolean(path && device && target), staleTime: 20_000, retry: false,
    queryFn: ({ signal }) => request<{ items?: { name: string; path?: string; kind?: string; type?: string; dir?: boolean }[] }>(device!, 'files', { target, action: 'list', path: path!.dir || '.' }, { signal }),
  })
  const entries: Entry[] = (listing.data?.items ?? []).map(item => ({ name: item.name, path: item.path ?? (path?.dir ? path.dir + '/' : '') + item.name, dir: item.dir ?? (item.kind ?? item.type) === 'dir' }))

  const insert = (value: string) => {
    const element = area.current
    if (!element || !trigger) return
    const next = applySuggestion(text, element.selectionStart, trigger, value)
    write(next.text)
    setActive(0)
    setTrigger(findTrigger(next.text, next.caret))
    requestAnimationFrame(() => { element.focus(); element.setSelectionRange(next.caret, next.caret) })
  }
  const options: Option[] = !trigger ? [] : trigger.kind === 'file'
    ? entries.filter(e => e.name.toLowerCase().includes(path!.name.toLowerCase())).slice(0, 12).map(e => ({ key: e.path, label: e.name, hint: e.path, dir: e.dir, choose: () => insert('@' + e.path + (e.dir ? '/' : ' ')) }))
    : [
        ...(props.localCommands ?? []).map(c => ({ key: 'l' + c.name, label: '/' + c.name, hint: c.description, choose: () => { write(''); setTrigger(null); c.run() } })),
        ...(props.commands ?? []).map(c => ({ key: 'a' + c.name, label: '/' + c.name.replace(/^\//, ''), hint: c.description, choose: () => insert('/' + c.name.replace(/^\//, '') + ' ') })),
      ].filter(o => o.label.toLowerCase().includes(trigger.query.toLowerCase())).slice(0, 14)
  const current = Math.min(active, Math.max(0, options.length - 1))

  const uploading = items.some(item => item.state === 'sending')
  const failed = items.some(item => item.state === 'error' || item.state === 'paused')
  const empty = !text.trim() && !items.length
  // Um anexo que entrou antes de o agente ser trocado e que o agente novo não recebe: o envio espera a pessoa tirar.
  const unfit = accepts ? items.filter(item => !accepts.kinds.includes(item.kind)) : []
  const problem = error || (unfit.length ? accepts!.agent + ' não recebe ' + kindName(unfit[0]!.kind) + ' neste PC. Remova ' + unfit.map(item => item.name).join(', ') + ' para enviar.' : '')
  const none = accepts && !accepts.kinds.length ? accepts.agent + ' não recebe anexos neste PC.' : ''
  const canSend = !sending && !blocked && !empty && !uploading && !failed && !unfit.length && Boolean(device) && !recording
  const send = async (now = false) => {
    if (!canSend) { if (failed) setError('Tente de novo ou remova os arquivos com problema antes de enviar.'); return }
    const body = text.trim()
    const attachments = uploads.attachments
    setSending(true); setError(''); setTrigger(null)
    write('')
    try { await props.onSend({ text: body, attachments, now }); uploads.clear() }
    catch (failure) {
      // O que não foi enviado volta para o campo, antes do que a pessoa escreveu enquanto esperava: nada se perde.
      const typed = area.current?.value ?? ''
      write(body && typed.trim() ? body + '\n' + typed : body || typed)
      setError(errorText(failure))
    }
    finally { setSending(false); if (fine()) area.current?.focus() }
  }
  const record = async () => { try { setRecording(await startRecording()) } catch (failure) { toast(errorText(failure), 'error') } }
  const finishRecording = async () => { const rec = recording; setRecording(null); if (rec) try { take([await rec.stop()]) } catch (failure) { toast(errorText(failure), 'error') } }

  return (
    <form aria-label={label} className={cn('relative rounded-2xl border border-control bg-surface transition-colors focus-within:border-accent has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:-outline-offset-1 has-[textarea:focus-visible]:outline-accent', over && 'border-accent bg-accent-soft')}
      onSubmit={event => { event.preventDefault(); void send() }}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={event => { if (!event.dataTransfer.files.length) return; event.preventDefault(); event.stopPropagation(); setOver(false); take(event.dataTransfer.files) }}>
      {trigger && (options.length || listing.isFetching) ? (
        <ul id={listId} role="listbox" aria-label={trigger.kind === 'file' ? 'Arquivos' : 'Comandos'} className="absolute inset-x-0 bottom-full z-30 mb-2 max-h-72 overflow-y-auto rounded-xl border bg-surface p-1 shadow-lift">
          {options.length ? options.map((option, index) => (
            <li key={option.key} id={listId + index} role="option" aria-selected={index === current} onPointerDown={event => { event.preventDefault(); option.choose() }}
              className={cn('flex min-h-9 cursor-default items-center gap-2.5 rounded-lg px-2.5 text-sm pointer-coarse:min-h-11', index === current && 'bg-surface-2')}>
              {trigger.kind === 'file' ? option.dir ? <Folder className="size-4 text-muted" aria-hidden /> : <FileText className="size-4 text-muted" aria-hidden /> : null}
              <span className="shrink-0 font-mono text-[0.82rem]">{option.label}</span><span className="truncate text-muted">{option.hint}</span>
            </li>
          )) : <li className="px-2.5 py-2 text-sm text-muted">Listando arquivos…</li>}
        </ul>
      ) : null}
      {items.length ? <ul aria-label="Anexos" className="flex gap-2 overflow-x-auto px-3 pt-3">{items.map(item => <UploadChip key={item.key} item={item} uploads={uploads} />)}</ul> : null}
      {problem ? <p role="alert" className="flex items-start gap-2 px-3.5 pt-3 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{problem}</p> : null}
      <textarea ref={area} rows={minRows} value={text} aria-label={label} placeholder={placeholder} autoFocus={props.autoFocus && fine()} enterKeyHint={sendWith === 'enter' ? 'send' : 'enter'}
        aria-autocomplete="list" aria-controls={trigger && options.length ? listId : undefined} aria-activedescendant={trigger && options.length ? listId + current : undefined}
        className="block w-full resize-none bg-transparent px-3.5 pb-1.5 pt-3 outline-none pointer-coarse:min-h-11 pointer-coarse:text-base"
        onChange={event => { write(event.target.value); setActive(0); setTrigger(findTrigger(event.target.value, event.target.selectionStart)) }}
        onBlur={() => setTrigger(null)}
        onPaste={event => { if (event.clipboardData.files.length) { event.preventDefault(); take(event.clipboardData.files) } }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (trigger && options.length) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive((current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); return }
            if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); options[current]!.choose(); return }
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setTrigger(null); return }
          }
          if (event.key !== 'Enter' || event.shiftKey) return
          const modified = event.ctrlKey || event.metaKey
          if (sendWith === 'ctrl' ? modified : modified || fine()) { event.preventDefault(); void send(sendWith === 'enter' && modified && busy) }
        }} />
      <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
        {recording ? (
          <div className="flex flex-1 items-center gap-2 pl-1.5" role="status"><span className="size-2.5 animate-pulse-dot rounded-full bg-danger" aria-hidden /><span className="whitespace-nowrap text-sm">Gravando</span><Elapsed since={recording.startedAt} />
            <span className="ml-auto flex gap-1.5"><Button size="sm" variant="ghost" icon={Trash2} onClick={() => { recording.cancel(); setRecording(null) }}>Descartar</Button><Button size="sm" variant="primary" icon={Square} onClick={() => void finishRecording()}>Anexar</Button></span></div>
        ) : <>
          {none ? <IconButton icon={Paperclip} label={'Anexar indisponível: ' + none} aria-disabled onClick={() => toast(none, 'warn')} /> : <Menu align="start" label="Anexar" trigger={<IconButton icon={Paperclip} label="Anexar" disabled={!device} />}>
            <MenuItem icon={FileIcon} hint={accepts ? accepts.agent + ' recebe ' + listed(accepts.kinds.map(kindName)) : 'Imagem, vídeo, áudio, PDF ou código'} onSelect={() => files.current?.click()}>Arquivos</MenuItem>
            {fine() ? null : <MenuItem icon={Camera} onSelect={() => camera.current?.click()}>Câmera</MenuItem>}
            {!accepts || accepts.kinds.includes('audio') ? <MenuItem icon={Mic} onSelect={() => void record()}>Gravar áudio</MenuItem> : null}
          </Menu>}
          <MicButton field={area} value={text} onChange={write} device={voice.device} transcription={voice.transcription} disabled={sending} />
          {props.controls}
          <span className="ml-auto flex items-center gap-1.5">
            {busy && !empty ? <Button size="sm" variant="ghost" icon={Zap} disabled={!canSend} title="Interrompe o agente e envia (Ctrl+Enter)" onClick={() => void send(true)}>Enviar agora</Button> : null}
            {busy && empty && props.onStop ? <IconButton icon={Square} variant="danger" label="Interromper" onClick={props.onStop} />
              : <IconButton type="submit" variant="primary" icon={busy ? ListPlus : ArrowUp} busy={sending} disabled={!canSend} label={busy ? 'Colocar na fila' : props.sendLabel ?? 'Enviar'} className="rounded-xl" />}
          </span>
        </>}
      </div>
      {blocked || props.note ? <p className="border-t px-3.5 py-2 text-xs text-muted">{blocked ?? props.note}</p> : null}
      <input ref={files} type="file" multiple hidden aria-label="Escolher arquivos" onChange={event => { if (event.target.files) take([...event.target.files]); event.target.value = '' }} />
      <input ref={camera} type="file" accept="image/*,video/*" capture="environment" hidden aria-label="Abrir câmera" onChange={event => { if (event.target.files) take([...event.target.files]); event.target.value = '' }} />
    </form>
  )
}

function UploadChip({ item, uploads }: { item: UploadItem; uploads: UploadList }) {
  const percent = Math.round(item.sent / item.size * 100)
  const stopped = item.state === 'error' || item.state === 'paused'
  return (
    <li aria-label={item.name} className={cn('relative flex w-60 shrink-0 items-center gap-2 overflow-hidden rounded-xl border bg-bg p-1.5', item.state === 'error' && 'border-danger/60')}>
      {item.kind === 'image' && item.preview ? <img src={item.preview} alt="" className="size-10 rounded-lg object-cover" />
        : item.kind === 'video' && item.preview ? <video src={item.preview} muted preload="metadata" className="size-10 rounded-lg object-cover" />
        : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-2">{item.kind === 'audio' ? <Mic className="size-4" aria-hidden /> : <FileText className="size-4" aria-hidden />}</span>}
      <span className="min-w-0 flex-1 text-xs"><span className="block truncate font-medium">{item.name}</span>
        <span className={cn('line-clamp-2', item.state === 'error' ? 'text-danger' : 'text-muted')}>{item.state === 'error' ? item.error : item.state === 'paused' ? 'Pausado em ' + percent + '%' : item.state === 'ready' ? fileSize(item.size) : percent + '% de ' + fileSize(item.size)}</span></span>
      <span className="flex shrink-0">
        {item.state === 'sending' ? <IconButton icon={Pause} label={'Pausar ' + item.name} className="size-8" onClick={() => uploads.pause(item.key)} /> : null}
        {stopped ? <IconButton icon={item.state === 'error' ? RotateCw : Play} label={(item.state === 'error' ? 'Tentar de novo ' : 'Retomar ') + item.name} className="size-8" onClick={() => void uploads.start(item.key)} /> : null}
        <IconButton icon={X} label={'Remover ' + item.name} className="size-8" onClick={() => uploads.remove(item.key)} />
      </span>
      {item.state === 'sending' ? <progress className="sr-only" value={percent} max={100} aria-label={'Enviando ' + item.name} /> : null}
      {item.state === 'ready' ? null : <span aria-hidden className={cn('absolute inset-x-0 bottom-0 h-0.5 origin-left transition-transform', item.state === 'error' ? 'bg-danger' : 'bg-accent')} style={{ transform: 'scaleX(' + percent / 100 + ')' }} />}
    </li>
  )
}
