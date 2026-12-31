import { afterEach, expect, it, vi } from 'vitest'
import { can, nativeSession, onDictation, onReturned, returned, sharedFiles, tell } from './native'

afterEach(() => { delete window.OtgNative; delete window.otgDictation })
it('lê os PCs do app e recusa prefixos estranhos', () => {
  window.OtgNative = { session: () => JSON.stringify({ theme: 'dark', pcs: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }, { id: 'x', name: 'X', prefix: 'https://fora.exemplo', token: 't' }] }) } as unknown as Window['OtgNative']
  expect(nativeSession()?.pcs).toEqual([{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }])
})
it('o tema que o app manda não chega ao console: vale o escolhido em Ajustes, ou o do sistema', () => {
  // Antes o valor era gravado a cada abertura, apagando a escolha do dono e travando o tema quando o Android mudava.
  window.OtgNative = { session: () => JSON.stringify({ theme: 'dark', pcs: [] }) } as unknown as Window['OtgNative']
  expect(nativeSession()).toEqual({ pcs: [] })
  expect(nativeSession()).not.toHaveProperty('theme')
})
it('método ausente no app não derruba o console', () => {
  expect(tell('haptic', 'tick')).toBe(false)
  const setBadge = vi.fn()
  window.OtgNative = { setBadge } as unknown as Window['OtgNative']
  expect(tell('haptic', 'tick')).toBe(false)
  expect(tell('setBadge', '3')).toBe(true)
  expect(setBadge).toHaveBeenCalledWith('3')
  expect(can('dictate')).toBe(false)
  expect(tell('dictate', 'a1')).toBe(false)
})
it('o ditado do app volta por window.otgDictation só para quem pediu', () => {
  const [first, second] = [vi.fn(), vi.fn()]
  const off = onDictation('a', first)
  onDictation('b', second)
  window.otgDictation!({ id: 'a', state: 'partial', text: 'olá' })
  window.otgDictation!({ id: 'desconhecido', state: 'final', text: 'x' })
  expect(first).toHaveBeenCalledWith({ id: 'a', state: 'partial', text: 'olá' })
  expect(second).not.toHaveBeenCalled()
  off()
  window.otgDictation!({ id: 'a', state: 'final', text: 'olá mundo' })
  expect(first).toHaveBeenCalledTimes(1)
})
it('converte o que foi compartilhado em arquivos', async () => {
  const [file] = sharedFiles(JSON.stringify([{ name: 'nota.txt', mime: 'text/plain', data: btoa('oi') }, { name: 'sem dados' }]))
  expect(file).toMatchObject({ name: 'nota.txt', type: 'text/plain', size: 2 })
  expect(sharedFiles('lixo')).toEqual([])
})
it('a volta da entrada chega a quem a espera mesmo numa WebView sem URL.canParse, e a de outra tentativa não', () => {
  // Achado num Android 14 com a WebView 113: o app voltava sozinho e a conta não entrava.
  vi.stubGlobal('URL', class extends URL { static override canParse = undefined as never })
  const got: string[] = [], link = 'https://exemplo.com/oauth?state=e1'
  returned('http://127.0.0.1:1455/auth/callback?code=velho&state=e0')
  const off = onReturned(link, address => got.push(address))
  returned('isto não é um endereço')
  returned('http://127.0.0.1:1455/auth/callback?code=c1&state=e1')
  off()
  expect(got).toEqual(['http://127.0.0.1:1455/auth/callback?code=c1&state=e1'])
  vi.unstubAllGlobals()
})
