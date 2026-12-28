import { act, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { mount } from '@/test/render'
import { toast, Toasts } from './feedback'

it('o mesmo aviso de novo não empilha; avisos diferentes aparecem juntos', () => {
  mount(<Toasts />)
  act(() => { toast('Concluída · #1 Card'); toast('Concluída · #1 Card'); toast('Copiado.') })
  expect(screen.getAllByRole('status').map(item => item.textContent)).toEqual(['Concluída · #1 Card', 'Copiado.'])
})
it('com Desfazer, o aviso fica os 8 s em que ainda dá para desfazer', () => {
  vi.useFakeTimers()
  try {
    mount(<Toasts />)
    act(() => { toast('Copiado agora.'); toast('Aviso escondido nesta máquina.', 'info', { label: 'Desfazer', run() {} }) })
    act(() => { vi.advanceTimersByTime(7900) })
    expect(screen.queryByText('Copiado agora.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Desfazer' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.queryByRole('button', { name: 'Desfazer' })).toBeNull()
  } finally { vi.useRealTimers() }
})
