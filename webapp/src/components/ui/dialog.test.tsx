import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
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

function Nested({ onOuter }: { onOuter(): void }) {
  const [inner, setInner] = useState(false)
  return <Dialog title="Card 7" onClose={onOuter}><button onClick={() => setInner(true)}>Ampliar</button>{inner ? <Dialog title="Print" onClose={() => setInner(false)}>imagem</Dialog> : null}</Dialog>
}
it('Esc logo depois de abrir um diálogo por cima fecha só o de cima, mesmo antes de a Radix trocar de camada', async () => {
  // A Radix só passa o Esc para a camada nova duas tarefas depois de ela montar. Um Esc nesse intervalo (teste sob carga,
  // botão voltar do Android) chegava ao diálogo de baixo e fechava o card inteiro, com o print junto.
  const onOuter = vi.fn()
  render(<Nested onOuter={onOuter} />)
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  scope.IS_REACT_ACT_ENVIRONMENT = false
  try {
    screen.getByRole('button', { name: 'Ampliar' }).click()
    // Só microtarefas: o React já montou o diálogo de cima, e as tarefas em que a Radix reordena as camadas ainda não rodaram.
    for (let turn = 0; turn < 20; turn++) await Promise.resolve()
    expect(screen.getByRole('dialog', { name: 'Print' })).toBeVisible()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Print' })).toBeNull())
    expect(onOuter).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Card 7' })).toBeVisible()
  } finally { scope.IS_REACT_ACT_ENVIRONMENT = true }
})
