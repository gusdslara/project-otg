import { afterEach, expect, it, vi } from 'vitest'
import { drafts } from '@/lib/store'
import { machine } from '@/test/machines'
import { access, liveFor, loadAccess, login, logout, queryClient, syncDevices, unpair } from './access'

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
  expect(access.get()).toMatchObject({ devices: [], notice: 'Nenhuma máquina pareada neste celular. Pareie uma nos ajustes do app.' })
  expect(liveFor('casa')).toBeUndefined()
})

it('sair da conta apaga tudo o que foi escrito, das conversas e da aba, e deixa o tema do navegador como está', async () => {
  const reload = vi.fn()
  vi.stubGlobal('location', { ...location, reload })
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}'))))
  drafts.set('otg-draft/casa/s1', 'mensagem pela metade'); drafts.set('otg-draft/notebook/s9', 'outra')
  localStorage.setItem('otg-theme', 'dark'); for (const key of ['otg-comment/c1', 'otg-new-draft', 'otg-quick-draft', 'otg-card-form/novo', 'otg-commit/casa/x']) drafts.set(key, 'texto da Ana')
  expect(localStorage.getItem('otg-draft/casa/s1')).toBe('mensagem pela metade')
  await logout()
  expect(Object.keys(localStorage).filter(key => key.startsWith('otg-draft/'))).toEqual([])
  expect(localStorage.getItem('otg-theme')).toBe('dark')
  expect(Object.keys(sessionStorage).filter(key => key.startsWith('otg-'))).toEqual([])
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
it('o login vence: a mesma pessoa reencontra o que escrevia; outra entra com tudo limpo, numa página nova e sem digitar a senha duas vezes', async () => {
  const reload = vi.fn()
  let who = 'ana'
  vi.stubGlobal('location', { ...location, reload })
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    const body = url.endsWith('/login') ? { token: 't-' + who, user: { id: 'u-' + who, name: who, role: 'admin', language: 'pt-BR' }, machines: [{ id: 'casa', online: true }] } : url.endsWith('/access') ? { passwordLogin: true, accounts: true } : url.endsWith('/session') ? {} : undefined
    return body ? Promise.resolve(new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })) : new Promise(() => {})
  }))
  const expire = () => access.set(current => ({ ...current, devices: [] }))
  await loadAccess()
  await login('x')
  drafts.set('otg-new-draft', 'segredo da Ana'); drafts.set('otg-draft/casa/s1', 'meia mensagem')
  expire()
  await login('x')
  expect([drafts.get('otg-new-draft'), drafts.get('otg-draft/casa/s1'), reload.mock.calls.length]).toEqual(['segredo da Ana', 'meia mensagem', 0])
  expire()
  who = 'caio'
  await login('x')
  expect([drafts.get('otg-new-draft'), drafts.get('otg-draft/casa/s1'), reload.mock.calls.length]).toEqual(['', '', 1])
  // Até a página recarregar ninguém entrou nela: a memória ainda é da Ana.
  expect(access.get().devices).toEqual([])
  await loadAccess()
  expect(access.get()).toMatchObject({ user: { name: 'caio' }, devices: [{ id: 'casa', token: 't-caio' }] })
  expect(JSON.stringify({ ...sessionStorage })).not.toContain('t-caio')
  access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false })
})
it('cadastrar e remover uma máquina não faz a tela ir e voltar sem fim entre as duas listas guardadas', () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  const casa = machine({ id: 'casa' }), nova = machine({ id: 'nova', state: 'waiting' }), ids = () => access.get().devices.map(device => device.id).join()
  access.set({ ready: true, passwordLogin: true, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }], adding: false, locked: false })
  // Como o Shell: cada lista que a consulta do momento entrega volta para syncDevices.
  const settle = () => { for (let turn = 0; turn < 10; turn++) { const before = ids(); syncDevices(queryClient.getQueryData<(typeof casa)[]>(['machines', before]) ?? []); if (ids() === before) return turn } return Infinity }
  queryClient.setQueryData(['machines', 'casa'], [casa, nova]); settle()
  expect(ids()).toBe('casa,nova')
  queryClient.setQueryData(['machines', 'casa,nova'], [casa])
  expect(settle()).toBe(1)
  expect(ids()).toBe('casa')
  queryClient.clear(); access.set({ ready: false, passwordLogin: false, devices: [], adding: false, locked: false })
})
