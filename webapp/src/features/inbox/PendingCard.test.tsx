import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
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
