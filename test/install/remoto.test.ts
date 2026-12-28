import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { world } from '../system/world.ts'
import { REPO } from './world.ts'

const GOOD = 'SHA256:' + 'a'.repeat(43), OTHER = 'SHA256:' + 'b'.repeat(43), CODE = 'codigo-de-teste-0123456789'
async function ready(t: TestContext, facts = 'root=1', user = 'ana') {
  const a = world(t)
  a.say('impressao', GOOD); a.say('fatos', 'kernel=Linux\narch=x86_64\nos.PRETTY_NAME=Debian 13\n' + facts)
  a.tool('ssh-keyscan', 'echo "203.0.113.10 ssh-ed25519 AAAAexemplo"')
  a.tool('ssh-keygen', 'case "$*" in "-l -f -") echo "256 $(cat "$STATE/impressao") sem comentario (ED25519)" ;; *) for one in "$@"; do :; done; echo privada >"$one"; echo "ssh-ed25519 AAAApublica otg" >"$one.pub" ;; esac')
  a.tool('ssh', 'for one in "$@"; do :; done; case $one in "sh -s") cat >/dev/null; cat "$STATE/fatos" ;; *) printf "%s" "$one" >"$STATE/comando"; cat >"$STATE/enviado"; echo "Baixando e conferindo"; echo "o codigo e $(head -n 1 "$STATE/enviado")" ;; esac')
  const { body } = await a.app.call('POST', 'ssh', { action: 'save', name: 'vps-deploy', user, address: '203.0.113.10', port: 22, fingerprint: GOOD }, a.as())
  return { ...a, target: body.items[0].id as string }
}
const wanted = { machine: 'vps-deploy', agents: ['claude'], helper: 'read' }

test('instala por ssh: o código só vai pela entrada, e não aparece na prévia, na tarefa nem em argumento', async t => {
  const a = await ready(t), params = { ...wanted, target: a.target, login: 'projectotg' }
  const plan = await a.plan('remote.install', params)
  assert.equal(plan.blocked, undefined)
  assert.match(plan.commands.join('\n'), /ssh -p 22 ana@203\.0\.113\.10\nsh instalar\.sh --relay https:\/\/relay\.exemplo\.com --host vps-deploy --helper read --login projectotg --agents claude/)
  const { status, body } = await a.start(plan, { code: CODE })
  assert.equal(status, 202, JSON.stringify(body))
  const done = await a.ended(body.id)
  assert.equal(done.state, 'done', JSON.stringify(done))
  const sent = a.told('enviado')!, cut = sent.indexOf('\n')
  assert.equal(sent.slice(0, cut), CODE)
  assert.equal(sent.slice(cut + 1), readFileSync(join(REPO, 'scripts/instalar.sh'), 'utf8'))
  for (const [where, seen] of [['prévia', JSON.stringify(plan)], ['tarefa', JSON.stringify(done)], ['argumentos', JSON.stringify(a.calls())], ['comando', a.told('comando')!]]) assert.ok(!seen.includes(CODE), 'o código apareceu em: ' + where)
  for (const { args } of a.calls('ssh')) for (const option of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'ForwardAgent=no']) assert.ok(args.includes(option))
  const { body: list } = await a.app.call('GET', 'ssh', {}, a.as())
  assert.equal(list.items[0].machine, 'vps-deploy')
})

test('o comando do outro lado entrega o código ao instalador pela entrada, e não deixa arquivo', async t => {
  const a = await ready(t)
  const { body } = await a.start(await a.plan('remote.install', { ...wanted, target: a.target }), { code: CODE })
  await a.ended(body.id)
  // The same line, read by a real shell, with a short script in the place of the installer.
  const out = execFileSync('/bin/sh', ['-c', a.told('comando')!], { input: CODE + '\nread -r got; echo "recebeu:$got"; echo "args:$*"; echo "arquivo:$0"\n', encoding: 'utf8' })
  assert.match(out, new RegExp('recebeu:' + CODE))
  assert.match(out, /args:--code-stdin --relay https:\/\/relay\.exemplo\.com --host vps-deploy --helper read --agents claude/)
  assert.throws(() => readFileSync(/arquivo:(.+)/.exec(out)![1]))
})

test('impressão digital diferente da conferida: não há prévia, e se mudar depois dela o código não sai', async t => {
  const a = await ready(t), plan = await a.plan('remote.install', { ...wanted, target: a.target })
  a.say('impressao', OTHER)
  const { status, body } = await a.start(plan, { code: CODE })
  assert.equal(status, 409)
  assert.match(JSON.stringify(body), /impressão digital/)
  assert.equal(a.told('enviado'), undefined)
  assert.equal((await a.ask('remote.install', { ...wanted, target: a.target })).status, 409)
})

test('o que não dá para fazer por aqui é dito na prévia, e valor de fora da lista é recusado', async t => {
  const noRoot = await ready(t, 'cores=2')
  assert.match((await noRoot.plan('remote.install', { ...wanted, target: noRoot.target })).blocked!.text, /não vira root sem senha/)
  assert.equal((await noRoot.plan('remote.install', { ...wanted, helper: 'none', target: noRoot.target })).blocked, undefined)
  const asRoot = await ready(t, 'root=1', 'root')
  assert.match((await asRoot.plan('remote.install', { ...wanted, target: asRoot.target })).blocked!.text, /não roda como root/)
  const has = await ready(t, 'root=1\notg=1')
  assert.match((await has.plan('remote.install', { ...wanted, target: has.target })).blocked!.text, /Já existe um OTG/)
  assert.match((await has.plan('remote.install', { ...wanted, login: 'docker', target: has.target })).blocked!.text, /reservado/)
  assert.match((await has.plan('remote.install', { ...wanted, target: 'ssh-0000000000' })).blocked!.text, /não está cadastrado/)
  for (const wrong of [{ target: 'x;id' }, { machine: 'a b' }, { machine: "a'b" }, { agents: ['claude;id'] }, { agents: 'claude' }, { agents: ['claude', 'claude'] }, { helper: 'root' }, { helper: undefined }, { login: "a'b" }, { extra: 1 }, { code: CODE }]) {
    const { status, body } = await has.ask('remote.install', { ...wanted, target: has.target, ...wrong })
    assert.equal(status, 400, JSON.stringify(wrong)); assert.ok(!JSON.stringify(body).includes(CODE))
  }
})
