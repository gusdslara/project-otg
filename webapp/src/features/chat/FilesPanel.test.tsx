import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { pc } from '@/test/app'
import { mount } from '@/test/render'
import FilesPanel from './FilesPanel'

it('abre a pasta, lê o arquivo, edita e salva por cima da versão que foi lida', async () => {
  const target = { session: 's1' }
  const request = vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => {
    const { action, path } = body as { action: string; path: string }
    if (action === 'list') return { items: path === '.' ? [{ name: 'src', dir: true }] : [{ name: 'frete.txt', dir: false, size: 12 }] } as never
    return (action === 'read' ? { text: 'taxa = 10', hash: 'h1' } : { hash: 'h2' }) as never
  })
  mount(<FilesPanel device={pc()} target={target} root="/home/ana/loja" />)
  await userEvent.click(await screen.findByRole('button', { name: 'src' }))
  await userEvent.click(await screen.findByRole('button', { name: /^frete.txt/ }))
  expect(await screen.findByText('taxa = 10')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Editar' }))
  const field = screen.getByRole('textbox', { name: 'Conteúdo de src/frete.txt' })
  await userEvent.clear(field)
  await userEvent.type(field, 'taxa = 12')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  expect(request).toHaveBeenLastCalledWith(pc(), 'files', { target, action: 'write', path: 'src/frete.txt', content: 'taxa = 12', hash: 'h1' })
  expect(await screen.findByText('taxa = 12')).toBeVisible()
})
