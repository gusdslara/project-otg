import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { json } from '@/test/helpers'
import { evidenceImage, fileName, uploadImage } from './images'

const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'segredo' }
const pixel = 'iVBORw0KGgo='
beforeEach(() => { fetcher.mockReset(); vi.stubGlobal('fetch', fetcher); Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:feito') }) })
afterEach(() => { vi.unstubAllGlobals() })
const auth = (call: number) => (fetcher.mock.calls[call]![1].headers as Record<string, string>).Authorization

it('a miniatura de um anexo vem do PC com o Bearer, como data: URL', async () => {
  fetcher.mockResolvedValueOnce(json({ data: pixel, mime: 'image/png', width: 320, height: 180 }))
  const image = uploadImage(device, { id: 'a1', name: 'tela.png', mime: 'image/png' })
  expect(await image.thumb()).toBe('data:image/png;base64,' + pixel)
  expect(fetcher.mock.calls[0]![0]).toBe('/pc/casa/v1/uploads/a1/content?size=thumb')
  expect(auth(0)).toBe('Bearer segredo')
  expect(image.key).toBe('upload:casa:a1')
})
it('PC antigo ignora size=thumb: a parte única serve; um arquivo em várias partes é baixado inteiro', async () => {
  fetcher.mockResolvedValueOnce(json({ data: pixel, part: 0, parts: 1, mime: 'image/jpeg' }))
  expect(await uploadImage(device, { id: 'a1', name: 'foto.jpg', mime: 'image/jpeg' }).thumb()).toBe('data:image/jpeg;base64,' + pixel)
  fetcher.mockReset()
  fetcher.mockImplementation(url => Promise.resolve(json({ data: pixel, part: Number(new URL(url, 'http://x').searchParams.get('part') ?? 0), parts: 2, mime: 'image/png' })))
  expect(await uploadImage(device, { id: 'a2', name: 'grande.png', mime: 'image/png' }).thumb()).toBe('blob:feito')
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/pc/casa/v1/uploads/a2/content?size=thumb', '/pc/casa/v1/uploads/a2/content?part=0', '/pc/casa/v1/uploads/a2/content?part=1'])
})
it('print de card vem do relay, sem PC no caminho, em miniatura e inteiro', async () => {
  fetcher.mockImplementation(() => Promise.resolve(json({ data: pixel, mime: 'image/webp', width: 720, height: 1560 })))
  const image = evidenceImage(device, { id: 'ev 1', width: 720, height: 1560, caption: 'Tela de login', mime: 'image/webp' })
  expect(image).toMatchObject({ key: 'evidence:ev 1', name: 'Tela de login', caption: 'Tela de login', width: 720, height: 1560 })
  expect(await image.thumb()).toBe('data:image/webp;base64,' + pixel)
  expect(await image.full()).toBe('blob:feito')
  expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/v1/kanban/evidence/ev%201?size=thumb', '/v1/kanban/evidence/ev%201?size=full'])
  expect(auth(1)).toBe('Bearer segredo')
})
it('SVG e HTML nunca viram imagem na origem do OTG', async () => {
  fetcher.mockImplementation(() => Promise.resolve(json({ data: btoa('<svg onload="alert(1)"/>'), mime: 'image/svg+xml', width: 1, height: 1 })))
  const image = evidenceImage(device, { id: 'e2', width: 1, height: 1, mime: 'image/svg+xml' })
  await expect(image.thumb()).rejects.toThrow('Formato de imagem não suportado.')
  await image.full()
  const blob = vi.mocked(URL.createObjectURL).mock.calls.at(-1)![0] as Blob
  expect(blob.type).toBe('application/octet-stream')
})
it('nome para salvar ganha a extensão do tipo e perde o que não pode estar num nome de arquivo', () => {
  expect(fileName({ name: 'Tela de login', mime: 'image/jpeg' })).toBe('Tela de login.jpg')
  expect(fileName({ name: 'print.png', mime: 'image/png' })).toBe('print.png')
  expect(fileName({ name: 'a/b:c', mime: 'image/webp' })).toBe('a b c.webp')
  expect(fileName({ name: '///', mime: 'image/svg+xml' })).toBe('imagem')
})
