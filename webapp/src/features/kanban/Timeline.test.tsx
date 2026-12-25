import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { access } from '@/features/auth/access'
import * as api from '@/lib/api'
import type { CardEvent } from '@/lib/types'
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
afterEach(() => { Reflect.deleteProperty(window, 'webkitSpeechRecognition') })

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
it('atividades, comentários, decisões, bloqueios e prints da IA e do dono ficam no card, com o autor e o tipo', async () => {
  access.set(current => ({ ...current, devices: [{ id: 'site', name: 'Site', prefix: '', token: 't' }] }))
  const event = (seq: number, author: CardEvent['author'], kind: CardEvent['kind'], text: string, change: Partial<CardEvent> = {}): CardEvent => ({ seq, card: 'c1', at: seq, author, kind, text, important: false, ...change })
  try {
    mount(<Host events={[
      event(1, 'coder', 'state', 'Começou a programar.'), event(2, 'user', 'comment', 'Use o limite de 20.'), event(3, 'coder', 'decision', 'Fila guardada no SQLite.', { important: true }),
      event(4, 'coder', 'blocker', 'Falta a chave de teste.', { important: true }), event(5, 'coder', 'evidence', 'Tela pronta.', { images: [{ id: 'e1', width: 4, height: 4, mime: 'image/png', caption: 'Fila cheia' }] }),
    ]} />)
    const rows = () => within(screen.getByRole('region', { name: 'Linha do tempo' })).getAllByRole('listitem').flatMap(item => item.dataset.kind ? [item] : [])
    // Importantes esconde só o passo sem marca.
    expect(rows().map(row => row.dataset.kind)).toEqual(['comment', 'decision', 'blocker', 'evidence'])
    await userEvent.click(screen.getByRole('tab', { name: 'Tudo' }))
    const all = rows()
    for (const [index, words] of [['IA programadora', 'Atividade', 'Começou a programar.'], ['Você', 'Comentário', 'Use o limite de 20.'], ['IA programadora', 'Decisão', 'Fila guardada no SQLite.'], ['IA programadora', 'Bloqueio', 'Falta a chave de teste.'], ['IA programadora', 'Print', 'Tela pronta.']].entries())
      for (const word of words) expect(all[index]).toHaveTextContent(word)
    expect(within(all[4]!).getByRole('button', { name: /^Ampliar: Fila cheia/ })).toBeVisible()
  } finally { access.set(current => ({ ...current, devices: [] })) }
})
it('o comentário do dono vai para o card e, marcado, também para a IA', async () => {
  mount(<Host />)
  await userEvent.type(box(), 'Use o limite de 20')
  await userEvent.click(screen.getByRole('button', { name: 'Comentar' }))
  expect(api.rootRequest).toHaveBeenCalledWith(undefined, 'kanban/cards/c1/comment', { text: 'Use o limite de 20', toSession: true }, {})
  await act(async () => { settle.resolve({ delivered: 'now' }) })
})
