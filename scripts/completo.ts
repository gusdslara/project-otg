// Monta o "kit" de um sistema: a versão do OTG com as dependências, o Node.js e o Postgres, para instalar sem baixar nada.
// É o que os pacotes .deb, .rpm, do Arch e do macOS levam, e o que a caixa do Windows e do Android traz.
//   node scripts/completo.ts <project-otg-1.2.3.tar.gz> <pasta de saída> linux-x64 [linux-arm64 darwin-arm64 ...]
// Cada arquivo de fora é conferido com a soma escrita no repositório. Qualquer sistema monta o kit de qualquer outro.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchPostgres, POSTGRES } from '../src/local/postgres.ts'

const [file, folder, ...kinds] = process.argv.slice(2)
if (!file || !folder || !kinds.length) { console.error('Uso: node scripts/completo.ts <pacote.tar.gz> <pasta de saída> linux-x64 [...]'); process.exit(1) }
const out = resolve(folder), version = /^project-otg-(.+)\.tar\.gz$/.exec(basename(file))![1]!
const installer = readFileSync(fileURLToPath(new URL('instalar.sh', import.meta.url)), 'utf8'), node = /^NODE_VERSION=(.+)$/m.exec(installer)![1]!
const run = (program: string, args: string[], cwd?: string) => execFileSync(program, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] })
mkdirSync(out, { recursive: true })

for (const kind of kinds) {
  const sum = new RegExp('^([0-9a-f]{64}) ' + kind + '$', 'm').exec(installer)?.[1]
  if (!sum) throw new Error('Não há Node.js com soma para ' + kind)
  const work = mkdtempSync(join(tmpdir(), 'otg-kit-')), kit = join(work, 'kit')
  try {
    mkdirSync(join(kit, 'node'), { recursive: true }); mkdirSync(join(kit, 'app'))
    run('tar', ['-xzf', resolve(file), '-C', join(kit, 'app'), '--strip-components=1'])

    const answer = await fetch(`https://nodejs.org/dist/v${node}/node-v${node}-${kind}.tar.gz`)
    if (!answer.ok) throw new Error('O Node.js não baixou: HTTP ' + answer.status)
    const bytes = Buffer.from(await answer.arrayBuffer())
    if (createHash('sha256').update(bytes).digest('hex') !== sum) throw new Error('A soma do Node.js não confere: ' + kind)
    writeFileSync(join(work, 'node.tar.gz'), bytes)
    run('tar', ['-xzf', join(work, 'node.tar.gz'), '-C', join(kit, 'node'), '--strip-components=1'])
    for (const extra of ['include', 'share', 'CHANGELOG.md', 'README.md']) rmSync(join(kit, 'node', extra), { recursive: true, force: true })

    const [os, cpu] = kind.split('-') as [string, string]
    run(process.execPath, ['scripts/npm-lock.ts', '.'], join(kit, 'app'))
    // No script of a package runs: what is made here is only what was published, checked by the sums of the lock.
    run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', '--os=' + os, '--cpu=' + cpu, ...(os === 'linux' ? ['--libc=glibc'] : [])], join(kit, 'app'))
    rmSync(join(kit, 'app/package-lock.json'), { force: true })

    await fetchPostgres(kind, join(kit, 'postgres', POSTGRES))
    cpSync(join(kit, 'app/scripts/instalar.sh'), join(kit, 'instalar.sh'))
    writeFileSync(join(kit, 'SISTEMA'), kind + '\n')
    const name = `kit-${version}-${kind}.tar.xz`
    execFileSync('tar', ['-C', work, '--owner=0', '--group=0', '-cJf', join(out, name + '.novo'), 'kit'], { stdio: 'inherit', env: { ...process.env, XZ_OPT: '-6 -T0' } })
    renameSync(join(out, name + '.novo'), join(out, name))
    chmodSync(join(out, name), 0o644)
    console.log(join(out, name))
  } finally { rmSync(work, { recursive: true, force: true }) }
}
