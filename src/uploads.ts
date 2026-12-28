import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { HttpError, id as validId, string, type Data } from './common.ts'
import type { Store } from './store.ts'

const exec = promisify(execFile)
export const CHUNK = 1024 * 1024
const MAX_FILE = 200 * CHUNK
const MAX_TOTAL = 5 * 1024 * CHUNK
const OPEN_TTL = 24 * 3_600_000
const READY_TTL = 30 * 24 * 3_600_000

export type Attachment = { id: string; name: string; mime: string; size: number; kind: 'image' | 'audio' | 'video' | 'pdf' | 'file' }
export type LocalAttachment = Attachment & { path: string }

const kindOf = (mime: string): Attachment['kind'] => mime === 'application/pdf' ? 'pdf'
  : /^image\/(png|jpeg|gif|webp)$/.test(mime) ? 'image' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : 'file'

/** What the bytes say, for the formats that are sent to a model as media. The declared type is not trusted for those. */
export function sniff(head: Buffer): string | undefined {
  const hex = head.toString('hex'), text = head.toString('latin1')
  if (hex.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (hex.startsWith('ffd8ff')) return 'image/jpeg'
  if (/^GIF8[79]a/.test(text)) return 'image/gif'
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'image/webp'
  if (text.startsWith('%PDF-')) return 'application/pdf'
}

export function createUploads(store: Store, root: string, changed: (row: Data) => void = () => {}) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const folder = (id: string) => join(root, id)
  const partial = (id: string) => join(folder(id), 'parcial')
  const final = (row: Data) => join(folder(row.id), row.file)
  const received = (row: Data): number[] => JSON.parse(row.received)
  const partsOf = (row: Data) => Math.max(1, Math.ceil(row.size / CHUNK))
  const attachment = (row: Data): Attachment => ({ id: row.id, name: row.name, mime: row.mime, size: row.size, kind: row.kind })

  function row(id: unknown): Data {
    const found = store.upload(validId(id, 'Anexo'))
    if (!found) throw new HttpError(404, 'Anexo não encontrado ou expirado.')
    return found
  }

  function discard(id: string) {
    rmSync(folder(id), { recursive: true, force: true })
    store.removeUpload(id)
  }

  function sweep() {
    for (const item of store.uploads()) {
      if (Date.now() - item.updated > (item.state === 'open' ? OPEN_TTL : READY_TTL)) discard(item.id)
    }
  }

  function open(data: Data, owner: string | null = null) {
    sweep()
    // Besides control characters, the ones that break the line or turn the reading direction: the name is shown to people and written to the agent. Emoji need the joiner.
    const name = string(data.name, 'Nome do arquivo', 255).replace(/[\p{Cc}\p{Zl}\p{Zp}/\\]|(?!\u{200d})\p{Cf}/gu, '_')
    if (!Number.isSafeInteger(data.size) || data.size < 1 || data.size > MAX_FILE) throw new HttpError(413, 'O arquivo deve ter até 200 MB.')
    const mime = typeof data.mime === 'string' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(data.mime) ? data.mime.toLowerCase() : 'application/octet-stream'
    if (data.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(String(data.sha256))) throw new HttpError(400, 'SHA-256 inválido.')
    if (store.uploads().reduce((sum, item) => sum + item.size, 0) + data.size > MAX_TOTAL) throw new HttpError(507, 'O espaço de anexos desta máquina está cheio.')
    const extension = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0].toLowerCase() ?? ''
    const entry = { id: randomUUID(), name, mime, size: data.size, kind: kindOf(mime), state: 'open', received: '[]', sha256: data.sha256 ?? null, file: 'arquivo' + extension, updated: Date.now(), owner }
    mkdirSync(folder(entry.id), { mode: 0o700 })
    store.saveUpload(entry)
    return { id: entry.id, chunkSize: CHUNK, parts: partsOf(entry), received: [] }
  }

  function part(id: string, data: Data) {
    const entry = row(id)
    if (entry.state !== 'open') return { received: received(entry) }
    const index = data.index
    const parts = partsOf(entry)
    if (!Number.isSafeInteger(index) || index < 0 || index >= parts) throw new HttpError(400, 'Parte inválida.')
    const bytes = Buffer.from(string(data.data, 'Conteúdo', 1_500_000), 'base64')
    if (bytes.length !== (index === parts - 1 ? entry.size - index * CHUNK : CHUNK)) throw new HttpError(400, 'Tamanho da parte incorreto.')
    const file = openSync(partial(entry.id), existsSync(partial(entry.id)) ? 'r+' : 'w', 0o600)
    try { writeSync(file, bytes, 0, bytes.length, index * CHUNK) } finally { closeSync(file) }
    const done = [...new Set([...received(entry), index])].sort((a, b) => a - b)
    store.saveUpload({ ...entry, received: JSON.stringify(done), updated: Date.now() })
    changed({ id: entry.id, received: done.length, size: entry.size, state: 'open' })
    return { received: done }
  }

  function complete(id: string) {
    const entry = row(id)
    if (entry.state === 'ready') return attachment(entry)
    if (received(entry).length !== partsOf(entry)) throw new HttpError(409, 'Ainda faltam partes do arquivo.')
    const hash = createHash('sha256')
    const head = Buffer.alloc(16)
    const file = openSync(partial(entry.id), 'r')
    try {
      const buffer = Buffer.alloc(CHUNK)
      readSync(file, head, 0, 16, 0)
      for (let at = 0, size = 0; (size = readSync(file, buffer, 0, CHUNK, at)) > 0; at += size) hash.update(buffer.subarray(0, size))
    } finally { closeSync(file) }
    if (entry.sha256 && hash.digest('hex') !== entry.sha256) {
      store.saveUpload({ ...entry, received: '[]', updated: Date.now() })
      throw new HttpError(422, 'O arquivo chegou diferente do original. Envie de novo.')
    }
    const mime = sniff(head) ?? (['image', 'pdf'].includes(kindOf(entry.mime)) ? 'application/octet-stream' : entry.mime)
    const next = { ...entry, mime, kind: kindOf(mime), state: 'ready', updated: Date.now() }
    renameSync(partial(entry.id), final(next))
    store.saveUpload(next)
    changed({ id: entry.id, received: partsOf(entry), size: entry.size, state: 'ready' })
    return attachment(next)
  }

  function content(id: string, value: unknown) {
    const entry = row(id)
    if (entry.state !== 'ready') throw new HttpError(409, 'O anexo ainda não terminou de chegar.')
    const index = Number(value ?? 0), parts = partsOf(entry)
    if (!Number.isSafeInteger(index) || index < 0 || index >= parts) throw new HttpError(400, 'Parte inválida.')
    const file = openSync(final(entry), 'r')
    try {
      const buffer = Buffer.alloc(CHUNK)
      const size = readSync(file, buffer, 0, CHUNK, index * CHUNK)
      return { data: buffer.subarray(0, size).toString('base64'), part: index, parts, mime: entry.mime }
    } finally { closeSync(file) }
  }

  function status(id: string) {
    const entry = row(id)
    return { ...attachment(entry), state: entry.state, parts: partsOf(entry), received: received(entry) }
  }

  function use(ids: unknown): LocalAttachment[] {
    if (ids === undefined || ids === null) return []
    if (!Array.isArray(ids) || ids.length > 10) throw new HttpError(400, 'Envie até 10 anexos por mensagem.')
    return ids.map(id => {
      const entry = row(id)
      if (entry.state !== 'ready') throw new HttpError(409, `O anexo “${entry.name}” ainda não terminou de chegar.`)
      store.saveUpload({ ...entry, updated: Date.now() })
      return { ...attachment(entry), path: final(entry) }
    })
  }

  return { open, part, complete, content, status, use, sweep, cancel: (id: string) => { discard(row(id).id); return { ok: true } } }
}

/**
 * What ffmpeg may open from a file somebody sent. Lists of addresses (HLS, DASH, concat) are left out, and "file" is the only way in:
 * a video that points somewhere else reaches neither the network nor other files of this machine.
 */
const LOCAL_ONLY = ['-protocol_whitelist', 'file', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,ogg,wav,w64,mp3,flac,aac,mpegts,mpeg,mpegvideo,h264,hevc,m4v,flv,asf,amr,amrnb,amrwb,aiff,caf,au']
/** Seconds of sound or video. Throws when the content is not a media file complete in itself. */
export async function localMedia(path: string): Promise<number> {
  const { stdout } = await exec('ffprobe', ['-v', 'error', ...LOCAL_ONLY, '-show_entries', 'format=duration', '-of', 'csv=p=0', path], { timeout: 20_000 })
  return Math.max(1, Number(stdout.trim()) || 1)
}

/** Up to eight evenly spaced frames, for agents that read images and not video. */
export async function videoFrames(path: string): Promise<Buffer[]> {
  const target = path + '.quadros'
  mkdirSync(target, { recursive: true, mode: 0o700 })
  try {
    const seconds = await localMedia(path)
    await exec('ffmpeg', ['-v', 'error', '-y', ...LOCAL_ONLY, '-i', path, '-vf', `fps=${8 / seconds},scale='min(1280,iw)':-2`, '-frames:v', '8', join(target, '%02d.jpg')], { timeout: 120_000 })
    return Array.from({ length: 8 }, (_, i) => join(target, String(i + 1).padStart(2, '0') + '.jpg')).filter(file => existsSync(file)).map(file => readFileSync(file))
  } finally { rmSync(target, { recursive: true, force: true }) }
}

/** Text that tells an agent where the files are on this machine. */
export function withPaths(text: string, items: LocalAttachment[], note = ''): string {
  if (!items.length) return text
  const list = items.map(item => `- ${item.name} (${item.mime}): ${item.path}`).join('\n')
  return [text, 'Anexos salvos nesta máquina:\n' + list, note].filter(Boolean).join('\n\n')
}

/** What an agent that reads only text and pictures can use from sound and video: the frames of each video, and what was said. */
export type Heard = { frames: Map<string, Buffer[]>; note: string }
export async function hear(items: LocalAttachment[], transcribe?: (item: LocalAttachment) => Promise<string>): Promise<Heard> {
  const frames = new Map<string, Buffer[]>(), notes: string[] = []
  for (const item of items) {
    if (item.kind === 'video') {
      const found = await videoFrames(item.path).catch(() => [])
      frames.set(item.id, found)
      notes.push(found.length ? `${found.length} quadros de “${item.name}” seguem como imagens, em ordem.` : `Não foi possível extrair quadros de “${item.name}”.`)
    }
    if (item.kind === 'audio' || item.kind === 'video') {
      const transcript = await transcribe?.(item).catch(() => undefined)
      notes.push(transcript ? `Transcrição de “${item.name}”:\n${transcript}` : transcript === '' ? `Nenhuma fala foi ouvida em “${item.name}”.` : `O áudio de “${item.name}” não foi transcrito.`)
    }
  }
  return { frames, note: notes.join('\n\n') }
}

/** Claude reads images and PDFs directly. */
export function claudeContent(text: string, items: LocalAttachment[], heard?: Heard): string | Data[] {
  if (!items.length) return text
  const blocks: Data[] = []
  const base64 = (type: string, media_type: string, bytes: Buffer) => ({ type, source: { type: 'base64', media_type, data: bytes.toString('base64') } })
  for (const item of items) {
    if (item.kind === 'image' && item.size <= 5 * CHUNK) blocks.push(base64('image', item.mime, readFileSync(item.path)))
    else if (item.kind === 'pdf' && item.size <= 20 * CHUNK) blocks.push(base64('document', item.mime, readFileSync(item.path)))
    for (const frame of heard?.frames.get(item.id) ?? []) blocks.push(base64('image', 'image/jpeg', frame))
  }
  return [...blocks, { type: 'text', text: withPaths(text, items, heard?.note) }]
}

/** Codex opens images by path; the other files are only named, for it to read with its own tools. */
export function codexContent(text: string, items: LocalAttachment[], heard?: Heard): Data[] {
  const pictures = items.flatMap((item): Data[] => item.kind === 'image' ? [{ type: 'localImage', path: item.path }]
    : (heard?.frames.get(item.id) ?? []).map(frame => ({ type: 'image', url: 'data:image/jpeg;base64,' + frame.toString('base64') })))
  return [...pictures, { type: 'text', text: withPaths(text, items, heard?.note), text_elements: [] }]
}

/** ACP blocks, limited to what the agent announced in `promptCapabilities`. */
export function acpContent(text: string, items: LocalAttachment[], capabilities: Data = {}, heard?: Heard): Data[] {
  const blocks: Data[] = []
  let budget = 28 * CHUNK
  for (const item of items) {
    const encoded = Math.ceil(item.size * 4 / 3)
    const fits = item.size <= 20 * CHUNK && encoded <= budget
    const data = () => { budget -= encoded; return readFileSync(item.path).toString('base64') }
    const uri = 'file://' + encodeURI(item.path)
    if (fits && item.kind === 'image' && capabilities.image) blocks.push({ type: 'image', mimeType: item.mime, data: data() })
    else if (fits && item.kind === 'audio' && capabilities.audio) blocks.push({ type: 'audio', mimeType: item.mime, data: data() })
    else if (fits && ['video', 'pdf'].includes(item.kind) && capabilities.embeddedContext) blocks.push({ type: 'resource', resource: { uri, mimeType: item.mime, blob: data() } })
    else blocks.push({ type: 'resource_link', uri, name: item.name, mimeType: item.mime, size: item.size })
    if (capabilities.image) for (const frame of heard?.frames.get(item.id) ?? []) blocks.push({ type: 'image', mimeType: 'image/jpeg', data: frame.toString('base64') })
  }
  return [...blocks, { type: 'text', text: withPaths(text, items, heard?.note) }]
}
