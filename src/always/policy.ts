import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Text, Unit } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import { run } from '../system/exec.ts'

/** on: the system starts it again with the machine. never: it cannot be, and why. Absent from the answer: nobody could tell. */
export type Policy = { on: boolean; never?: Text }
const nameOf = (id: string) => id.slice(id.indexOf(':') + 1)
export const runitOf = (id: string): string | undefined => process.env.PREFIX && id.startsWith('user:') ? [join(process.env.PREFIX, 'var/service', nameOf(id).replace(/\.service$/, ''))].find(folder => existsSync(folder)) : undefined

const GONE: Text = { text: 'Este contêiner some quando para (foi criado com --rm): não há o que ligar de novo.' }
const LOOSE: Text = { text: 'Este processo foi aberto à mão, e nada o liga de novo. Para ele voltar sozinho, transforme-o em um serviço ou em um servidor do projeto.' }
const FILES: Text = { text: 'São arquivos servidos pelo servidor web: ficam no ar enquanto ele estiver.' }
const FIXED: Record<string, Text> = {
  static: { text: 'Este serviço não tem partida própria: outro serviço é que o chama.' }, masked: { text: 'Este serviço está bloqueado no sistema.' },
  generated: { text: 'O sistema cria este serviço a cada partida, por outro arquivo.' }, transient: { text: 'Este serviço é temporário: some quando a máquina desliga.' },
}

/** Who brings each unit back, asked to the system itself. */
export async function policiesOf(units: Pick<Unit, 'id' | 'kind'>[], { services }: Pick<HostContext, 'services'>): Promise<Map<string, Policy>> {
  const found = new Map<string, Policy>(), of = (kind: string) => units.filter(({ id }) => id.startsWith(kind + ':'))
  for (const { id, kind } of units) if (kind === 'process') found.set(id, { on: false, never: LOOSE }); else if (kind === 'static') found.set(id, { on: false, never: FILES })
  const container = (name: string, policy: unknown, gone: unknown) => { found.set('docker:' + name.replace(/^\//, ''), gone === true ? { on: false, never: GONE } : { on: policy === 'always' || policy === 'unless-stopped' }) }
  async function containers() {
    const wanted = of('docker')
    if (!wanted.length) return
    const { out } = await run('docker', ['inspect', '--type', 'container', '--format', '{{json .Name}} {{json .HostConfig.RestartPolicy.Name}} {{json .HostConfig.AutoRemove}}', '--', ...wanted.map(({ id }) => nameOf(id))])
    for (const line of out.split('\n')) try { const [name, policy, gone] = JSON.parse('[' + line.trim().replaceAll(' ', ',') + ']'); if (typeof name === 'string') container(name, policy, gone) } catch { /* Another kind of line. */ }
    if (!wanted.some(({ id }) => !found.has(id)) || !services.helper || await services.helper.level() === 'none') return
    for (const line of (await services.helper.read('units').catch(() => '')).split('\n')) try { const row = JSON.parse(line); if (row.kind === 'container' && typeof row.name === 'string' && 'restart' in row) container(row.name, row.restart, row.gone) } catch { /* Not a line of a container. */ }
  }
  async function managed(kind: 'user' | 'system') {
    const wanted = of(kind).filter(({ id }) => { const folder = runitOf(id); if (folder) found.set(id, { on: !existsSync(join(folder, 'down')) }); return !folder })
    if (!wanted.length) return
    const { out } = await run('systemctl', [...(kind === 'user' ? ['--user'] : []), 'show', '-p', 'Id,UnitFileState', '--', ...wanted.map(({ id }) => nameOf(id))])
    for (const block of out.split(/\n\s*\n/)) {
      const id = /^Id=(.+)$/m.exec(block)?.[1], state = /^UnitFileState=(.*)$/m.exec(block)?.[1]
      if (id && state) found.set(kind + ':' + id, FIXED[state] ? { on: state === 'generated', never: FIXED[state] } : { on: state === 'enabled' || state === 'alias' || state === 'linked-enabled' })
    }
  }
  await Promise.all([containers(), managed('user'), managed('system')])
  return found
}

/**
 * Where a unit that is out of the list of this machine is. gone: the system says that there is none. hidden: it is there and is not listed, as a
 * service that is stopped and out of the start. unknown: who would know did not answer, and then it is not said that it does not exist.
 */
export async function fateOf(id: string, { services }: Pick<HostContext, 'services'>): Promise<'gone' | 'hidden' | 'unknown'> {
  const name = nameOf(id), kind = id.slice(0, id.indexOf(':'))
  if (kind === 'docker') {
    const { code, err } = await run('docker', ['inspect', '--type', 'container', '--format', '{{.Id}}', '--', name], { timeout: 5000 })
    if (code === 0) return 'hidden'
    if (/no such/i.test(err)) return 'gone'
    if (!services.helper || await services.helper.level() === 'none') return 'unknown'
    // With no container at all in the answer, Docker may be the one that is missing.
    const names = (await services.helper.read('units').catch(() => '')).split('\n').flatMap(line => { try { const row = JSON.parse(line); return row.kind === 'container' ? [String(row.name).replace(/^\//, '')] : [] } catch { return [] } })
    return names.includes(name) ? 'hidden' : names.length ? 'gone' : 'unknown'
  }
  if (kind !== 'user' && kind !== 'system') return 'gone'
  if (process.env.PREFIX && kind === 'user') return runitOf(id) ? 'hidden' : 'gone'
  const { code, out } = await run('systemctl', [...(kind === 'user' ? ['--user'] : []), 'show', '-p', 'LoadState', '--', name]), state = /^LoadState=(.+)$/m.exec(out)?.[1]
  return code !== 0 || !state ? 'unknown' : state === 'not-found' ? 'gone' : 'hidden'
}
