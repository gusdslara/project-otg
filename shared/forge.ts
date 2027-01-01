// Onde um repositório está. O mesmo nome vale na máquina, no painel e no quadro do Kanban.

export type Provider = 'github' | 'gitlab'
export interface Place { provider: Provider; /** Com a porta, quando não é a 443. */ host: string; path: string; /** dono, ou grupo e subgrupos. */ owner: string; name: string }

const HOST = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::[1-9]\\d{0,4})?'
const GITHUB = /^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/, GITLAB = new RegExp('^(' + HOST + ')/(\\w[\\w.-]*(?:/\\w[\\w.-]*){1,20})$', 'i'), SERVER = new RegExp('^' + HOST + '$', 'i')

/** Um servidor de verdade: nome com ponto e, se for o caso, a porta. Nunca um endereço com caminho, usuário ou protocolo. */
export const isServer = (value: unknown): value is string => typeof value === 'string' && value.length <= 253 && SERVER.test(value) && Number(value.split(':')[1] ?? 1) <= 65_535

/** O nome de um repositório. No GitHub é "dono/nome"; no GitLab leva o servidor na frente, "gitlab.com/grupo/subgrupo/nome", e por isso os dois nunca se confundem. */
export function placeOf(repo: string | null | undefined): Place | undefined {
  if (!repo || repo.length > 600) return
  const found = GITHUB.test(repo) ? [repo, 'github.com', repo] : GITLAB.exec(repo)
  if (!found) return
  // O endereço do GitHub por extenso não é o nome de um repositório de outro servidor.
  if (/^(www\.)?github\.com$/i.test(found[1]!) && !GITHUB.test(repo)) return
  const path = found[2]!, cut = path.lastIndexOf('/')
  return { provider: GITHUB.test(repo) ? 'github' : 'gitlab', host: found[1]!, path, owner: path.slice(0, cut), name: path.slice(cut + 1) }
}
export const providerOf = (repo: string | null | undefined): Provider | undefined => placeOf(repo)?.provider
/** A página do repositório. */
export const webOf = (repo: string | null | undefined): string | undefined => { const place = placeOf(repo); return place && 'https://' + place.host + '/' + place.path }
/** De onde outra máquina baixa. No GitLab vai o endereço inteiro, que também uma máquina de versão anterior entende. */
export const cloneOf = (repo: string): string => { const place = placeOf(repo); return place?.provider === 'gitlab' ? webOf(repo) + '.git' : repo }

/** As palavras de cada lado dentro de uma frase: "PR 41 no GitHub" e "MR !41 no GitLab". */
export const wordsOf = (provider: Provider | undefined) => provider === 'gitlab' ? { name: 'GitLab', pr: 'MR', at: 'MR !' } : { name: 'GitHub', pr: 'PR', at: 'PR #' }
/** Como cada um chama o pedido de mudança: "PR 41" no GitHub e "MR !41" no GitLab. */
export const changeOf = ({ number, url }: { number: number; url?: string | null }): { provider: Provider; kind: 'PR' | 'MR'; label: string; short: string } =>
  /\/-\/merge_requests\/\d+/.test(url ?? '') ? { provider: 'gitlab', kind: 'MR', label: 'MR !' + number, short: '!' + number } : { provider: 'github', kind: 'PR', label: 'PR ' + number, short: '#' + number }
