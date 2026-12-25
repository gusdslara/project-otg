import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { GitStatus } from '@/lib/types'
import { mount } from '@/test/render'
import GitPanel from './GitPanel'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const target = { session: 's1' }
function open() {
  const status: GitStatus = { branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, files: [{ path: 'src/fila.ts', index: 'M', worktree: '.', added: 1, removed: 1 }, { path: 'src/relay.ts', index: '.', worktree: 'M', added: 3, removed: 0 }] }
  const request = vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => ((body as { action: string }).action === 'status' ? status : { files: [{ path: 'src/relay.ts', added: 3, removed: 0, patch: '@@ -1 +1 @@\n-velho\n+novo relay\n' }] }) as never)
  mount(<><GitPanel device={device} target={target} busy={false} /><Dialogs /></>)
  /** Tudo o que mudou algo no repositório, na ordem. */
  const done = () => request.mock.calls.map(call => call[2] as { action: string }).filter(body => !['status', 'log', 'diff'].includes(body.action))
  return { done }
}

it('sem SSH: vê a mudança, prepara o arquivo e cria o commit com a mensagem', async () => {
  const { done } = open()
  await userEvent.click(await screen.findByRole('button', { name: /relay\.ts/, expanded: false }))
  expect(await screen.findByText(/novo relay/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Preparar src/relay.ts' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Mensagem do commit' }), 'corrige a fila')
  await userEvent.click(screen.getByRole('button', { name: 'Criar commit com 1 arquivo' }))
  await waitFor(() => expect(done()).toEqual([{ target, action: 'stage', path: 'src/relay.ts' }, { target, action: 'commit', message: 'corrige a fila' }]))
})
it('pull vai direto; push só depois de confirmar', async () => {
  const { done } = open()
  await userEvent.click(await screen.findByRole('button', { name: 'Pull 1' }))
  await waitFor(() => expect(done()).toEqual([{ target, action: 'pull' }]))
  await userEvent.click(screen.getByRole('button', { name: 'Push 2' }))
  const confirm = await screen.findByRole('dialog', { name: 'Enviar para o repositório?' })
  expect(confirm).toHaveTextContent('2 commits vão de main para origin/main.')
  expect(done()).toHaveLength(1)
  await userEvent.click(within(confirm).getByRole('button', { name: 'Fazer push' }))
  await waitFor(() => expect(done().at(-1)).toEqual({ target, action: 'push', confirm: true }))
})
