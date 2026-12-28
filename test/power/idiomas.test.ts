import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = join(import.meta.dirname, '../..'), read = (path: string) => readFileSync(join(root, path), 'utf8')
/** Routes and SQL. The terminal command (cli.ts) speaks only Portuguese, as the other ones of the otg. */
const INTERNAL = /^(GET |POST |PATCH |DELETE |SELECT |INSERT |UPDATE )/
const params = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join()
const files = ['src/power', 'src/work'].flatMap(folder => readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts') && name !== 'cli.ts').map(name => folder + '/' + name))
const said = [...new Set(files.flatMap(name => [...read(name).matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map(match => match[1]!)))].filter(text => /^(\{\{|“|\p{Lu})/u.test(text) && / /.test(text) && /\p{Ll}/u.test(text) && !INTERNAL.test(text))

test('o que o painel e a máquina dizem sobre a parada sozinha tem tradução nos outros três idiomas, e está na lista que a tela confere', () => {
  assert.ok(said.length > 150, String(said.length))
  for (const language of ['en', 'es', 'fr']) {
    const pack: Record<string, string> = Object.assign({}, ...readdirSync(join(root, 'shared/i18n', language)).map(name => JSON.parse(read('shared/i18n/' + language + '/' + name))))
    assert.deepEqual(said.filter(text => !pack[text] || params(pack[text]) !== params(text)), [], language)
  }
  // What came before this package is in the area of the machine, that has no list. The new ones need it, or somebody would delete the translation as a leftover.
  const before = Object.keys(JSON.parse(read('shared/i18n/en/servidor.json'))), screen = readdirSync(join(root, 'webapp/src'), { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.test\./.test(name)).map(name => read('webapp/src/' + name)).join('\n')
  assert.deepEqual(said.filter(text => !before.includes(text) && !screen.includes("'" + text + "'")), [])
})
