import { afterEach, expect, it, vi } from 'vitest'
import { drafts } from '@/lib/store'
import { access, liveFor, loadAccess, logout, unpair } from './access'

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

it('sair da conta apaga os rascunhos das conversas e deixa o resto do navegador como está', async () => {
  const reload = vi.fn()
  vi.stubGlobal('location', { ...location, reload })
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}'))))
  drafts.set('otg-draft/casa/s1', 'mensagem pela metade'); drafts.set('otg-draft/notebook/s9', 'outra')
  localStorage.setItem('otg-theme', 'dark'); sessionStorage.setItem('otg-comment/c1', 'comentário')
  expect(localStorage.getItem('otg-draft/casa/s1')).toBe('mensagem pela metade')
  await logout()
  expect(Object.keys(localStorage).filter(key => key.startsWith('otg-draft/'))).toEqual([])
  expect(localStorage.getItem('otg-theme')).toBe('dark')
  expect(sessionStorage.getItem('otg-comment/c1')).toBe('comentário')
  expect(reload).toHaveBeenCalled()
})
it('desparear o último PC também apaga os rascunhos; com outro PC ainda pareado eles ficam', async () => {
  const reload = vi.fn()
  vi.stubGlobal('location', { ...location, reload })
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { headers: { 'Content-Type': 'application/json' } }))))
  const casa = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't1' }, notebook = { id: 'notebook', name: 'Notebook', prefix: '/pc/notebook', token: 't2' }
  access.set({ ready: true, passwordLogin: false, devices: [casa, notebook], adding: false, locked: false })
  drafts.set('otg-draft/casa/s1', 'mensagem pela metade')
  await unpair(notebook).catch(() => {})
  expect(drafts.get('otg-draft/casa/s1')).toBe('mensagem pela metade')
  access.set({ ready: true, passwordLogin: false, devices: [casa], adding: false, locked: false })
  await unpair(casa)
  expect(drafts.get('otg-draft/casa/s1')).toBe('')
  expect(reload).toHaveBeenCalled()
  access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false })
})
