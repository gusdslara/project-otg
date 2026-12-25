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

it('o campo esvazia na hora do envio e o que for escrito enquanto espera fica', async () => {
  mount(<Host />)
  await userEvent.type(box(), 'primeiro comentário')
  await userEvent.click(screen.getByRole('button', { name: 'Comentar' }))
  expect(box()).toHaveValue('')
  await userEvent.type(box(), 'já o segundo')
  await act(async () => { settle.resolve({ delivered: 'now' }) })
  expect(await screen.findByText('A IA recebeu agora.')).toBeVisible()
  expect(box()).toHaveValue('já o segundo')
  expect(sessionStorage.getItem('otg-comment/c1')).toBe('já o segundo')
})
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
it('se o envio falha, o comentário volta antes do que foi escrito na espera', async () => {
  mount(<Host />)
  await userEvent.type(box(), 'primeiro comentário')
  await userEvent.click(screen.getByRole('button', { name: 'Comentar' }))
  await userEvent.type(box(), 'já o segundo')
  await act(async () => { settle.reject(new Error('Sem conexão com o relay.')) })
  expect(await screen.findByRole('alert')).toHaveTextContent('Sem conexão com o relay.')
  expect(box()).toHaveValue('primeiro comentário\njá o segundo')
})
it('comentar com o ditado ouvindo encerra a escuta: a fala atrasada não volta ao campo', async () => {
  mount(<Host />)
  await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
  FakeRecognition.last.say('rode os testes')
  expect(box()).toHaveValue('rode os testes')
  await userEvent.click(screen.getByRole('button', { name: 'Comentar' }))
  expect(FakeRecognition.last.abort).toHaveBeenCalled()
  FakeRecognition.last.say('rode os testes de novo', true)
  act(() => FakeRecognition.last.onend?.())
  expect(box()).toHaveValue('')
  await act(async () => { settle.resolve({ delivered: 'now' }) })
  expect(box()).toHaveValue('')
})
it('Importantes conta também o resultado dos testes e o parecer da review, mesmo sem marca', () => {
  const event = (seq: number, kind: string, text: string) => ({ seq, at: seq, author: 'system', kind, text, important: false }) as CardEvent
  mount(<Host events={[event(1, 'tests', '1 de 2 testes falharam.'), event(2, 'review', 'Aprovada.'), event(3, 'state', 'Passo sem importância.')]} />)
  expect(screen.getByText('1 de 2 testes falharam.')).toBeVisible()
  expect(screen.getByText('Aprovada.')).toBeVisible()
  expect(screen.queryByText('Passo sem importância.')).toBeNull()
})
it('a saída dos testes fica recolhida e com as linhas do terminal, sem virar Markdown', async () => {
  const output = '> test\n> node --test\n\n✔ soma os itens\n✖ desconto\n    at preco.js:4'
  mount(<Host events={[{ seq: 1, at: 1, author: 'system', kind: 'tests', important: true, text: '1 de 2 testes falharam.\nComando: npm test\n\n' + output } as CardEvent]} />)
  const row = screen.getByRole('listitem')
  expect(row.querySelector('p.whitespace-pre-line')).toHaveTextContent('1 de 2 testes falharam. Comando: npm test')
  expect(row.querySelector('blockquote')).toBeNull()
  expect(row.querySelector('details')).not.toHaveAttribute('open')
  await userEvent.click(screen.getByText('Ver a saída dos testes'))
  expect(row.querySelector('details')).toHaveAttribute('open')
  expect(row.querySelector('pre')!.textContent).toBe(output)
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
