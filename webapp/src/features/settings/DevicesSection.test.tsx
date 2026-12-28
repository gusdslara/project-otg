import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import * as auth from '@/features/auth/access'
import { WaitingApproval } from '@/features/auth/WaitingApproval'
import * as api from '@/lib/api'
import { Dialogs } from '@/features/shell/feedback'
import type { Capability } from '@/lib/contract'
import { createStore } from '@/lib/store'
import { machinesKey } from '@/live/machines'
import { mount } from '@/test/render'
import { DevicesSection } from './DevicesSection'

const { access } = auth
const casa = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }
const told = 'Um aparelho pareado tem acesso total aos projetos desta máquina. Para ver o quadro de todas as máquinas, o aparelho entra com a senha do site.'
afterEach(() => { vi.restoreAllMocks(); access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false }) })

it('a lista de aparelhos diz o que um aparelho pareado alcança', async () => {
  access.set({ ready: true, passwordLogin: true, devices: [casa], adding: false, locked: false })
  vi.spyOn(api, 'request').mockResolvedValue({ items: [{ id: 'd1', name: 'Pixel', terminal: false }] } as never)
  mount(<DevicesSection device={casa} />)
  expect(await screen.findByText('Pixel')).toBeVisible()
  expect(screen.getByText(told)).toBeVisible()
})
it('sem a senha confirmada, diz o que falta e oferece confirmar; o aviso continua à vista', async () => {
  access.set({ ready: true, passwordLogin: false, devices: [casa], adding: false, locked: false })
  vi.spyOn(api, 'request').mockRejectedValue(new api.ApiError('Confirme a senha do console para continuar.', 403, { elevate: true }))
  mount(<DevicesSection device={casa} />)
  expect(screen.getByText(told)).toBeVisible()
  expect(await screen.findByText('Confirme a senha para ver quem tem acesso a esta máquina.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirmar senha' })).toBeEnabled()
})

/** Dois celulares do mesmo modelo, um esperando e o outro também: só o código os separa. */
const twins = [{ id: 'a1b2c3d4' + '0'.repeat(56), name: 'Pixel', terminal: false, pending: true }, { id: 'e5f6a7b8' + '0'.repeat(56), name: 'Pixel', terminal: false, pending: true }, { id: '01234567' + '0'.repeat(56), name: 'Relógio', terminal: true }]
function show(can: Capability[]) {
  access.set({ ready: true, passwordLogin: true, devices: [casa], adding: false, locked: false })
  const sent = vi.spyOn(api, 'request').mockResolvedValue({ items: twins } as never)
  mount(<><DevicesSection device={casa} /><Dialogs /></>, '/', queries => queries.setQueryData([...machinesKey, 'casa'], [{ id: 'casa', name: 'Casa', role: 'dev', state: 'online', seenAt: 1, can }]))
  return sent
}
it('dois aparelhos com o mesmo nome se distinguem pelo código, na linha e na pergunta de quem aprova', async () => {
  const sent = show(['machines.view', 'users.manage'])
  const rows = await screen.findAllByRole('listitem')
  expect(rows.map(row => /[0-9A-F]{4}-[0-9A-F]{4}/.exec(row.textContent)?.[0])).toEqual(['A1B2-C3D4', 'E5F6-A7B8', '0123-4567'])
  await userEvent.click(within(rows[1]!).getByRole('button', { name: 'Aprovar' }))
  const ask = await screen.findByRole('dialog', { name: 'Aprovar Pixel?' })
  expect(ask).toHaveTextContent('Código E5F6-A7B8.')
  await userEvent.click(within(ask).getByRole('button', { name: 'Aprovar' }))
  expect(sent).toHaveBeenCalledWith(casa, 'devices', { action: 'approve', device: twins[1]!.id }, expect.anything())
})
it('sem poder administrar pessoas, a linha só diz o estado e oferece revogar', async () => {
  show(['machines.view', 'machines.manage'])
  const rows = await screen.findAllByRole('listitem')
  expect(rows[0]).toHaveTextContent('Espera aprovação')
  expect(rows[2]).toHaveTextContent('Terminal liberado')
  expect([screen.queryByRole('button', { name: 'Aprovar' }), screen.queryByRole('switch')]).toEqual([null, null])
  expect(screen.getAllByRole('button', { name: 'Revogar' })).toHaveLength(3)
})
it('o aparelho que espera mostra o mesmo código que a lista mostra a quem aprova', async () => {
  access.set({ ready: true, passwordLogin: false, devices: [{ ...casa, token: 'credencial-de-teste' }], adding: false, locked: false })
  const status = createStore({ link: 'offline' as const, lastSync: 0, error: 'Espere um administrador aprovar este aparelho.' as string | undefined })
  vi.spyOn(auth, 'liveFor').mockReturnValue({ device: casa, skew: 0, status, on: () => () => {} } as never)
  mount(<WaitingApproval />)
  expect(await screen.findByRole('status')).toHaveTextContent('Este aparelho espera a aprovação de um administrador em Casa.')
  // sha256sum da credencial: 8 primeiros dígitos, que são o começo do id que a máquina guarda.
  expect(await screen.findByText('C8BD-1E26')).toBeVisible()
})
