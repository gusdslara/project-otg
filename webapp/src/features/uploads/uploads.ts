import { request, ApiError, errorText } from '@/lib/api'
import type { Attachment, AttachmentKind, Device } from '@/lib/types'
import { bytesToBase64, uuid } from '@/lib/utils'

export const MAX_SIZE = 200 * 1024 * 1024
export const MAX_FILES = 10
const PARALLEL = 4

export const kindOf = (mime: string): AttachmentKind =>
  mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : mime === 'application/pdf' ? 'pdf' : 'file'

export interface UploadItem {
  key: string; file: File; name: string; size: number; mime: string; kind: AttachmentKind
  state: 'sending' | 'paused' | 'ready' | 'error'; sent: number; error?: string; id?: string; preview?: string
}
type Send = <T>(path: string, body?: object, options?: { signal?: AbortSignal; timeout?: number }) => Promise<T>
interface Created { id: string; chunkSize: number; parts: number; received?: number[] }

/**
 * Envia um arquivo em partes, até 4 por vez. Para retomar, chame de novo com o mesmo id:
 * só as partes que o PC ainda não confirmou são enviadas.
 */
export async function sendFile(send: Send, file: Blob & { name: string }, options: { id?: string; signal: AbortSignal; onCreated?(id: string): void; onProgress?(sent: number): void; wait?(ms: number): Promise<void> }): Promise<Attachment> {
  const wait = options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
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
      const data = bytesToBase64(new Uint8Array(await file.slice(start, start + info.chunkSize).arrayBuffer()))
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

/** Fila de anexos de um composer. Um erro fica no próprio arquivo e não atrapalha os outros. */
export class UploadList {
  items: UploadItem[] = []
  private listeners = new Set<() => void>()
  private aborts = new Map<string, AbortController>()
  private device: Device | undefined

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = () => this.items
  private set(items: UploadItem[]) { this.items = items; for (const listener of this.listeners) listener() }
  private patch(key: string, change: Partial<UploadItem>) { this.set(this.items.map(item => item.key === key ? { ...item, ...change } : item)) }

  /** Trocar de PC invalida os ids: os arquivos são enviados de novo para o PC novo. */
  use(device: Device | undefined) {
    if (this.device?.id === device?.id) { this.device = device; return }
    const had = this.device !== undefined
    this.device = device
    if (!had || !this.items.length) return
    for (const abort of this.aborts.values()) abort.abort()
    this.set(this.items.map(item => ({ ...item, id: undefined, sent: 0, state: 'paused' as const })))
    for (const item of this.items) void this.start(item.key)
  }

  /** Devolve os motivos dos arquivos recusados. */
  add(files: Iterable<File>): string[] {
    const refused: string[] = []
    for (const file of files) {
      if (this.items.length >= MAX_FILES) { refused.push('O limite é de ' + MAX_FILES + ' arquivos por mensagem.'); break }
      if (file.size > MAX_SIZE) { refused.push(file.name + ' passa de 200 MB.'); continue }
      if (!file.size) { refused.push(file.name + ' está vazio.'); continue }
      const mime = file.type || 'application/octet-stream'
      const kind = kindOf(mime)
      const item: UploadItem = { key: uuid(), file, name: file.name || 'arquivo', size: file.size, mime, kind, state: 'sending', sent: 0, preview: ['image', 'audio', 'video'].includes(kind) ? URL.createObjectURL(file) : undefined }
      this.set([...this.items, item])
      void this.start(item.key)
    }
    return refused
  }

  async start(key: string) {
    const item = this.items.find(i => i.key === key)
    const device = this.device
    if (!item || !device || item.state === 'ready') return
    const abort = new AbortController()
    this.aborts.set(key, abort)
    this.patch(key, { state: 'sending', error: undefined })
    try {
      const file = Object.assign(item.file, {})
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
    if (item?.preview) URL.revokeObjectURL(item.preview)
    if (item?.id && this.device) void request(this.device, 'uploads/' + item.id + '/cancel', {}).catch(() => {})
    this.set(this.items.filter(i => i.key !== key))
  }
  /** Depois de enviar a mensagem: os arquivos já pertencem a ela, então nada é cancelado no PC. */
  clear() { for (const item of this.items) if (item.preview) URL.revokeObjectURL(item.preview); this.set([]) }
  get ready() { return this.items.every(item => item.state === 'ready') }
  get attachments(): Attachment[] { return this.items.flatMap(({ id, name, mime, size, kind, state }) => state === 'ready' && id ? [{ id, name, mime, size, kind }] : []) }
}

/** Baixa um anexo guardado no PC, parte por parte, e devolve um endereço blob: para a tela. */
export async function downloadAttachment(device: Device, attachment: Pick<Attachment, 'id' | 'mime'>, signal?: AbortSignal): Promise<string> {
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
  return URL.createObjectURL(new Blob(chunks, { type: passive ? mime : 'application/octet-stream' }))
}
