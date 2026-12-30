import { request, ApiError, errorText } from '@/lib/api'
import { fileSize } from '@/lib/format'
import { tr } from '@/lib/i18n'
import { drafts } from '@/lib/store'
import type { Attachment, AttachmentKind, Device } from '@/lib/types'
import { bytesToBase64, uuid } from '@/lib/utils'

export const MAX_SIZE = 200 * 1024 * 1024
export const MAX_FILES = 10
const PARALLEL = 4
/** Até aqui o arquivo é copiado para a memória assim que é escolhido. */
const COPY_SIZE = 32 * 1024 * 1024

export const kindOf = (mime: string): AttachmentKind =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : mime === 'application/pdf' ? 'pdf' : 'file'

export interface UploadItem {
  key: string; /** Falta no que voltou depois de recarregar a página: ele só existe na máquina para onde já tinha ido. */ file?: File; name: string; size: number; mime: string; kind: AttachmentKind
  /** waiting: a máquina não está ligada; ele sobe sozinho quando ela voltar. */
  state: 'sending' | 'waiting' | 'paused' | 'ready' | 'error'; sent: number; error?: string; id?: string; preview?: string
}
type Send = <T>(path: string, body?: object, options?: { signal?: AbortSignal; timeout?: number }) => Promise<T>
interface Created { id: string; chunkSize: number; parts: number; received?: number[] }

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
/** Lê um pedaço do aparelho. O texto do navegador para esta falha é em inglês e fala de permissões; a pessoa só precisa escolher de novo. */
async function readPart(part: Blob, wait: (ms: number) => Promise<void> = pause): Promise<ArrayBuffer> {
  for (let attempt = 0; ; attempt++) {
    try { return await part.arrayBuffer() }
    catch { if (attempt >= 2) throw new Error(tr('O aparelho não deixou ler este arquivo. Escolha-o de novo.')) }
    await wait(300 * 3 ** attempt)
  }
}
/**
 * O arquivo escolhido no Android é só um endereço em outro app, que pode deixar de valer ou mudar de data a qualquer momento, e ler um pedaço
 * falha quando a data muda. Por isso é lido inteiro, e logo. Um vídeo grande não cabe na memória e continua lido por partes.
 */
async function copyOf(file: File): Promise<File> {
  return file.size > COPY_SIZE ? file : new File([await readPart(file)], file.name, { type: file.type, lastModified: file.lastModified })
}

/**
 * Envia um arquivo em partes, até 4 por vez. Para retomar, chame de novo com o mesmo id:
 * só as partes que a máquina ainda não confirmou são enviadas.
 */
export async function sendFile(send: Send, file: Blob & { name: string }, options: { id?: string; signal: AbortSignal; onCreated?(id: string): void; onProgress?(sent: number): void; wait?(ms: number): Promise<void> }): Promise<Attachment> {
  const wait = options.wait ?? pause
  const mime = file.type || 'application/octet-stream'
  let info: Created
  if (options.id) {
    const status = await send<{ state: string; parts: number; received: number[] | number }>('uploads/' + options.id)
    info = { id: options.id, chunkSize: Math.max(1, Math.ceil(file.size / Math.max(1, status.parts) / (1 << 20))) << 20, parts: status.parts, received: Array.isArray(status.received) ? status.received : [] }
    if (status.state === 'ready') return { id: options.id, name: file.name, size: file.size, mime, kind: kindOf(mime) }
  } else {
    info = await send<Created>('uploads', { name: file.name, size: file.size, mime }, { signal: options.signal })
    options.onCreated?.(info.id)
  }
  const done = new Set(info.received ?? [])
  const todo = Array.from({ length: info.parts }, (_, index) => index).filter(index => !done.has(index))
  const partSize = (index: number) => Math.min(info.chunkSize, file.size - index * info.chunkSize)
  let sent = [...done].reduce((sum, index) => sum + partSize(index), 0)
  options.onProgress?.(sent)
  const worker = async () => {
    for (let index = todo.shift(); index !== undefined; index = todo.shift()) {
      const start = index * info.chunkSize
      const data = bytesToBase64(new Uint8Array(await readPart(file.slice(start, start + info.chunkSize), wait)))
      for (let attempt = 0; ; attempt++) {
        options.signal.throwIfAborted()
        try { await send('uploads/' + info.id + '/part', { index, data }, { signal: options.signal, timeout: 60_000 }); break }
        catch (error) {
          const status = error instanceof ApiError ? error.status : 0
          // 4xx não melhora repetindo; rede, 429 e 5xx melhoram.
          if (options.signal.aborted || attempt >= 3 || (status >= 400 && status < 500 && status !== 429)) throw error
          await wait(600 * 2 ** attempt)
        }
      }
      sent += partSize(index)
      options.onProgress?.(sent)
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, Math.max(1, todo.length)) }, worker))
  const ready = await send<Partial<Attachment>>('uploads/' + info.id + '/complete', {}, { signal: options.signal })
  return { id: info.id, name: ready.name ?? file.name, size: ready.size ?? file.size, mime: ready.mime ?? mime, kind: ready.kind ?? kindOf(mime) }
}

/** Os anexos de uma mensagem que saiu do campo e ainda não foi aceita. */
export interface Batch { items: UploadItem[]; home?: string; attachments: Attachment[] }
const lost = () => tr('Este arquivo não está nesta máquina. Anexe de novo.')

/**
 * Fila de anexos de um composer. Um erro fica no próprio arquivo e não atrapalha os outros.
 * Com key, ela acompanha o rascunho do texto: o que já chegou à máquina volta depois de recarregar a página, conferido de novo.
 */
export class UploadList {
  items: UploadItem[] = []
  private listeners = new Set<() => void>()
  private aborts = new Map<string, AbortController>()
  /** A cópia de cada arquivo, começada na escolha. A que falhou sai daqui, e tentar de novo lê outra vez. */
  private copies = new Map<string, Promise<File>>()
  private device: Device | undefined
  /** A máquina dos ids. */
  private home: string | undefined
  private unchecked = false
  private held = false
  private written = ''
  private readonly key: string | undefined

  constructor(key?: string) {
    this.key = key && key + '/anexos'
    if (!this.key) return
    this.written = drafts.get(this.key)
    try {
      const { home, items } = JSON.parse(this.written || '{}') as { home?: string; items?: Pick<UploadItem, 'name' | 'size' | 'mime' | 'kind' | 'id'>[] }
      this.items = (items ?? []).map(({ name, size, mime, kind, id }) => ({ key: uuid(), name, size, mime, kind, id, sent: id ? size : 0, ...(id ? { state: 'ready' } : { state: 'error', error: tr('O envio parou quando a página foi recarregada. Anexe de novo.') }) }))
      this.home = home
      this.unchecked = true
    } catch { /* rascunho estragado: começa vazio */ }
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = () => this.items
  private set(items: UploadItem[]) {
    this.items = items
    for (const listener of this.listeners) listener()
    if (!this.key) return
    const next = items.length ? JSON.stringify({ home: this.home, items: items.map(({ name, size, mime, kind, state, id }) => ({ name, size, mime, kind, ...(state === 'ready' ? { id } : {}) })) }) : ''
    if (next !== this.written) drafts.set(this.key, this.written = next)
  }
  private patch(key: string, change: Partial<UploadItem>) { this.set(this.items.map(item => item.key === key ? { ...item, ...change } : item)) }

  /** Trocar de máquina invalida os ids: os arquivos são enviados de novo para a nova. Sem máquina por um instante, nada muda. */
  use(device: Device | undefined) {
    if (!device) return
    const before = this.home
    this.device = device
    this.home = device.id
    const unchecked = this.unchecked
    this.unchecked = false
    if (before !== undefined && before !== device.id) this.resend(this.items)
    else if (unchecked) for (const item of this.items) void this.check(item)
    // O que entrou antes de haver uma máquina.
    else if (before === undefined) for (const item of this.items) void this.start(item.key)
  }
  /** Com a máquina parada os arquivos esperam aqui, em vez de falharem um a um. */
  hold(on: boolean) {
    if (this.held === on) return
    this.held = on
    const [from, to] = on ? ['sending', 'waiting'] as const : ['waiting', 'sending'] as const, keys = this.items.filter(item => item.state === from).map(item => item.key)
    if (!keys.length) return
    if (on) for (const key of keys) this.aborts.get(key)?.abort()
    this.set(this.items.map(item => keys.includes(item.key) ? { ...item, state: to } : item))
    if (!on) for (const key of keys) void this.start(key)
  }
  private resend(items: UploadItem[]) {
    const keys = new Set(items.map(item => item.key))
    for (const key of keys) this.aborts.get(key)?.abort()
    this.set(this.items.map(item => keys.has(item.key) ? { ...item, id: undefined, sent: 0, state: 'paused' as const } : item))
    for (const key of keys) void this.start(key)
  }
  /** O arquivo que voltou com a página ainda está na máquina? Sem resposta, vale o que se sabia: o envio confere de novo. */
  private async check({ key, id }: UploadItem) {
    if (!id || !this.device || this.held) return
    try { await request(this.device, 'uploads/' + id) }
    catch (error) { if (error instanceof ApiError && (error.status === 404 || error.status === 410)) this.patch(key, { state: 'error', id: undefined, sent: 0, error: lost() }) }
  }

  /** Devolve os motivos dos arquivos recusados. */
  add(files: Iterable<File>): string[] {
    const refused: string[] = []
    for (const file of files) {
      if (this.items.length >= MAX_FILES) { refused.push(tr('O limite é de {{max}} arquivos por mensagem.', { max: MAX_FILES })); break }
      if (file.size > MAX_SIZE) { refused.push(tr('{{name}} passa de {{size}}.', { name: file.name, size: fileSize(MAX_SIZE) })); continue }
      if (!file.size) { refused.push(tr('{{name}} está vazio.', { name: file.name })); continue }
      const mime = file.type || 'application/octet-stream'
      const kind = kindOf(mime)
      const item: UploadItem = { key: uuid(), file, name: file.name || tr('arquivo'), size: file.size, mime, kind, state: 'sending', sent: 0, preview: ['image', 'audio', 'video'].includes(kind) ? URL.createObjectURL(file) : undefined }
      this.set([...this.items, item])
      this.copy(item.key, file).catch(() => { /* Quem envia diz o motivo. */ })
      void this.start(item.key)
    }
    return refused
  }

  private copy(key: string, file: File): Promise<File> {
    const found = this.copies.get(key) ?? copyOf(file)
    this.copies.set(key, found)
    found.catch(() => { if (this.copies.get(key) === found) this.copies.delete(key) })
    return found
  }

  async start(key: string) {
    const item = this.items.find(i => i.key === key)
    const device = this.device
    if (!item || !device || item.state === 'ready') return
    if (!item.file) { this.patch(key, { state: 'error', error: item.error ?? lost() }); return }
    if (this.held) { this.patch(key, { state: 'waiting', error: undefined }); return }
    const abort = new AbortController()
    this.aborts.set(key, abort)
    this.patch(key, { state: 'sending', error: undefined })
    try {
      const file = await this.copy(key, item.file)
      if (abort.signal.aborted) return
      const attachment = await sendFile((path, body, options) => request(device, path, body, options), file, {
        id: item.id, signal: abort.signal, onCreated: id => this.patch(key, { id }), onProgress: sent => this.patch(key, { sent }),
      })
      if (!abort.signal.aborted) this.patch(key, { state: 'ready', sent: item.size, id: attachment.id, kind: attachment.kind })
    } catch (error) {
      if (abort.signal.aborted) return
      const gone = error instanceof ApiError && (error.status === 404 || error.status === 410)
      this.patch(key, { state: 'error', error: errorText(error), ...(gone ? { id: undefined, sent: 0 } : {}) })
    }
  }
  pause(key: string) { this.aborts.get(key)?.abort(); this.patch(key, { state: 'paused' }) }
  remove(key: string) {
    const item = this.items.find(i => i.key === key)
    this.aborts.get(key)?.abort()
    this.copies.delete(key)
    if (item?.preview) URL.revokeObjectURL(item.preview)
    if (item?.id && this.device) void request(this.device, 'uploads/' + item.id + '/cancel', {}).catch(() => {})
    this.set(this.items.filter(i => i.key !== key))
  }
  /** Ao enviar a mensagem os arquivos saem do campo junto com o texto. Se ela não for aceita, giveBack os devolve. */
  take(): Batch {
    for (const { key } of this.items) this.copies.delete(key)
    const batch: Batch = { items: this.items, home: this.home, attachments: this.attachments }
    this.set([])
    return batch
  }
  giveBack({ items, home }: Batch) {
    this.set([...items, ...this.items])
    if (home !== this.home) this.resend(items)
  }
  get attachments(): Attachment[] { return this.items.flatMap(({ id, name, mime, size, kind, state }) => state === 'ready' && id ? [{ id, name, mime, size, kind }] : []) }
}
/** Mensagem aceita: os arquivos já pertencem a ela, então nada é cancelado na máquina. */
export const delivered = ({ items }: Batch) => { for (const item of items) if (item.preview) URL.revokeObjectURL(item.preview) }

const lists = new Map<string, UploadList>()
/** Os anexos de um rascunho. Ficam fora da tela, como o texto: ir a outro lugar e voltar não os perde nem para o envio. */
export function uploadsFor(draftKey: string): UploadList {
  const found = lists.get(draftKey) ?? new UploadList(draftKey)
  lists.set(draftKey, found)
  return found
}
/** Como ao recarregar a página: sobra só o que estava guardado. */
export const forgetUploads = () => lists.clear()

/** Baixa um anexo guardado na máquina, parte por parte. */
export async function fetchAttachment(device: Device, attachment: Pick<Attachment, 'id' | 'mime'>, signal?: AbortSignal): Promise<Blob> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let parts = 1
  let mime = attachment.mime
  for (let part = 0; part < parts; part++) {
    const result = await request<{ data: string; parts: number; mime?: string }>(device, 'uploads/' + encodeURIComponent(attachment.id) + '/content?part=' + part, undefined, { signal, timeout: 60_000 })
    parts = result.parts
    mime = result.mime ?? mime
    chunks.push(Uint8Array.from(atob(result.data), c => c.charCodeAt(0)))
  }
  // SVG e HTML abertos como blob: rodariam na origem do OTG; só tipos passivos mantêm o tipo real.
  const passive = /^(image\/(?!svg)|audio\/|video\/|application\/pdf$)/.test(mime)
  return new Blob(chunks, { type: passive ? mime : 'application/octet-stream' })
}
/** O mesmo, como um endereço blob: para a tela. */
export const downloadAttachment = async (...args: Parameters<typeof fetchAttachment>): Promise<string> => URL.createObjectURL(await fetchAttachment(...args))
