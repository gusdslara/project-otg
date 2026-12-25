import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { mount } from '@/test/render'
import FilesPanel from './FilesPanel'

it('sem SSH: abre a pasta, lê o arquivo, edita e salva por cima da versão que foi lida', async () => {
  const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }, target = { session: 's1' }
  const request = vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => {
    const { action, path } = body as { action: string; path: string }
    if (action === 'list') return { items: path === '.' ? [{ name: 'src', dir: true }] : [{ name: 'fila.ts', size: 16 }] } as never
    return (action === 'read' ? { text: 'const limite = 1', hash: 'h1' } : { hash: 'h2' }) as never
  })
  mount(<FilesPanel device={device} target={target} root="/home/dono/loja" />)
  await userEvent.click(await screen.findByRole('button', { name: 'src' }))
  await userEvent.click(await screen.findByRole('button', { name: /fila\.ts/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'Editar' }))
  const text = screen.getByRole('textbox', { name: 'Conteúdo de src/fila.ts' })
  expect(text).toHaveValue('const limite = 1')
  await userEvent.type(text, '0')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await waitFor(() => expect(request).toHaveBeenCalledWith(device, 'files', { target, action: 'write', path: 'src/fila.ts', content: 'const limite = 10', hash: 'h1' }))
  expect(await screen.findByRole('button', { name: 'Editar' })).toBeVisible()
})
