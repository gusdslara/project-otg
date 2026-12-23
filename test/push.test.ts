import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { digest, type Data } from '../src/common.ts'
import { createPush } from '../src/push.ts'
import { createRelay } from '../src/relay.ts'

function browser(host = 'fcm.googleapis.com') {
  const pair = createECDH('prime256v1')
  pair.generateKeys()
  const auth = randomBytes(16)
  const subscription = { endpoint: `https://${host}/x/${randomBytes(4).toString('hex')}`, keys: { p256dh: pair.getPublicKey('base64url'), auth: auth.toString('base64url') } }
  const read = (body: Buffer) => {
    const salt = body.subarray(0, 16), server = body.subarray(21, 86), sealed = body.subarray(86)
    const hkdf = (from: Buffer, key: Buffer, info: Buffer | string, size: number) => Buffer.from(hkdfSync('sha256', key, from, info, size))
    const key = hkdf(auth, pair.computeSecret(server), Buffer.concat([Buffer.from('WebPush: info\0'), pair.getPublicKey(), server]), 32)
    const open = createDecipheriv('aes-128-gcm', hkdf(salt, key, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, key, 'Content-Encoding: nonce\0', 12))
    open.setAuthTag(sealed.subarray(-16))
    const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()])
    assert.equal(plain.at(-1), 2)
    return JSON.parse(plain.subarray(0, -1).toString())
  }
  return { subscription, read }
}

test('aviso chega cifrado só ao navegador inscrito, assinado, e some se resolvido antes', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-push-'))
  try {
    const file = join(path, 'push.json')
    const sent: { url: string; init: Data }[] = []
    let status = 201
    const request = (async (url: string, init: Data) => { sent.push({ url, init }); return new Response(null, { status }) }) as unknown as typeof fetch
    const relay = createRelay({ casa: digest('k') }, undefined, undefined, undefined, undefined, { push: createPush(file, request, 40) })
    await assert.rejects(async () => relay({ method: 'GET', path: '/v1/push', token: '' }), /senha do console/)
    const push = createPush(file, request, 40)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const phone = browser()
    const call = (body: Data) => push.handle({ method: 'POST', path: '/v1/push', token: '', body })
    for (const endpoint of ['https://127.0.0.1/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evil.test/fcm.googleapis.com']) {
      assert.throws(() => call({ action: 'subscribe', subscription: { ...phone.subscription, endpoint } }), /inválida/)
    }
    assert.equal(call({ action: 'subscribe', subscription: phone.subscription }).status, 201)

    // Same file, as after a restart: the key and the subscription are still there.
    const again = createPush(file, request, 40)
    const online = createRelay({ casa: digest('k') }, undefined, undefined, undefined, undefined, { push: again })
    const events = (items: Data[]) => online({ method: 'POST', path: '/host/casa/events', token: 'k', body: { epoch: 'e', items } })
    await events([
      { seq: 1, type: 'pending', pending: { id: 'p1', session: 's1', kind: 'permission', detail: 'rm -rf segredo' } },
      { seq: 2, type: 'pending', pending: { id: 'p2', session: 's1', kind: 'question' } },
      { seq: 3, type: 'pending.done', id: 'p2' },
    ])
    await wait(120)
    assert.equal(sent.length, 1)
    const notice = phone.read(Buffer.from(sent[0].init.body))
    assert.deepEqual(notice, { title: 'Precisa de você', body: 'Pedido de permissão em casa', tag: 'pending:p1', hash: '#/s/s1?pc=casa' })
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(sent[0].init.headers.Authorization)!
    const point = Buffer.from(key, 'base64url')
    const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } })
    const at = token.lastIndexOf('.')
    assert.ok(verify('sha256', Buffer.from(token.slice(0, at)), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(token.slice(at + 1), 'base64url')))
    assert.equal(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).aud, 'https://fcm.googleapis.com')

    status = 410
    await events([{ seq: 4, type: 'pending', pending: { id: 'p3', session: 's1', kind: 'question' } }])
    await wait(120)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).items.length, 0)
  } finally { rmSync(path, { recursive: true, force: true }) }
})
