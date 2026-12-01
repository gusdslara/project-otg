import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { isAbsolute, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { object, type Data } from './common.ts'
import { claudeOptions, claudeUpdates, toolSummary } from './agents.ts'
import { Store } from './store.ts'

const shellQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"

export function hookSettings(configPath: string) {
  const main = fileURLToPath(new URL('./main.ts', import.meta.url))
  const command = [process.execPath, main, 'claude-hook', realpathSync(configPath)].map(shellQuote).join(' ')
  return { hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command, timeout: 100 }] }] } }
}

export async function readHookInput() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 96 * 1024) return {}
    chunks.push(chunk)
  }
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

export async function claudeHook(config: Data, store: Store, input: Data): Promise<Data> {
  if (process.env.OTG_PROVIDER_MANAGED === '1' || input.hook_event_name !== 'PermissionRequest' || typeof input.cwd !== 'string' ||
      typeof input.session_id !== 'string' || typeof input.tool_name !== 'string' || !config.claudeHooks) return {}
  const cwd = realpathSync(input.cwd)
  const matches = (directory: string) => {
    const path = relative(realpathSync(directory), cwd)
    return !isAbsolute(path) && path !== '..' && !/^\.\.[/\\]/.test(path)
  }
  const project = config.projects.filter((project: Data) => matches(project.cwd))
    .sort((a: Data, b: Data) => b.cwd.length - a.cwd.length)[0]
  if (!project) return {}

  const args = object(input.tool_input)
  const question = input.tool_name === 'AskUserQuestion'
  const data = question ? { kind: 'question', title: 'Pergunta do Claude', questions: args.questions ?? [] } : {
    kind: 'permission', title: 'Claude quer usar ' + input.tool_name, tool: input.tool_name,
    summary: toolSummary(input.tool_name, args), detail: JSON.stringify(args, null, 2), options: claudeOptions(),
  }
  const id = randomUUID()
  const expiry = Date.now() + 85_000
  store.openHook({ id, project: project.id, providerId: input.session_id, expiry, data })
  const abort = new AbortController()
  const cancel = () => abort.abort()
  process.once('SIGTERM', cancel)
  process.once('SIGINT', cancel)
  try {
    while (!abort.signal.aborted && Date.now() < expiry) {
      const result = store.hookResult(id)
      if (result) {
        const decision = result.cancelled && question ? null
          : question && result.answers ? { behavior: 'allow', updatedInput: { ...args, answers: result.answers } }
          : !question && String(result.option ?? '').startsWith('allow') ? (updates => ({
              behavior: 'allow', updatedInput: args, ...(updates.length ? { updatedPermissions: updates } : {}),
            }))(claudeUpdates(input.tool_name, args, input.permission_suggestions, result.option))
            : { behavior: 'deny', message: 'Permissão negada pelo usuário no OTG.' }
        return decision ? { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } } : {}
      }
      await wait(500, undefined, { signal: abort.signal }).catch(() => {})
    }
    return {}
  } finally {
    store.closeHook(id)
    process.removeListener('SIGTERM', cancel)
    process.removeListener('SIGINT', cancel)
  }
}
