import { lstatSync, readdirSync, readFileSync, realpathSync, type Dirent } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { gitlabRepo } from '../forge/gitlab-hosts.ts'

const SKIP = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'target', 'vendor', 'venv', '__pycache__', 'coverage', 'Pods', 'worktrees', 'testdata', 'fixtures'])
/** Where to look: the project and two levels below, which is where the parts of a repository live. */
const DEPTH = 2, FOLDERS = 120, SMALL = 256 * 1024, LOCK = 24 * 1024 * 1024
const isLock = (name: string) => /lock/i.test(name)
/** Without the blank lines and the long runs of blanks, which mean nothing in these files and make the searches of them take forever. */
const tidy = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[^\S\n]{64,}/g, ' '.repeat(64)).replace(/\n(?:[^\S\n]*\n)+/g, '\n')

/** The files of a project, only read as text. Nothing of a project is run, and a link never leads outside of it. */
export interface ProjectFiles {
  root: string
  /** From the outside in; '' is the project itself. */
  folders: { path: string; files: string[] }[]
  text(folder: string, name: string): string | undefined
  /** It is there and cannot be read: too big, or a link to outside. What it says about where packages come from is then unknown. */
  sealed(folder: string, name: string): boolean
  /** Changes when one of the files that matter here changes. */
  mark(names: (name: string) => boolean): string
}

export function readProject(root: string): ProjectFiles {
  const folders: ProjectFiles['folders'] = [], texts = new Map<string, string | undefined>()
  let level = ['']
  for (let depth = 0; depth <= DEPTH && level.length; depth++) {
    const next: string[] = []
    for (const path of level) {
      if (folders.length >= FOLDERS) break
      let items: Dirent[]
      try { items = readdirSync(join(root, path), { withFileTypes: true }) } catch { continue }
      folders.push({ path, files: items.filter(item => item.isFile()).map(item => item.name) })
      next.push(...items.filter(item => item.isDirectory() && !item.name.startsWith('.') && !SKIP.has(item.name)).map(item => join(path, item.name)).sort())
    }
    level = next
  }
  let real = root
  try { real = realpathSync(root) } catch { /* It is told by the empty list. */ }
  function text(folder: string, name: string): string | undefined {
    const file = join(root, folder, name)
    if (!texts.has(file)) texts.set(file, (() => {
      try {
        const { size } = lstatSync(file)
        // A name with a folder in it, such as the one of a wrapper, was not in the list above.
        if (!lstatSync(file).isFile() || size > (isLock(name) ? LOCK : SMALL) || !realpathSync(file).startsWith(real + sep)) return undefined
        return tidy(readFileSync(file, 'utf8'))
      } catch { return undefined }
    })())
    return texts.get(file)
  }
  return {
    root, folders, text,
    sealed: (folder, name) => { try { return !lstatSync(join(root, folder, name)).isDirectory() && text(folder, name) === undefined } catch { return false } },
    mark: names => folders.flatMap(({ path, files }) => files.filter(names).map(name => { try { const { size, mtimeMs } = lstatSync(join(root, path, name)); return join(path, name) + ':' + size + ':' + Math.round(mtimeMs) } catch { return '' } })).join('|'),
  }
}

/** A file of the account, or of the system when the path is a whole one, that says where the packages come from. Only the addresses are taken from it: it may have keys. */
export function fromHome(name: string): string {
  try { return tidy(readFileSync(resolve(homedir(), name), 'utf8').slice(0, SMALL)) } catch { return '' }
}

const REMOTE = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@(?:ssh\.)?github\.com(?::\d+)?\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
/** The address of "origin", read from the settings of git as text: calling git here would obey what the repository says to run. */
function originOf(root: string): string | undefined {
  try {
    let folder = join(root, '.git')
    if (!lstatSync(folder).isDirectory()) {
      const own = /^gitdir:\s*(.+)$/m.exec(readFileSync(folder, 'utf8').slice(0, 5000))?.[1].trim()
      if (!own) return
      folder = own.startsWith('/') ? own : join(root, own)
      try { const common = readFileSync(join(folder, 'commondir'), 'utf8').trim(); folder = common.startsWith('/') ? common : join(folder, common) } catch { /* A submodule has everything in its own folder. */ }
    }
    const text = readFileSync(join(folder, 'config'), 'utf8').slice(0, SMALL)
    return /^\s*url\s*=\s*"?([^"\s]+)/m.exec(/^\s*\[remote "origin"\]([^[]*)/m.exec(tidy(text))?.[1] ?? '')?.[1]
  } catch { return undefined }
}
/** "owner/name" on GitHub, or "server/group/name" on a GitLab. */
export function repoOf(root: string): string | undefined {
  const origin = originOf(root) ?? '', [, owner, name] = REMOTE.exec(origin) ?? []
  return owner ? owner + '/' + name : gitlabRepo(origin)
}
/** Whose repository it is, on any server and by any way of writing the address: "git@casa:time/loja.git" is of "time". */
export const ownerOf = (root: string): string | undefined => /^(?:[a-z+]+:\/\/[^/]+\/|[^/\s]+:)([\w.-]+)\/./i.exec(originOf(root) ?? '')?.[1].toLowerCase()
