import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { RemoteImage } from '@/lib/images'
import { mount } from '@/test/render'
import { Gallery, Thumb } from './Thumb'

const image = (key: string, change: Partial<RemoteImage> = {}): RemoteImage => ({ key, name: key + '.png', mime: 'image/png', thumb: vi.fn(async () => 'data:image/png;base64,' + key), full: vi.fn(async () => 'blob:' + key), ...change })

it('carrega pela função autenticada, mostra o esqueleto antes e a imagem depois', async () => {
  let deliver!: (url: string) => void
  const item = image('tela', { caption: 'Tela de login', width: 720, height: 1560, thumb: vi.fn(() => new Promise<string>(resolve => { deliver = resolve })) })
  const onOpen = vi.fn()
  mount(<Thumb image={item} onOpen={onOpen} />)
  const button = screen.getByRole('button', { name: 'Ampliar: Tela de login' })
  expect(screen.getByRole('status', { name: 'Carregando imagem' })).toBeInTheDocument()
  expect(button.style.aspectRatio).toBe('720 / 1560')
  deliver('data:image/png;base64,AAAA')
  expect(await screen.findByRole('img', { name: 'Tela de login' })).toHaveAttribute('src', 'data:image/png;base64,AAAA')
  expect(button).toHaveClass('min-w-11')
  await userEvent.click(button)
  expect(onOpen).toHaveBeenCalledTimes(1)
})
it('se a miniatura falha, o toque tenta de novo em vez de abrir', async () => {
  const thumb = vi.fn().mockRejectedValueOnce(new Error('rede')).mockRejectedValueOnce(new Error('rede')).mockResolvedValue('data:image/png;base64,BBBB')
  const onOpen = vi.fn()
  mount(<Thumb image={image('falha', { thumb })} onOpen={onOpen} />)
  const retry = await screen.findByRole('button', { name: 'Tentar carregar de novo: falha.png' }, { timeout: 3000 })
  expect(retry).toHaveTextContent('Tentar de novo')
  await userEvent.click(retry)
  expect(await screen.findByRole('img', { name: 'falha.png' })).toBeVisible()
  expect(onOpen).not.toHaveBeenCalled()
})
it('a galeria abre o visualizador na imagem tocada e a mesma miniatura não é baixada de novo', async () => {
  const items = [image('um'), image('dois'), image('tres')]
  mount(<Gallery label="Prints do card" images={items} />)
  expect(screen.getByRole('list', { name: 'Prints do card' }).children).toHaveLength(3)
  await userEvent.click(await screen.findByRole('button', { name: 'Ampliar: dois.png' }))
  const viewer = screen.getByRole('dialog', { name: 'dois.png' })
  expect(viewer).toHaveTextContent('2 de 3')
  await waitFor(() => expect(items[1]!.full).toHaveBeenCalledTimes(1))
  expect(items[1]!.thumb).toHaveBeenCalledTimes(1)
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  await expect.poll(() => document.activeElement).toBe(screen.getByRole('button', { name: 'Ampliar: dois.png' }))
})
it('sem imagens a galeria não desenha nada', () => {
  const { container } = mount(<Gallery images={[]} />)
  expect(container.innerHTML).toBe('')
})
