import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createSsh } from '../../src/system/ssh.ts'
import { person } from '../people.ts'
import { world } from './world.ts'

const GOOD = 'SHA256:' + 'a'.repeat(43), OTHER = 'SHA256:' + 'b'.repeat(43)
const target = { name: 'vps-deploy', user: 'ana', address: '203.0.113.10', port: 2222 }
function remote(t: TestContext, options?: Parameters<typeof world>[1]) {
  const a = world(t, options)
  a.say('impressao', GOOD)
  a.tool('ssh-keyscan', 'echo "[203.0.113.10]:2222 ssh-ed25519 AAAAexemplo"')
  a.tool('ssh-keygen', 'case "$*" in "-l -f -") echo "256 $(cat "$STATE/impressao") sem comentario (ED25519)" ;; *) for one in "$@"; do :; done; echo privada >"$one"; echo "ssh-ed25519 AAAApublica otg" >"$one.pub" ;; esac')
  a.tool('ssh', 'cat >"$STATE/enviado"; [ ! -e "$STATE/ssh-nega" ] || { echo "ana@203.0.113.10: Permission denied (publickey)." >&2; exit 255; }; printf "kernel=Linux\\narch=x86_64\\nos.ID=debian\\nos.PRETTY_NAME=\\"Debian 13\\"\\nos.VERSION_ID=\\"13\\"\\ncores=4\\nram=8000000\\nroot=1\\n"')
  const send = (body: object, who = a.as()) => a.app.call('POST', 'ssh', body, who)
  return { ...a, send }
}

test('conferir mostra a máquina e a impressão digital, sem mudar nada lá', async t => {
  const a = remote(t), { status, body } = await a.send({ action: 'probe', ...target })
  assert.equal(status, 200, JSON.stringify(body))
  assert.deepEqual([body.target.fingerprint, body.os, body.cores, body.supported, body.root, body.hasOtg], [GOOD, { id: 'debian', name: 'Debian 13', version: '13', arch: 'x86_64' }, 4, true, true, false])
  const { args } = a.calls('ssh')[0]
  for (const option of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'ForwardAgent=no']) assert.ok(args.includes(option))
  assert.deepEqual(args.slice(-3), ['--', '203.0.113.10', 'sh -s'])
  assert.doesNotMatch(a.told('enviado')!, /203\.0\.113|\brm\b|mkdir|>\s*[^/&\s]/)
  assert.equal((await a.app.call('GET', 'ssh', {}, a.as())).body.items.length, 0)
  assert.equal((await a.app.call('GET', 'ssh', {}, a.as())).body.publicKey, null, 'entrou com o que a pessoa já tinha: nenhuma chave a mais')
})

test('guardar pede a impressão conferida; se a de lá mudou, não conecta', async t => {
  const a = remote(t)
  assert.equal((await a.send({ action: 'save', ...target })).status, 400)
  assert.equal((await a.send({ action: 'save', ...target, fingerprint: OTHER })).status, 409)
  const { body } = await a.send({ action: 'save', ...target, fingerprint: GOOD }), [saved] = body.items
  assert.deepEqual([saved.name, saved.fingerprint], ['vps-deploy', GOOD])
  const ssh = createSsh(a.app.host.context), args = ssh.argsOf(ssh.get(saved.id)!), known = args.find(item => item.startsWith('UserKnownHostsFile='))!.slice(19)
  assert.match(readFileSync(known, 'utf8'), /AAAAexemplo/)
  assert.equal(saved.machine, undefined)
  const [linked] = (await a.send({ action: 'save', ...target, fingerprint: GOOD, machine: 'vps-prod' })).body.items, [kept] = (await a.send({ action: 'save', ...target, fingerprint: GOOD })).body.items
  assert.deepEqual([linked.id, linked.machine, kept.machine], [saved.id, 'vps-prod', 'vps-prod'], 'salvar de novo sem dizer a máquina não a apaga')
  assert.equal((await a.send({ action: 'save', ...target, fingerprint: GOOD, machine: '../x' })).status, 400)
  a.say('impressao', OTHER); a.forget()
  const changed = await a.send({ action: 'probe', ...target })
  assert.deepEqual([changed.status, a.calls('ssh').length], [409, 0])
  assert.match(changed.body.error, /impressão digital/)
  assert.equal((await a.send({ action: 'remove', id: saved.id })).body.items.length, 0)
  assert.equal(existsSync(known), false)
  assert.equal((await a.send({ action: 'remove', id: saved.id })).status, 404)
})

test('chave recusada não vira 401, e diz qual chave pôr lá', async t => {
  const a = remote(t)
  a.say('ssh-nega')
  const { status, body } = await a.send({ action: 'probe', ...target })
  assert.deepEqual([status, body.publicKey], [409, 'ssh-ed25519 AAAApublica otg'])
  a.tool('ssh-keyscan')
  assert.equal((await a.send({ action: 'probe', ...target })).status, 409)
})

test('endereço, usuário e porta que virariam opção ou comando são recusados', async t => {
  const a = remote(t)
  a.forget()
  for (const wrong of [{ address: '-oProxyCommand=id' }, { address: 'a b' }, { address: 'a;id' }, { address: '$(id)' }, { address: '' }, { user: '-l' }, { user: 'a b' }, { user: 'root;id' }, { port: 0 }, { port: '22' }, { port: 70_000 }, { name: '' }, { fingerprint: 'MD5:aa' }]) {
    assert.equal((await a.send({ action: 'probe', ...target, ...wrong })).status, 400, JSON.stringify(wrong))
  }
  assert.equal(a.calls('ssh').length + a.calls('ssh-keyscan').length, 0)
  assert.equal((await a.send({ action: 'probe', ...target }, a.as(person('dev')))).body.capability, 'machines.manage')
})

test('usa a chave que a pessoa já tem, sem criar outra', async t => {
  const a = remote(t, { files: { '.ssh/id_ed25519': 'privada', '.ssh/id_ed25519.pub': 'ssh-ed25519 AAAAminha ana@notebook\n' } })
  assert.equal((await a.send({ action: 'probe', ...target })).status, 200)
  assert.equal(existsSync(join(a.home, '.ssh/id_ed25519_otg')), false)
  assert.ok(!a.calls('ssh')[0].args.includes('-i'))
})

test('a conferência usa o ssh-agent da pessoa', async t => {
  const a = remote(t), before = process.env.SSH_AUTH_SOCK
  t.after(() => { if (before === undefined) delete process.env.SSH_AUTH_SOCK; else process.env.SSH_AUTH_SOCK = before })
  process.env.SSH_AUTH_SOCK = '/run/exemplo/agente.sock'
  a.tool('ssh', 'cat >/dev/null; [ "$SSH_AUTH_SOCK" = /run/exemplo/agente.sock ] || { echo "Permission denied (publickey)." >&2; exit 255; }; echo kernel=Linux')
  assert.equal((await a.send({ action: 'probe', ...target })).status, 200)
  assert.equal(existsSync(join(a.home, '.ssh/id_ed25519_otg')), false)
})
