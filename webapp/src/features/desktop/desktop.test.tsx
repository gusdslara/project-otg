import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CLOSED as SERVER, proofOf as serverProof } from '../../../../src/channel/codes'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import type { DesktopState, Machine } from '@/lib/contract'
import { enter, leave, online, pc, touchScreen } from '@/test/app'
import { json } from '@/test/helpers'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { CLOSED, ending } from './codes'
import DesktopPage from './DesktopPage'
import { Keyboard } from './Keyboard'
import { KEY, keysym, typed } from './keys'
import { proofOf } from './useScreen'

const MB = 1024 ** 2
const desk = (change: Partial<DesktopState> = {}): DesktopState => ({ state: 'off', viewer: null, idleStopMs: 900_000, clipboard: false, ...change })
let state: DesktopState, reply: () => Response
const sent: unknown[] = []
beforeEach(() => {
  sent.length = 0; touchScreen(); enter(pc()); online(); state = desk(); reply = () => json({ error: 'A tela não ligou nesta máquina.' }, 500)
  vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') { sent.push(JSON.parse(String(options.body))); return reply() }
    return String(url).endsWith('/desktop') ? json({ desktop: state }) : json({}, 404)
  })
})
afterEach(() => { leave(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })
const show = (change: Partial<Machine> = {}) => mount(<><Routes><Route path="/maquinas/:pc/tela" element={<DesktopPage />} /></Routes><Dialogs /><Toasts /></>, '/maquinas/casa/tela', queries => listMachines(queries, [machine(change)]))
const feature = (reason: string): Partial<Machine> => ({ features: { desktop: { ready: false, reason } } as Machine['features'] })
const buttons = () => screen.queryAllByRole('button').filter(node => !node.closest('header')).map(node => node.textContent).filter(Boolean)

it('os números do fim do canal são os do relay, e cada um diz o que houve', () => {
  expect(CLOSED).toEqual(SERVER)
  const told = Object.values(CLOSED).map(code => ending(code, '', 15).title)
  expect(new Set(told).size).toBe(told.length)
  expect(ending(CLOSED.taken, 'Bruno', 15).title).toBe('Bruno assumiu a área de trabalho')
  expect([ending(CLOSED.access, '', 15).final, ending(1006, '', 15).title]).toEqual([true, 'A conexão caiu'])
})
it('a prova que acompanha o bilhete é a conta que o relay faz', async () => {
  expect(await proofOf('bilhete', 'credencial')).toBe(serverProof('bilhete', 'credencial'))
})
it('o teclado do celular vira teclas: acento, palavra trocada pelo corretor, apagar e emoji', () => {
  expect(typed(' ', ' o')).toEqual({ back: 0, add: ['o'] })
  expect(typed(' voce', ' você ')).toEqual({ back: 1, add: ['ê', ' '] })
  expect(typed(' ab', ' a')).toEqual({ back: 1, add: [] })
  expect(typed(' ', '')).toEqual({ back: 1, add: [] })
  expect([keysym('a'), keysym('ê'), keysym('\n'), keysym('€'), keysym([...'😀'][0]!)]).toEqual([0x61, 0xea, KEY.enter, 0x010020ac, 0x0101f600])
})
it('Ctrl fica presa até a próxima tecla, e o celular nunca fica sem o que apagar', () => {
  const keys: unknown[][] = [], rfb = { sendKey: (...all: unknown[]) => { keys.push(all) } }
  mount(<Keyboard rfb={rfb as never} field={{ current: null }} onUse={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: 'Ctrl' }))
  expect(screen.getByRole('button', { name: 'Ctrl' }).getAttribute('aria-pressed')).toBe('true')
  const field = screen.getByLabelText<HTMLTextAreaElement>('Digitar na tela remota')
  fireEvent.input(field, { target: { value: ' c' } })
  expect(keys).toEqual([[KEY.control, 'ControlLeft', true], [0x63, null], [KEY.control, 'ControlLeft', false]])
  expect(screen.getByRole('button', { name: 'Ctrl' }).getAttribute('aria-pressed')).toBe('false')
  keys.length = 0
  fireEvent.input(field, { target: { value: '' } })
  expect([keys, field.value]).toEqual([[[KEY.backspace, 'Backspace'], [KEY.backspace, 'Backspace']], ' '])
})
it('sem como instalar aparece o motivo e nenhum botão; com como, o custo e Instalar só para quem administra', async () => {
  const why = 'No Android a área de trabalho não abre por aqui: o Termux não tem sessão gráfica do sistema. Use o terminal.'
  state = desk({ state: 'missing' })
  const first = show(feature(why))
  await screen.findByText(why)
  expect(buttons()).toEqual([])
  first.unmount()
  state = desk({ state: 'missing', install: { downloadBytes: 48 * MB, ramBytes: 700 * MB } })
  const second = show(feature('O KDE Plasma desta máquina será usado. Falta só o TigerVNC, que mostra a tela aqui.'))
  await screen.findByText(/KDE Plasma desta máquina será usado.*Baixa 48 MB.*700 MB de memória/)
  expect(buttons()).toEqual(['Instalar'])
  second.unmount()
  show({ can: ['desktop.open'] })
  await screen.findByText('Peça a quem administra esta máquina.')
  expect(buttons()).toEqual([])
})
it('travada ou sem painel: o motivo no lugar de um botão que seria recusado', async () => {
  show(feature('A área de trabalho só abre pelo painel, e esta máquina não está ligada a um.'))
  await screen.findByText('A área de trabalho só abre pelo painel, e esta máquina não está ligada a um.')
  expect(buttons()).toEqual([])
})
it('com outra pessoa na tela só abre por Assumir, que diz isso ao servidor; o que falhou fica escrito', async () => {
  state = desk({ state: 'on', viewer: { id: 'u-bruno', name: 'Bruno' } })
  show()
  await screen.findByText('Bruno está usando agora')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Assumir' })) })
  await screen.findByText('A tela não ligou nesta máquina.')
  expect(sent).toEqual([expect.objectContaining({ action: 'open', take: true })])
  expect(buttons()).toEqual(['Tentar de novo'])
})
it('tentar de novo repete o que a pessoa pediu, e não a área de transferência que é de quem está na tela', async () => {
  state = desk({ state: 'on', viewer: { id: 'u-bruno', name: 'Bruno' }, clipboard: true })
  show()
  const take = await screen.findByRole('button', { name: 'Assumir' })
  let answer = (_: Response) => {}
  vi.stubGlobal('fetch', (_: string, options: RequestInit) => { sent.push(JSON.parse(String(options.body))); return new Promise<Response>(resolve => { answer = resolve }) })
  vi.useFakeTimers()
  await act(async () => { fireEvent.click(take) })
  await act(async () => { vi.advanceTimersByTime(15_100) })
  vi.useRealTimers()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' })) })
  // E também depois de uma falha.
  await act(async () => { answer(json({ error: 'Parou.' }, 500)) })
  await screen.findByText('Parou.')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' })) })
  expect(sent).toEqual(Array(3).fill({ action: 'open', take: true }))
})
it('quem chega depois de outra pessoa pode assumir dali mesmo', async () => {
  reply = () => json({ error: 'Bruno está usando agora.', viewer: { id: 'u-bruno', name: 'Bruno' } }, 409)
  show()
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Ligar' })) })
  await screen.findByText('Bruno está usando agora')
  expect(buttons()).toEqual(['Assumir'])
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Assumir' })) })
  expect(sent).toEqual([{ action: 'open' }, { action: 'open', take: true }])
})
it('o que demora mais de 15 s oferece tentar de novo', async () => {
  let answer = (_: Response) => {}
  show()
  const start = await screen.findByRole('button', { name: 'Ligar' })
  vi.stubGlobal('fetch', () => new Promise<Response>(resolve => { answer = resolve }))
  vi.useFakeTimers()
  await act(async () => { fireEvent.click(start) })
  expect(screen.getByRole('status').textContent).toBe('Abrindo a área de trabalho…')
  expect(buttons()).toEqual([])
  await act(async () => { vi.advanceTimersByTime(15_100) })
  expect(buttons()).toEqual(['Tentar de novo'])
  vi.useRealTimers()
  await act(async () => { answer(json({ error: 'Parou.' }, 500)) })
  await waitFor(() => expect(screen.getByText('Parou.')).toBeTruthy())
})
