import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Copy } from './Copy'

afterEach(() => vi.restoreAllMocks())

it('copia e responde no próprio lugar; o toque não abre o cartão que está embaixo', async () => {
  const user = userEvent.setup(), copied = vi.spyOn(navigator.clipboard, 'writeText'), open = vi.fn()
  render(<div onClick={open}><Copy value="ssh devops@203.0.113.20" /></div>)
  await user.click(screen.getByRole('button', { name: 'Copiar ssh devops@203.0.113.20' }))
  expect(copied).toHaveBeenCalledWith('ssh devops@203.0.113.20')
  // Nenhuma palavra entra ao lado do texto: o ícone troca no lugar, e só o leitor de tela ouve "Copiado".
  const button = screen.getByRole('button')
  await waitFor(() => expect(button).toHaveAttribute('data-copied'))
  expect(button).toHaveTextContent(/^ssh devops@203\.0\.113\.20$/)
  expect(button.querySelectorAll('svg')).toHaveLength(1)
  expect(screen.getByText('Copiado')).toHaveClass('sr-only')
  expect(screen.getByText('Copiado')).toHaveAttribute('aria-live', 'polite')
  expect(open).not.toHaveBeenCalled()
})
it('quando o navegador não deixa copiar, mostra o texto inteiro para copiar à mão', async () => {
  const user = userEvent.setup()
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('não', 'NotAllowedError'))
  document.execCommand = () => false
  render(<Copy value="203.0.113.20" label="Copiar o endereço">•••</Copy>)
  await user.click(screen.getByRole('button', { name: 'Copiar o endereço' }))
  expect(await screen.findByText('Selecione e copie')).toBeVisible()
  expect(screen.getByText('203.0.113.20')).toBeVisible()
})
