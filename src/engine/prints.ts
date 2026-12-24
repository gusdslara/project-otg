import { randomUUID } from 'node:crypto'
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Data } from '../common.ts'
import { MAX_IMAGE, readPicture, shrink, thumbnail } from '../kanban/evidence.ts'
import { inside } from './guard.ts'

/** Pictures of the card live here, out of the commit and of the PR. */
export const PRINTS = '.otg-prints'
export const MAX_PRINTS = 12
const SIDE = 1600
const MAX_FILE = 25 * 1024 * 1024
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

/** Reads a picture the agent made inside its own folder and prepares it for the board and for the watch. */
export async function printFrom(dir: string, value: unknown): Promise<Data> {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000) throw new Error('Informe o caminho da imagem.')
  const root = realpathSync(dir)
  const asked = resolve(root, value.trim())
  let path: string
  try { path = realpathSync(asked) } catch { throw new Error('Não existe um arquivo em ' + value + '.') }
  // Any link on the way could lead to a file that is not part of the card.
  if (path !== asked || !inside(root, path) || !lstatSync(path).isFile()) throw new Error('A imagem precisa ser um arquivo dentro da pasta do card, sem atalhos.')
  if (lstatSync(path).size > MAX_FILE) throw new Error('A imagem é grande demais.')
  return pack(readFileSync(path))
}

/** The picture and its small version, within the limits of the board. */
export async function pack(data: Buffer): Promise<Data> {
  const picture = readPicture(data)
  const fits = Math.max(picture.width, picture.height) <= SIDE && picture.data.length <= MAX_IMAGE
  const image = fits ? picture : await shrink(picture, SIDE, MAX_IMAGE).catch(() => { throw new Error('Não foi possível reduzir a imagem. Salve com até ' + SIDE + ' px e 1,5 MB.') })
  const thumb = await thumbnail(picture).catch(() => null)
  return { data: image.data.toString('base64'), ...(thumb ? { thumb: thumb.data.toString('base64') } : {}) }
}

/** Lets the reviewer see the pictures of the coder. A link is left behind: it could lead outside the card. */
export function sharePrints(from: string, to: string) {
  const source = join(from, PRINTS), target = join(to, PRINTS)
  if (!lstatSync(source, { throwIfNoEntry: false })?.isDirectory() || lstatSync(target, { throwIfNoEntry: false })) return
  const names = readdirSync(source, { withFileTypes: true }).filter(item => item.isFile() && /\.(png|jpe?g|webp|gif)$/i.test(item.name) && lstatSync(join(source, item.name)).size <= MAX_FILE)
  if (!names.length) return
  mkdirSync(target)
  for (const { name } of names.slice(0, MAX_PRINTS)) copyFileSync(join(source, name), join(target, name))
}

/** Saves a picture sent by the owner where the agent can open it, and returns the path relative to the folder. */
export function keepPrint(dir: string, data: unknown): string {
  const picture = readPicture(Buffer.from(String(data), 'base64'))
  const folder = join(dir, PRINTS)
  mkdirSync(folder, { recursive: true })
  if (realpathSync(folder) !== join(realpathSync(dir), PRINTS)) throw new Error('A pasta de imagens do card é um atalho.')
  const name = 'dono-' + randomUUID().slice(0, 8) + '.' + EXTENSIONS[picture.mime]
  writeFileSync(join(folder, name), picture.data)
  return PRINTS + '/' + name
}
