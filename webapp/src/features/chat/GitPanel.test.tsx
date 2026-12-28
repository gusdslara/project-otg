import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { Dialogs } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { setLanguage } from '@/lib/i18n'
import type { GitStatus } from '@/lib/types'
import { enter, leave, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import GitPanel from './GitPanel'

const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const target = { session: 's1' }
function open(seed?: Parameters<typeof mount>[2]) {
  const status: GitStatus = { branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, files: [{ path: 'src/fila.ts', index: 'M', worktree: '.', added: 1, removed: 1 }, { path: 'src/relay.ts', index: '.', worktree: 'M', added: 3, removed: 0 }] }
  const request = vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => ((body as { action: string }).action === 'status' ? status : { files: [{ path: 'src/relay.ts', added: 3, removed: 0, patch: '@@ -1 +1 @@\n-velho\n+novo relay\n' }] }) as never)
  mount(<><GitPanel device={device} target={target} busy={false} /><Dialogs /></>, '/', seed)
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
it('com as operações travadas na máquina, dá para ver as mudanças, e nada que mexe no repositório responde', async () => {
  enter(pc())
  try {
    const { done } = open(queries => listMachines(queries, [machine({ features: { ops: { ready: false, reason: 'Travado no host.json desta máquina.' } } as never })]))
    expect(await screen.findByRole('button', { name: /relay\.ts/, expanded: false })).toBeEnabled()
    expect(screen.getByRole('note')).toHaveTextContent('Travado no host.json desta máquina.')
    for (const name of ['Pull 1', 'Push 2', 'Preparar src/relay.ts', 'Descartar mudanças de src/relay.ts', 'Tirar do commit src/fila.ts']) expect(screen.getByRole('button', { name })).toBeDisabled()
    await userEvent.type(screen.getByRole('textbox', { name: 'Mensagem do commit' }), 'corrige a fila')
    expect(screen.getByRole('button', { name: 'Criar commit com 1 arquivo' })).toBeDisabled()
    expect(done()).toEqual([])
  } finally { leave() }
})
it('em inglês, a recusa do servidor aparece traduzida: ao ler o git, no histórico e na diferença', async () => {
  const no = 'Esta pasta não é um repositório git.', said = 'This folder is not a git repository.'
  await setLanguage('en', false)
  try {
    const request = vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError(no, 400, { error: no }))
    const first = mount(<GitPanel device={device} target={target} busy={false} />)
    expect(await screen.findByText(said)).toBeVisible()
    first.unmount()
    request.mockImplementation(async (_device, _path, body) => {
      if ((body as { action: string }).action !== 'status') throw new api.ApiError(no, 400, { error: no })
      return { branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, files: [{ path: 'src/relay.ts', index: '.', worktree: 'M', added: 3, removed: 0 }] } as never
    })
    mount(<GitPanel device={device} target={target} busy={false} />)
    await userEvent.click(await screen.findByRole('button', { name: /relay\.ts/, expanded: false }))
    expect(await screen.findByText(said)).toBeVisible()
    await userEvent.click(screen.getByRole('tab', { name: 'Commits' }))
    expect(await screen.findByText(said)).toBeVisible()
    expect(screen.queryByText(no)).toBeNull()
  } finally { await setLanguage('pt-BR', false) }
})
