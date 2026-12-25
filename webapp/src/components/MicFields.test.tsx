import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, type ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Composer } from '@/features/chat/Composer'
import { PendingCard } from '@/features/inbox/PendingCard'
import { CardForm } from '@/features/kanban/CardForm'
import { Timeline } from '@/features/kanban/Timeline'
import { CommandHost, openCommand } from '@/features/shell/CommandDialog'
import { pc, touchScreen } from '@/test/app'
import { card } from '@/test/helpers'
import { mount } from '@/test/render'

const dictate = vi.fn()
beforeEach(() => { touchScreen(); dictate.mockClear(); Object.assign(window, { OtgNative: { dictate, stopDictation: vi.fn(), haptic: vi.fn() } }) })
afterEach(() => { Reflect.deleteProperty(window, 'OtgNative'); vi.unstubAllGlobals() })
function Comment() { const field = useRef<HTMLTextAreaElement>(null); return <Timeline card={card()} events={[]} field={field} /> }

it.each<[string, string, ReactElement]>([
  ['mensagem', 'Mensagem', <Composer draftKey="d" device={pc()} placeholder="Escreva" label="Mensagem" onSend={async () => {}} />],
  ['resposta', 'Outra resposta', <PendingCard item={{ id: 'pd', session: 's1', kind: 'question', questions: [{ question: 'Qual banco?', options: [{ label: 'Postgres' }] }] }} pc="casa" />],
  ['card', 'Título', <CardForm projects={[{ id: 'k1', name: 'Loja' }]} submitLabel="Criar card" onSubmit={async () => {}} onCancel={() => {}} />],
  ['comentário', 'Comentário', <Comment />],
  ['comando', 'O que você quer fazer?', <CommandHost />],
])('no app, a fala do aparelho entra no campo de %s, e dá para completar digitando', async (what, name, ui) => {
  mount(ui)
  if (what === 'comando') act(() => openCommand())
  const field = await screen.findByRole('textbox', { name })
  const place = what === 'card' ? within(screen.getByRole('group', { name: 'Falar o nome do card' })) : screen
  await userEvent.click(place.getByRole('button', { name: 'Ditar' }))
  expect(dictate).toHaveBeenCalledOnce()
  const id = dictate.mock.calls[0]![0] as string
  act(() => window.otgDictation!({ id, state: 'listening' }))
  act(() => window.otgDictation!({ id, state: 'final', text: 'corrigir o frete' }))
  expect(field).toHaveValue('corrigir o frete')
  await userEvent.type(field, ' hoje')
  expect(field).toHaveValue('corrigir o frete hoje')
})
