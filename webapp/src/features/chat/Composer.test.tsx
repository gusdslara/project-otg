import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { Attachment } from '@/lib/types'
import { forgetUploads } from '@/features/uploads/uploads'
import { mount } from '@/test/render'
import { Composer } from './Composer'
import * as recorder from './recorder'

class FakeRecognition {
  static last: FakeRecognition
  lang = ''; continuous = false; interimResults = false
  onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onerror: ((event: { error: string }) => void) | null = null; onend: (() => void) | null = null
  start = vi.fn(() => this.onstart?.()); abort = vi.fn()
  stop = vi.fn(() => this.onend?.())
  constructor() { FakeRecognition.last = this }
  say(text: string, isFinal = false) { act(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] })) }
}
const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mensagem' })
const composer = (onSend: (message: { text: string; attachments: Attachment[] }) => Promise<void>) => mount(<Composer draftKey="otg-draft/casa/s1" device={device} placeholder="Escreva" label="Mensagem" onSend={onSend} />)
beforeEach(() => { Object.assign(window, { webkitSpeechRecognition: FakeRecognition }) })
afterEach(() => { Reflect.deleteProperty(window, 'webkitSpeechRecognition'); forgetUploads() })

it('enviar com o ditado ouvindo encerra a escuta: a fala que chega depois não volta ao campo nem é enviada de novo', async () => {
  const onSend = vi.fn(() => Promise.resolve())
  composer(onSend)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  FakeRecognition.last.say('corrija o teste')
  expect(box()).toHaveValue('corrija o teste')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  expect(onSend).toHaveBeenCalledWith({ text: 'corrija o teste', attachments: [], now: false })
  expect(FakeRecognition.last.abort).toHaveBeenCalled()
  // O reconhecedor ainda entrega o que tinha ouvido.
  FakeRecognition.last.say('corrija o teste do relay', true)
  act(() => FakeRecognition.last.onend?.())
  expect(box()).toHaveValue('')
  expect(localStorage.getItem('otg-draft/casa/s1')).toBeNull()
  expect(sessionStorage.getItem('otg-draft/casa/s1')).toBeNull()
  expect(screen.getByRole('button', { name: 'Ditar' })).toHaveAttribute('aria-pressed', 'false')
})
it('o rascunho da conversa é durável: fica no localStorage, volta ao reabrir a tela e some ao enviar', async () => {
  const onSend = vi.fn(() => Promise.resolve())
  const first = composer(onSend)
  await userEvent.type(box(), 'ideia pela metade')
  expect(localStorage.getItem('otg-draft/casa/s1')).toBe('ideia pela metade')
  // Nunca no sessionStorage: o app Android copia tudo o que está lá e devolveria um rascunho já enviado.
  expect(sessionStorage.getItem('otg-draft/casa/s1')).toBeNull()
  first.unmount()
  // Outra aba ou o navegador reaberto: o sessionStorage começa vazio.
  sessionStorage.clear()
  composer(onSend)
  expect(box()).toHaveValue('ideia pela metade')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  expect(onSend).toHaveBeenCalledWith({ text: 'ideia pela metade', attachments: [], now: false })
  expect(localStorage.getItem('otg-draft/casa/s1')).toBeNull()
})
it('rascunho que o app Android devolveu ao sessionStorage muda para o localStorage e, enviado, não volta', async () => {
  sessionStorage.setItem('otg-draft/casa/s1', 'guardado pelo app')
  const onSend = vi.fn(() => Promise.resolve())
  const first = composer(onSend)
  expect(box()).toHaveValue('guardado pelo app')
  expect(sessionStorage.getItem('otg-draft/casa/s1')).toBeNull()
  expect(localStorage.getItem('otg-draft/casa/s1')).toBe('guardado pelo app')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  first.unmount()
  composer(onSend)
  expect(box()).toHaveValue('')
})
it('o rascunho é por conversa: o de uma não aparece na outra', async () => {
  const first = composer(vi.fn(() => Promise.resolve()))
  await userEvent.type(box(), 'só da s1')
  first.unmount()
  mount(<Composer draftKey="otg-draft/casa/s2" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} />)
  expect(box()).toHaveValue('')
  expect(localStorage.getItem('otg-draft/casa/s2')).toBeNull()
})
it('se o envio falha, a mensagem volta sem apagar o que foi escrito enquanto esperava', async () => {
  let fail!: (error: Error) => void
  const onSend = vi.fn(() => new Promise<void>((_, reject) => { fail = reject }))
  composer(onSend)
  await userEvent.type(box(), 'primeira mensagem')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  expect(box()).toHaveValue('')
  await userEvent.type(box(), 'segunda, escrita na espera')
  await act(async () => { fail(new Error('A máquina não respondeu.')) })
  expect(await screen.findByRole('alert')).toHaveTextContent('A máquina não respondeu.')
  expect(box()).toHaveValue('primeira mensagem\nsegunda, escrita na espera')
  expect(localStorage.getItem('otg-draft/casa/s1')).toBe('primeira mensagem\nsegunda, escrita na espera')
})
it('anexo que o agente não recebe é barrado na entrada, com o motivo; o que ele recebe entra', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  // O jsdom não lê o conteúdo de um File para montar a prévia.
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:previa')
  const toast = vi.spyOn(feedback, 'toast').mockImplementation(() => {})
  mount(<Composer draftKey="d" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} accepts={{ agent: 'Codex', kinds: ['image', 'file'] }} />)
  const picker = screen.getByLabelText('Escolher arquivos')
  await userEvent.upload(picker, [new File(['som'], 'recado.mp3', { type: 'audio/mpeg' }), new File(['png'], 'tela.png', { type: 'image/png' })])
  expect(toast).toHaveBeenCalledWith('Codex não recebe áudio nesta máquina: recado.mp3 ficou de fora.', 'error')
  const list = screen.getByRole('list', { name: 'Anexos' })
  expect(list).toHaveTextContent('tela.png')
  expect(list).not.toHaveTextContent('recado.mp3')
  vi.unstubAllGlobals()
})
it('agente que não recebe anexo nenhum: o botão de anexar diz por quê em vez de abrir', async () => {
  const toast = vi.spyOn(feedback, 'toast').mockImplementation(() => {})
  mount(<Composer draftKey="d" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} accepts={{ agent: 'Antigravity', kinds: [] }} />)
  const button = screen.getByRole('button', { name: 'Anexar indisponível: Antigravity não recebe anexos nesta máquina.' })
  expect(button).toHaveAttribute('aria-disabled', 'true')
  await userEvent.click(button)
  expect(toast).toHaveBeenCalledWith('Antigravity não recebe anexos nesta máquina.', 'warn')
  expect(screen.queryByRole('menu')).toBeNull()
})
it('com a IA ocupada a mensagem entra na fila, ou interrompe e vai agora', async () => {
  const onSend = vi.fn(() => Promise.resolve())
  mount(<Composer draftKey="d" device={device} placeholder="Escreva" label="Mensagem" onSend={onSend} busy onStop={vi.fn()} />)
  await userEvent.type(box(), 'depois rode os testes')
  await userEvent.click(screen.getByRole('button', { name: 'Colocar na fila' }))
  expect(onSend).toHaveBeenLastCalledWith({ text: 'depois rode os testes', attachments: [], now: false })
  await userEvent.type(box(), 'pare, é o outro arquivo')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar agora' }))
  expect(onSend).toHaveBeenLastCalledWith({ text: 'pare, é o outro arquivo', attachments: [], now: true })
})
it('com a IA ocupada e o campo vazio, o botão principal interrompe', async () => {
  const onStop = vi.fn()
  mount(<Composer draftKey="d" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} busy onStop={onStop} />)
  await userEvent.click(screen.getByRole('button', { name: 'Interromper' }))
  expect(onStop).toHaveBeenCalledTimes(1)
})
it('imagem, áudio, vídeo e arquivo sobem para o PC e vão com a mensagem, cada um com o seu tipo', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:previa')
  let created = 0
  vi.spyOn(api, 'request').mockImplementation(async (_device, path) => (path === 'uploads' ? { id: 'u' + ++created, chunkSize: 1 << 20, parts: 1 } : {}) as never)
  const onSend = vi.fn((_message: { attachments: Attachment[] }) => Promise.resolve())
  mount(<Composer draftKey="d" device={device} placeholder="Escreva" label="Mensagem" onSend={onSend} />)
  await userEvent.upload(screen.getByLabelText('Escolher arquivos'), [new File(['png'], 'tela.png', { type: 'image/png' }), new File(['som'], 'recado.mp3', { type: 'audio/mpeg' }), new File(['mp4'], 'erro.mp4', { type: 'video/mp4' }), new File(['log'], 'saida.log', { type: 'text/plain' })])
  await userEvent.type(box(), 'veja isto')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  expect(onSend.mock.calls[0]![0].attachments.map(item => [item.name, item.kind]).sort()).toEqual([['erro.mp4', 'video'], ['recado.mp3', 'audio'], ['saida.log', 'file'], ['tela.png', 'image']])
  expect(new Set(onSend.mock.calls[0]![0].attachments.map(item => item.id)).size).toBe(4)
})
it('com vídeo ou áudio anexado, diz antes de enviar o que o agente vai receber', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:previa')
  mount(<Composer draftKey="d" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} accepts={{ agent: 'Claude Code', kinds: ['image', 'video', 'audio'], video: 'Claude recebe até 8 quadros e a fala por escrito.', audio: 'Claude recebe a fala por escrito.' }} />)
  expect(screen.queryByText(/Claude recebe/)).toBeNull()
  await userEvent.upload(screen.getByLabelText('Escolher arquivos'), new File(['som'], 'recado.mp3', { type: 'audio/mpeg' }))
  expect(screen.getByText('Claude recebe a fala por escrito.')).toBeVisible()
  await userEvent.upload(screen.getByLabelText('Escolher foto ou vídeo'), new File(['mp4'], 'erro.mp4', { type: 'video/mp4' }))
  expect(screen.getByText('Claude recebe até 8 quadros e a fala por escrito.')).toBeVisible()
  vi.unstubAllGlobals()
})
it('o menu de anexar tem foto ou vídeo, arquivo, gravar áudio e arquivo do projeto; Ditar é outro botão', async () => {
  mount(<Composer draftKey="d" device={device} target={{ project: 'p1' }} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} />)
  await userEvent.type(box(), 'Leia')
  await userEvent.click(screen.getByRole('button', { name: 'Anexar' }))
  const items = (await screen.findAllByRole('menuitem')).map(item => item.textContent)
  for (const name of ['Foto ou vídeo', 'Arquivos', 'Gravar áudio', 'Arquivo do projeto']) expect(items.some(text => text?.startsWith(name)), name).toBe(true)
  expect(screen.getByRole('button', { name: 'Ditar', hidden: true })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('menuitem', { name: 'Arquivo do projeto' }))
  expect(box()).toHaveValue('Leia @')
})

/** Uma máquina de mentira, que guarda os anexos e diz o que aconteceu com eles. */
function uploadsAt() {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:previa')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const kept = new Set<string>(), calls: string[] = []
  vi.spyOn(api, 'request').mockImplementation(async (to, path) => {
    calls.push(to.prefix.slice(4) + ' ' + path)
    if (path === 'uploads') { const id = 'u' + (kept.size + 1); kept.add(id); return { id, chunkSize: 1 << 20, parts: 1 } as never }
    const id = path.split('/')[1]!
    if (!kept.has(id)) throw new api.ApiError('Anexo não encontrado ou expirado.', 404)
    return (path.endsWith('/complete') || path.split('/').length > 2 ? {} : { id, state: 'ready', parts: 1, received: [0] }) as never
  })
  return { kept, calls }
}
const anexos = () => screen.queryAllByRole('listitem').map(item => item.getAttribute('aria-label'))
const attach = async (...names: string[]) => {
  await userEvent.upload(screen.getByLabelText('Escolher arquivos'), names.map(name => new File(['x'], name, { type: 'text/plain' })))
  await waitFor(() => expect(screen.queryAllByRole('progressbar')).toHaveLength(0))
}

it('sair da tela e voltar mantém os anexos junto do texto, sem enviar o arquivo de novo', async () => {
  const machine = uploadsAt(), onSend = vi.fn((_message: { text: string; attachments: Attachment[] }) => Promise.resolve())
  const first = composer(onSend)
  await userEvent.type(box(), 'veja o anexo')
  await attach('log.txt')
  first.unmount()
  const second = composer(onSend)
  expect(box()).toHaveValue('veja o anexo')
  expect(anexos()).toEqual(['log.txt'])
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  expect(onSend.mock.calls[0]![0].attachments.map(item => item.id)).toEqual(['u1'])
  expect(machine.calls.filter(call => call === 'casa uploads')).toHaveLength(1)
  expect(machine.calls.some(call => call.endsWith('/cancel'))).toBe(false)
  // Enviados, não voltam.
  second.unmount()
  composer(onSend)
  expect(anexos()).toEqual([])
  expect(localStorage).toHaveLength(0)
})
it('os anexos são por conversa: os de uma não aparecem na outra', async () => {
  uploadsAt()
  const first = composer(vi.fn(() => Promise.resolve()))
  await attach('log.txt')
  first.unmount()
  mount(<Composer draftKey="otg-draft/casa/s2" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} />)
  expect(anexos()).toEqual([])
})
it('sair durante um envio que falha: a mensagem e os anexos voltam juntos, com a tela já reaberta ou ainda fechada', async () => {
  uploadsAt()
  const toast = vi.spyOn(feedback, 'toast').mockImplementation(() => {})
  let fail!: (error: Error) => void
  const onSend = vi.fn(() => new Promise<void>((_, reject) => { fail = reject }))
  const first = composer(onSend)
  await attach('log.txt')
  await userEvent.type(box(), 'importante')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  first.unmount()
  // Reaberta com o envio em curso, a tela não oferece de novo o que já está indo.
  const second = composer(onSend)
  expect([box().value, ...anexos()]).toEqual([''])
  await act(async () => { fail(new Error('A máquina não respondeu.')) })
  expect(box()).toHaveValue('importante')
  expect(anexos()).toEqual(['log.txt'])
  expect(screen.getByRole('alert')).toHaveTextContent('A máquina não respondeu.')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  second.unmount()
  await act(async () => { fail(new Error('A máquina não respondeu.')) })
  expect(toast).toHaveBeenCalledWith('A mensagem não foi enviada e voltou para o rascunho: A máquina não respondeu.', 'error')
  composer(onSend)
  expect(box()).toHaveValue('importante')
  expect(anexos()).toEqual(['log.txt'])
})
it('depois de recarregar a página volta o que já estava na máquina; o que sumiu dela diz para anexar de novo e segura o envio', async () => {
  const machine = uploadsAt(), onSend = vi.fn((_message: { attachments: Attachment[] }) => Promise.resolve())
  const first = composer(onSend)
  await attach('fica.txt', 'some.txt')
  first.unmount()
  forgetUploads()
  machine.kept.delete('u2')
  composer(onSend)
  expect(anexos()).toEqual(['fica.txt', 'some.txt'])
  expect(await screen.findByText('Este arquivo não está nesta máquina. Anexe de novo.')).toBeVisible()
  await userEvent.type(box(), 'veja')
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Remover some.txt' }))
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  expect(onSend.mock.calls[0]![0].attachments).toMatchObject([{ id: 'u1', name: 'fica.txt', kind: 'file' }])
})
it('a página recarregada no meio de um envio mostra o anexo que ficou para trás', async () => {
  uploadsAt()
  vi.mocked(api.request).mockImplementation(() => new Promise(() => {}))
  const first = composer(vi.fn(() => Promise.resolve()))
  await userEvent.upload(screen.getByLabelText('Escolher arquivos'), new File(['x'], 'grande.zip'))
  first.unmount()
  forgetUploads()
  composer(vi.fn(() => Promise.resolve()))
  expect(screen.getByRole('listitem', { name: 'grande.zip' })).toHaveTextContent('O envio parou quando a página foi recarregada. Anexe de novo.')
})
it('sem máquina por um instante, ao reabrir, os anexos continuam prontos; em outra máquina, vão de novo para ela', async () => {
  const machine = uploadsAt(), vps = { id: 'vps', name: 'VPS', prefix: '/pc/vps', token: 't' }
  const at = (device?: typeof vps) => mount(<Composer draftKey="otg-new-draft" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} />)
  const first = at(device)
  await attach('log.txt')
  first.unmount()
  at().unmount()
  const third = at(device)
  await userEvent.type(box(), 'veja')
  expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled()
  third.unmount()
  at(vps)
  await waitFor(() => expect(machine.calls).toContain('vps uploads/u2/complete'))
})
it('sair gravando guarda a gravação nos anexos; descartar não', async () => {
  uploadsAt()
  const stop = vi.fn(() => Promise.resolve(new File(['som'], 'gravacao.webm', { type: 'audio/webm' }))), cancel = vi.fn()
  vi.spyOn(recorder, 'startRecording').mockImplementation(() => Promise.resolve({ startedAt: Date.now(), stop, cancel }))
  const record = async () => { await userEvent.click(screen.getByRole('button', { name: 'Anexar' })); await userEvent.click(await screen.findByRole('menuitem', { name: /^Gravar áudio/ })); await screen.findByText('Gravando') }
  const first = composer(vi.fn(() => Promise.resolve()))
  await record()
  await userEvent.click(screen.getByRole('button', { name: 'Descartar' }))
  expect([cancel.mock.calls.length, stop.mock.calls.length]).toEqual([1, 0])
  await record()
  first.unmount()
  composer(vi.fn(() => Promise.resolve()))
  expect(await screen.findByRole('listitem', { name: 'gravacao.webm' })).toBeVisible()
  expect(stop).toHaveBeenCalledTimes(1)
})
it('dois Enter antes de a tela ser refeita mandam uma mensagem só', async () => {
  const onSend = vi.fn(() => Promise.resolve())
  composer(onSend)
  await userEvent.type(box(), 'uma vez')
  await act(async () => { for (let i = 0; i < 3; i++) fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true }) })
  expect(onSend).toHaveBeenCalledTimes(1)
})
