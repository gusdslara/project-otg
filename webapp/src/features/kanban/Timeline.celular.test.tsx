import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import type { CardEvent } from '@/lib/types'
import { enter, leave, pc } from '@/test/app'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'
import { Timeline } from './Timeline'

class FakeRecognition {
  static last: FakeRecognition
  lang = ''; continuous = false; interimResults = false
  onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onerror: ((event: { error: string }) => void) | null = null; onend: (() => void) | null = null
  start = vi.fn(() => this.onstart?.()); abort = vi.fn()
  stop = vi.fn(() => this.onend?.())
  constructor() { FakeRecognition.last = this }
  say(text: string, isFinal = false) { act(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] })) }
}
function Host({ events = [] }: { events?: CardEvent[] }) {
  const field = useRef<HTMLTextAreaElement>(null)
  return <Timeline card={card({ id: 'c1' })} events={events} field={field} />
}
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Comentário' })
let settle: { resolve(value: unknown): void; reject(error: Error): void }
beforeEach(() => {
  Object.assign(window, { webkitSpeechRecognition: FakeRecognition })
  vi.spyOn(api, 'rootRequest').mockImplementation(() => new Promise((resolve, reject) => { settle = { resolve, reject } }) as never)
})
afterEach(() => { Reflect.deleteProperty(window, 'webkitSpeechRecognition'); leave() })

it('o comentário do dono vai para o card e para a IA; desmarcado, fica só no card', async () => {
  enter(pc())
  mount(<Host />)
  await userEvent.type(box(), 'Use a tabela nova.')
  await userEvent.click(screen.getByRole('button', { name: 'Comentar' }))
  expect(api.rootRequest).toHaveBeenLastCalledWith(pc(), 'kanban/cards/c1/comment', { text: 'Use a tabela nova.', toSession: true }, {})
  await act(async () => { settle.resolve({ delivered: 'now' }) })
  await userEvent.click(screen.getByRole('checkbox', { name: 'Enviar para a IA' }))
  await userEvent.type(box(), 'Só para registrar.')
  await userEvent.click(screen.getByRole('button', { name: 'Comentar' }))
  expect(api.rootRequest).toHaveBeenLastCalledWith(pc(), 'kanban/cards/c1/comment', { text: 'Só para registrar.', toSession: false }, {})
})
it('o print do dono sobe para o card e vai junto com o comentário', async () => {
  enter(pc())
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:print')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const request = vi.mocked(api.rootRequest).mockImplementation(async (_device, path) => (path.endsWith('/evidence') ? { image: { id: 'e9', width: 4, height: 4, mime: 'image/png' } } : { delivered: 'now' }) as never)
  mount(<Host />)
  await userEvent.upload(screen.getByLabelText('Escolher prints'), new File(['png'], 'carrinho.png', { type: 'image/png' }))
  await userEvent.type(box(), 'Veja o carrinho.')
  await userEvent.click(screen.getByRole('button', { name: 'Comentar' }))
  await waitFor(() => expect(request).toHaveBeenLastCalledWith(pc(), 'kanban/cards/c1/comment', { text: 'Veja o carrinho.', toSession: true, images: ['e9'] }, {}))
  expect(request).toHaveBeenCalledWith(pc(), 'kanban/cards/c1/evidence', { name: 'carrinho.png', mime: 'image/png', data: btoa('png') }, {})
})
it('o que a IA e o dono registraram aparece com autor e tipo: atividade, comentário, decisão, bloqueio e print', () => {
  enter(pc())
  vi.mocked(api.rootRequest).mockResolvedValue({ data: 'AAAA', mime: 'image/png', width: 4, height: 4 } as never)
  const event = (seq: number, author: string, kind: string, text: string, more = {}) => ({ seq, at: seq * 1e6, author, kind, text, important: true, ...more }) as CardEvent
  mount(<Host events={[
    event(1, 'coder', 'state', 'Comecei pelo cálculo.'), event(2, 'user', 'comment', 'Use a tabela nova.'), event(3, 'coder', 'decision', 'Frete por faixa de peso.'),
    event(4, 'coder', 'blocker', 'Falta a chave dos Correios.'), event(5, 'coder', 'evidence', 'Tela do carrinho.', { images: [{ id: 'e1', width: 4, height: 4, caption: 'Carrinho', mime: 'image/png' }] }),
  ]} />)
  const rows = [...document.querySelectorAll('li[data-kind]')].map(row => row.textContent)
  expect(rows).toHaveLength(5)
  for (const [index, words] of [['IA programadora', 'Atividade', 'Comecei pelo cálculo.'], ['Você', 'Comentário', 'Use a tabela nova.'], ['IA programadora', 'Decisão', 'Frete por faixa de peso.'], ['IA programadora', 'Bloqueio', 'Falta a chave dos Correios.'], ['IA programadora', 'Print', 'Tela do carrinho.']].entries()) {
    for (const word of words) expect(rows[index]).toContain(word)
  }
  expect(within(screen.getByRole('list', { name: /^Prints de IA programadora/ })).getByRole('button', { name: /^Ampliar/ })).toBeVisible()
})