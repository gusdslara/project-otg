import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { arrange } from '../../../../shared/slash'
import * as feedback from '@/features/shell/feedback'
import { mount } from '@/test/render'
import { putAside } from './Aside'
import { draftOf, Talk, type TalkTools } from './makeCards'
import { ReviewCard } from './ReviewCard'
import { describe, findSlash, payFor } from './slash'

const items = arrange('claude', [{ name: 'code-review', description: 'Review', aliases: ['review'] }, { name: 'theme' }, { name: 'status', description: 'O meu status', own: true }])
it('acha pelo nome e pelo outro nome; o comando do projeto vale mais que a tela de mesmo nome', () => {
  expect(findSlash(items, 'review')?.name).toBe('code-review')
  expect(findSlash(items, 'status')).toMatchObject({ own: true, run: { by: 'agent' } })
  expect(describe(findSlash(items, 'status')!)).toBe('O meu status')
})
it('o que o agente não listou e só existe na tela dele não vai como mensagem; o desconhecido vai', () => {
  expect(findSlash(items, 'cost')).toMatchObject({ run: { by: 'screen', screen: 'usage' } })
  expect(findSlash(items, 'vim')).toMatchObject({ run: { by: 'terminal' } })
  expect(findSlash(items, 'skill-nova')).toBeUndefined()
})
it('só a revisão paga do Claude pergunta o preço, também no outro jeito de pedir', async () => {
  const confirm = vi.spyOn(feedback, 'confirmDialog').mockResolvedValue(false)
  expect(await payFor('claude', '/code-review high')).toEqual({})
  expect(await payFor('codex', '/ultrareview')).toEqual({})
  expect(confirm).not.toHaveBeenCalled()
  expect(await payFor('claude', '/code-review ultra')).toBeNull()
  confirm.mockResolvedValue(true)
  expect(await payFor('claude', '/ultrareview 41')).toEqual({ paid: true })
})
it('o card do achado leva onde está, como acontece e a prioridade', () => {
  expect(draftOf({ title: 'Soma errada', detail: 'Soma duas vezes.', file: 'a.ts', line: 4, scenario: 'Um pedido.', severity: 'important' }, 2))
    .toEqual({ finding: 2, title: 'Soma errada', priority: 'high', spec: 'Soma duas vezes.\n\nOnde: `a.ts:4`\n\nComo acontece: Um pedido.' })
})
it('a resposta à parte troca a pergunta que esperava, sem repetir', () => {
  const asked = { id: 'a', session: 's', thread: 'a', question: 'q', answer: null, state: 'asking' as const, at: 1 }
  expect(putAside([asked], { ...asked, state: 'done', answer: 'r' })).toEqual([{ ...asked, state: 'done', answer: 'r' }])
})
it('achado corrigido ou que já virou card não se escolhe; quem só lê não vê botões', async () => {
  const review = { findings: [{ title: 'Um' }, { title: 'Dois', outcome: 'fixed' as const }, { title: 'Três', card: { id: 'c', number: 9 } }] }
  const message = { sequence: 1, role: 'tool', text: '' } as never, write = vi.fn()
  const talk: TalkTools = { pc: 'casa', device: {} as never, session: 's', cards: false, write }
  const { unmount } = mount(<Talk value={talk}><ReviewCard message={message} review={review} /></Talk>)
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  expect(screen.queryByRole('button', { name: /Criar/ })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Pedir correção de todos' }))
  expect(write.mock.calls[0]![0]).toMatch(/:\n- Um$/)
  unmount()
  mount(<ReviewCard message={message} review={review} />)
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})
