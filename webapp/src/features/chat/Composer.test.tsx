import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { Attachment } from '@/lib/types'
import { mount } from '@/test/render'
import { Composer } from './Composer'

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
const composer = (onSend: (message: { text: string }) => Promise<void>) => mount(<Composer draftKey="otg-draft/casa/s1" device={device} placeholder="Escreva" label="Mensagem" onSend={onSend} />)
beforeEach(() => { Object.assign(window, { webkitSpeechRecognition: FakeRecognition }) })
afterEach(() => { Reflect.deleteProperty(window, 'webkitSpeechRecognition') })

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
  await act(async () => { fail(new Error('O PC não respondeu.')) })
  expect(await screen.findByRole('alert')).toHaveTextContent('O PC não respondeu.')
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
  expect(toast).toHaveBeenCalledWith('Codex não recebe áudio neste PC: recado.mp3 ficou de fora.', 'error')
  const list = screen.getByRole('list', { name: 'Anexos' })
  expect(list).toHaveTextContent('tela.png')
  expect(list).not.toHaveTextContent('recado.mp3')
  vi.unstubAllGlobals()
})
it('agente que não recebe anexo nenhum: o botão de anexar diz por quê em vez de abrir', async () => {
  const toast = vi.spyOn(feedback, 'toast').mockImplementation(() => {})
  mount(<Composer draftKey="d" device={device} placeholder="Escreva" label="Mensagem" onSend={vi.fn()} accepts={{ agent: 'Antigravity', kinds: [] }} />)
  const button = screen.getByRole('button', { name: 'Anexar indisponível: Antigravity não recebe anexos neste PC.' })
  expect(button).toHaveAttribute('aria-disabled', 'true')
  await userEvent.click(button)
  expect(toast).toHaveBeenCalledWith('Antigravity não recebe anexos neste PC.', 'warn')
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
