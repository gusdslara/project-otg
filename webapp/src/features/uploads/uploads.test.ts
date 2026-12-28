import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import * as api from '@/lib/api'
import { sendFile, UploadList } from './uploads'

const MB = 1024 * 1024
const file = (size: number) => new File([new Uint8Array(size)], 'video.mp4', { type: 'video/mp4' })
/** Uma máquina de mentira que guarda as partes, como o servidor. */
function pc(options: { received?: number[]; fail?: (index: number, attempt: number) => Error | undefined; parts?: number } = {}) {
  const parts = new Set(options.received ?? []), attempts = new Map<number, number>(), calls: string[] = []
  let running = 0, most = 0
  const send = async (path: string, body?: object) => {
    calls.push(path)
    if (path === 'uploads') return { id: 'u1', chunkSize: MB, parts: Math.ceil((body as { size: number }).size / MB), received: [] }
    if (path.endsWith('/part')) {
      const { index } = body as { index: number }
      running++; most = Math.max(most, running)
      await new Promise(resolve => setTimeout(resolve, 1))
      running--
      const attempt = (attempts.get(index) ?? 0) + 1; attempts.set(index, attempt)
      const failure = options.fail?.(index, attempt)
      if (failure) throw failure
      parts.add(index)
      return { received: [...parts] }
    }
    if (path.endsWith('/complete')) return { id: 'u1', name: 'video.mp4', mime: 'video/mp4', size: 1, kind: 'video' }
    return { id: 'u1', state: 'open', parts: options.parts ?? 5, received: [...parts] }
  }
  return { send: send as never, parts, attempts, calls, most: () => most }
}
const signal = () => new AbortController().signal
const wait = () => Promise.resolve()

describe('envio em partes', () => {
  it('manda todas as partes, no máximo 4 por vez, e conclui', async () => {
    const server = pc(); const progress = vi.fn()
    await expect(sendFile(server.send, file(6.5 * MB), { signal: signal(), onProgress: progress, wait })).resolves.toMatchObject({ id: 'u1', kind: 'video' })
    expect([...server.parts].sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(server.most()).toBeLessThanOrEqual(4)
    expect(progress).toHaveBeenLastCalledWith(6.5 * MB)
  })
  it('retoma só com o que falta', async () => {
    const server = pc({ received: [0, 1, 3] })
    await sendFile(server.send, file(5 * MB), { id: 'u1', signal: signal(), wait })
    expect([...server.attempts.keys()].sort()).toEqual([2, 4])
    expect(server.calls).not.toContain('uploads')
  })
  it('repete uma parte que falhou na rede', async () => {
    const server = pc({ fail: (index, attempt) => index === 1 && attempt < 3 ? new ApiError('rede', 0) : undefined })
    await sendFile(server.send, file(2 * MB), { signal: signal(), wait })
    expect(server.attempts.get(1)).toBe(3)
  })
  it('não insiste quando o PC recusa a parte', async () => {
    const server = pc({ fail: () => new ApiError('Parte inválida.', 400) })
    await expect(sendFile(server.send, file(MB), { signal: signal(), wait })).rejects.toThrow('Parte inválida.')
    expect(server.attempts.get(0)).toBe(1)
  })
  it('para ao cancelar', async () => {
    const abort = new AbortController(); const server = pc()
    const sending = sendFile(server.send, file(20 * MB), { signal: abort.signal, onProgress: sent => { if (sent >= 2 * MB) abort.abort() }, wait })
    await expect(sending).rejects.toThrow()
    expect(server.parts.size).toBeLessThan(20)
    expect(server.calls.some(c => c.endsWith('/complete'))).toBe(false)
  })
})

describe('arquivo que o Android deixa de entregar', () => {
  const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'tk' }
  const machine = () => { const server = pc(); vi.spyOn(api, 'request').mockImplementation(((_device: unknown, path: string, body?: object) => (server.send as (path: string, body?: object) => Promise<unknown>)(path, body)) as never); return server }
  const photo = (name = 'foto.jpg') => new File([new Uint8Array(10)], name, { type: 'image/jpeg' })
  const refuse = () => Promise.reject(new DOMException('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.', 'NotReadableError'))
  const list = () => { Object.assign(URL, { createObjectURL: () => 'blob:previa', revokeObjectURL: () => {} }); return new UploadList() }

  it('é lido na escolha, antes de falar com a máquina: perder o acesso depois não derruba o envio', async () => {
    machine()
    const uploads = list(), files = [photo('a.jpg'), photo('b.jpg')]
    uploads.add(files)
    for (const one of files) { one.arrayBuffer = refuse; one.slice = () => Object.assign(new Blob(), { arrayBuffer: refuse }) }
    uploads.use(device)
    await vi.waitFor(() => expect(uploads.items.map(item => item.state)).toEqual(['ready', 'ready']))
  })
  it('uma falha passageira é lida de novo', async () => {
    machine()
    const uploads = list(), file = photo(), real = file.arrayBuffer.bind(file)
    let times = 0
    file.arrayBuffer = () => times++ ? real() : refuse()
    uploads.use(device); uploads.add([file])
    await vi.waitFor(() => expect(uploads.items[0]!.state).toBe('ready'), 3000)
  })
  it('sem jeito de ler, o motivo sai em português, o outro arquivo vai e tentar de novo lê outra vez', async () => {
    machine()
    const uploads = list(), file = photo('a.jpg'), real = file.arrayBuffer.bind(file)
    file.arrayBuffer = refuse
    uploads.use(device); uploads.add([file, photo('b.jpg')])
    await vi.waitFor(() => expect(uploads.items.map(item => item.state)).toEqual(['error', 'ready']), 4000)
    expect(uploads.items[0]!.error).toBe('O aparelho não deixou ler este arquivo. Escolha-o de novo.')
    file.arrayBuffer = real
    await uploads.start(uploads.items[0]!.key)
    expect(uploads.items[0]!.state).toBe('ready')
  })
})
