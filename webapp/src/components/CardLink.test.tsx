import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes, useParams } from 'react-router'
import { expect, it } from 'vitest'
import { mount } from '@/test/render'
import { CardLink, SessionLink } from './CardLink'

const ref = { id: '00000000-0000-4000-8000-000000000005', number: 5, title: 'Fila de mensagens editável' }
const Chat = () => { const { pc, id } = useParams(); return <main>Conversa {pc}/{id}<CardLink card={ref} /></main> }
const Card = () => { const { card } = useParams(); return <main>Card {card}<SessionLink pc="casa do zé" session="s-fila" /></main> }
const app = <Routes><Route path="/s/:pc/:id" element={<Chat />} /><Route path="/kanban/:card" element={<Card />} /></Routes>

it('da conversa abre o card e do card volta para a conversa', async () => {
  mount(app, '/s/casa%20do%20z%C3%A9/s-fila')
  await userEvent.click(screen.getByRole('link', { name: 'Abrir o card 5: Fila de mensagens editável' }))
  expect(screen.getByRole('main')).toHaveTextContent('Card ' + ref.id)
  await userEvent.click(screen.getByRole('link', { name: 'Abrir conversa' }))
  expect(screen.getByRole('main')).toHaveTextContent('Conversa casa do zé/s-fila')
})
it('no celular (compact) continua à vista, só com o número; os dois têm alvo de 44 px no toque', () => {
  mount(<><CardLink card={ref} compact /><SessionLink pc="casa" session="s1">Ver a IA trabalhando</SessionLink></>)
  const card = screen.getByRole('link', { name: /Abrir o card 5/ })
  expect(card).toHaveTextContent('#5')
  expect(card).not.toHaveTextContent('Fila')
  expect(card).toHaveAttribute('title', ref.title)
  for (const link of [card, screen.getByRole('link', { name: 'Ver a IA trabalhando' })]) expect(link).toHaveClass('pointer-coarse:min-h-11')
})
it('sessão sem card não desenha nada', () => {
  const { container } = mount(<CardLink card={null} />)
  expect(container.innerHTML).toBe('')
})
