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

function answering() {
  vi.spyOn(access, 'liveFor').mockReturnValue({ device: { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' } } as never)
  return vi.spyOn(api, 'request').mockResolvedValue({} as never)
}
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