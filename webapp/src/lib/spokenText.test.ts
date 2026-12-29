import { afterEach, describe, expect, it } from 'vitest'
import { forgetSpoken, rememberSpoken, wasSpoken } from './spokenText'

afterEach(forgetSpoken)
describe('texto que veio da voz', () => {
  it('continua falado depois de uma correção ou com texto em volta, e deixa de ser quando a fala some', () => {
    expect(wasSpoken('arruma o comitch da tela')).toBe(false)
    rememberSpoken('arruma o comitch da tela de pedidos')
    expect(wasSpoken('Arruma o commit da tela de pedidos.')).toBe(true)
    expect(wasSpoken('No app: arruma o comitch da tela de pedidos, por favor')).toBe(true)
    expect(wasSpoken('Trocar a cor da tela')).toBe(false)
  })
  it('uma fala sem palavra não marca nada', () => {
    rememberSpoken(' … ')
    expect(wasSpoken('qualquer pedido')).toBe(false)
  })
})
