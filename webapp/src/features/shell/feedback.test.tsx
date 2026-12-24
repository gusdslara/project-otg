import { act, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { mount } from '@/test/render'
import { toast, Toasts } from './feedback'

it('o mesmo aviso de novo não empilha; avisos diferentes aparecem juntos', () => {
  mount(<Toasts />)
  act(() => { toast('Concluída · #1 Card'); toast('Concluída · #1 Card'); toast('Copiado.') })
  expect(screen.getAllByRole('status').map(item => item.textContent)).toEqual(['Concluída · #1 Card', 'Copiado.'])
})
