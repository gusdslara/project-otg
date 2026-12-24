import { expect, it, vi } from 'vitest'

it('o cofre cifra o token e só abre com a senha certa', async () => {
  const first = await import('./vault')
  await first.saveVault([{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'token-secreto' }], 'senha-longa')
  expect(localStorage.getItem('otg-vault')).not.toContain('token-secreto')
  vi.resetModules()
  const fresh = await import('./vault')
  await expect(fresh.unlockVault('errada')).rejects.toThrow('Senha incorreta')
  await expect(fresh.unlockVault('senha-longa')).resolves.toEqual([{ name: 'Casa', prefix: '/pc/casa', token: 'token-secreto' }])
}, 20_000)
