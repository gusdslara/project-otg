import { providerOf, type Provider } from '../../shared/forge.ts'
import type { Forge } from '../engine/ports.ts'

/** One way to talk about a repository, whoever keeps it: each call goes to the one that the name of the repository says. */
export function createForge(of: Record<Provider, Forge>): Forge {
  const at = (repo: string) => of[providerOf(repo) ?? 'github']
  return {
    find: (repo, branch) => at(repo).find(repo, branch),
    create: (repo, input) => at(repo).create(repo, input),
    get: (repo, number) => at(repo).get(repo, number),
    merge: (repo, number, sha) => at(repo).merge(repo, number, sha),
    comment: (repo, number, marker, body) => at(repo).comment(repo, number, marker, body),
    homepage: repo => at(repo).homepage(repo),
  }
}
