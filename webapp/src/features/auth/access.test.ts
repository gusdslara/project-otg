import { afterEach, expect, it, vi } from 'vitest'
import { access, liveFor, loadAccess } from './access'

afterEach(() => { delete window.OtgNative; delete window.otgSession; vi.unstubAllGlobals() })

it('no app Android, quando as credenciais mudam o console troca os PCs em uso, sem recarregar a página', async () => {
  // As conexões ao vivo ficam abertas sem resposta: aqui só interessa quem está conectado a quê.
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  let pcs = [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'antigo' }]
  window.OtgNative = { session: () => JSON.stringify({ theme: 'dark', pcs }) } as unknown as Window['OtgNative']
  await loadAccess()
  expect(access.get()).toMatchObject({ ready: true, devices: [{ id: 'casa', token: 'antigo' }] })
  expect(typeof window.otgSession).toBe('function')
  const first = liveFor('casa')

  pcs = [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'novo' }, { id: 'notebook', name: 'Notebook', prefix: '/pc/notebook', token: 't2' }]
  window.otgSession!(JSON.stringify({ pcs }))
  expect(access.get().devices.map(device => [device.id, device.token])).toEqual([['casa', 'novo'], ['notebook', 't2']])
  // O token antigo não é mais usado em lugar nenhum.
  expect(liveFor('casa')).not.toBe(first)
  expect(liveFor('casa')!.device.token).toBe('novo')

  pcs = []
  window.otgSession!(JSON.stringify({ pcs }))
  expect(access.get()).toMatchObject({ devices: [], notice: 'Nenhum PC pareado neste celular. Pareie um PC nos ajustes do app.' })
  expect(liveFor('casa')).toBeUndefined()
})
