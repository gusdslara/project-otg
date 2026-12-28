import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = join(import.meta.dirname, '../..'), read = (path: string) => readFileSync(join(root, path), 'utf8')
const FILES = [...['src/always', 'src/work', 'src/work/signals'].flatMap(folder => readdirSync(join(root, folder)).filter(name => name.endsWith('.ts')).map(name => folder + '/' + name)), 'src/system/ops/always.ts', 'src/system/ops/machine-reboot.ts']
/** Only for the log, for the database and for the commands. */
const INTERNAL = /^(GET |POST |SELECT |UPDATE |DELETE |INSERT |\{\{json |\{\{line\}\}$|Sempre ligado:$|Tempo esgotado\.$|Processos? (de outros )?fora de vista\.$|Esperando a publicação terminar\.$)|\\n$/
const params = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join()

test('o que esta máquina diz sobre ficar ligada e sobre o que roda tem tradução nos outros três idiomas', () => {
  const said = new Set(FILES.flatMap(file => [...read(file).matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map(match => match[1]!)).filter(text => /^(\{\{|\p{Lu})/u.test(text) && / /.test(text) && /\p{Ll}/u.test(text) && !INTERNAL.test(text)))
  assert.ok(said.size > 120, String(said.size))
  for (const language of ['en', 'es', 'fr']) {
    const pack: Record<string, string> = Object.assign({}, ...readdirSync(join(root, 'shared/i18n', language)).map(name => JSON.parse(read('shared/i18n/' + language + '/' + name))))
    assert.deepEqual([...said].filter(text => !pack[text] || params(pack[text]) !== params(text)), [], language)
  }
})
