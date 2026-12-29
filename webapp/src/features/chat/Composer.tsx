import { useQuery } from '@tanstack/react-query'
import { ArrowUp, AtSign, AudioLines, Camera, CircleAlert, ClipboardPaste, File as FileIcon, FileText, Folder, Image as ImageIcon, Info, ListPlus, Mic, Paperclip, Pause, Play, RotateCw, Square, SquareArrowOutUpRight, SquareSlash, SquareTerminal, Trash2, X, Zap, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { MicButton } from '@/components/MicButton'
import { Badge, Elapsed } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { toast } from '@/features/shell/feedback'
import { kindName, listed, type Accepts } from '@/features/sessions/capabilities'
import { Ways } from '@/features/power/Ways'
import type { Way } from '@/features/power/wake'
import { delivered, kindOf, uploadsFor, type UploadItem, type UploadList } from '@/features/uploads/uploads'
import { errorText, request } from '@/lib/api'
import { fileSize } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import { drafts } from '@/lib/store'
import type { Attachment, Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useVoicePc } from '@/live/hooks'
import { startRecording, type Recording } from './recorder'
import { describe, type Slash } from './slash'
import { applySuggestion, findTrigger, splitPath, type Trigger } from './suggest'

export interface LocalCommand { name: string; description: string; run(): void }
export interface ComposerProps {
  initialFiles?: File[]; draftKey: string; initialText?: string; device?: Device; target?: { project: string } | { session: string }
  /** Os comandos do agente; onSlash abre a tela dos que não vão como mensagem, e onCommands a lista inteira. */
  slash?: Slash[]; onSlash?(item: Slash): void; onCommands?(): void; localCommands?: LocalCommand[]
  /** Pergunta à parte: fica no canto do campo, em qualquer largura. */
  aside?: ReactNode
  placeholder: string; label: string; sendLabel?: string; sendWith?: 'enter' | 'ctrl'; minRows?: number; autoFocus?: boolean
  /** Motivo para não deixar enviar. */
  blocked?: string
  /** O que o agente da conversa recebe nesta máquina (acceptsOf). Sem isto (OTG antigo), nada é barrado. */
  accepts?: Accepts
  /** A máquina não está no ar: no lugar de enviar, o que dá para fazer com o pedido (power/wake). Os anexos esperam neste navegador. */
  away?: { ways: Way[]; onSend(text: string, way: Way): Promise<void>; onStart(way: Way): Promise<void> }
  /** O agente está ocupado: a mensagem entra na fila, ou interrompe e vai agora. */
  busy?: boolean; onStop?(): void
  /** Agente, modelo e modo. narrow: a linha é de celular, e tudo tem de caber nela. */
  controls?: ReactNode | ((narrow: boolean) => ReactNode); note?: ReactNode
  onSend(message: { text: string; attachments: Attachment[]; now: boolean }): Promise<void>
  /** Recebe a função que põe no campo arquivos (soltos em qualquer ponto da conversa) e texto vindos de fora, sem enviar. */
  onReady?(add: (files: Iterable<File>, text?: string) => void): void
  /** Se há algo escrito, anexado ou em gravação. */
  onFilled?(filled: boolean): void
}
interface Entry { name: string; path: string; dir: boolean }
interface Option { key: string; label: string; hint?: string; icon?: LucideIcon; paid?: boolean; dir?: boolean; choose(): void }
const fine = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? true
/** Abaixo disto o campo é o do celular: uma linha de botões. Vale a largura do próprio campo, que também é estreito num painel lateral. */
const NARROW = 480
function useNarrow(box: RefObject<HTMLElement | null>) {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.('(max-width: 639px)').matches ?? false)
  useLayoutEffect(() => {
    const element = box.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () => { if (element.clientWidth) setNarrow(element.clientWidth < NARROW) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [box])
  return narrow
}
/** Até onde o campo cresce antes de rolar por dentro. Com o teclado do celular aberto, os botões e a conversa precisam do resto da altura. */
const tallest = () => window.innerHeight <= 480 ? window.innerHeight * 0.22 : Math.max(220, window.innerHeight * 0.35)
/** O campo aberto de cada rascunho: recebe de volta a mensagem de um envio que falhou depois de a pessoa sair da tela e voltar. */
const fields = new Map<string, (body: string, reason: string) => void>()
const kindOfFile = (file: Pick<File, 'type'>) => kindOf(file.type || 'application/octet-stream')

export function Composer(props: ComposerProps) {
  const t = useT()
  const { draftKey, device, target, placeholder, label, busy, blocked, accepts, sendWith = 'enter', minRows = 1 } = props
  const [text, setText] = useState(() => props.initialText || drafts.get(draftKey))
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [chosen, setWay] = useState<Way>()
  const [trigger, setTrigger] = useState<Trigger | null>(null)
  const [active, setActive] = useState(0)
  const [recording, setRecording] = useState<Recording | null>(null)
  const [over, setOver] = useState(false)
  const [uploads] = useState(() => uploadsFor(draftKey))
  const items = useSyncExternalStore(uploads.subscribe, uploads.snapshot)
  const area = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLFormElement>(null)
  const narrow = useNarrow(box)
  const files = useRef<HTMLInputElement>(null)
  const media = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const listId = useId()
  const voice = useVoicePc(device?.id)

  /** Põe os arquivos na fila de envio. O que o agente não recebe fica de fora, com o motivo, em vez de falhar depois de enviado. */
  const accepted = useRef(accepts)
  useLayoutEffect(() => { accepted.current = accepts })
  const take = useCallback((list: Iterable<File>) => {
    const files = [...list], rule = accepted.current
    const fit = rule ? files.filter(file => rule.kinds.includes(kindOfFile(file))) : files
    for (const file of files) if (!fit.includes(file)) toast(tr('{{agent}} não recebe {{kind}} nesta máquina: {{name}} ficou de fora.', { agent: rule!.agent, kind: kindName(kindOfFile(file)), name: file.name || tr('o arquivo') }), 'error')
    for (const reason of uploads.add(fit)) toast(reason, 'error')
  }, [uploads])
  const { initialFiles, away } = props, held = Boolean(away)
  useEffect(() => {
    uploads.hold(held)
    uploads.use(device)
    // Arquivos compartilhados com o app entram uma vez só, quando já há uma máquina para recebê-los.
    if (device && initialFiles?.length) take(initialFiles.splice(0))
  }, [device, uploads, initialFiles, take, held])
  useLayoutEffect(() => {
    const element = area.current
    if (!element) return
    const fit = () => { element.style.height = 'auto'; element.style.height = Math.min(element.scrollHeight, tallest()) + 'px' }
    fit()
    // Abrir o teclado muda a altura da tela sem mudar o texto.
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [text])
  const write = (value: string) => { setText(value); drafts.set(draftKey, value) }
  /** O que não foi enviado volta para o campo, antes do que a pessoa escreveu enquanto esperava: nada se perde. */
  const giveBack = (body: string, reason: string) => {
    const typed = area.current?.value ?? ''
    write(body && typed.trim() ? body + '\n' + typed : body || typed)
    setError(reason)
  }
  useEffect(() => {
    fields.set(draftKey, giveBack)
    return () => { if (fields.get(draftKey) === giveBack) fields.delete(draftKey) }
  })
  const { onReady } = props
  useEffect(() => {
    onReady?.((list, extra) => {
      take(list)
      // Entra depois do que já estava escrito, para nada do rascunho se perder.
      if (extra) setText(current => { const next = current.trim() ? current.trimEnd() + '\n' + extra : extra; drafts.set(draftKey, next); return next })
    })
  }, [onReady, draftKey, take])
  // Quem sai da tela gravando não perde o que falou: a gravação termina ali e fica nos anexos do rascunho.
  const live = useRef<Recording | null>(null)
  useEffect(() => { live.current = recording }, [recording])
  useEffect(() => () => { void live.current?.stop().then(file => uploads.add([file]), () => {}) }, [uploads])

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
        ...(props.slash ?? []).map(c => ({ key: 'a' + c.name, label: '/' + c.name, hint: describe(c), icon: c.run.by === 'screen' ? SquareArrowOutUpRight : c.run.by === 'terminal' ? SquareTerminal : undefined, paid: c.paid, also: c.aliases,
          choose: () => { if (c.run.by !== 'agent' && c.run.by !== 'terminal' && c.name !== 'btw' && c.name !== 'rename' && props.onSlash) { write(''); setTrigger(null); props.onSlash(c) } else insert('/' + c.name + ' ') } })),
      ].flatMap(o => { const asked = trigger.query.toLowerCase(), name = o.label.slice(1).toLowerCase(), known = name.startsWith(asked) || (('also' in o ? o.also as string[] | undefined : undefined)?.some(alias => alias.startsWith(asked))) ? 0 : name.includes(asked) ? 1 : -1; return known < 0 ? [] : [{ o, known }] })
        .sort((a, b) => a.known - b.known).map(item => item.o).slice(0, 60)
  const current = Math.min(active, Math.max(0, options.length - 1))

  // A lista é maior que a caixa: o escolhido pelas setas fica sempre à vista.
  useEffect(() => { document.getElementById(listId + current)?.scrollIntoView?.({ block: 'nearest' }) }, [listId, current])

  const uploading = items.some(item => item.state === 'sending')
  const failed = items.some(item => item.state === 'error' || item.state === 'paused')
  const empty = !text.trim() && !items.length
  const filled = !empty || Boolean(recording)
  const { onFilled } = props
  useEffect(() => onFilled?.(filled), [onFilled, filled])
  // Um anexo que entrou antes de o agente ser trocado e que o agente novo não recebe: o envio espera a pessoa tirar.
  const unfit = accepts ? items.filter(item => !accepts.kinds.includes(item.kind)) : []
  const problem = error || (unfit.length ? t('{{agent}} não recebe {{kind}} nesta máquina. Remova {{names}} para enviar.', { agent: accepts!.agent, kind: kindName(unfit[0]!.kind), names: unfit.map(item => item.name).join(', ') }) : '')
  // Som e vídeo mudam de forma no caminho: a pessoa sabe antes de enviar o que o agente vai receber.
  const heard = items.some(item => item.kind === 'video') ? accepts?.video : items.some(item => item.kind === 'audio') ? accepts?.audio : undefined
  const picture = !accepts || accepts.kinds.includes('image'), film = !accepts || accepts.kinds.includes('video')
  const none = accepts && !accepts.kinds.length ? t('{{agent}} não recebe anexos nesta máquina.', { agent: accepts.agent }) : ''
  const canSend = !sending && !blocked && !empty && !uploading && !failed && !unfit.length && Boolean(device) && !recording
  // Dois Enter antes de a tela ser refeita são uma mensagem só.
  const going = useRef(false)
  const canAsk = !sending && !blocked && Boolean(text.trim()) && !items.length && !recording
  /** Só o texto sai do campo. Se o pedido não for aceito, ele volta com o motivo. */
  const askFor = async (way: Way) => {
    if (going.current || !canAsk) return
    const body = text.trim()
    going.current = true
    setSending(true); setWay(way); setError(''); setTrigger(null)
    write('')
    try { await away!.onSend(body, way) }
    catch (failure) {
      const reason = errorText(failure)
      if (area.current) giveBack(body, reason)
      else if (fields.has(draftKey)) fields.get(draftKey)!(body, reason)
      else { const typed = drafts.get(draftKey); drafts.set(draftKey, typed.trim() ? body + '\n' + typed : body); toast(tr('A mensagem não foi enviada e voltou para o rascunho: {{reason}}', { reason }), 'error') }
    }
    finally { going.current = false; setSending(false); setWay(undefined) }
  }
  const turnOn = async (way: Way) => { setSending(true); setWay(way); setError(''); try { await away!.onStart(way) } catch (failure) { setError(errorText(failure)) } finally { setSending(false); setWay(undefined) } }
  const send = async (now = false) => {
    // Enter só vale pelo botão que liga e envia. Guardar para depois é sempre um toque de propósito.
    if (away) { if (away.ways[0] === 'start') await askFor('start'); return }
    if (going.current) return
    if (!canSend) { if (failed) setError(tr('Tente de novo ou remova os arquivos com problema antes de enviar.')); return }
    const body = text.trim()
    const batch = uploads.take()
    going.current = true
    setSending(true); setError(''); setTrigger(null)
    write('')
    try { await props.onSend({ text: body, attachments: batch.attachments, now }); delivered(batch) }
    catch (failure) {
      const reason = errorText(failure), typed = drafts.get(draftKey)
      uploads.giveBack(batch)
      if (area.current) giveBack(body, reason)
      else if (fields.has(draftKey)) fields.get(draftKey)!(body, reason)
      else { drafts.set(draftKey, body && typed.trim() ? body + '\n' + typed : body || typed); toast(tr('A mensagem não foi enviada e voltou para o rascunho: {{reason}}', { reason }), 'error') }
    }
    finally {
      going.current = false; setSending(false)
      // Um comando pode ter aberto um painel: trazer o foco de volta o fecharia.
      if (fine() && !document.querySelector('[data-radix-popper-content-wrapper], [role=dialog]')) area.current?.focus()
    }
  }
  const record = async () => { try { setRecording(await startRecording()) } catch (failure) { toast(errorText(failure), 'error') } }
  /** Imagem ou texto da área de transferência, para quem não tem Ctrl+V. O que o navegador não deixar ler, ele explica. */
  const paste = async () => {
    try {
      const found: File[] = []
      let words = ''
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(name => name.startsWith('image/'))
        if (type) found.push(new File([await item.getType(type)], 'colado.' + (type.split('/')[1] ?? 'png').replace('+xml', ''), { type }))
        else if (item.types.includes('text/plain')) words += await (await item.getType('text/plain')).text()
      }
      if (found.length) take(found)
      if (words) write(text.trim() ? text.trimEnd() + '\n' + words : words)
      if (!found.length && !words) toast(tr('Não há nada para colar.'), 'warn')
    } catch { toast(tr('O navegador não deixou ler a área de transferência. Use Ctrl+V no campo.'), 'error') }
  }
  /** Abre a mesma lista do @ digitado, no ponto onde está o cursor. */
  const mention = () => {
    const element = area.current
    if (!element) return
    const at = element.selectionStart ?? text.length, before = text.slice(0, at), sign = (before && !/\s$/.test(before) ? ' ' : '') + '@'
    write(before + sign + text.slice(at))
    setActive(0)
    setTrigger(findTrigger(before + sign, at + sign.length))
    // Depois de o menu devolver o foco ao botão.
    setTimeout(() => { element.focus(); element.setSelectionRange(at + sign.length, at + sign.length) }, 30)
  }
  const finishRecording = async () => { const rec = recording; setRecording(null); if (rec) try { take([await rec.stop()]) } catch (failure) { toast(errorText(failure), 'error') } }

  return (
    <form ref={box} aria-label={label} data-composer="" className={cn('@container/form relative rounded-2xl border border-control bg-surface transition-colors focus-within:border-accent has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:-outline-offset-1 has-[textarea:focus-visible]:outline-accent', over && 'border-accent bg-accent-soft')}
      onSubmit={event => { event.preventDefault(); void send() }}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={event => { if (!event.dataTransfer.files.length) return; event.preventDefault(); event.stopPropagation(); setOver(false); take(event.dataTransfer.files) }}>
      {trigger && (options.length || listing.isFetching) ? (
        <ul id={listId} role="listbox" aria-label={trigger.kind === 'file' ? t('Arquivos') : t('Comandos')} className="absolute inset-x-0 bottom-full z-30 mb-2 max-h-72 overflow-y-auto rounded-xl border bg-surface p-1 shadow-lift">
          {options.length ? options.map((option, index) => (
            <li key={option.key} id={listId + index} role="option" aria-selected={index === current} onPointerDown={event => { event.preventDefault(); option.choose() }}
              className={cn('flex min-h-9 cursor-default items-center gap-2.5 rounded-lg px-2.5 text-sm pointer-coarse:min-h-11', index === current && 'bg-surface-2')}>
              {trigger.kind === 'file' ? option.dir ? <Folder className="size-4 text-muted" aria-hidden /> : <FileText className="size-4 text-muted" aria-hidden /> : null}
              <span className="shrink-0 font-mono text-[0.82rem]">{option.label}</span><span className="min-w-0 flex-1 truncate text-muted">{option.hint}</span>
              {option.paid ? <Badge tone="warn">{t('Pago à parte')}</Badge> : null}{option.icon ? <option.icon className="size-3.5 shrink-0 text-muted" aria-hidden /> : null}
            </li>
          )) : <li className="px-2.5 py-2 text-sm text-muted">{t('Listando arquivos…')}</li>}
        </ul>
      ) : null}
      {items.length ? <ul aria-label={t('Anexos')} className="flex gap-2 overflow-x-auto px-3 pt-3">{items.map(item => <UploadChip key={item.key} item={item} uploads={uploads} />)}</ul> : null}
      {heard && !unfit.length ? <p className="flex items-start gap-2 px-3.5 pt-2.5 text-[0.8rem] text-muted"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />{heard}</p> : null}
      {problem ? <p role="alert" className="flex items-start gap-2 px-3.5 pt-3 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{problem}</p> : null}
      <div className="relative">{props.aside ? <span className="absolute right-1.5 top-1 z-10 flex pointer-coarse:top-0">{props.aside}</span> : null}<textarea ref={area} rows={minRows} value={text} aria-label={label} placeholder={placeholder} autoFocus={props.autoFocus && fine() && !document.querySelector('[role=menu]')} enterKeyHint={sendWith === 'enter' ? 'send' : 'enter'}
        aria-autocomplete="list" aria-controls={trigger && options.length ? listId : undefined} aria-activedescendant={trigger && options.length ? listId + current : undefined}
        className={cn('block w-full resize-none bg-transparent px-3.5 pb-1.5 pt-3 outline-none pointer-coarse:min-h-11 pointer-coarse:text-base', props.aside && 'pr-24')}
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
        }} /></div>
      {/* Uma linha só no celular. Enquanto dita, o aviso do microfone ganha a linha dele. Ela fica presa ao fim da área que rola: enviar nunca sai da tela. */}
      <div data-composer-row className={cn('@container/row sticky bottom-0 flex min-w-0 items-center gap-1 bg-inherit px-2 pb-2', blocked || props.note || away ? '' : 'rounded-b-2xl', narrow ? 'has-[[data-state=error],[data-state=listening],[data-state=starting],[data-state=transcribing]]:flex-wrap @max-[17rem]/form:flex-wrap' : 'flex-wrap')}>
        {recording ? (
          <div className="flex flex-1 items-center gap-2 pl-1.5" role="status"><span className="size-2.5 animate-pulse-dot rounded-full bg-danger" aria-hidden /><span className="whitespace-nowrap text-sm">{t('Gravando')}</span><Elapsed since={recording.startedAt} />
            <span className="ml-auto flex gap-1.5"><Button size="sm" variant="ghost" icon={Trash2} onClick={() => { recording.cancel(); setRecording(null) }}>{t('Descartar')}</Button><Button size="sm" variant="primary" icon={Square} onClick={() => void finishRecording()}>{t('Anexar')}</Button></span></div>
        ) : <>
          {none ? <IconButton icon={Paperclip} label={t('Anexar indisponível: {{why}}', { why: none })} aria-disabled onClick={() => toast(none, 'warn')} /> : <Menu align="start" label={t('Anexar')} trigger={<IconButton icon={Paperclip} label={t('Anexar')} disabled={!device} />}>
            {picture || film ? <MenuItem icon={ImageIcon} hint={film ? accepts?.video : undefined} onSelect={() => media.current?.click()}>{!film ? t('Foto') : !picture ? t('Vídeo') : t('Foto ou vídeo')}</MenuItem> : null}
            {fine() || !(picture || film) ? null : <MenuItem icon={Camera} onSelect={() => camera.current?.click()}>{t('Câmera')}</MenuItem>}
            <MenuItem icon={FileIcon} hint={accepts ? t('{{agent}} recebe {{list}}', { agent: accepts.agent, list: listed(accepts.kinds.map(kindName)) }) : t('Imagem, vídeo, áudio, PDF ou código')} onSelect={() => files.current?.click()}>{t('Arquivos')}</MenuItem>
            {!accepts || accepts.kinds.includes('audio') ? <MenuItem icon={AudioLines} hint={accepts?.audio ?? t('Anexa o som. Para virar texto, use Ditar.')} onSelect={() => void record()}>{t('Gravar áudio')}</MenuItem> : null}
            {typeof navigator.clipboard?.read === 'function' ? <MenuItem icon={ClipboardPaste} onSelect={() => void paste()}>{t('Colar')}</MenuItem> : null}
            {target ? <MenuItem icon={AtSign} onSelect={mention}>{t('Arquivo do projeto')}</MenuItem> : null}
            {props.onCommands ? <MenuItem icon={SquareSlash} onSelect={props.onCommands}>{t('Comandos')}</MenuItem> : null}
          </Menu>}
          <MicButton field={area} value={text} onChange={write} device={voice.device} transcription={voice.transcription} disabled={sending} className="has-[[data-state=idle]]:shrink-0" />
          {typeof props.controls === 'function' ? props.controls(narrow) : props.controls}
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {busy && !empty && narrow ? <IconButton icon={Zap} disabled={!canSend} label={t('Enviar agora')} onClick={() => void send(true)} /> : busy && !empty ? <Button size="sm" variant="ghost" icon={Zap} disabled={!canSend} title={t('Interrompe o agente e envia (Ctrl+Enter)')} onClick={() => void send(true)}>{t('Enviar agora')}</Button> : null}
            {busy && empty && props.onStop && !away ? <IconButton icon={Square} variant="danger" label={t('Interromper')} onClick={props.onStop} />
              : away ? null : <IconButton type="submit" variant="primary" icon={busy ? ListPlus : ArrowUp} busy={sending} disabled={!canSend} label={busy ? t('Colocar na fila') : props.sendLabel ?? t('Enviar')} className="rounded-xl" />}
          </span>
        </>}
      </div>
      {away && !blocked ? <Ways ways={away.ways} files={items.length > 0} ready={canAsk} sending={chosen} onSend={way => void askFor(way)} onStart={way => void turnOn(way)} /> : blocked || props.note ? <p className="border-t px-3.5 py-2 text-xs text-muted">{blocked ?? props.note}</p> : null}
      <input ref={files} type="file" multiple hidden aria-label={t('Escolher arquivos')} onChange={event => { if (event.target.files) take([...event.target.files]); event.target.value = '' }} />
      <input ref={media} type="file" multiple accept={[picture ? 'image/*' : '', film ? 'video/*' : ''].filter(Boolean).join(',')} hidden aria-label={t('Escolher foto ou vídeo')} onChange={event => { if (event.target.files) take([...event.target.files]); event.target.value = '' }} />
      <input ref={camera} type="file" accept="image/*,video/*" capture="environment" hidden aria-label={t('Abrir câmera')} onChange={event => { if (event.target.files) take([...event.target.files]); event.target.value = '' }} />
    </form>
  )
}

function UploadChip({ item, uploads }: { item: UploadItem; uploads: UploadList }) {
  const t = useT()
  const percent = Math.round(item.sent / item.size * 100)
  const stopped = item.state === 'error' || item.state === 'paused'
  return (
    <li aria-label={item.name} className={cn('relative flex w-60 shrink-0 items-center gap-2 overflow-hidden rounded-xl border bg-bg p-1.5', item.state === 'error' && 'border-danger/60')}>
      {item.kind === 'image' && item.preview ? <img src={item.preview} alt="" className="size-10 rounded-lg object-cover" />
        : item.kind === 'video' && item.preview ? <video src={item.preview} muted preload="metadata" className="size-10 rounded-lg object-cover" />
        : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-2">{item.kind === 'audio' ? <Mic className="size-4" aria-hidden /> : <FileText className="size-4" aria-hidden />}</span>}
      <span className="min-w-0 flex-1 text-xs"><span className="block truncate font-medium">{item.name}</span>
        <span className={cn('line-clamp-2', item.state === 'error' ? 'text-danger' : 'text-muted')}>{item.state === 'error' ? item.error : item.state === 'paused' ? t('Pausado em {{percent}}%', { percent }) : item.state === 'ready' ? fileSize(item.size) : item.state === 'waiting' ? t('Espera a máquina ligar') : t('{{percent}}% de {{size}}', { percent, size: fileSize(item.size) })}</span></span>
      <span className="flex shrink-0">
        {item.state === 'sending' ? <IconButton icon={Pause} label={t('Pausar {{name}}', { name: item.name })} className="size-8" onClick={() => uploads.pause(item.key)} /> : null}
        {stopped && item.file ? <IconButton icon={item.state === 'error' ? RotateCw : Play} label={item.state === 'error' ? t('Tentar de novo {{name}}', { name: item.name }) : t('Retomar {{name}}', { name: item.name })} className="size-8" onClick={() => void uploads.start(item.key)} /> : null}
        <IconButton icon={X} label={t('Remover {{name}}', { name: item.name })} className="size-8" onClick={() => uploads.remove(item.key)} />
      </span>
      {item.state === 'sending' ? <progress className="sr-only" value={percent} max={100} aria-label={t('Enviando {{name}}', { name: item.name })} /> : null}
      {item.state === 'ready' || item.state === 'waiting' ? null : <span aria-hidden className={cn('absolute inset-x-0 bottom-0 h-0.5 origin-left transition-transform', item.state === 'error' ? 'bg-danger' : 'bg-accent')} style={{ transform: 'scaleX(' + percent / 100 + ')' }} />}
    </li>
  )
}
