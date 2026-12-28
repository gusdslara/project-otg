import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import * as api from '@/lib/api'
import { setLanguage } from '@/lib/i18n'
import { enter, leave, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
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
it('com as operações travadas na máquina, o arquivo abre para ler, com o motivo de não editar', async () => {
  vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => ((body as { action: string }).action === 'list' ? { items: [{ name: 'fila.ts', size: 16 }] } : { text: 'const limite = 1', hash: 'h1' }) as never)
  enter(pc())
  try {
    mount(<FilesPanel device={pc()} target={{ session: 's1' }} root="/home/dono/loja" />, '/', queries => listMachines(queries, [machine({ features: { ops: { ready: false, reason: 'Travado no host.json desta máquina.' } } as never })]))
    await userEvent.click(await screen.findByRole('button', { name: /fila\.ts/ }))
    expect(await screen.findByRole('button', { name: 'Editar' })).toBeDisabled()
    expect(screen.getByRole('note')).toHaveTextContent('Travado no host.json desta máquina.')
  } finally { leave() }
})
it('em inglês, a recusa do servidor aparece traduzida: ao listar a pasta e ao abrir o arquivo', async () => {
  const no = 'Sem permissão para abrir a pasta do projeto.', said = 'No permission to open the project folder.'
  await setLanguage('en', false)
  try {
    const request = vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError(no, 403, { error: no }))
    const first = mount(<FilesPanel device={pc()} target={{ session: 's1' }} root="/home/dono/loja" />)
    expect(await screen.findByText(said)).toBeVisible()
    first.unmount()
    request.mockImplementation(async (_device, _path, body) => {
      if ((body as { action: string }).action !== 'list') throw new api.ApiError(no, 403, { error: no })
      return { items: [{ name: 'fila.ts', size: 16 }] } as never
    })
    mount(<FilesPanel device={pc()} target={{ session: 's1' }} root="/home/dono/loja" />)
    await userEvent.click(await screen.findByRole('button', { name: /fila\.ts/ }))
    expect(await screen.findByText(said)).toBeVisible()
    expect(screen.queryByText(no)).toBeNull()
  } finally { await setLanguage('pt-BR', false) }
})
