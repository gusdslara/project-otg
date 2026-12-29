import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { HttpError, string, type Data } from './common.ts'
import { clip, unifiedDiff, type FileDiff } from './messages.ts'
import { CHUNK, sniff } from './uploads.ts'

const exec = promisify(execFile)
const MAX_FILE = 1024 * 1024

// Credentials stay on the machine even for someone who can already open the project.
const PRIVATE = /(^|\/)(\.git|\.ssh|\.gnupg|\.aws)(\/|$)|(^|\/)(\.env(\..*)?|\.netrc|\.npmrc|\.pgpass|id_[a-z0-9]+|credentials(\.json)?)$|\.(pem|key|p12|pfx|jks|keystore|kdbx)$/i
const MORE_PRIVATE = /(^|\/)(\.kube|\.docker|\.azure|\.terraform|\.config\/gcloud)(\/|$)|(^|\/)(terraform\.tfstate(\..*)?|[^/]*\.tfvars(\.json)?|secrets?\.(ya?ml|json|toml|env|properties)|service-?account[^/]*\.json|\.(git-credentials|pypirc|dockercfg|vault-token|htpasswd)|kubeconfig)$|\.(sqlite3?|db3?|sqlite3?-(wal|shm)|db-(wal|shm)|ppk|gpg|ovpn)$/i
const isPrivate = (path: string) => (PRIVATE.test(path) || MORE_PRIVATE.test(path)) && !/\.env\.(example|sample|template)$/i.test(path)

/** What runs by itself on the machine or in the repository when somebody opens it: never written through here, whatever the role. */
const UNWRITABLE = /(^|\/)(\.claude|\.github|\.husky|\.git[^/]*)(\/|$)|(^|\/)(\.envrc|\.otgignore)$/i
/** Claude Code keeps its worktrees in there, and their own files are ordinary ones. */
const writable = (path: string) => !UNWRITABLE.test(path.replace(/\/\.claude\/worktrees\/[^/]+/g, ''))

/** One line of .otgignore, in the format of .gitignore, as a rule over the path from the folder of that file. */
function ignoreRule(line: string): { refuse: boolean; test: RegExp } | undefined {
  let text = line.replace(/\s+$/, '')
  if (!text || text.startsWith('#')) return
  const refuse = !text.startsWith('!')
  if (!refuse) text = text.slice(1)
  const anchored = text.replace(/\/$/, '').includes('/')
  text = text.replace(/^\//, '').replace(/\/$/, '')
  const body = text.split(/(\*\*\/|\/\*\*$|\*\*|\*|\?)/).map(part => part === '**/' ? '(?:.*/)?' : part === '/**' ? '/.*' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('')
  // What is inside an ignored folder is ignored too.
  return { refuse, test: new RegExp((anchored ? '^' : '(?:^|/)') + body + '(?:/|$)') }
}

/** Every .otgignore from the file up to the top counts, so a session opened in a subfolder does not go around the one of the project. */
export function ignored(path: string): boolean {
  const folders: string[] = []
  for (let folder = dirname(path); ; folder = dirname(folder)) { folders.unshift(folder); if (dirname(folder) === folder) break }
  let refused = false
  for (const folder of folders) {
    let text: string
    try { text = readFileSync(join(folder, '.otgignore'), 'utf8') } catch { continue }
    const from = path.slice(folder === '/' ? 1 : folder.length + 1)
    for (const line of text.split('\n').slice(0, 1000)) { const rule = ignoreRule(line); if (rule?.test.test(from)) refused = rule.refuse }
  }
  return refused
}
export const HIDDEN = 'O .otgignore deste projeto deixa este caminho fora do OTG.'

/** The refusals a person meets on a phone, in plain words and with the next step; git's own hints are about the command line. */
const REFUSALS: [RegExp, string][] = [
  [/\[rejected\]|non-fast-forward|fetch first/i, 'O push foi recusado: o repositório remoto tem commits que esta pasta não tem. Peça à IA para juntar os dois, ou resolva pelo terminal, e envie de novo.'],
  [/not possible to fast-forward|diverging branches|need to specify how to reconcile/i, 'O pull não juntou nada: esta pasta e o remoto têm commits diferentes. Peça à IA para juntar os dois, ou resolva pelo terminal.'],
  [/would be overwritten by (merge|checkout)/i, 'O pull mudaria arquivos que você alterou e ainda não estão em um commit. Crie um commit ou descarte as mudanças e tente de novo.'],
  [/\[remote rejected\]|protected branch/i, 'O repositório remoto não aceitou o push nesta branch. Ela pode ser protegida.'],
  [/could not read from remote|does not appear to be a git repository|could not resolve host|unable to access|authentication failed|could not read username|permission denied \(publickey/i, 'A máquina não conseguiu falar com o repositório remoto. Confira a internet e o acesso dela ao repositório.'],
  [/no configured push destination|no tracking information|no such remote/i, 'Esta branch não tem um repositório remoto configurado.'],
]

export async function git(cwd: string, args: string[], options: { timeout?: number; ok?: number[] } = {}): Promise<string> {
  try {
    const { stdout } = await exec('git', ['-C', cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C.UTF-8' }, timeout: options.timeout ?? 20_000, maxBuffer: 16 * 1024 * 1024,
    })
    return stdout
  } catch (error) {
    const failure = error as Data
    if (options.ok?.includes(failure.code)) return String(failure.stdout ?? '')
    const text = String(failure.stderr || failure.message || '').replace(/(https?:\/\/)[^@\s/]+@/g, '$1').trim()
    if (/not a git repository/i.test(text)) throw new HttpError(409, 'Esta pasta não é um repositório git.')
    const refusal = /^(push|pull)$/.test(args[0] ?? '') && REFUSALS.find(([sign]) => sign.test(text))?.[1]
    if (refusal) throw new HttpError(409, refusal)
    throw new HttpError(409, 'Git: ' + (text.split('\n').slice(-3).join(' ').slice(0, 400) || 'a operação falhou.'))
  }
}

export function parseStatus(output: string) {
  const result: Data = { branch: null, upstream: null, ahead: 0, behind: 0, files: [] as Data[] }
  const parts = output.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]
    if (line.startsWith('# branch.head ')) result.branch = line.slice(14)
    else if (line.startsWith('# branch.upstream ')) result.upstream = line.slice(18)
    else if (line.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(line)
      if (match) { result.ahead = Number(match[1]); result.behind = Number(match[2]) }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const fields = line.split(' ')
      const path = fields.slice(line[0] === '1' ? 8 : 9).join(' ')
      result.files.push({ path, index: fields[1][0], worktree: fields[1][1], ...(line[0] === '2' ? { from: parts[++i] } : {}) })
    } else if (line.startsWith('u ')) result.files.push({ path: line.split(' ').slice(10).join(' '), index: 'U', worktree: 'U' })
    else if (line.startsWith('? ')) result.files.push({ path: line.slice(2), index: '?', worktree: '?' })
  }
  return result
}

/** Brings what others already sent to the repository, only where nothing done here could be lost or mixed. */
export async function syncDown(cwd: string): Promise<'updated' | 'same' | 'kept'> {
  try {
    const { files, upstream, ahead } = parseStatus(await git(cwd, ['status', '--porcelain=v2', '--branch', '-z']))
    if (files.length || !upstream || ahead) return 'kept'
    const before = await git(cwd, ['rev-parse', 'HEAD'])
    await git(cwd, ['pull', '--ff-only', '--no-recurse-submodules'], { timeout: 30_000 })
    return before === await git(cwd, ['rev-parse', 'HEAD']) ? 'same' : 'updated'
  } catch { return 'kept' }
}

export function parseDiff(output: string): FileDiff[] {
  return output.split(/^(?=diff --git )/m).filter(block => block.startsWith('diff --git ')).map(block => {
    const lines = block.split('\n')
    const target = lines.find(line => line.startsWith('+++ '))?.slice(4), source = lines.find(line => line.startsWith('--- '))?.slice(4)
    const clean = (path = '') => path.replace(/\t$/, '').replace(/^"(.*)"$/, '$1').replace(/^[ab]\//, '')
    const path = target && target !== '/dev/null' ? clean(target) : source ? clean(source) : clean(/ b\/(.+)$/.exec(lines[0])?.[1])
    const start = lines.findIndex(line => line.startsWith('@@'))
    const body = start < 0 ? [] : lines.slice(start)
    return {
      path, added: body.filter(line => line.startsWith('+')).length, removed: body.filter(line => line.startsWith('-')).length,
      patch: start < 0 ? lines.slice(1).filter(Boolean).join('\n') : clip(body.join('\n').replace(/\n$/, ''), 60_000).text,
    }
  })
}

/** Resolves a path inside a folder, following links before checking that it stays there. */
export function inside(root: string, path: unknown, options: { create?: boolean } = {}): string {
  const base = realpathSync(root)
  const wanted = join(base, path === undefined || path === '' ? '.' : string(path, 'Caminho', 4096))
  let real: string
  try {
    real = options.create ? join(realpathSync(dirname(wanted)), basename(wanted)) : realpathSync(wanted)
    if (options.create) {
      try { if (lstatSync(real).isSymbolicLink()) real = realpathSync(real) } catch (error) { if ((error as Data).code !== 'ENOENT') throw error }
    }
  } catch { throw new HttpError(404, 'Arquivo ou pasta não encontrado.') }
  if (real !== base && !real.startsWith(base + sep)) throw new HttpError(403, 'O caminho sai da pasta do projeto.')
  if (isPrivate(real.slice(base.length)) || isPrivate(wanted.slice(base.length))) throw new HttpError(403, 'Arquivos de credencial não são abertos pelo OTG.')
  if (ignored(real) || ignored(wanted)) throw new HttpError(403, HIDDEN)
  return real
}

const hashOf = (content: Buffer) => createHash('sha256').update(content).digest('hex')

/** What a screen may show as it is; the rest is only saved. The bytes say it when they can, and the name says the rest. */
const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', pdf: 'application/pdf',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
  md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', xml: 'application/xml',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip', apk: 'application/vnd.android.package-archive',
}
export const typeOf = (path: string, head?: Buffer) => (head && sniff(head)) ?? TYPES[extname(path).slice(1).toLowerCase()] ?? 'application/octet-stream'
/** The largest file that leaves a machine through the console, one part at a time. */
export const MAX_FETCH = 64 * 1024 * 1024

export function files(root: string, data: Data): Data {
  if (data.action === 'list') {
    const folder = inside(root, data.path)
    if (!statSync(folder).isDirectory()) throw new HttpError(400, 'Este caminho não é uma pasta.')
    const base = realpathSync(root)
    const items = readdirSync(folder, { withFileTypes: true })
      .filter(entry => !isPrivate(join(folder, entry.name).slice(base.length)) && !ignored(join(folder, entry.name)))
      .map(entry => {
        let size: number | undefined, directory = entry.isDirectory()
        try { const info = statSync(join(folder, entry.name)); size = info.size; directory = info.isDirectory() } catch { /* Broken link. */ }
        return { name: entry.name, type: directory ? 'dir' : 'file', ...(directory ? {} : { size }) }
      })
      .sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1)
    return { path: folder.slice(base.length + 1), items: items.slice(0, 2000), truncated: items.length > 2000 }
  }
  if (data.action === 'read') {
    const file = inside(root, data.path)
    const info = statSync(file)
    if (!info.isFile()) throw new HttpError(400, 'Este caminho não é um arquivo.')
    if (info.size > 20 * MAX_FILE) return { text: '', hash: null, truncated: true, binary: true, size: info.size }
    const content = readFileSync(file)
    if (content.subarray(0, 8000).includes(0)) return { text: '', hash: hashOf(content), truncated: false, binary: true, size: info.size }
    const truncated = content.length > MAX_FILE
    return { text: content.subarray(0, MAX_FILE).toString('utf8'), hash: truncated ? null : hashOf(content), truncated, binary: false, size: info.size }
  }
  // Any file, as it is on the disk, in parts of the size of an attachment part: a PDF or a picture the AI made, to see or to save.
  if (data.action === 'fetch') {
    const file = inside(root, data.path)
    const info = statSync(file)
    if (!info.isFile()) throw new HttpError(400, 'Este caminho não é um arquivo.')
    if (info.size > MAX_FETCH) throw new HttpError(413, 'O arquivo passa de 64 MB. Copie pelo terminal da máquina.')
    const parts = Math.max(1, Math.ceil(info.size / CHUNK)), index = Number(data.part ?? 0)
    if (!Number.isSafeInteger(index) || index < 0 || index >= parts) throw new HttpError(400, 'Parte inválida.')
    const open = openSync(file, 'r')
    try {
      const buffer = Buffer.alloc(CHUNK), size = readSync(open, buffer, 0, CHUNK, index * CHUNK), head = Buffer.alloc(16)
      readSync(open, head, 0, 16, 0)
      return { data: buffer.subarray(0, size).toString('base64'), part: index, parts, size: info.size, name: basename(file), mime: typeOf(file, head) }
    } finally { closeSync(open) }
  }
  if (data.action === 'write') {
    const file = inside(root, data.path, { create: true })
    if (!writable(file) || !writable(join(realpathSync(root), String(data.path)))) throw new HttpError(403, 'O OTG não grava em .claude, .github, .git, .husky, .envrc nem .otgignore: o que está ali roda sozinho na máquina. Peça à IA em uma conversa ou edite na máquina.')
    if (typeof data.content !== 'string' || Buffer.byteLength(data.content) > MAX_FILE) throw new HttpError(400, 'Conteúdo inválido ou maior que 1 MB.')
    let mode = 0o644, current: string | null = null
    try { const info = statSync(file); if (!info.isFile()) throw new HttpError(400, 'Este caminho não é um arquivo.'); mode = info.mode & 0o777; current = hashOf(readFileSync(file)) }
    catch (error) { if (error instanceof HttpError) throw error }
    if ((data.hash ?? null) !== current) throw new HttpError(409, 'O arquivo mudou na máquina desde que foi aberto.')
    const temporary = join(dirname(file), '.otg-' + randomUUID())
    try { writeFileSync(temporary, data.content, { mode, flag: 'wx' }); renameSync(temporary, file) }
    catch (error) { rmSync(temporary, { force: true }); throw error }
    return { hash: hashOf(Buffer.from(data.content)) }
  }
  throw new HttpError(400, 'Ação de arquivo desconhecida.')
}

/**
 * `covers` says whether the person reaches a folder; without it everything is reached. When the repository is larger than that, as when the
 * project is a folder of it, only what is inside `cwd` is shown and changed, and what is of the whole repository is refused.
 */
export async function gitAction(cwd: string, data: Data, covers?: (folder: string) => boolean): Promise<Data> {
  const ask = async (question: string) => (await git(cwd, ['rev-parse', question])).replace(/\n$/, '')
  const top = () => ask('--show-toplevel')
  let limit: { top: string; base: string } | undefined
  if (covers) {
    const root = await top(), shared = resolve(cwd, await ask('--git-common-dir'))
    // A worktree kept somewhere else belongs to the repository it came from.
    if (!covers(root) && !(basename(shared) === '.git' && covers(dirname(shared)))) limit = { top: root, base: realpathSync(cwd) }
  }
  // A leading ":" would be read as pathspec magic, so every path is literal.
  const path = data.path === undefined ? undefined : string(data.path, 'Caminho', 4096)
  const wanted = limit && path !== undefined ? resolve(limit.top, path) : undefined
  if (limit && wanted !== undefined && wanted !== limit.base && !wanted.startsWith(limit.base + sep)) throw new HttpError(403, 'O caminho sai da pasta do projeto.')
  if (limit && ['commit', 'push', 'pull'].includes(data.action)) throw new HttpError(403, 'Esta pasta é parte de um repositório maior, com projetos fora do seu alcance. Commit, push e pull valem para ele inteiro: peça a um administrador.')
  const own = limit ? ['--', ':(literal).'] : []
  const scope = path === undefined ? own : ['--', ':(literal,top)' + path]
  switch (data.action) {
    case 'status': {
      const [status, unstaged, staged] = await Promise.all([
        git(cwd, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', ...own]),
        git(cwd, ['diff', '--no-ext-diff', '--numstat', '-z', '--no-renames', ...own]), git(cwd, ['diff', '--no-ext-diff', '--cached', '--numstat', '-z', '--no-renames', ...own]),
      ])
      const counts = new Map<string, { added: number; removed: number }>()
      for (const row of (unstaged + staged).split('\0')) {
        const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(row)
        if (!match) continue
        const total = counts.get(match[3]) ?? { added: 0, removed: 0 }
        counts.set(match[3], { added: total.added + (Number(match[1]) || 0), removed: total.removed + (Number(match[2]) || 0) })
      }
      const parsed = parseStatus(status)
      return { ...parsed, total: parsed.files.length, files: parsed.files.slice(0, 1000).map((file: Data) => ({ ...file, added: 0, removed: 0, ...counts.get(file.path) })) }
    }
    case 'diff': {
      const found = parseDiff(await git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', ...(data.staged === true ? ['--cached'] : []), ...scope]))
      if (!found.length && path && data.staged !== true) {
        const untracked = await git(cwd, ['ls-files', '--others', '--exclude-standard', ...scope])
        if (untracked.trim()) {
          const content = limit ? files(limit.base, { action: 'read', path: relative(limit.base, wanted!) }) : files(await top(), { action: 'read', path })
          const diff = content.binary ? undefined : unifiedDiff(path, '', content.text)
          if (diff) found.push(diff)
        }
      }
      const root = found.length ? await top() : ''
      return { files: found.filter(file => !isPrivate('/' + file.path) && !ignored(join(root, file.path))).slice(0, 200) }
    }
    case 'log': {
      const output = await git(cwd, ['log', '-n', '50', '--format=%H%x1f%an%x1f%at%x1f%s%x1f%D%x1e', ...scope])
      return { items: output.split('\x1e').map(row => row.trim()).filter(Boolean).map(row => {
        const [sha, author, at, subject, refs] = row.split('\x1f')
        return { sha, author, at: Number(at) * 1000, subject, refs: refs ? refs.split(', ') : [] }
      }) }
    }
    case 'branches': {
      const output = await git(cwd, ['for-each-ref', '--sort=-committerdate', '--count=200', '--format=%(refname:short)%1f%(committerdate:unix)%1f%(HEAD)', 'refs/heads'])
      return { items: output.split('\n').filter(Boolean).map(row => { const [name, at, head] = row.split('\x1f'); return { name, at: Number(at) * 1000, current: head === '*' } }) }
    }
    case 'stage': await git(cwd, ['add', ...(path ? scope : ['--all', ...(limit ? own : ['--', ':/'])])]); return { ok: true }
    case 'unstage': await git(cwd, ['restore', '--staged', ...(path || limit ? scope : ['--', ':/'])]); return { ok: true }
    case 'discard': {
      if (!path || data.confirm !== true) throw new HttpError(400, 'Confirme o arquivo cujas mudanças serão descartadas.')
      await git(cwd, ['restore', ...scope])
      return { ok: true }
    }
    case 'commit': {
      await git(cwd, ['commit', '-m', string(data.message, 'Mensagem do commit', 5000)], { timeout: 180_000 })
      return { sha: (await git(cwd, ['rev-parse', 'HEAD'])).trim() }
    }
    case 'push': {
      const branch = (await git(cwd, ['symbolic-ref', '--short', 'HEAD'])).trim()
      const upstream = (await git(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}'], { ok: [128] })).trim()
      // Never forced. A rejected push is reported so the person can pull first.
      await git(cwd, upstream ? ['push'] : ['push', '--set-upstream', 'origin', branch], { timeout: 180_000 })
      return { ok: true, branch }
    }
    case 'pull': await git(cwd, ['pull', '--ff-only'], { timeout: 180_000 }); return { ok: true }
    default: throw new HttpError(400, 'Ação git desconhecida.')
  }
}

const branches = new Map<string, { at: number; name: string | null }>()
export async function branchOf(cwd: string): Promise<string | null> {
  const cached = branches.get(cwd)
  if (cached && Date.now() - cached.at < 10_000) return cached.name
  const name = await git(cwd, ['symbolic-ref', '--short', 'HEAD'], { timeout: 3000 }).then(text => text.trim(), () => null)
  if (branches.size > 500) branches.clear()
  branches.set(cwd, { at: Date.now(), name })
  return name
}
