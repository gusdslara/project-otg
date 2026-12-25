import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import * as feedback from '@/features/shell/feedback'
import * as api from '@/lib/api'
import type { GitStatus } from '@/lib/types'
import { pc } from '@/test/app'
import { mount } from '@/test/render'
import GitPanel from './GitPanel'

const target = { session: 's1' }
const status: GitStatus = { branch: 'ajuste-frete', upstream: 'origin/ajuste-frete', ahead: 1, behind: 2, files: [{ path: 'src/frete.ts', index: 'M', worktree: ' ' }, { path: 'src/carrinho.ts', index: ' ', worktree: 'M' }] }
function open() {
  const request = vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => ((body as { action: string }).action === 'status' ? status : {}) as never)
  mount(<GitPanel device={pc()} target={target} busy={false} />)
  /** Só o que muda o repositório, na ordem em que foi pedido. */
  return () => request.mock.calls.map(call => call[2] as { action: string }).filter(body => body.action !== 'status')
}

it('prepara o arquivo e cria o commit com a mensagem escrita', async () => {
  const asked = open()
  await userEvent.click(await screen.findByRole('button', { name: 'Preparar src/carrinho.ts' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Mensagem do commit' }), 'Corrige o frete')
  await userEvent.click(screen.getByRole('button', { name: /^Criar commit com/ }))
  await waitFor(() => expect(asked()).toEqual([{ target, action: 'stage', path: 'src/carrinho.ts' }, { target, action: 'commit', message: 'Corrige o frete' }]))
})
it('pull vai direto; push só depois de confirmado', async () => {
  const asked = open()
  const confirm = vi.spyOn(feedback, 'confirmDialog').mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await userEvent.click(await screen.findByRole('button', { name: 'Pull 2' }))
  await waitFor(() => expect(asked()).toEqual([{ target, action: 'pull' }]))
  await userEvent.click(screen.getByRole('button', { name: 'Push 1' }))
  expect(confirm).toHaveBeenCalledWith('Enviar para o repositório?', '1 commit vai de ajuste-frete para origin/ajuste-frete.', 'Fazer push')
  expect(asked()).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'Push 1' }))
  await waitFor(() => expect(asked()[1]).toEqual({ target, action: 'push', confirm: true }))
})
