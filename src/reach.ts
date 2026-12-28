import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Data } from './common.ts'

const read = (path: string) => { try { return readFileSync(path, 'utf8') } catch { return '' } }
const json = (path: string): Data => { try { return JSON.parse(read(path)) ?? {} } catch { return {} } }

/** The few lines of a TOML that matter here: simple values, by table. */
function toml(text: string): Record<string, Record<string, string>> {
  const tables: Record<string, Record<string, string>> = { '': {} }
  let table = ''
  for (const line of text.split('\n')) {
    const head = /^\s*\[([^[\]]+)\]\s*(#.*)?$/.exec(line)
    if (head) { table = head[1]!.replace(/["'\s]/g, ''); tables[table] ??= {}; continue }
    const pair = /^\s*"?([\w-]+)"?\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w.-]+))\s*(#.*)?$/.exec(line)
    if (pair) tables[table]![pair[1]!] = pair[2] ?? pair[3] ?? pair[4]!
  }
  return tables
}

/** The address the agent talks to, from the same places where its own program reads it. Undefined when it cannot be told: a cloud of the owner, a profile. */
export function serviceOf(agent: string, env: NodeJS.ProcessEnv): string | undefined {
  const home = env.HOME || homedir()
  if (agent === 'claude') {
    const own = { ...env, ...json(join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json')).env } as NodeJS.ProcessEnv
    if (Object.keys(own).some(name => /^CLAUDE_CODE_USE_/.test(name) && !['', '0', 'false'].includes(String(own[name])))) return
    return own.ANTHROPIC_BASE_URL || 'https://api.anthropic.com'
  }
  if (agent === 'codex') {
    const folder = env.CODEX_HOME || join(home, '.codex'), config = toml(read(join(folder, 'config.toml'))), root = config['']!
    if (root.profile) return
    if (root.model_provider && root.model_provider !== 'openai') return config['model_providers.' + root.model_provider]?.base_url
    const key = env.CODEX_API_KEY || json(join(folder, 'auth.json')).auth_mode === 'apikey'
    return env.OPENAI_BASE_URL || root.openai_base_url || (key ? 'https://api.openai.com' : root.chatgpt_base_url || 'https://chatgpt.com')
  }
  if (agent === 'antigravity') {
    const provider = json(join(home, '.gemini', 'antigravity-cli', 'settings.json')).modelProvider
    if (env.GOOGLE_GEMINI_BASE_URL) return env.GOOGLE_GEMINI_BASE_URL
    if (provider === 'gemini') return 'https://generativelanguage.googleapis.com'
    return provider === undefined || provider === 'antigravity' ? 'https://cloudcode-pa.googleapis.com' : undefined
  }
}

function direct({ hostname, port }: URL, env: NodeJS.ProcessEnv) {
  const list = env.no_proxy || env.NO_PROXY || ''
  return list.split(/[,\s]+/).filter(Boolean).some(item => {
    const [, name, only] = /^\*?\.?(.*?)(?::(\d+))?$/.exec(item)!
    return item === '*' || ((!only || only === port) && (hostname === name || hostname.endsWith('.' + name)))
  })
}

/** One attempt to open the way there. An answer of any kind, even a refusal of what was asked, is a service that is there. */
function knock(host: string, port: number, ms: number, say?: string): Promise<{ open: boolean; code?: string; answer?: string }> {
  return new Promise(resolve => {
    const socket = connect({ host: host.replace(/^\[|\]$/g, ''), port })
    const end = (result: { open: boolean; code?: string; answer?: string }) => { clearTimeout(timer); socket.destroy(); resolve(result) }
    const timer = setTimeout(() => end({ open: false, code: 'ETIMEDOUT' }), ms)
    socket.on('error', error => { const all = [error, ...(error as Data).errors ?? []]; end({ open: false, code: all.map(item => item.code).find(Boolean) }) })
    socket.on('connect', () => { if (say) socket.write(say); else end({ open: true }) })
    socket.on('data', data => end({ open: true, answer: data.toString('latin1') }))
    socket.on('close', () => end({ open: false, code: 'ECONNRESET' }))
  })
}

/** Whether the service of an agent answers from this machine, through the same proxy the agent uses. Undefined: it cannot be told, and nobody should wait for it. */
export async function reachable(agent: string, env: NodeJS.ProcessEnv, ms = 5000): Promise<boolean | undefined> {
  let url: URL, proxy: URL | undefined
  try {
    const service = serviceOf(agent, env)
    if (!service) return
    url = new URL(service)
    url.port ||= url.protocol === 'http:' ? '80' : '443'
    const own = agent === 'claude' ? { ...env, ...json(join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude'), 'settings.json')).env } as NodeJS.ProcessEnv : env
    const through = url.protocol === 'http:' ? own.http_proxy || own.HTTP_PROXY : own.https_proxy || own.HTTPS_PROXY
    const chosen = through || own.all_proxy || own.ALL_PROXY
    if (chosen && !direct(url, own)) proxy = new URL(/^\w+:\/\//.test(chosen) ? chosen : 'http://' + chosen)
  } catch { return }
  const port = Number(url.port) || (url.protocol === 'http:' ? 80 : 443)
  const failed = (code?: string) => code !== undefined && /^(ECONN|ENOTFOUND|EAI_|ETIMEDOUT|ENET|EHOST)/.test(code) ? false : undefined
  if (!proxy) { const { open, code } = await knock(url.hostname, port, ms); return open || failed(code) }
  const at = Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : proxy.protocol.startsWith('socks') ? 1080 : 80)
  if (proxy.protocol !== 'http:' || url.protocol === 'http:') { const { open, code } = await knock(proxy.hostname, at, ms); return open ? (url.protocol === 'http:' && proxy.protocol === 'http:') || undefined : failed(code) }
  const login = proxy.username ? 'Proxy-Authorization: Basic ' + btoa(decodeURIComponent(proxy.username) + ':' + decodeURIComponent(proxy.password)) + '\r\n' : ''
  const target = url.hostname + ':' + port
  const { open, code, answer } = await knock(proxy.hostname, at, ms, 'CONNECT ' + target + ' HTTP/1.1\r\nHost: ' + target + '\r\n' + login + '\r\n')
  if (!open) return failed(code)
  const status = Number(/^HTTP\/\d(?:\.\d)? (\d{3})/.exec(answer ?? '')?.[1])
  return status >= 200 && status < 300 ? true : status >= 500 ? false : undefined
}
