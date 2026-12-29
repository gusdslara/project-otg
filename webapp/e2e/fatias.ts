// A suíte de telas em fatias ao mesmo tempo, cada uma com o simulador, a porta e a pasta dela. Falhou uma, falha tudo.
//   bun run e2e                      a suíte inteira
//   bun run e2e -- chat.spec.ts      só um arquivo, sem fatiar; qualquer opção do Playwright vale
//   OTG_E2E_SHARDS=2 bun run e2e     quantas ao mesmo tempo; sem isso, metade dos núcleos
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, createWriteStream } from 'node:fs'
import { createServer } from 'node:net'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'

const asked = process.argv.slice(2)
if (asked.length) spawn('bunx', ['playwright', 'test', ...asked], { stdio: 'inherit' }).on('exit', code => process.exit(code ?? 1))
else await all()

async function all() {
  const shards = Math.max(1, Number(process.env.OTG_E2E_SHARDS) || Math.floor(availableParallelism() / 2))
  const logs = join(tmpdir(), 'otg-e2e-' + process.pid), started = Date.now()
  mkdirSync(logs, { recursive: true })
  console.log(shards + ' fatias ao mesmo tempo. Saída em ' + logs)
  const failed: string[] = []
  let passed = 0
  await Promise.all(Array.from({ length: shards }, async (_, index) => {
    const name = String(index + 1), file = join(logs, name + '.log'), port = await freePort()
    const code = await new Promise<number>(resolve => {
      const child = spawn('bunx', ['playwright', 'test', '--shard=' + name + '/' + shards, '--output=' + join(logs, 'saida-' + name)], { env: { ...process.env, OTG_E2E_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
      const log = createWriteStream(file)
      child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false })
      child.on('error', () => resolve(1)); child.on('close', result => log.end(() => resolve(result ?? 1)))
    })
    const text = readFileSync(file, 'utf8')
    passed += Number(/^ +(\d+) passed/m.exec(text)?.[1] ?? 0)
    if (code) failed.push('Fatia ' + name + ' (' + file + '):\n' + (/^ +\d+ failed\n[\s\S]*$/m.exec(text)?.[0] ?? text.slice(-3000)))
    console.log('Fatia ' + name + (code ? ' falhou' : ' passou') + ' em ' + Math.round((Date.now() - started) / 1000) + ' s')
  }))
  console.log(failed.join('\n') + '\n' + passed + ' passaram, ' + failed.length + ' fatias com falha.')
  process.exit(failed.length ? 1 : 0)
}

function freePort() {
  return new Promise<number>((resolve, reject) => { const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => resolve(port)) }) })
}
