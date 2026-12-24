import { afterEach, expect, it, vi } from 'vitest'
import { nativeSession, sharedFiles, tell } from './native'

afterEach(() => { delete window.OtgNative })
it('lê os PCs do app e recusa prefixos estranhos', () => {
  window.OtgNative = { session: () => JSON.stringify({ theme: 'dark', pcs: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }, { id: 'x', name: 'X', prefix: 'https://fora.exemplo', token: 't' }] }) } as unknown as Window['OtgNative']
  expect(nativeSession()).toEqual({ theme: 'dark', pcs: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] })
})
it('método ausente no app não derruba o console', () => {
  expect(tell('haptic', 'tick')).toBe(false)
  const setBadge = vi.fn()
  window.OtgNative = { setBadge } as unknown as Window['OtgNative']
  expect(tell('haptic', 'tick')).toBe(false)
  expect(tell('setBadge', '3')).toBe(true)
  expect(setBadge).toHaveBeenCalledWith('3')
})
it('converte o que foi compartilhado em arquivos', async () => {
  const [file] = sharedFiles(JSON.stringify([{ name: 'nota.txt', mime: 'text/plain', data: btoa('oi') }, { name: 'sem dados' }]))
  expect(file).toMatchObject({ name: 'nota.txt', type: 'text/plain', size: 2 })
  expect(sharedFiles('lixo')).toEqual([])
})
