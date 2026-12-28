import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { bounded, CONSOLE_MAX, LINE_MAX, shown } from '../../src/cloud/text.ts'
import { skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { fakeCloud } from './fake.ts'
import { fastPower, fleet, relayIn, written } from './support.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), restoreHome = relayIn()
cloud.use()
after(async () => { clock.restore(); restoreHome(); await cloud.close(); await stopCluster() })

const SECRET = 'Xk39dkQpLw1z', E = '\x1b'
test('o console não mostra a senha que a primeira partida imprime, nem a dos comandos', () => {
  const samples = [
    "[   31.204113] cloud-init[812]: Set the following 'random' passwords\n[   31.204200] cloud-init[812]: ubuntu:" + SECRET + '\nroot:' + SECRET + '\n', "Set the following 'random' passwords\nubuntu:" + SECRET,
    '#   Setting Bitnami application password to \'' + SECRET + "'   #", 'The generated password for user admin is ' + SECRET, 'Admin password: ' + SECRET, 'Senha do painel: ' + SECRET,
    '[Server] A temporary password is generated for root@localhost: ' + SECRET, "export DB_PASS='" + SECRET + "'", 'DB_PWD=' + SECRET, 'PASSPHRASE=' + SECRET, 'MYSQL_ROOT_PASS: ' + SECRET, 'x-api-key: ' + SECRET, '"apiKey": "' + SECRET + '"',
    'curl -u admin:' + SECRET + ' https://exemplo.com', 'curl --user "admin:' + SECRET + '" https://exemplo.com', 'mysql -uroot -p' + SECRET, 'sshpass -p ' + SECRET + ' ssh vps-dev', '--password ' + SECRET, '--db-password=' + SECRET, 'echo "root:' + SECRET + '" | chpasswd',
    'postgres://otg:' + SECRET + '@db/otg', 'token=' + E + '[31m' + SECRET + E + '[0m', 'PASS' + E + '[1mWORD=' + SECRET, 'Authorization: Basic YWRtaW46' + SECRET,
  ]
  for (const sample of samples) { const { text } = shown(sample); assert.ok(!text.includes(SECRET), text); assert.match(text, /\[segredo\]/, text) }
  // What anybody needs to read stays as it is.
  for (const line of ['[    0.000000] Linux version 6.8.0', '[  OK  ] Started Dispatch Password Requests to Console Directory Watch.', '[  OK  ] Started ssh.service - OpenBSD Secure Shell server.', 'vps-dev login: ', 'cloud-init[812]: ci-info: | eth0 | True | 203.0.113.10 |', 'PWD=/root', 'compass: north', 'bypass=1', 'mysqld: ready for connections. port: 3306']) assert.equal(shown(line).text, line)
  assert.equal(shown("Set the following 'random' passwords\nubuntu:" + SECRET + '\nssh: iniciado, porta 22\n').text.split('\n')[2], 'ssh: iniciado, porta 22')
})

test('o que é grande é cortado antes de ser limpo, por linha e no total, e o corte não solta metade de um segredo', () => {
  // The cost of what comes after grows with the size of a line, so what counts is what reaches it.
  for (const char of ['a', '-', 'eyJa-', 'TOKEN', E + '[', '-----BEGIN PRIVATE KEY-----', 'password ']) {
    const huge = char.repeat(Math.ceil(8 * 1024 * 1024 / char.length)), { text, cut } = bounded(huge)
    assert.ok(text.length <= CONSOLE_MAX && text.split('\n').every(line => line.length <= LINE_MAX) && cut, char)
    assert.ok(Buffer.byteLength(shown(huge).text) <= CONSOLE_MAX)
  }
  const many = shown(Array.from({ length: 40_000 }, (_, at) => 'linha ' + at + ' do console, com á').join('\n'))
  assert.deepEqual([many.cut, many.text.endsWith('linha 39999 do console, com á'), /^linha \d+ do/.test(many.text), Buffer.byteLength(many.text) <= CONSOLE_MAX], [true, true, true, true])
  const key = 'chave-inventada-' + SECRET + SECRET, long = shown('x '.repeat((LINE_MAX - 20) / 2) + key + ' fim', [key])
  assert.ok(!long.text.includes('chave-inv'), 'a chave que o corte da linha partiria')
  assert.ok(!shown('y '.repeat((LINE_MAX - 30) / 2) + 'ghp_' + SECRET.repeat(4)).text.includes('ghp_'))
  const pem = '-----BEGIN OPENSSH PRIVATE KEY-----\n' + (SECRET.repeat(5) + '\n').repeat(5000) + '-----END OPENSSH PRIVATE KEY-----\nfim'
  assert.equal(shown(pem).text.trim(), '[chave privada]\nfim')
})

test('a cópia do console fica cifrada no banco, e a que não abre mais não derruba o log', { skip }, async () => {
  const f = await fleet(cloud, { provider: 'magalu' })
  try {
    f.vm.console = ['marca-do-console', "Set the following 'random' passwords", 'ubuntu:' + SECRET]
    await f.run(await f.plan())
    await f.ended()
    const { console: kept } = await f.must('GET', 'machines/casa/power/log')
    assert.deepEqual([kept.kept, kept.text.includes('marca-do-console'), kept.text.includes(SECRET)], [true, true, false])
    const body = await written(f.url)
    assert.match(body, /consoles \[\{/)
    assert.ok(!body.includes('marca-do-console') && !body.includes(SECRET))
    const pg = (await import('pg')).default, client = new pg.Client({ connectionString: f.url })
    await client.connect()
    try { await client.query("update cloud.consoles set body = 'texto puro de antes'") } finally { await client.end() }
    const { status, body: log } = await f.send('GET', 'machines/casa/power/log')
    assert.deepEqual([status, typeof log.console.missing.text], [200, 'string'])
  } finally { await cloud.calm(); await f.close(); cloud.machines.length = 0 }
})
