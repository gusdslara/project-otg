import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it } from 'vitest'
import { Dialog } from './dialog'

function Page({ start = false }: { start?: boolean }) {
  const [open, setOpen] = useState(start)
  return <><main id="conteudo" tabIndex={-1}><button onClick={() => setOpen(true)}>Abrir card 7</button><button>Outro</button></main>{open ? <Dialog title="Card 7" onClose={() => setOpen(false)}>conteúdo</Dialog> : null}</>
}

it('ao fechar, o foco volta para quem abriu o diálogo, não para o body', async () => {
  render(<Page />)
  await userEvent.click(screen.getByRole('button', { name: 'Abrir card 7' }))
  expect(screen.getByRole('dialog', { name: 'Card 7' })).toContainElement(document.activeElement as HTMLElement)
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  await expect.poll(() => document.activeElement).toBe(screen.getByRole('button', { name: 'Abrir card 7' }))
})
it('aberto por link direto, sem nada focado antes, devolve o foco ao conteúdo principal', async () => {
  render(<Page start />)
  await userEvent.click(screen.getByRole('button', { name: 'Fechar' }))
  await expect.poll(() => document.activeElement).toBe(screen.getByRole('main'))
})
