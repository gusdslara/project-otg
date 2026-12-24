import { execFile } from 'node:child_process'
import { HttpError } from '../common.ts'
import { sniff } from '../uploads.ts'

export const MAX_IMAGE = 1_572_864
export const MAX_THUMB = 61_440
const THUMB_SIDE = 320
const MAX_PIXELS = 60_000_000

export type Picture = { data: Buffer; mime: string; width: number; height: number }

function jpegSize(data: Buffer): [number, number] | undefined {
  for (let at = 2; at + 9 < data.length;) {
    if (data[at] !== 0xff) return
    const marker = data[at + 1]
    if (marker === 0xff) { at++; continue }
    // Start of frame, except the three codes in the range that mean something else.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)]
    at += 2 + data.readUInt16BE(at + 2)
  }
}

function webpSize(data: Buffer): [number, number] | undefined {
  if (data.length < 30) return
  const kind = data.toString('latin1', 12, 16)
  if (kind === 'VP8X') return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1]
  if (kind === 'VP8L') { const bits = data.readUInt32LE(21); return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1] }
  if (kind === 'VP8 ') return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff]
}

/** Type and size read from the bytes. What the sender declared is never trusted. */
export function readPicture(data: Buffer): Picture {
  const mime = sniff(data.subarray(0, 16))
  const size = data.length < 26 ? undefined : mime === 'image/png' ? [data.readUInt32BE(16), data.readUInt32BE(20)] : mime === 'image/gif' ? [data.readUInt16LE(6), data.readUInt16LE(8)]
    : mime === 'image/jpeg' ? jpegSize(data) : mime === 'image/webp' ? webpSize(data) : undefined
  if (!mime || !size) throw new HttpError(400, 'O arquivo não é uma imagem PNG, JPEG, WebP ou GIF válida.')
  const [width, height] = size
  if (!width || !height || width > 20_000 || height > 20_000 || width * height > MAX_PIXELS) throw new HttpError(400, 'As dimensões da imagem não são aceitas.')
  return { data, mime, width, height }
}

export function decodePicture(value: unknown, max = MAX_IMAGE): Picture {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new HttpError(400, 'Imagem inválida.')
  const data = Buffer.from(value, 'base64')
  if (data.length > max) throw new HttpError(413, 'A imagem passa do limite de ' + (max / 1_048_576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB.')
  return readPicture(data)
}

/** Through pipes only: the relay runs with a read-only disk. */
const convert = (data: Buffer, side: number, quality: number) => new Promise<Buffer>((resolve, reject) => {
  const child = execFile('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-map_metadata', '-1', '-vf', 'scale=' + side + ':' + side + ':force_original_aspect_ratio=decrease',
    '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', String(quality), '-f', 'image2pipe', 'pipe:1'], { encoding: 'buffer', timeout: 20_000, maxBuffer: 32 * 1024 * 1024 },
  (error, stdout) => { if (error || !stdout.length) reject(error ?? new Error('ffmpeg não devolveu a imagem.')); else resolve(stdout) })
  child.stdin!.on('error', () => {})
  child.stdin!.end(data)
})

/** JPEG without metadata that fits both limits, or an error when ffmpeg is missing or cannot read it. Never enlarges. */
export async function shrink(picture: Picture, side: number, max: number): Promise<Picture> {
  const largest = Math.min(side, Math.max(picture.width, picture.height))
  for (const [scale, quality] of [[1, 3], [1, 6], [1, 12], [0.7, 12], [0.45, 16]]) {
    const data = await convert(picture.data, Math.max(1, Math.round(largest * scale)), quality)
    if (data.length <= max) return readPicture(data)
  }
  throw new HttpError(413, 'Não foi possível reduzir a imagem ao tamanho aceito.')
}

export const thumbnail = (picture: Picture) => shrink(picture, THUMB_SIDE, MAX_THUMB)
