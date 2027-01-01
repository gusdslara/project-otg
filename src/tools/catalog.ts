import type { Tool } from '../../shared/contract.ts'
import type { Family } from '../system/distro.ts'

export type AgentId = 'claude' | 'codex' | 'antigravity' | 'github' | 'gitlab'
export type ManagerId = 'sdkman' | 'nvm' | 'rustup' | 'mise'
export interface Spec {
  id: string; name: string; group: Tool['group']
  /** The first one that exists tells whether it is installed. */
  binaries: string[]; args?: string[]
  /** Comes from its own installer, without root, into ~/.local. */
  agent?: AgentId
  /** A language with several versions side by side: its name in mise, in the calendar of versions and the manager the owner may already have. */
  runtime?: { mise: string; versions: string; own?: ManagerId }
  /** Comes from the system: the name of the package in each one. */
  packages?: Partial<Record<Family, string>>
}
const same = (name: string, ...families: Family[]) => Object.fromEntries(families.map(family => [family, name])) as Partial<Record<Family, string>>
const ALL: Family[] = ['debian', 'fedora', 'suse', 'arch', 'alpine', 'termux', 'brew']

export const SPECS: Spec[] = [
  { id: 'claude', name: 'Claude Code', group: 'agents', binaries: ['claude'], agent: 'claude' },
  { id: 'codex', name: 'Codex', group: 'agents', binaries: ['codex'], agent: 'codex' },
  { id: 'antigravity', name: 'Antigravity', group: 'agents', binaries: ['agy'], agent: 'antigravity' },
  { id: 'github', name: 'GitHub CLI', group: 'code', binaries: ['gh'], agent: 'github' },
  { id: 'gitlab', name: 'GitLab CLI', group: 'code', binaries: ['glab'], agent: 'gitlab' },
  { id: 'git', name: 'Git', group: 'code', binaries: ['git'], packages: same('git', ...ALL) },
  { id: 'docker', name: 'Docker', group: 'code', binaries: ['docker'], packages: { ...same('docker', 'suse', 'arch', 'alpine'), debian: 'docker.io', fedora: 'moby-engine' } },
  { id: 'caddy', name: 'Caddy', group: 'code', binaries: ['caddy'], args: ['version'], packages: same('caddy', ...ALL) },
  { id: 'tmux', name: 'tmux', group: 'code', binaries: ['tmux'], args: ['-V'], packages: same('tmux', ...ALL) },
  { id: 'ffmpeg', name: 'FFmpeg', group: 'code', binaries: ['ffmpeg'], args: ['-version'], packages: { ...same('ffmpeg', ...ALL), fedora: 'ffmpeg-free' } },
  { id: 'nodejs', name: 'Node.js', group: 'languages', binaries: ['node'], runtime: { mise: 'node', versions: 'nodejs', own: 'nvm' } },
  { id: 'bun', name: 'Bun', group: 'languages', binaries: ['bun'], runtime: { mise: 'bun', versions: 'bun' } },
  { id: 'java', name: 'Java', group: 'languages', binaries: ['java'], args: ['-version'], runtime: { mise: 'java', versions: 'eclipse-temurin', own: 'sdkman' } },
  { id: 'go', name: 'Go', group: 'languages', binaries: ['go'], args: ['version'], runtime: { mise: 'go', versions: 'go' } },
  { id: 'python', name: 'Python', group: 'languages', binaries: ['python3'], runtime: { mise: 'python', versions: 'python' } },
  { id: 'rust', name: 'Rust', group: 'languages', binaries: ['rustc'], runtime: { mise: 'rust', versions: 'rust', own: 'rustup' } },
  { id: 'dotnet', name: '.NET', group: 'languages', binaries: ['dotnet'], runtime: { mise: 'dotnet', versions: 'dotnet' } },
  { id: 'deno', name: 'Deno', group: 'languages', binaries: ['deno'], runtime: { mise: 'deno', versions: 'deno' } },
  { id: 'php', name: 'PHP', group: 'languages', binaries: ['php'], packages: { ...same('php', 'arch', 'termux', 'brew'), ...same('php-cli', 'debian', 'fedora'), suse: 'php8-cli' } },
  { id: 'ruby', name: 'Ruby', group: 'languages', binaries: ['ruby'], packages: same('ruby', ...ALL) },
  { id: 'postgresql', name: 'PostgreSQL', group: 'databases', binaries: ['postgres', 'psql'], packages: { ...same('postgresql', 'debian', 'arch', 'termux'), ...same('postgresql-server', 'fedora', 'suse') } },
  { id: 'redis', name: 'Redis', group: 'databases', binaries: ['redis-server', 'valkey-server'], packages: { ...same('redis', 'suse', 'alpine', 'termux', 'brew'), debian: 'redis-server' } },
  { id: 'mysql', name: 'MySQL', group: 'databases', binaries: ['mysqld', 'mariadbd'], packages: { ...same('mariadb-server', 'debian', 'fedora'), ...same('mariadb', 'suse', 'arch', 'alpine', 'termux', 'brew') } },
]
export const specOf = (id: unknown): Spec | undefined => SPECS.find(spec => spec.id === id)
