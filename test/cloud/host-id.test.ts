import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { cloudIdentity, forgetIdentity, metadataTiming, readIdentity } from '../../src/cloud/host-id.ts'
import { CONSOLE_MAX, shown } from '../../src/cloud/text.ts'
import { until } from '../kanban/support.ts'
import { fakeCloud, type FakeAnswer, type FakeRequest } from './fake.ts'

const cloud = await fakeCloud()
after(() => cloud.close())
const VM = 'a1b2c3d4-0000-4000-8000-0123456789ab'

/** Each cloud answers in the same address, with a header of its own. */
function metadata(answer: (request: FakeRequest) => FakeAnswer | undefined) { cloud.provide('metadata', answer); cloud.provide('metadata-google', answer) }
const amazon = ({ method, path, headers }: FakeRequest): FakeAnswer | undefined => {
  if (path === '/latest/api/token') return method === 'PUT' && headers['x-aws-ec2-metadata-token-ttl-seconds'] ? { body: 'sessao' } : { status: 405 }
  if (headers['x-aws-ec2-metadata-token'] !== 'sessao') return { status: 401 }
  if (path === '/latest/dynamic/instance-identity/document') return { body: JSON.stringify({ instanceId: 'i-0123456789abcdef0', region: 'sa-east-1', accountId: '000000000000' }) }
  return path === '/latest/meta-data/public-ipv4' ? { body: '203.0.113.10' } : undefined
}

test('em um teste, sem endereço falso, o serviço de metadados não é procurado', async () => {
  forgetIdentity()
  assert.equal(cloudIdentity(), undefined)
  const restore = cloud.use()
  try {
    metadata(amazon)
    assert.equal(cloudIdentity(), undefined, 'a primeira chamada não espera')
    assert.deepEqual(await until(() => cloudIdentity(), 'a leitura chegar'), { provider: 'aws-ec2', uid: 'i-0123456789abcdef0', region: 'sa-east-1', publicIps: ['203.0.113.10'] })
    const before = cloud.requests.length
    for (let turn = 0; turn < 20; turn++) cloudIdentity()
    assert.equal(cloud.requests.length, before, 'o que já se sabe não é perguntado a cada contato')
  } finally { restore(); forgetIdentity() }
})

test('cada nuvem é reconhecida pelo que só ela responde, e nenhum caminho de credencial é tocado', async () => {
  const restore = cloud.use(), before = cloud.requests.length
  try {
    metadata(amazon)
    assert.equal((await readIdentity())?.uid, 'i-0123456789abcdef0')
    metadata(({ path, headers }) => path.startsWith('/metadata/instance/compute') || path === '/metadata/instance/compute' ? headers.metadata === 'true' ? { body: { vmId: VM.toUpperCase(), location: 'brazilsouth', name: 'x' } } : { status: 400 } : undefined)
    assert.deepEqual(await readIdentity(), { provider: 'azure', uid: VM, region: 'brazilsouth' })
    metadata(({ path, headers, provider }) => headers['metadata-flavor'] !== 'Google' ? undefined : path.endsWith('/id') ? { body: '1234567890123456789', headers: { 'metadata-flavor': 'Google' } } : path.endsWith('/zone') ? { body: 'projects/1/zones/southamerica-east1-b', headers: { 'metadata-flavor': 'Google' } } : void provider)
    assert.deepEqual(await readIdentity(), { provider: 'google', uid: '1234567890123456789', region: 'southamerica-east1' })
    // The same path of Amazon, without the session: only the address, which proves nothing.
    metadata(({ path }) => path === '/latest/meta-data/public-ipv4' ? { body: '203.0.113.20\n' } : undefined)
    assert.deepEqual(await readIdentity(), { provider: 'magalu', publicIps: ['203.0.113.20'] })
    metadata(() => undefined)
    assert.equal(await readIdentity(), undefined)
    // A page of a hotel network answers 200 to anything.
    metadata(() => ({ body: '<html>Bem-vindo</html>' }))
    assert.equal(await readIdentity(), undefined)
    for (const { path } of cloud.requests.slice(before)) assert.doesNotMatch(path, /iam|security-credentials|service-accounts|identity\/oauth2|user-?data/i)
  } finally { restore() }
})

test('metadados que não respondem não seguram o host', async () => {
  const restore = cloud.use(), stop = cloud.fail(/metadata|\/latest|computeMetadata/, { hang: true }), limit = metadataTiming.limitMs
  metadataTiming.limitMs = 60
  try { assert.equal(await readIdentity(), undefined) } finally { metadataTiming.limitMs = limit; stop(); await cloud.calm(); restore() }
})

test('o console sai como texto: sem cor, sem comando de terminal, sem segredo, e só o final do que é grande', () => {
  const raw = '\x1b[0;32m  OK  \x1b[0m pronto\r\n\x1b]0;título\x07\x1b[2J\x00linha\x9b\nlogin --password abc123forte fim\nchave-da-conta-de-teste-000\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789\n'
  const { text, cut } = shown(raw, ['chave-da-conta-de-teste-000'])
  assert.equal(cut, false)
  assert.match(text, /^ {2}OK {3}pronto\nlinha\n/)
  assert.doesNotMatch(text, /[\x00-\x08\x0b-\x1f\x7f-\x9f]|abc123forte|chave-da-conta|abcdefghijklmnopqrstuvwxyz/)
  const long = shown(Array.from({ length: 30_000 }, (_, line) => 'linha ç ' + line).join('\n') + '\nfim')
  assert.ok(long.cut && Buffer.byteLength(long.text) <= CONSOLE_MAX && long.text.endsWith('\nfim') && /^linha ç \d+\n/.test(long.text))
})
