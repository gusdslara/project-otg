import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

// O console e o aplicativo medem o silêncio cada um no seu lado: a mesma pessoa não pode encontrar dois comportamentos.
test('o silêncio que encerra um ditado é o mesmo no console e no aplicativo', () => {
  const web = read('webapp/src/lib/silence.ts'), app = read('android/src/main/kotlin/otg/Quiet.kt')
  for (const name of ['SILENCE', 'WARNING']) {
    const here = Number(new RegExp(`export const ${name} = (\\d+)`).exec(web)?.[1]), there = Number(new RegExp(`const val ${name} = ([\\d_]+)L`).exec(app)?.[1]?.replaceAll('_', ''))
    assert.ok(here > 0, name)
    assert.equal(here * 1000, there, name)
  }
})
