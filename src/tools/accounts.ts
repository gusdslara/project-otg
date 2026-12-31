import type { Tool } from '../../shared/contract.ts'
import type { HostContext } from '../modules.ts'
import { OpError, run, type Command } from '../system/exec.ts'
import { web } from './latest.ts'
import type { AgentId } from './catalog.ts'

type Login = NonNullable<Tool['login']>
interface Account {
  /** Signs in by itself in a terminal nobody sees. Only the address and the code come out of it. */
  login: Command; link: RegExp; code?: RegExp
  /** Shows a code to be pasted back here. */
  paste?: true
  /** Waits, in this machine, for the browser to come back to the address inside the link. */
  back?: true
  status: Command; read(code: number, output: string): Login['state'] | { state: Login['state']; account?: string }
  logout: Command
  key?: { pattern: RegExp; setting?: string; command?: Command
    /** Asks who gave the key whether it is good. Throws when it is not, or when there is no answer. */
    check?(key: string): Promise<void> }
}
const c = (file: string, ...args: string[]): Command => ({ file, args })
/** The list of models costs nothing and only answers to a key that is valid. */
async function claudeKeyWorks(key: string) {
  const status = await web.fetch('https://api.anthropic.com/v1/models?limit=1', AbortSignal.timeout(15_000), { 'x-api-key': key, 'anthropic-version': '2023-06-01' }).then(({ status }) => status, () => 0)
  if (status === 401 || status === 403) throw new OpError('A Anthropic não aceitou a chave. Nada foi guardado.')
  if (status !== 200) throw new OpError('Não deu para conferir a chave agora, e nada foi guardado. Confira a internet desta máquina e tente de novo.')
}
const MAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/

export const ACCOUNTS: Record<AgentId, Account> = {
  claude: {
    login: c('claude', 'auth', 'login'), link: /https:\/\/(?:claude\.ai|claude\.com|platform\.claude\.com|console\.anthropic\.com)\/[^\s"'<>]+/, paste: true, logout: c('claude', 'auth', 'logout'), status: c('claude', 'auth', 'status'),
    read(_code, output) {
      try {
        const data = JSON.parse(output.slice(output.indexOf('{')))
        if (data.loggedIn !== true) return 'missing'
        const ends = Date.parse(data.loginExpiresAt)
        return { state: ends < Date.now() ? 'expired' : 'ok', ...(typeof data.email === 'string' ? { account: data.email } : {}) }
      } catch { return 'missing' }
    },
    // The host gives it to each conversation; the program itself does not keep it.
    key: { pattern: /^sk-ant-[A-Za-z0-9_-]{20,400}$/, setting: 'claudeKey', check: claudeKeyWorks },
  },
  codex: {
    // Not by the code of a device: each account has to allow that first, in the settings of ChatGPT.
    login: c('codex', 'login'), link: /https:\/\/auth\.openai\.com\/oauth\/[^\s"'<>]+/, back: true, logout: c('codex', 'logout'), status: c('codex', 'login', 'status'),
    read: (code, output) => code === 0 && !/not logged in/i.test(output) ? { state: 'ok', ...(MAIL.exec(output) ? { account: MAIL.exec(output)![0] } : {}) } : /expired/i.test(output) ? 'expired' : 'missing',
    key: { pattern: /^sk-[A-Za-z0-9_-]{20,400}$/, command: c('codex', 'login', '--with-api-key') },
  },
  antigravity: {
    login: c('agy', 'login', '--no-browser'), link: /https:\/\/(?:accounts\.google\.com|antigravity\.google)\/[^\s"'<>]+/, paste: true, logout: c('agy', 'logout'), status: c('agy', 'login', '--status'),
    read: (code, output) => code === 0 && !/not signed in/i.test(output) ? { state: 'ok', ...(MAIL.exec(output) ? { account: MAIL.exec(output)![0] } : {}) } : /expired/i.test(output) ? 'expired' : 'missing',
  },
  github: {
    login: c('gh', 'auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'), link: /https:\/\/github\.com\/login\/device/, code: /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/,
    logout: c('gh', 'auth', 'logout', '--hostname', 'github.com'), status: c('gh', 'auth', 'status', '--hostname', 'github.com'),
    read(code, output) {
      const account = /Logged in to github\.com (?:account|as) (\S+)/.exec(output)?.[1]
      return account && code === 0 ? { state: 'ok', account } : /invalid|expired|failed to log in/i.test(output) ? 'expired' : 'missing'
    },
    key: { pattern: /^(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,255}$/, command: c('gh', 'auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--with-token') },
  },
}
export const agentOf = (value: unknown): AgentId | undefined => typeof value === 'string' && Object.hasOwn(ACCOUNTS, value) ? value as AgentId : undefined

export const setting = ({ db }: Pick<HostContext, 'db'>, name: string) => (db.prepare('SELECT value FROM settings WHERE name = ?').get(name) as { value?: string } | undefined)?.value
export function keep({ db }: Pick<HostContext, 'db'>, name: string, value: string) {
  if (value) db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(name, value)
  else db.prepare('DELETE FROM settings WHERE name = ?').run(name)
}
const savedAt = (agent: AgentId) => 'keySavedAt.' + agent

/** The key itself never comes back: only that there is one and since when. */
export async function loginOf(agent: AgentId, context: HostContext): Promise<Login> {
  const { status, read, key } = ACCOUNTS[agent], { code, out, err } = await run(status.file, status.args, { timeout: 12_000 }), found = read(code, out + '\n' + err)
  const base = typeof found === 'string' ? { state: found } : found, saved = Number(setting(context, savedAt(agent)))
  const byKey = key?.setting && setting(context, key.setting)
  return { ...base, ...(byKey && base.state !== 'ok' ? { state: 'ok' as const } : {}), methods: key ? ['account', 'key'] : ['account'], ...(saved ? { keySavedAt: saved } : {}) }
}
export const keyKept = (agent: AgentId, context: HostContext) => keep(context, savedAt(agent), String(Date.now()))
export function forgetKey(agent: AgentId, context: HostContext) {
  const { key } = ACCOUNTS[agent]
  if (key?.setting) keep(context, key.setting, '')
  keep(context, savedAt(agent), '')
}
