import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, rmSync } from 'node:fs'
import { arch, homedir, platform } from 'node:os'
import { join } from 'node:path'
import type { Text } from '../../shared/contract.ts'
import { HttpError } from '../common.ts'
import { COMMANDS, distro } from '../system/distro.ts'
import { follow, OpError, type Command } from '../system/exec.ts'
import { text, type OpHandle } from '../system/operation.ts'
import type { AgentId, Spec } from './catalog.ts'
import { sdkmanVersions } from './latest.ts'
import { MANAGERS, newer, type Installed } from './managers.ts'
import type { Found, Tools } from './state.ts'

/** check: what must be true about the file that was just downloaded before the next step uses it. */
export interface Step { what: Text; command: Command; check?: { file: string; sum: string } | { file: string; sums: string; name: string } }

const cache = (...parts: string[]) => join(homedir(), '.cache/otg', ...parts), local = (...parts: string[]) => join(homedir(), '.local', ...parts)
const download = (url: string, file: string): Command => ({ file: 'curl', args: ['-fsSL', '--proto', '=https', '--retry', '2', '--create-dirs', '-o', file, url] })
const DOWNLOAD = text('Baixar da fonte oficial'), INSTALL = text('Instalar na sua conta, sem root')

/** The exact version that goes with the OTG, with the sum of each file written here: whoever changes the file on the way is noticed. */
export const MISE_VERSION = '2026.12.18'
export const MISE_SUMS: Record<string, string> = {
  'linux-x64': '242c1857896a8784cc23591a21edbd31cfe868e362946e01e5afee5106bb7b23', 'linux-arm64': 'b5879cc14029d1841f5ef1123052fb4ab1ac0feb720ed1a7e4fd034553963e63',
  'linux-x64-musl': 'fb85ca19c97b380c478f422ae12cdcfa2d3e9eab474f77d680f1fb45969a8ce2', 'linux-arm64-musl': '1e267ea95f1f0e93cf4f6680ab571056137983e46086ad7ead94c2e4fa191c15',
}

function miseSteps(): Step[] {
  const { family } = distro()
  if (family === 'termux' || family === 'brew') return [{ what: text('Instalar o mise, que cuida das versões'), command: COMMANDS[family].install('mise') }]
  const kind = platform() + '-' + arch() + (family === 'alpine' ? '-musl' : ''), sum = MISE_SUMS[kind]
  if (!sum) throw new HttpError(409, 'Não há instalador para o processador desta máquina.')
  const file = cache('mise.tar.gz')
  return [
    { what: text('Baixar o mise, que cuida das versões'), command: download(`https://github.com/jdx/mise/releases/download/v${MISE_VERSION}/mise-v${MISE_VERSION}-${kind}.tar.gz`, file), check: { file, sum } },
    { what: text('Abrir o arquivo do mise'), command: { file: 'tar', args: ['-xzf', file, '-C', cache(), 'mise/bin/mise'] } },
    { what: text('Pôr o mise na sua conta'), command: { file: 'install', args: ['-D', '-m', '755', cache('mise/bin/mise'), local('bin/mise')] } },
  ]
}

/** These two publish a ready file for each version, with the list of sums beside it. */
type Published = 'github' | 'gitlab'
const PUBLISHED: Record<Published, { package: string; inside: (name: string) => string; files: (version: string, kind: string) => { base: string; name: string; sums: string } }> = {
  github: { package: 'gh', inside: name => name + '/bin/gh', files: (version, kind) => ({ base: `https://github.com/cli/cli/releases/download/v${version}/`, name: `gh_${version}_linux_${kind}`, sums: `gh_${version}_checksums.txt` }) },
  gitlab: { package: 'glab', inside: () => 'bin/glab', files: (version, kind) => ({ base: `https://gitlab.com/gitlab-org/cli/-/releases/v${version}/downloads/`, name: `glab_${version}_linux_${kind}`, sums: 'checksums.txt' }) },
}
const isPublished = (agent: AgentId): agent is Published => Object.hasOwn(PUBLISHED, agent)

export const INSTALLERS: Record<Exclude<AgentId, Published>, [url: string, shell: string, env?: Record<string, string>]> = {
  claude: ['https://claude.ai/install.sh', 'bash'], codex: ['https://chatgpt.com/codex/install.sh', 'sh', { CODEX_NON_INTERACTIVE: '1' }], antigravity: ['https://antigravity.google/cli/install.sh', 'bash'],
}
async function agentSteps(agent: AgentId, tools: Tools): Promise<Step[]> {
  if (!isPublished(agent)) {
    const [url, shell, env] = INSTALLERS[agent], file = cache(agent + '-instalar.sh')
    return [{ what: DOWNLOAD, command: download(url, file) }, { what: INSTALL, command: { file: shell, args: [file], ...(env ? { env } : {}) } }]
  }
  const { family } = distro(), from = PUBLISHED[agent]
  if (family === 'termux' || family === 'brew') return [{ what: INSTALL, command: COMMANDS[family].install(from.package) }]
  const kind = ({ x64: 'amd64', arm64: 'arm64' } as Record<string, string>)[arch()]
  if (!kind) throw new HttpError(409, 'Não há instalador para o processador desta máquina.')
  if (!tools.latest.single(agent)) await tools.latest.look()
  const version = tools.latest.single(agent)
  if (!version) throw new HttpError(409, 'Não consegui saber qual é a versão mais nova. Confira a internet desta máquina.')
  const { base, name, sums: list } = from.files(version, kind), program = from.inside(name), file = cache(name + '.tar.gz'), sums = cache(from.package + '-somas.txt')
  return [
    { what: text('Baixar a lista de conferência'), command: download(base + list, sums) },
    { what: DOWNLOAD, command: download(base + name + '.tar.gz', file), check: { file, sums, name: name + '.tar.gz' } },
    { what: text('Abrir o arquivo'), command: { file: 'tar', args: ['-xzf', file, '-C', cache(), program] } },
    { what: INSTALL, command: { file: 'install', args: ['-D', '-m', '755', cache(program), local('bin/' + from.package)] } },
  ]
}

/** From what the person asked ("21", "24.4.0" or nothing) to what the manager calls it. */
export async function resolve(spec: Spec, asked: string | undefined, tools: Tools): Promise<string> {
  const manager = tools.manager(spec)
  if (!asked && !tools.latest.best(spec)) await tools.latest.look()
  const wanted = asked ?? tools.latest.best(spec)
  if (!wanted) throw new HttpError(409, 'Não consegui saber qual é a versão mais nova. Escolha uma versão ou confira a internet desta máquina.')
  if (manager === 'sdkman') {
    let all: string[]
    try { all = await sdkmanVersions() } catch { throw new HttpError(409, 'Não consegui ler a lista de versões do SDKMAN. Confira a internet desta máquina.') }
    if (all.includes(wanted)) return wanted
    const major = asked ?? wanted.split('.')[0], found = all.filter(item => item.endsWith('-tem') && (item === major + '-tem' || item.startsWith(major + '.') || item.startsWith(major + '-') || item.startsWith(major + '+'))).sort(newer)[0]
    if (!found) throw new HttpError(404, 'Esta versão não existe.')
    return found
  }
  // mise knows which build of Java is the newest of each line.
  if (spec.id === 'java' && !asked) return wanted.split('.')[0]
  return tools.latest.lineFor(spec, wanted)?.cycle === wanted ? tools.latest.within(spec, wanted) ?? wanted : wanted
}

export async function installSteps({ spec, versions }: Found, version: string | undefined, tools: Tools): Promise<{ version?: string; steps: Step[] }> {
  if (spec.agent) return { steps: await agentSteps(spec.agent, tools) }
  const id = tools.manager(spec), chosen = await resolve(spec, version, tools), manager = MANAGERS[id]
  const first = !versions.some(item => item.from !== 'system')
  return { version: chosen, steps: [...(id === 'mise' && !manager.present() ? miseSteps() : []), ...manager.install(spec, chosen, first).map(command => ({ what: text('Instalar {{name}} {{version}}', { name: spec.name, version: chosen }), command }))] }
}

const SELF: Record<Exclude<AgentId, Published>, Command> = { claude: { file: 'claude', args: ['update'] }, codex: { file: 'codex', args: ['update'] }, antigravity: { file: 'agy', args: ['update'] } }
/** Empty when there is nothing newer. The version that was in use stays installed: a project may ask for it. */
export async function updateSteps(found: Found, tools: Tools): Promise<Step[]> {
  const { spec, versions, path, version } = found, what = text('Atualizar {{name}}', { name: spec.name })
  if (spec.agent) {
    const newest = tools.latest.single(spec.id)
    if (newest && newest === version) return []
    return isPublished(spec.agent) ? agentSteps(spec.agent, tools) : [{ what, command: SELF[spec.agent] }]
  }
  const active = versions.find(item => item.active && item.from !== 'system') ?? (versions[0]?.from === 'system' && !path?.includes('/.bun/') ? versions.find(item => item.from !== 'system') : undefined)
  if (!active) return spec.id === 'bun' && path?.includes('/.bun/') && tools.latest.best(spec) !== version ? [{ what, command: { file: path, args: ['upgrade'] } }] : []
  if (active.from === 'rustup' && /^[a-z]/.test(active.raw)) return tools.latest.best(spec) === active.version ? [] : [{ what, command: { file: 'rustup', args: ['update', '--no-self-update', active.raw] } }]
  const manager = MANAGERS[active.from as keyof typeof MANAGERS]
  if (active.from === 'sdkman') {
    const major = active.raw.split('.')[0], maker = active.raw.slice(active.raw.lastIndexOf('-'))
    const next = (await sdkmanVersions().catch(() => { throw new HttpError(409, 'Não consegui ler a lista de versões do SDKMAN. Confira a internet desta máquina.') })).filter(item => item.startsWith(major + '.') && item.endsWith(maker)).sort(newer)[0]
    return !next || next === active.raw || newer(next, active.raw) > 0 ? [] : [...manager.install(spec, next, false), manager.use(spec, next)].map(command => ({ what, command }))
  }
  if (!tools.latest.within(spec, active.version)) await tools.latest.look()
  const next = tools.latest.within(spec, active.version)
  if (!next || next === active.version || newer(next, active.version) > 0) return []
  return (active.from === 'mise' ? [manager.use(spec, next)] : [...manager.install(spec, next, false), manager.use(spec, next)]).map(command => ({ what, command }))
}

/** What the installers put in ~/.local. The account and the settings of the program stay, in case it comes back. */
export function removeSteps({ spec, path }: Found, version: Installed | undefined): Step[] {
  const what = text('Remover {{name}}', { name: spec.name })
  if (version) return [{ what, command: MANAGERS[version.from as keyof typeof MANAGERS].remove(spec, version.raw) }]
  const npm: Partial<Record<AgentId, string>> = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' }, inside = path && /\/node_modules\//.test(path)
  if (inside && npm[spec.agent!]) return [{ what, command: { file: 'npm', args: ['uninstall', '--global', npm[spec.agent!]!] } }]
  const files = [path!, ...(spec.agent === 'claude' ? [local('share/claude')] : [])]
  return [{ what, command: { file: 'rm', args: ['-rf', '--', ...files] } }]
}

const sumOf = (file: string) => new Promise<string>((done, fail) => { const hash = createHash('sha256'); createReadStream(file).on('data', part => hash.update(part)).on('error', fail).on('end', () => done(hash.digest('hex'))) })
export async function perform(task: OpHandle, steps: Step[]) {
  try {
    for (const [index, { command, check }] of steps.entries()) {
      task.step(index, 'running')
      await follow(task, command)
      if (!check) continue
      const right = 'sum' in check ? check.sum : readFileSync(check.sums, 'utf8').split('\n').map(line => line.trim().split(/\s+/)).find(([, name]) => name === check.name)?.[0]
      if (!right || await sumOf(check.file) !== right) throw new OpError('O arquivo baixado não é o que foi publicado. Nada foi instalado.')
    }
  } finally { rmSync(cache(), { recursive: true, force: true }) }
}
