// PNG de exemplo gerado na hora: o simulador não guarda imagens em disco.
import { deflateSync } from 'node:zlib'

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  let crc = 0xffffffff
  for (const byte of body) crc = CRC[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  const head = Buffer.alloc(4), tail = Buffer.alloc(4)
  head.writeUInt32BE(data.length); tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
  return Buffer.concat([head, body, tail])
}

export type Rgb = [number, number, number]
/** Um PNG RGB de verdade, que qualquer navegador e o ffmpeg abrem. paint devolve a cor de cada ponto. */
export function png(width: number, height: number, paint: (x: number, y: number) => Rgb): Buffer {
  const row = width * 3 + 1, raw = Buffer.alloc(row * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(paint(x, y), y * row + 1 + x * 3)
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())])
}

/** Tipo e tamanho lidos dos bytes, como o servidor faz: o que quem enviou declarou não vale. */
export function pictureSize(data: Buffer): { mime: string; width: number; height: number } | undefined {
  const tag = data.toString('latin1', 0, 12)
  if (data.length < 30) return
  if (tag.startsWith('\x89PNG')) return { mime: 'image/png', width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
  if (tag.startsWith('GIF8')) return { mime: 'image/gif', width: data.readUInt16LE(6), height: data.readUInt16LE(8) }
  if (tag.startsWith('RIFF') && tag.endsWith('WEBP')) {
    const kind = data.toString('latin1', 12, 16)
    if (kind === 'VP8X') return { mime: 'image/webp', width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 }
    if (kind === 'VP8L') { const bits = data.readUInt32LE(21); return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 } }
    return kind === 'VP8 ' ? { mime: 'image/webp', width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff } : undefined
  }
  if (data[0] !== 0xff || data[1] !== 0xd8) return
  for (let at = 2; at + 9 < data.length;) {
    const marker = data[at + 1]!
    if (data[at] !== 0xff) return
    if (marker === 0xff) { at++; continue }
    // Início de quadro, menos os três códigos da faixa que significam outra coisa.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { mime: 'image/jpeg', width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) }
    at += 2 + data.readUInt16BE(at + 2)
  }
}

/** Uma "tela" de aplicativo desenhada com faixas e blocos, para o visualizador ter o que ampliar. */
export function screenshot(width: number, height: number, accent: Rgb, dark = false): Buffer {
  const [back, card, line]: Rgb[] = dark ? [[24, 26, 31], [38, 41, 48], [70, 74, 84]] : [[244, 245, 247], [255, 255, 255], [214, 217, 223]]
  const bar = Math.round(height * 0.09), pad = Math.round(width * 0.06)
  return png(width, height, (x, y) => {
    if (y < bar) return accent
    const inside = x > pad && x < width - pad
    const block = Math.floor((y - bar) / (height * 0.15))
    const at = (y - bar) % (height * 0.15)
    if (!inside || at < height * 0.03) return back
    if (at < height * 0.05 && x < width * (0.35 + block * 0.08)) return line
    if (at > height * 0.11 && at < height * 0.13 && x > width * 0.62) return accent
    return card
  })
}
