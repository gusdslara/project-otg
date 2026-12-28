import { afterEach, beforeEach, expect, it } from 'vitest'
import { heard, said } from './heard'
import { setLanguage } from './i18n'

beforeEach(() => setLanguage('en', false))
afterEach(() => setLanguage('pt-BR', false))

it('uma frase que o servidor montou com nomes volta traduzida, com os mesmos nomes', () => {
  expect(heard('PR #12 mesclado em main. Commit: 0a1b2c3')).toBe('PR #12 merged into main. Commit: 0a1b2c3')
  expect(heard('O Docker respondeu 500.')).toBe('Docker answered 500.')
  expect(heard('A IA recusou o pedido.')).toBe('The AI refused the request.')
})
it('a frase dentro de outra também se traduz, e o que veio de um programa fica como veio', () => {
  expect(heard('A IA parou por um motivo desconhecido: A IA recusou o pedido.')).toBe('The AI stopped for an unknown reason: The AI refused the request.')
  expect(heard('GitHub: could not resolve host')).toBe('GitHub: could not resolve host')
  expect(heard('error: cannot find module ./x')).toBe('error: cannot find module ./x')
})
it('várias frases coladas se traduzem uma a uma, e a que não é do servidor fica', () => {
  expect(heard('A IA recusou o pedido. Segue o que ela disse. O turno foi interrompido.')).toBe('The AI refused the request. Segue o que ela disse. The turn was interrupted.')
  expect(heard('A publicação falhou.\n\nexit 1')).toBe('Publishing failed.\n\nexit 1')
})
it('um nome não engole o começo da frase seguinte', () => {
  expect(heard('Card #4 · Ajustar a busca')).toBe('Card #4 · Ajustar a busca')
  expect(heard('O Docker respondeu 500. Uma nota da pessoa.')).toBe('Docker answered 500. Uma nota da pessoa.')
})
it('em português nada muda, e a troca de idioma vale na hora', async () => {
  await setLanguage('pt-BR', false)
  expect(heard('O Docker respondeu 500.')).toBe('O Docker respondeu 500.')
  await setLanguage('fr', false)
  expect(heard('O Docker respondeu 500.')).toBe('Docker a répondu 500.')
})
it('o texto com espaços traduz também o motivo que vai dentro dele', () => {
  expect(said({ text: 'Falhou: {{reason}}', params: { reason: 'A IA recusou o pedido.' } })).toMatch(/The AI refused the request\.$/)
})
