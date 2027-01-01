import { execFile } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { placeOf, providerOf } from '../shared/forge.ts'
import { HttpError, string, type Data } from './common.ts'
import { gitlabRepo } from './forge/gitlab-hosts.ts'
import { githubTracker, gitlabTracker } from './forge/trackers.ts'
import { cliGraphql, createHub, isHub, ofProject } from './github/hub.ts'
const exec = promisify(execFile)

const remotePattern = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/

async function origin(cwd: string) {
  // Only a repository rooted at this folder counts: a parent repository must not lend its origin to a plain subfolder.
  const top = await exec('git', ['rev-parse', '--show-prefix'], { cwd, timeout: 4000 }).catch(() => null)
  if (!top || top.stdout.trim()) return
  const remote = await exec('git', ['remote', 'get-url', 'origin'], { cwd, timeout: 4000 }).catch(() => ({ stdout: '' }))
  const match = remotePattern.exec(remote.stdout.trim())
  return match ? match[1] + '/' + match[2] : gitlabRepo(remote.stdout.trim())
}

/** GitHub and GitLab repositories of a project: its own origin, or the repositories cloned directly inside a plain folder. */
export async function repositories(cwd: string): Promise<string[]> {
  const own = await origin(cwd)
  if (own) return [own]
  let folders: string[] = []
  try {
    folders = readdirSync(cwd, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
      .map(entry => entry.name).slice(0, 60)
  } catch { /* An unreadable folder simply has no repositories. */ }
  const nested = await Promise.all(folders.map(name => origin(join(cwd, name))))
  return [...new Set(nested.filter((repo): repo is string => Boolean(repo)))].slice(0, 20)
}

function failure(error: unknown): HttpError {
  const text = String((error as Data)?.stderr ?? '') + String((error as Data)?.message ?? '')
  if ((error as Data)?.code === 'ENOENT') return new HttpError(503, 'Instale o GitHub CLI (gh) nesta máquina para usar issues e quadros.')
  if (/read:project|required scopes|INSUFFICIENT_SCOPES|scope/i.test(text) && /project/i.test(text)) {
    return new HttpError(403, 'O GitHub CLI desta máquina não tem a permissão Projects. Na máquina, rode “gh auth refresh -s project”, ou salve nas integrações do OTG um token com os escopos repo e project.')
  }
  // Not a 401: the console and the apps would take it as their own login that ended.
  if (/gh auth login|not logged in|authentication|HTTP 401|Bad credentials/i.test(text)) {
    return new HttpError(409, 'O GitHub CLI desta máquina não está autenticado. Rode “gh auth login” na máquina ou salve um token nas integrações do OTG.')
  }
  if (/Could not resolve|HTTP 404|not found/i.test(text)) return new HttpError(404, 'O GitHub não encontrou este repositório ou quadro com a conta da máquina.')
  if (/has disabled issues|issues are disabled/i.test(text)) return new HttpError(409, 'As issues estão desativadas neste repositório.')
  if ((error as Data)?.killed) return new HttpError(504, 'O GitHub demorou demais para responder.')
  return new HttpError(502, 'O GitHub recusou a operação.')
}

/** gh with what it asks for by its input, which never shows in the list of programs. It tells the output also when gh ends badly. */
const ghInput = (token?: string) => (args: string[], input: string) => new Promise<{ out: string; err: string }>(resolve => {
  const child = execFile('gh', args, { timeout: 20_000, maxBuffer: 16_000_000, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com', ...(token ? { GH_TOKEN: token } : {}) } },
    (error, out, err) => resolve({ out, err: err || ((error as Data)?.code === 'ENOENT' ? 'gh auth login' : error?.killed ? 'timeout' : '') }))
  child.stdin?.on('error', () => {})
  child.stdin?.end(input)
})

/** The id of an issue says nothing of whose it is, so it is asked before anything is told or changed. */
export async function onlyOf(hub: ReturnType<typeof createHub>, repos: string[], data: Data) {
  const known = repos.map(repo => repo.toLowerCase()), refuse = () => { throw new HttpError(404, 'Esta issue não é deste projeto.') }
  if (data.action === 'hub-inbox') { if (!Array.isArray(data.repos) || data.repos.some(repo => !known.includes(String(repo).toLowerCase()))) refuse(); return }
  const { kind, repo } = await hub('hub-item', { id: data.id })
  if (kind !== 'issue' || !known.includes(String(repo).toLowerCase())) refuse()
}

export async function github(cwd: string, data: Data, token?: string, account = false) {
  async function gh(args: string[]) {
    try {
      return (await exec('gh', args, { cwd, timeout: 14000, maxBuffer: 4_000_000,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com', ...(token ? { GH_TOKEN: token } : {}) } })).stdout.trim()
    } catch (error) { throw failure(error) }
  }
  const repos = account ? [] : await repositories(cwd)
  if (isHub(data.action)) {
    const hub = createHub(cliGraphql(ghInput(token)))
    if (!account && ofProject(data.action)) await onlyOf(hub, repos, data)
    return hub(data.action, data)
  }
  const owner = data.owner === undefined ? '@me' : string(data.owner, 'Dono do quadro', 64)
  if (owner !== '@me' && !/^[\w.-]+$/.test(owner)) throw new HttpError(400, 'Dono do quadro inválido.')

  if (data.action === 'boards') {
    // The account's boards serve every project; organisations that own a project repository contribute theirs too.
    const owners = ['@me', ...new Set(repos.flatMap(repo => providerOf(repo) === 'github' ? [placeOf(repo)!.owner] : []))]
    const lists = await Promise.allSettled(owners.map(async name =>
      (JSON.parse(await gh(['project', 'list', '--owner', name, '--format', 'json'])).projects as Data[])
        .filter(board => !board.closed).map(board => ({ ...board, owner: board.owner?.login ?? name }))))
    if (lists[0].status === 'rejected') throw lists[0].reason
    const seen = new Set<string>()
    const items = lists.flatMap((list): Data[] => list.status === 'fulfilled' ? list.value : []).filter(board => !seen.has(board.id) && seen.add(board.id))
    return { repos, items }
  }
  if (data.action === 'cards' || data.action === 'move') {
    if (!Number.isSafeInteger(data.board) || data.board < 1) throw new HttpError(400, 'Quadro inválido.')
    const args = [String(data.board), '--owner', owner, '--format', 'json']
    const [rows, fields] = await Promise.all([gh(['project', 'item-list', ...args, '--limit', '200']), gh(['project', 'field-list', ...args])])
    const items = JSON.parse(rows).items as Data[]
    const status = (JSON.parse(fields).fields as Data[]).find(f => f.name === 'Status' && Array.isArray(f.options))
    const statuses = (status?.options ?? []) as Data[]
    if (data.action === 'cards') return { repos, items, statuses }
    if (!status || !items.some(i => i.id === data.item) || !statuses.some(s => s.id === data.status)) throw new HttpError(400, 'Card ou status inválido neste quadro.')
    const boardId = JSON.parse(await gh(['project', 'view', ...args])).id
    await gh(['project', 'item-edit', '--project-id', boardId, '--id', data.item, '--field-id', status.id, '--single-select-option-id', data.status])
    return { ok: true }
  }
  if (data.action === 'draft') {
    if (!Number.isSafeInteger(data.board) || data.board < 1) throw new HttpError(400, 'Quadro inválido.')
    const title = string(data.title, 'Título', 256)
    return { item: JSON.parse(await gh(['project', 'item-create', String(data.board), '--owner', owner, '--title', title, '--format', 'json'])) }
  }

  if (!repos.length) throw new HttpError(404, 'Esta pasta não é um repositório do GitHub nem do GitLab. Os quadros da conta continuam disponíveis.')
  const onGithub = githubTracker(gh), trackerOf = (repo: string) => providerOf(repo) === 'gitlab' ? gitlabTracker : onGithub
  if (data.action === 'issues') {
    const lists = await Promise.allSettled(repos.map(async repo =>
      (await trackerOf(repo).issues(repo, repos.length > 1 ? 30 : 100)).map(issue => ({ ...issue, repo }))))
    if (lists.every(list => list.status === 'rejected')) throw (lists[0] as PromiseRejectedResult).reason
    return { repo: repos[0], repos, items: lists.flatMap(list => list.status === 'fulfilled' ? list.value : []) }
  }
  const repo = data.repo === undefined ? repos[0] : repos.find(name => name === data.repo)
  if (!repo) throw new HttpError(400, 'Repositório fora deste projeto.')
  const title = string(data.title, 'Título', 256)
  if (data.action === 'create') return { url: await trackerOf(repo).create(repo, title, typeof data.body === 'string' ? data.body.slice(0, 8000) : '') }
  if (data.action === 'update' && Number.isSafeInteger(data.number) && data.number > 0) {
    return { url: await trackerOf(repo).rename(repo, data.number, title) }
  }
  throw new HttpError(400, 'Ação GitHub inválida.')
}
