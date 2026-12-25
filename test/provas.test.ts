import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { command, proofs, read, requirements, root } from '../scripts/provas.ts'

test('todo requisito tem, em cada plataforma dele, um teste que o protege', () => {
  const list = requirements()
  assert.ok(list.length > 30, 'docs/requisitos.md mudou de formato')
  for (const { platform, waived, proofs: found } of proofs()) {
    const asked = list.filter(item => item.platforms.includes(platform)).map(item => item.id)
    assert.deepEqual(asked.filter(id => !waived[id] && !found.some(proof => proof.req === id)), [], platform + ': requisitos sem teste')
    assert.deepEqual([...Object.keys(waived), ...found.map(proof => proof.req)].filter(id => !asked.includes(id)), [], platform + ': requisitos que não são desta plataforma')
    assert.deepEqual(Object.entries(waived).filter(([id, reason]) => reason.length < 20 || found.some(proof => proof.req === id)), [], platform + ': dispensa sem motivo ou desnecessária')
  }
})

test('as provas apontam para testes e trechos de código que existem', () => {
  const broken = proofs().flatMap(part => part.proofs).flatMap(proof => {
    const say = (reason: string) => [`${proof.req} ${proof.platform}: ${reason}`]
    if (!existsSync(join(root, proof.test))) return say('não existe ' + proof.test)
    if (!existsSync(join(root, proof.file))) return say('não existe ' + proof.file)
    if (!read(proof.test).includes(proof.name)) return say(`${proof.test} não tem “${proof.name}”`)
    if (/(^|\/)(test\w*|e2e|mock|androidTest\w*)\//.test(proof.file) || /\.(test|spec)\./.test(proof.file)) return say(proof.file + ' é teste, não o código protegido')
    if (read(proof.file).split(proof.remove).length !== 2) return say(`o trecho retirado precisa aparecer uma vez em ${proof.file}`)
    command(proof)
    return proof.put === proof.remove ? say('a mudança não muda nada') : []
  })
  assert.deepEqual(broken, [])
})
