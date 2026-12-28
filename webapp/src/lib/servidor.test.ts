import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { INNER, TERMINAL } from '@/test/inner-sentences'
import { bare, sentences } from '@/test/sentences'

const root = join(import.meta.dirname, '../../..'), LANGUAGES = ['en', 'es', 'fr']
const pack = (id: string): Record<string, string> => Object.assign({}, ...readdirSync(join(root, 'shared/i18n', id)).map(name => JSON.parse(readFileSync(join(root, 'shared/i18n', id, name), 'utf8'))))
const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts')).sort()
/** Endereços da API, consultas e cabeçalhos: parecem frases só pela maiúscula. */
const WIRE = /^(GET|POST|PATCH|PUT|DELETE|SELECT|CONNECT|HTTP|Bearer) /
const inner = (file: string, text: string) => TERMINAL.test(file) || WIRE.test(text) || (INNER[file] ?? []).some(start => start === text || (start.length === 70 && text.startsWith(start)))

/** O que o servidor escreve e uma pessoa lê, numa linguagem só: o português é a chave. */
const written = files.flatMap(file => sentences(readFileSync(join(root, 'src', file), 'utf8')).map(text => ({ file, text })))
const wanted = written.filter(({ file, text }) => !inner(file, text))
const params = (text: string) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(match => match[1]).sort().join(' ')
/** O código soma pedaços ('O card ' + n) ou manda { text, params }: compara-se sem o nome dos espaços. */
function gaps(texts: string[], words: Record<string, string>) {
  const known = new Set(Object.keys(words).map(key => bare(key).replace(/_(one|other)$/, '')))
  return texts.filter(text => !known.has(text))
}

it.each(LANGUAGES)('o que o servidor escreve para uma pessoa tem tradução em %s, com os mesmos parâmetros', id => {
  const words = pack(id)
  expect(wanted.length).toBeGreaterThan(900)
  expect([...new Set(gaps(wanted.map(item => item.text), words))]).toEqual([])
  expect(Object.entries(words).filter(([key, text]) => params(key) !== params(text)).map(([key]) => key)).toEqual([])
})
it('uma frase nova no servidor, sem tradução, derruba a conferência; nome, rota e registro não', () => {
  const words = pack('en'), of = (source: string) => gaps(sentences(source).filter(text => !WIRE.test(text)), words)
  expect(of("text(on ? 'O firewall sumiu.' : 'Tudo atualizado.')\nconst found = { locked: '{{count}} chaves perdidas.' }")).toEqual(['O firewall sumiu.', '{{}} chaves perdidas.'])
  expect(of("throw new HttpError(400, 'A pasta ' + path + (gone ? ' evaporou.' : ' mudou de cor.'))")).toEqual(['A pasta {{}} evaporou.', 'A pasta {{}} mudou de cor.'])
  expect(of("import a from 'Um módulo'\nroutes['GET machine/security'] = () => 1\nconsole.error('O diário não abriu: ' + error)\ndb.exec('Uma consulta qualquer')\nconst cut = ['ufw status', ' solto e sem começo']")).toEqual([])
})
it('a lista do que não chega à tela só tem frases que existem no código', () => {
  const gone = Object.entries(INNER).flatMap(([file, texts]) => texts.filter(text => !written.some(item => item.file === file && inner(file, item.text) && item.text.startsWith(text))).map(text => file + ': ' + text))
  expect(gone).toEqual([])
})
