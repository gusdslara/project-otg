import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { vaultChecks } from '../../src/doctor.ts'
import type { HttpError } from '../../src/common.ts'
import { createSecretBox, secondFactor } from '../../src/secret-box.ts'

const said = (text: RegExp, status = 503) => (error: unknown) => (error as HttpError).status === status && text.test((error as Error).message)
function place() {
  const folder = mkdtempSync(join(tmpdir(), 'otg-cofre-'))
  return { folder, file: join(folder, 'secret.key'), remove: () => rmSync(folder, { recursive: true, force: true }) }
}

test('o segundo fator gravado antes do cofre continua abrindo, e o que se grava agora tem o mesmo formato', () => {
  const { file, remove } = place()
  try {
    // Sealed by the code of before, in src/access/totp.ts at 10e8787, with this key and for this person.
    writeFileSync(file, Buffer.from('chave-de-teste-do-segundo-fator!').toString('hex') + '\n', { mode: 0o600 })
    const old = 'Xhk1xAc-yroubK8fJBQIrqSbdyGC6rA6huiuJXvFQNKm3Cat5o_8pKtLYS8'
    const box = createSecretBox(file), cipher = secondFactor(box)
    assert.equal(cipher.open(old, 'pessoa-ana'), 'JBSWY3DPEHPK3PXP')
    assert.throws(() => cipher.open(old, 'pessoa-bia'), said(/chave do segundo fator mudou/))
    const now = cipher.seal('JBSWY3DPEHPK3PXP', 'pessoa-ana')
    assert.deepEqual([now.length, /^[A-Za-z0-9_-]+$/.test(now), cipher.open(now, 'pessoa-ana')], [old.length, true, 'JBSWY3DPEHPK3PXP'])
  } finally { remove() }
})

test('cada finalidade tem a chave dela, e o texto só abre na linha em que foi guardado', () => {
  const { file, remove } = place()
  try {
    const box = createSecretBox(file), secret = 'chave-de-exemplo', row = ['instalacao', 'conta-1', 'hostinger']
    const sealed = box.seal('cloud', secret, row)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(box.open('cloud', sealed, row), secret)
    assert.notEqual(box.seal('cloud', secret, row), sealed, 'nunca o mesmo texto duas vezes')
    assert.ok(!Buffer.from(sealed.slice(3), 'base64url').includes(secret))
    const lost = said(/chave do cofre mudou/)
    const others: ['wake' | 'cloud', string | string[]][] = [['wake', row], ['cloud', ['instalacao', 'conta-2', 'hostinger']], ['cloud', ['instalacao', 'conta-1hostinger']], ['cloud', row.join()]]
    for (const [purpose, bound] of others) assert.throws(() => box.open(purpose, sealed, bound), lost)
    // Without its mark, or cut, it is refused before anything.
    for (const broken of [sealed.slice(3), sealed.slice(0, -4), 'v1.', '', 'v2.' + sealed.slice(3)]) assert.throws(() => box.open('cloud', broken, row), lost, broken)
    assert.throws(() => box.open('second-factor', sealed.slice(3), JSON.stringify(row)), said(/chave do segundo fator mudou/))
    // Another start reads the same key; another key says that it is lost, without telling the secret or the key.
    assert.equal(createSecretBox(file).open('cloud', sealed, row), secret)
    writeFileSync(file, 'ab'.repeat(32))
    assert.throws(() => createSecretBox(file).open('cloud', sealed, row), error => lost(error) && !/chave-de-exemplo|abab/.test(String((error as Error).stack)))
  } finally { remove() }
})

test('sem pasta ou com a chave estragada, o cofre recusa e não grava outra por cima', () => {
  const { file, remove } = place()
  try {
    assert.throws(() => createSecretBox(undefined).ready('cloud'), said(/OTG_STATE_DIR/, 422))
    writeFileSync(file, 'isto não é uma chave', { mode: 0o600 })
    assert.throws(() => createSecretBox(file).seal('cloud', 'x', 'y'), said(/não pôde ser lida/))
    assert.equal(readFileSync(file, 'utf8'), 'isto não é uma chave')
    assert.throws(() => createSecretBox(join(file, 'dentro')).ready('second-factor'), said(/segundo fator/))
  } finally { remove() }
})

test('chave que outros usuários podiam ler é fechada logo na abertura, com aviso que não a mostra', () => {
  const { file, folder, remove } = place(), warned = mock.method(console, 'error', () => {}), mode = () => statSync(file).mode & 0o777
  try {
    const key = 'cd'.repeat(32), told = () => warned.mock.calls.map(({ arguments: [text] }) => String(text))
    writeFileSync(file, key)
    for (const open of [0o644, 0o640, 0o604]) {
      chmodSync(file, open)
      warned.mock.resetCalls()
      assert.deepEqual(vaultChecks([folder]).map(({ state, fix }) => [state, fix]), [['error', 'chmod 600 ' + file]])
      const box = createSecretBox(file)
      assert.deepEqual([mode(), told().length], [0o600, 1], open.toString(8))
      assert.ok(told()[0]!.includes(file) && !told()[0]!.includes(key))
      assert.equal(box.open('cloud', box.seal('cloud', 'x', 'y'), 'y'), 'x')
      assert.deepEqual([told().length, vaultChecks([folder])], [1, []])
    }
    // Closed already: nothing to say.
    warned.mock.resetCalls()
    createSecretBox(file).ready('cloud')
    assert.equal(told().length, 0)
  } finally { warned.mock.restore(); remove() }
})

test('chave aberta que não dá para fechar não é usada', { skip: process.getuid?.() === 0 && 'root fecha qualquer arquivo' }, () => {
  const { file, remove } = place(), warned = mock.method(console, 'error', () => {})
  try {
    // A file of root that anybody reads, as one that came back from a copy with another owner.
    symlinkSync('/etc/passwd', file)
    const before = statSync(file).mode
    assert.throws(() => createSecretBox(file).ready('cloud'), said(/não pôde ser lida/))
    assert.match(String(warned.mock.calls[0]!.arguments[0]), /não pôde ser corrigida/)
    assert.equal(statSync(file).mode, before)
  } finally { warned.mock.restore(); remove() }
})
