import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import * as access from '@/features/auth/access'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { Pending } from '@/lib/types'
import { mount } from '@/test/render'
import { PendingCard } from './PendingCard'

const permission: Pending = { id: 'pd-1', session: 's1', kind: 'permission', title: 'Rodar a migration', summary: 'bun run migrate', options: [{ id: 'allow', label: 'Permitir', kind: 'once' }, { id: 'deny', label: 'Negar', kind: 'deny' }] }
const question: Pending = { id: 'pd-2', session: 's1', kind: 'question', questions: [{ question: 'Formato do relatório?', options: [{ label: 'PDF' }, { label: 'CSV' }] }] }

it('o pedido traz o card da mesma conversa, a um toque', () => {
  mount(<PendingCard item={permission} pc="casa" card={{ id: 'c6', number: 6, title: 'Migrar o cadastro' }} />)
  expect(screen.getByRole('link', { name: 'Abrir o card 6: Migrar o cadastro' })).toHaveAttribute('href', '/kanban/c6')
})
it('com o PC desligado o pedido fica à vista, mas sem botões que não teriam efeito, e diz por quê', () => {
  mount(<PendingCard item={permission} pc="casa" offline />)
  expect(screen.getByRole('status')).toHaveTextContent('O PC está desligado. Dá para responder quando ele ligar.')
  expect(screen.getByRole('button', { name: 'Permitir' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Negar' })).toBeDisabled()
})
it('a outra resposta de uma pergunta pode ser ditada', () => {
  mount(<PendingCard item={question} pc="casa" />)
  expect(screen.getByRole('textbox', { name: 'Outra resposta' })).toBeVisible()
  expect(screen.getByRole('button', { name: /^Dita/ })).toBeVisible()
})

const several: Pending = { id: 'pd-3', session: 's1', kind: 'question', questions: [
  { question: 'Quais telas entram?', multiSelect: true, options: [{ label: 'Entrada' }, { label: 'Kanban' }, { label: 'Ajustes' }] },
  { question: 'Qual banco?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] },
] }
function answering() {
  vi.spyOn(access, 'liveFor').mockReturnValue({ device: { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' } } as never)
  return vi.spyOn(api, 'request').mockResolvedValue({} as never)
}
it('permitir sempre pede confirmação; permitir uma vez, não', async () => {
  const request = answering()
  const confirm = vi.spyOn(feedback, 'confirmDialog').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  mount(<PendingCard item={{ ...permission, options: [...permission.options!, { id: 'forever', label: 'Permitir sempre', kind: 'always' }] }} pc="casa" />)
  await userEvent.click(screen.getByRole('button', { name: 'Permitir sempre' }))
  expect(confirm).toHaveBeenCalledWith('Permitir sempre?', expect.stringContaining('bun run migrate'), 'Permitir sempre')
  expect(request).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Permitir sempre' }))
  expect(request).toHaveBeenLastCalledWith(expect.anything(), 'decision', { pending: 'pd-1', option: 'forever' })
  await userEvent.click(screen.getByRole('button', { name: 'Permitir' }))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenLastCalledWith(expect.anything(), 'decision', { pending: 'pd-1', option: 'allow' })
})
it('várias respostas: as opções marcadas e a resposta escrita vão juntas, em qualquer ordem de preenchimento', async () => {
  const request = answering()
  mount(<PendingCard item={several} pc="casa" />)
  const [extra, bank] = screen.getAllByRole('textbox', { name: 'Outra resposta' })
  await userEvent.click(screen.getByRole('button', { name: 'Entrada' }))
  await userEvent.type(extra!, 'a tela de Servidores')
  // Marcar outra opção depois de escrever não apaga o texto, e escrever não desmarca nada.
  await userEvent.click(screen.getByRole('button', { name: 'Kanban' }))
  expect(extra).toHaveValue('a tela de Servidores')
  expect(screen.getByRole('button', { name: 'Entrada' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'Postgres' }))
  expect(bank).toHaveValue('')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar resposta' }))
  expect(request).toHaveBeenCalledWith(expect.anything(), 'decision', { pending: 'pd-3', answers: { 'Quais telas entram?': ['Entrada', 'Kanban', 'a tela de Servidores'], 'Qual banco?': 'Postgres' } })
})
it('escolha única: escrever outra resposta desmarca a opção à vista, e marcar uma opção limpa o texto', async () => {
  const request = answering()
  mount(<PendingCard item={several} pc="casa" />)
  const bank = screen.getAllByRole('textbox', { name: 'Outra resposta' })[1]!
  await userEvent.click(screen.getByRole('button', { name: 'Entrada' }))
  await userEvent.click(screen.getByRole('button', { name: 'Postgres' }))
  await userEvent.type(bank, 'MariaDB')
  expect(screen.getByRole('button', { name: 'Postgres' })).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(screen.getByRole('button', { name: 'SQLite' }))
  expect(bank).toHaveValue('')
  await userEvent.type(bank, 'MariaDB')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar resposta' }))
  expect(request).toHaveBeenCalledWith(expect.anything(), 'decision', { pending: 'pd-3', answers: { 'Quais telas entram?': ['Entrada'], 'Qual banco?': 'MariaDB' } })
})
it('permissão: uma vez, nesta conversa, sempre e negar mandam cada uma a sua opção', async () => {
  const request = answering()
  vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(true)
  const options = [{ id: 'once', label: 'Permitir uma vez', kind: 'once' }, { id: 'session', label: 'Permitir nesta conversa', kind: 'session' }, { id: 'always', label: 'Permitir sempre', kind: 'always' }, { id: 'deny', label: 'Negar', kind: 'deny' }]
  mount(<PendingCard item={{ ...permission, options }} pc="casa" />)
  for (const { id, label } of options) {
    await userEvent.click(screen.getByRole('button', { name: label }))
    expect(request).toHaveBeenLastCalledWith(expect.anything(), 'decision', { pending: 'pd-1', option: id })
  }
  expect(request).toHaveBeenCalledTimes(4)
})
it('pergunta de escolha única: um toque responde; texto livre também', async () => {
  const request = answering()
  mount(<PendingCard item={question} pc="casa" />)
  await userEvent.click(screen.getByRole('button', { name: 'CSV' }))
  expect(request).toHaveBeenLastCalledWith(expect.anything(), 'decision', { pending: 'pd-2', answers: { 'Formato do relatório?': 'CSV' } })
  await userEvent.type(screen.getByRole('textbox', { name: 'Outra resposta' }), 'Planilha')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar resposta' }))
  expect(request).toHaveBeenLastCalledWith(expect.anything(), 'decision', { pending: 'pd-2', answers: { 'Formato do relatório?': 'Planilha' } })
})
