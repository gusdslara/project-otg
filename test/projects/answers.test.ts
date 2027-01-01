import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answering, checkSite, createAnswers, isOutside } from '../../src/projects/answers.ts'
import { internet } from './outside.ts'

test('qualquer resposta de um servidor que funciona é estar no ar: página, senha, recusa e desvio', async t => {
  const { asked } = await internet(t, { 'loja.exemplo.com': 200, 'senha.exemplo.com': 401, 'recusa.exemplo.com': 403, 'nada.exemplo.com': 404, 'desvio.exemplo.com': { status: 302, headers: { Location: 'http://interno.exemplo.com/' } }, 'interno.exemplo.com': 500 })
  for (const [name, status] of [['loja', 200], ['senha', 401], ['recusa', 403], ['nada', 404], ['desvio', 302]] as const) {
    const said = await checkSite('https://' + name + '.exemplo.com/')
    assert.deepEqual([said.ok, said.status, said.why], [true, status, undefined], name)
    assert.ok(Date.now() - said.at < 10_000)
  }
  assert.ok(!asked.some(url => url.startsWith('interno')), 'o desvio não é seguido')
  assert.equal((await checkSite('http://loja.exemplo.com/')).ok, true)
})

test('fora do ar diz por quê: erro do servidor, nome que não existe, certificado, conexão cortada e demora', async t => {
  const { sites, asked } = await internet(t, { 'quebrado.exemplo.com': 502, 'cortado.exemplo.com': 'cut', 'mudo.exemplo.com': 'silent', 'loja.exemplo.com.br': 200 })
  const why = async (url: string) => { const { ok, why } = await checkSite(url); assert.equal(ok, false, url); return why?.text }
  assert.equal(await why('https://quebrado.exemplo.com/'), 'O servidor respondeu com o erro {{status}}.')
  assert.equal(asked.length, 2, 'um tropeço é conferido de novo antes de dizer que caiu')
  assert.equal(await why('https://sumiu.exemplo.com/'), 'O domínio não existe no DNS.')
  assert.equal(await why('https://loja.exemplo.com.br/'), 'O certificado HTTPS não é válido.')
  assert.equal(await why('https://cortado.exemplo.com/'), 'O servidor cortou a conexão sem responder.')
  answering.ms = 80
  assert.equal(await why('https://mudo.exemplo.com/'), 'O servidor demorou demais para responder.')
  // It came back between the two looks.
  answering.ms = 1500; answering.againMs = 60
  const look = checkSite('https://quebrado.exemplo.com/')
  setTimeout(() => { sites['quebrado.exemplo.com'] = 200 }, 30)
  assert.equal((await look).ok, true)
})

test('nada da rede interna é alcançado, nem por um domínio que aponta para ela, e isso não é estar fora do ar', async t => {
  const { asked } = await internet(t, { 'loja.exemplo.com': 200, 'dentro.exemplo.com': 200, 'nuvem.exemplo.com': 200 }, { 'dentro.exemplo.com': '192.168.0.10', 'nuvem.exemplo.com': '169.254.169.254' })
  for (const url of ['https://dentro.exemplo.com/', 'https://nuvem.exemplo.com/', 'http://127.0.0.1/', 'http://10.0.0.1/', 'http://[::1]/']) assert.deepEqual([url, (await checkSite(url)).ok], [url, null])
  for (const url of ['https://loja.exemplo.com:8443/', 'https://ana:senha@loja.exemplo.com/', 'ftp://loja.exemplo.com/']) assert.equal((await checkSite(url)).why?.text, 'O OTG só confere endereços comuns de http e https.')
  assert.deepEqual(asked, [])
  // One inner IP among the public ones is enough to refuse.
  answering.resolve = async () => [{ address: '203.0.113.10', family: 4 }, { address: '10.0.0.5', family: 4 }]
  assert.equal((await checkSite('https://loja.exemplo.com/')).ok, null)
  for (const ip of ['127.0.0.1', '10.1.1.1', '172.20.0.1', '192.168.1.1', '100.100.1.1', '169.254.1.1', '0.0.0.0', '224.0.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '2002:7f00:1::', 'texto']) assert.equal(isOutside(ip), false, ip)
  for (const ip of ['203.0.113.10', '2606:4700::1111']) assert.equal(isOutside(ip), true, ip)
})

test('sem internet nesta máquina vale o que já se sabia, e a conferência só se repete quando vence', async t => {
  const { sites, asked } = await internet(t, { 'loja.exemplo.com': 200 }), resolve = answering.resolve, url = 'https://loja.exemplo.com/'
  let now = 1_000_000, told = 0
  const answers = createAnswers(() => { told++ }, () => now)
  t.after(() => answers.close())
  answers.want([url])
  await answers.beat()
  assert.deepEqual([answers.of(url), told], [{ ok: true, at: now, status: 200 }, 1])
  now += answering.okMs - 1
  await answers.beat()
  assert.equal(asked.length, 1)
  now += 2
  answering.resolve = async () => { throw Object.assign(new Error(), { code: 'EAI_AGAIN' }) }
  await answers.beat()
  assert.equal(answers.of(url)?.ok, true)
  answering.resolve = resolve; sites['loja.exemplo.com'] = 503
  await answers.now([url, 'https://outro.exemplo.com/'])
  assert.deepEqual([answers.of(url)?.ok, answers.of(url)?.status, told], [false, 503, 2])
  // What nobody wants any more is forgotten.
  answers.want([])
  assert.equal(answers.of(url), undefined)
})
