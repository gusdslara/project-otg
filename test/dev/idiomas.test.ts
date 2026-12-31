import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = join(import.meta.dirname, '../..'), read = (path: string) => readFileSync(join(root, path), 'utf8')
/** cli.ts and door.ts only talk to the terminal of the machine, rules.ts only to the AI of a card, and talk.ts to the one of a conversation. */
const FILES = [...['src/dev', 'src/names'].flatMap(folder => readdirSync(join(root, folder)).filter(name => name.endsWith('.ts') && !/^(cli|door|rules|talk)\./.test(name)).map(name => folder + '/' + name)), 'src/system/ops/dev.ts']
/** Only for the log, for the database and for the AI, which reads Portuguese. */
const INTERNAL = /^(GET |POST |SELECT |UPDATE |DELETE |INSERT |Servidores de dev:$|Nomes: |Nome do servidor$|Endereço aprovado: |Use up, status|Este card (não ligou|já pediu) |O programa ainda não escreveu nada\.$|Este nome (abre|já é de outro servidor) |Este projeto (já teve |não deixa a IA |ainda não tem um domínio)|Esta máquina (ainda não atende|atende) por |Não autorizado\. |O registro \*\.$|O painel (ainda não cuida|não sabe o IP desta máquina))|Siga sem/
const params = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join()

test('o que os servidores de dev e o caderno de nomes dizem tem tradução nos outros três idiomas, e a conferência da tela sabe que é usado', () => {
  const said = [...new Set(FILES.flatMap(file => [...read(file).matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map(match => match[1]!)).filter(text => /^(\{\{|\p{Lu})/u.test(text) && / /.test(text) && /\p{Ll}/u.test(text) && !INTERNAL.test(text)))]
  assert.ok(said.length > 90, String(said.length))
  // The one that stands in for the server in the tests of the screen only says what the server says.
  const pretend = [...read('webapp/mock/parts/dev.ts').matchAll(/(?:\btext\(|template: )'((?:[^'\\\n]|\\.)*)'/g)].map(match => match[1]!)
  assert.ok(pretend.length > 5)
  assert.deepEqual(pretend.filter(text => !said.includes(text)), [])
  // Never glued to a value: a sentence cut in pieces cannot be said in another language.
  assert.deepEqual(said.filter(text => / $/.test(text)), [])
  for (const language of ['en', 'es', 'fr']) {
    const pack: Record<string, string> = Object.assign({}, ...readdirSync(join(root, 'shared/i18n', language)).map(name => JSON.parse(read('shared/i18n/' + language + '/' + name))))
    assert.deepEqual(said.filter(text => !pack[text] || params(pack[text]) !== params(text)), [], language)
  }
})
