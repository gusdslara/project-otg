import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const PASSWORD = 'senha-falsa-do-teste', REPO = join(import.meta.dirname, '../..')
/** The script in a repository of pretend: GitHub, the build and the check of the signature are small programs, and the key is made up. */
function world({ draft = true, head = 'abc', signer = 'CN=Projeto', inside = 'nada demais', box = 'caixa' } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'otg-apk-')), bin = join(base, 'bin'), repo = join(base, 'repo'), release = join(base, 'release'), out = join(base, 'saida')
  for (const folder of [bin, join(repo, 'scripts'), join(repo, 'android'), release, join(base, 'sdk/build-tools/1')]) mkdirSync(folder, { recursive: true })
  const tool = (path: string, body: string) => writeFileSync(path, '#!/bin/bash\nset -e\n' + body + '\n', { mode: 0o755 })
  cpSync(join(REPO, 'scripts/apk-servidor.sh'), join(repo, 'scripts/apk-servidor.sh'))
  writeFileSync(join(repo, 'scripts/versao.ts'), "console.log('1.2.3')")
  tool(join(repo, 'android/servidor.sh'), `mkdir -p android/build/outputs/apk/server/release /tmp; cd android/build/outputs/apk/server/release; printf '%s' '${inside}' >classes.dex; python3 -c "import zipfile; zipfile.ZipFile('a.apk','w').write('classes.dex')"; rm classes.dex; echo "$OTG_UPDATES_URL" >'${base}/atualiza'`)
  tool(join(base, 'sdk/build-tools/1/apksigner'), `echo 'Signer #1 certificate DN: ${signer}'; echo 'Signer #1 certificate SHA-256 digest: 00'`)
  tool(join(bin, 'git'), 'echo abc')
  tool(join(bin, 'gh'), `folder() { while [ "$1" != -D ]; do shift; done; echo "$2"; }
case "$1 $2" in
  'release view') echo ${draft} ;;
  'run view') echo ${head} ;;
  'run download') { echo '${box}'; head -c 3000000 /dev/zero; } | gzip >"$(folder "$@")/caixa-1.2.3-arm64.tar.gz" ;;
  'release download') cp '${release}'/* "$(folder "$@")/" ;;
  'release upload') shift 3; for one in "$@"; do case $one in --*) ;; *) cp "$one" '${release}/' ;; esac; done ;;
esac`)
  writeFileSync(join(release, 'SHA256SUMS'), 'f00  project-otg-1.2.3.tar.gz\n')
  writeFileSync(join(base, 'release.properties'), `storeFile=${base}/falsa.jks\nstorePassword=${PASSWORD}\nkeyAlias=a\nkeyPassword=${PASSWORD}\n`)
  const run = (...args: string[]) => { const { status, stdout, stderr } = spawnSync('bash', [join(repo, 'scripts/apk-servidor.sh'), '7', out, ...args], { encoding: 'utf8', env: { ...process.env, PATH: bin + ':' + process.env.PATH, ANDROID_HOME: join(base, 'sdk'), ANDROID_SDK_ROOT: join(base, 'sdk'), OTG_SIGNING_PROPERTIES: join(base, 'release.properties') } }); return { code: status, said: stdout + stderr } }
  return { base, run, release, out, close: () => rmSync(base, { recursive: true, force: true }) }
}
const NAME = 'project-otg-1.2.3-android-servidor-arm64.apk'

test('o APK do servidor vai para o rascunho com a soma na lista, e a senha da chave não aparece', () => {
  const w = world()
  try {
    const { code, said } = w.run('--anexar')
    assert.equal(code, 0, said); assert.ok(!said.includes(PASSWORD))
    const sums = readFileSync(join(w.release, 'SHA256SUMS'), 'utf8')
    assert.match(sums, /^f00  project-otg-1\.2\.3\.tar\.gz$/m); assert.match(sums, new RegExp('^[0-9a-f]{64}  ' + NAME + '$', 'm'))
    assert.ok(existsSync(join(w.release, NAME))); assert.equal(readFileSync(join(w.base, 'atualiza'), 'utf8').trim(), 'none')
    // Once more: one line for it, and not two.
    assert.equal(w.run('--anexar').code, 0); assert.equal(readFileSync(join(w.release, 'SHA256SUMS'), 'utf8').split(NAME).length, 2)
  } finally { w.close() }
})
for (const [what, options, reason] of [
  ['versão já publicada', { draft: false }, /não é um rascunho/],
  ['caixa de outro commit', { head: 'outro' }, /não é a da v1\.2\.3/],
  ['chave de teste', { signer: 'CN=Project OTG local debug' }, /chave de teste/],
  ['senha dentro do app', { inside: 'x ' + PASSWORD + ' y' }, /leva um dado/],
  // Early in a big box: who unpacks it is still writing when the secret is found, and that failure must not hide it.
  ['senha no começo da caixa', { box: PASSWORD }, /leva um dado/],
] as const) test('o APK do servidor não sai: ' + what, () => {
  const w = world(options)
  try {
    const { code, said } = w.run('--anexar')
    assert.notEqual(code, 0); assert.match(said, reason); assert.ok(!said.includes(PASSWORD))
    assert.deepEqual(readdirSync(w.release), ['SHA256SUMS']); assert.deepEqual(readdirSync(w.out), [])
  } finally { w.close() }
})
