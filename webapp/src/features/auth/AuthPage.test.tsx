import { render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { access } from './access'
import { AuthPage, PAIRED_ACCESS } from './AuthPage'

const blank = { ready: true, passwordLogin: false, devices: [], adding: false, locked: false }
afterEach(() => access.set({ ...blank, ready: false }))

it('a tela de parear diz o que o pareamento dá: acesso total aos projetos do PC, e o quadro de todos os PCs é pela senha do site', () => {
  access.set(blank)
  render(<AuthPage />)
  expect(screen.getByRole('heading', { name: 'Parear um PC' })).toBeVisible()
  expect(screen.getByRole('note')).toHaveTextContent('Um aparelho pareado tem acesso total aos projetos deste PC. Para ver o quadro de todos os PCs, o aparelho entra com a senha do site.')
  expect(PAIRED_ACCESS).toBe(screen.getByRole('note').textContent)
})
it('quem entra com a senha do site não vê o aviso de pareamento', () => {
  access.set({ ...blank, passwordLogin: true })
  render(<AuthPage />)
  expect(screen.getByRole('heading', { name: 'Entrar' })).toBeVisible()
  expect(screen.queryByRole('note')).toBeNull()
})
