import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Textarea } from './ui/basics'
import { MicButton } from './MicButton'
import { json } from '@/test/helpers'
import type { Capability, Device } from '@/lib/types'

const { startRecording } = vi.hoisted(() => ({ startRecording: vi.fn(() => Promise.resolve({ stop: vi.fn(), cancel: vi.fn(), startedAt: 0 })) }))
vi.mock('@/features/chat/recorder', () => ({ startRecording }))

class FakeRecognition {
  static last: FakeRecognition
  lang = ''; continuous = false; interimResults = false
  onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onerror: ((event: { error: string }) => void) | null = null; onend: (() => void) | null = null
  start = vi.fn(() => this.onstart?.()); abort = vi.fn()
  stop = vi.fn(() => this.onend?.())
  constructor() { FakeRecognition.last = this }
  say(text: string, isFinal = false) { act(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] })) }
}
function Field({ start = '', device, transcription }: { start?: string; device?: Device; transcription?: Capability }) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(start)
  return <><Textarea ref={field} aria-label="Mensagem" value={text} onChange={event => setText(event.target.value)} /><MicButton field={field} value={text} onChange={setText} device={device} transcription={transcription} /></>
}
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Mensagem' })
beforeEach(() => { Object.assign(window, { webkitSpeechRecognition: FakeRecognition }) })
afterEach(() => { Reflect.deleteProperty(window, 'webkitSpeechRecognition'); delete window.OtgNative; delete window.otgDictation })

it('dita no cursor sem apagar o que estava escrito, mostra o parcial e deixa o cursor depois do texto', async () => {
  render(<Field start="Corrija o teste. Depois avise." />)
  box().focus(); box().setSelectionRange(16, 16)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  expect(screen.getByRole('button', { name: 'Parar o ditado' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('status')).toHaveTextContent('Ouvindo…')
  expect(FakeRecognition.last.lang).toBe('pt-BR')
  FakeRecognition.last.say('rode')
  expect(box()).toHaveValue('Corrija o teste. rode Depois avise.')
  FakeRecognition.last.say('rode a suíte inteira')
  expect(box()).toHaveValue('Corrija o teste. rode a suíte inteira Depois avise.')
  await userEvent.click(screen.getByRole('button', { name: 'Parar o ditado' }))
  expect(box()).toHaveValue('Corrija o teste. rode a suíte inteira Depois avise.')
  expect(box().selectionStart).toBe('Corrija o teste. rode a suíte inteira'.length)
  expect(screen.getByRole('button', { name: 'Ditar' })).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByRole('status')).toHaveTextContent('')
})
it('troca só o trecho selecionado, e um segundo ditado entra depois do primeiro', async () => {
  render(<Field start="Use o banco velho hoje" />)
  box().focus(); box().setSelectionRange(12, 17)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  FakeRecognition.last.say('novo', true)
  await userEvent.click(screen.getByRole('button', { name: 'Parar o ditado' }))
  expect(box()).toHaveValue('Use o banco novo hoje')
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  FakeRecognition.last.say('de testes', true)
  await userEvent.click(screen.getByRole('button', { name: 'Parar o ditado' }))
  expect(box()).toHaveValue('Use o banco novo de testes hoje')
})
it('num campo já preenchido que ninguém tocou, a fala entra no fim', async () => {
  render(<Field start="Descrição antiga." />)
  box().setSelectionRange(0, 0)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  FakeRecognition.last.say('Rode')
  FakeRecognition.last.say('Rode os testes')
  expect(box()).toHaveValue('Descrição antiga. Rode os testes')
})
it('se a pessoa digita no meio do ditado, a fala seguinte não sobrescreve o que ela digitou', async () => {
  render(<Field />)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  FakeRecognition.last.say('olá')
  await userEvent.clear(box())
  await userEvent.type(box(), 'Digitado')
  FakeRecognition.last.say('olá mundo')
  expect(box()).toHaveValue('Digitado olá mundo')
})
it('erro aparece ao lado do botão, não mexe no texto e dá para tentar de novo', async () => {
  render(<Field start="rascunho" />)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  act(() => FakeRecognition.last.onerror!({ error: 'not-allowed' }))
  expect(screen.getByRole('status')).toHaveTextContent('Microfone bloqueado. Libere o acesso nas permissões do navegador.')
  expect(box()).toHaveValue('rascunho')
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  expect(screen.getByRole('status')).toHaveTextContent('Ouvindo…')
})
it('microfone tocado antes de o estado do PC chegar: quem assume é decidido na hora da troca', async () => {
  vi.stubGlobal('MediaRecorder', class {})
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
  try {
    const device = { id: 'casa', name: 'Casa', online: true } as Device
    const { rerender } = render(<Field transcription={{ ready: false, reason: 'Esta máquina está fora do ar.' }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
    rerender(<Field device={device} transcription={{ ready: true, reason: null }} />)
    act(() => FakeRecognition.last.onerror!({ error: 'network' }))
    expect(startRecording).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Ouvindo…')).toBeInTheDocument()
  } finally { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'mediaDevices') }
})
it('sem ditado possível o botão fica desligado e o toque mostra o motivo', async () => {
  Reflect.deleteProperty(window, 'webkitSpeechRecognition')
  render(<Field />)
  const button = screen.getByRole('button', { name: 'Ditado indisponível: Este navegador não tem ditado nem grava áudio.' })
  expect(button).toHaveAttribute('aria-disabled', 'true')
  await userEvent.click(button)
  expect(screen.getByRole('status')).toHaveTextContent('Este navegador não tem ditado nem grava áudio.')
})
it('dentro do app Android usa OtgNative.dictate e escreve o que o aparelho devolve', async () => {
  const [dictate, stopDictation, haptic] = [vi.fn(), vi.fn(), vi.fn()]
  Object.assign(window, { OtgNative: { dictate, stopDictation, haptic } })
  const browser = FakeRecognition.last
  render(<Field start="Card: " />)
  box().setSelectionRange(6, 6)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  const id = dictate.mock.calls[0]![0] as string
  // O reconhecedor do navegador não é nem criado dentro do app.
  expect(FakeRecognition.last).toBe(browser)
  act(() => window.otgDictation!({ id, state: 'listening' }))
  act(() => window.otgDictation!({ id, state: 'partial', text: 'exportar' }))
  expect(box()).toHaveValue('Card: exportar')
  await userEvent.click(screen.getByRole('button', { name: 'Parar o ditado' }))
  expect(stopDictation).toHaveBeenCalledWith(id)
  act(() => window.otgDictation!({ id, state: 'final', text: 'exportar a conversa' }))
  expect(box()).toHaveValue('Card: exportar a conversa')
  expect(haptic).toHaveBeenCalledWith('success')
})
it('dois textos que chegam antes de a tela ser refeita não saem repetidos', async () => {
  const dictate = vi.fn()
  Object.assign(window, { OtgNative: { dictate, stopDictation: vi.fn() } })
  render(<Field start="Card: hoje" />)
  box().setSelectionRange(6, 6)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  const id = dictate.mock.calls[0]![0] as string
  act(() => window.otgDictation!({ id, state: 'listening', steady: true }))
  act(() => window.otgDictation!({ id, state: 'partial', text: 'quanto' }))
  // O reconhecedor corrige o que tinha entendido 1 ms depois: a segunda versão toma o lugar da primeira.
  act(() => {
    window.otgDictation!({ id, state: 'partial', text: 'quanto tempo cada' })
    window.otgDictation!({ id, state: 'partial', text: 'quanto tempo cada card ficou parado' })
  })
  expect(box()).toHaveValue('Card: quanto tempo cada card ficou parado hoje')
  // Apagado pela pessoa, o que foi dito não volta no ditado seguinte.
  act(() => window.otgDictation!({ id, state: 'final', text: 'quanto tempo cada card ficou parado' }))
  await userEvent.clear(box())
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  act(() => window.otgDictation!({ id: dictate.mock.calls[1]![0] as string, state: 'partial', text: 'outro' }))
  expect(box()).toHaveValue('outro')
})
it('o botão tem alvo de 44 px no toque', () => {
  render(<Field />)
  expect(screen.getByRole('button', { name: 'Ditar' })).toHaveClass('pointer-coarse:size-11')
})
it('numa fala longa, corrigir o que já foi escrito não faz o texto entrar de novo', async () => {
  render(<Field />)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  FakeRecognition.last.say('olá mundu', true)
  // O navegador encerra a escuta; a seguinte continua o texto.
  act(() => FakeRecognition.last.onend!())
  FakeRecognition.last.say('tudo bem')
  expect(box()).toHaveValue('olá mundu tudo bem')
  await userEvent.clear(box())
  await userEvent.type(box(), 'Olá, mundo.')
  FakeRecognition.last.say('tudo bem com você', true)
  expect(box()).toHaveValue('Olá, mundo. tudo bem com você')
  // Parar logo depois de corrigir não escreve nada outra vez.
  await userEvent.clear(box())
  await userEvent.type(box(), 'Pronto')
  await userEvent.click(screen.getByRole('button', { name: 'Parar o ditado' }))
  expect(box()).toHaveValue('Pronto')
})
it('a gravação que não pôde ser transcrita fica guardada: o botão tenta de novo, e dá para descartar', async () => {
  Reflect.deleteProperty(window, 'webkitSpeechRecognition')
  vi.stubGlobal('MediaRecorder', class {})
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
  startRecording.mockResolvedValue({ stop: vi.fn(() => Promise.resolve(new File(['som'], 'g.webm', { type: 'audio/webm' }))), cancel: vi.fn(), startedAt: 0 })
  let broken = true
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.endsWith('/transcribe') ? broken ? json({ error: 'O provedor recusou.' }, 503) : json({ text: 'rode os testes' }) : json({ id: 'u1', chunkSize: 1 << 20, parts: 1, received: [] }))))
  try {
    render(<Field device={{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }} transcription={{ ready: true, reason: null }} />)
    const dictate = async () => { await userEvent.click(screen.getByRole('button', { name: 'Ditar' })); await screen.findByText('Ouvindo…'); await userEvent.click(screen.getByRole('button', { name: 'Parar o ditado' })); await screen.findByText('O provedor recusou.') }
    await dictate()
    await userEvent.click(screen.getByRole('button', { name: 'Descartar a gravação' }))
    expect(screen.queryByRole('button', { name: 'Transcrever de novo' })).not.toBeInTheDocument()
    await dictate()
    broken = false
    await userEvent.click(screen.getByRole('button', { name: 'Transcrever de novo' }))
    await waitFor(() => expect(box()).toHaveValue('rode os testes'))
    expect(startRecording).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Descartar a gravação' })).not.toBeInTheDocument()
  } finally { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'mediaDevices') }
})
