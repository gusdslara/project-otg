import { execFile } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { PlanLimit } from '../../shared/usage.ts'
import { agentEnv, claudeSdk, type AgentModelOption } from '../agents.ts'
import { saveList } from '../model-lists.ts'
import { codexDefault, codexRateLimits, probeCodex } from '../codex.ts'
import type { Data } from '../common.ts'

const exec = promisify(execFile)
/** limits null: the agent did not say; "why" is ready to show. */
export type Plan = { limits: PlanLimit[] | null; why?: string }

const percent = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value * 10) / 10)) : null
const timeOf = (value: unknown) => { const at = new Date(String(value ?? '')).getTime(); return at ? { resetsAt: at } : {} }

// ---- Claude Code: everything comes from its own SDK, from a process that receives no message and so spends nothing.

export type ClaudeProbe = Plan & { at: number; models: (AgentModelOption & { more?: boolean })[]; windows: Map<string, number>; /** When the models were said. */ listedAt?: number; /** The last question ended without a list; the models are of an earlier one. */ failed?: boolean }
/** A machine that has just started takes long to open the program: what is counted in vain here is a screen without models. */
const PROBE_LIMIT = 45_000, WINDOWS_LIMIT = 7_500
let claude: { value?: ClaudeProbe; pending?: Promise<ClaudeProbe> } = {}

/** The models as the picker of Claude Code lists them. */
export function claudeModels(list: unknown): ClaudeProbe['models'] {
  return (Array.isArray(list) ? list as Data[] : []).filter(item => typeof item?.value === 'string' && item.value).map(item => ({
    id: item.value, label: item.value === 'default' ? 'Padrão' : String(item.displayName || item.value).slice(0, 80),
    ...(typeof item.resolvedModel === 'string' ? { resolved: item.resolvedModel } : {}),
    efforts: item.supportsEffort === false || !Array.isArray(item.supportedEffortLevels) ? [] : item.supportedEffortLevels.map(String), ...(item.overflow === true ? { more: true } : {}),
  }))
}

/** The windows of the plan. The method of the SDK is marked as experimental, so anything out of the known form is left out. */
export function claudeLimits(answer: Data | undefined): Plan {
  if (answer?.rate_limits_available === false) return { limits: null, why: 'Esta conta do Claude não usa limites de plano.' }
  const found: Data | undefined = answer?.rate_limits
  if (!found) return { limits: null, why: 'O Claude Code não informou os limites agora.' }
  const one = (id: string, window: PlanLimit['window'], item: Data | null | undefined, scope?: string): PlanLimit[] => item && typeof item === 'object'
    ? [{ id, window, ...(scope ? { scope } : {}), used: percent(item.utilization_precise ?? item.utilization), ...timeOf(item.resets_at) }] : []
  const scoped = (Array.isArray(found.model_scoped) ? found.model_scoped as Data[] : []).flatMap(item => one('week-' + String(item.display_name).toLowerCase(), 'week', item, String(item.display_name)))
  const limits = [...one('5h', '5h', found.five_hour), ...one('week', 'week', found.seven_day),
    ...(scoped.length ? scoped : [...one('week-opus', 'week', found.seven_day_opus, 'Opus'), ...one('week-sonnet', 'week', found.seven_day_sonnet, 'Sonnet')])]
  return limits.length ? { limits } : { limits: null, why: 'O Claude Code não informou os limites agora.' }
}

/**
 * A Claude Code that receives no message, so it spends nothing. It reads the settings, because they choose the model, but the hooks and the
 * servers of the person stay off: nothing of theirs should run for a question.
 */
async function silent<T>(cwd: string, settingSources: string[], limit: number, work: (query: Data) => Promise<T>): Promise<T> {
  const end = Promise.withResolvers<void>()
  const silence = async function* () { await end.promise }
  let query: Data | undefined
  const timer = setTimeout(() => { end.resolve(); query?.close?.() }, limit)
  try {
    const sdk = await claudeSdk()
    query = sdk.query({ prompt: silence(), options: { cwd, settingSources, settings: { disableAllHooks: true }, strictMcpConfig: true, tools: [], persistSession: false, env: { ...agentEnv(), OTG_PROVIDER_MANAGED: '1' } } }) as Data
    return await work(query)
  } finally {
    clearTimeout(timer)
    end.resolve()
    query?.close?.()
  }
}
const inUse = async (query: Data): Promise<string | undefined> => { const { model } = await query.getContextUsage({ detail: 'summary' }); return typeof model === 'string' && model ? model : undefined }

async function askClaude(onModels: (probe: ClaudeProbe) => void): Promise<ClaudeProbe> {
  const started = Date.now()
  const probe: ClaudeProbe = { at: started, models: [], windows: new Map(), limits: null, why: 'O Claude Code não informou os limites agora.' }
  await silent(tmpdir(), ['user'], PROBE_LIMIT, async query => {
    probe.models = claudeModels(await query.supportedModels?.())
    // The list says what the account recommends. A conversation without a choice gets what the settings of the person say, and a card does not read them.
    const usual = probe.models.find(item => item.id === 'default'), model = usual && await inUse(query).catch(() => undefined)
    if (usual && model && model !== usual.resolved) {
      const { efforts: _efforts, ...rest } = usual, efforts = probe.models.find(item => item !== usual && item.resolved === model)?.efforts
      probe.models[probe.models.indexOf(usual)] = { ...rest, resolved: model, ...(usual.resolved ? { cards: usual.resolved } : {}), ...(efforts ? { efforts } : {}) }
    }
    // The rest takes seconds more, and nobody should wait for it to choose a model.
    if (probe.models.length) { probe.listedAt = Date.now(); onModels(probe) }
    try { probe.limits = null; Object.assign(probe, { why: undefined }, claudeLimits(await query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true }))) } catch { probe.why = 'O Claude Code não informou os limites agora.' }
    // The window of each model is only told for the model in use, so each one is put in use for a moment.
    for (const { id } of probe.models) {
      if (Date.now() - started > WINDOWS_LIMIT) break
      await query.setModel(id)
      const { model, rawMaxTokens } = await query.getContextUsage({ detail: 'summary' })
      if (typeof model === 'string' && rawMaxTokens > 0) probe.windows.set(model, rawMaxTokens)
    }
  }).catch(() => { /* What was already answered stands. */ })
  return probe
}

/**
 * The model that a conversation of this folder gets without a choice, asked to the agent with the settings of the turn. Undefined when it does not
 * say, as Antigravity. Only asked for a folder where a turn is about to run: its settings belong to the repository.
 */
export async function defaultModel(agent: string, cwd: string): Promise<string | undefined> {
  if (agent === 'codex') return codexDefault(cwd, agentEnv())
  return agent === 'claude' ? silent(cwd, ['user', 'project', 'local'], 8000, inUse).catch(() => undefined) : undefined
}

/** Where a repository may choose the model by itself, which makes the default of the machine wrong for it. */
const OWN: Record<string, [file: string, choice: RegExp][]> = {
  claude: ['settings.json', 'settings.local.json'].map(name => [join('.claude', name), /"(model|ANTHROPIC_[A-Z_]*MODEL)"\s*:/]),
  codex: [[join('.codex', 'config.toml'), /^\s*(model|model_provider|profile)\s*=/m]],
}
const choices = new Map<string, { stamp: string; own: boolean }>()
/** The agents whose default model depends on this folder. */
export function ownDefaults(cwd: string): string[] {
  const chooses = ([name, choice]: [string, RegExp]) => {
    const file = join(cwd, name)
    try {
      const found = statSync(file, { throwIfNoEntry: false })
      if (!found?.isFile() || found.size > 1024 * 1024) return false
      const stamp = found.mtimeMs + ' ' + found.size, known = choices.get(file)
      if (known?.stamp === stamp) return known.own
      const own = choice.test(readFileSync(file, 'utf8'))
      choices.set(file, { stamp, own })
      return own
    } catch { return false }
  }
  return Object.keys(OWN).filter(agent => OWN[agent].some(chooses))
}

/** The last answer. With maxAge, a new one is asked when it is older than that; without it, nothing is opened. */
export function claudeKnown(maxAge?: number): { value?: ClaudeProbe; pending?: Promise<ClaudeProbe> } {
  // Without a list, asks again soon: the owner may be signing in or installing right now.
  const age = claude.value ? Date.now() - claude.value.at : Infinity
  if (maxAge !== undefined && !claude.pending && age > (claude.value?.models.length && !claude.value.failed ? maxAge : Math.min(maxAge, 60_000))) {
    const asked = claude
    asked.pending = askClaude(probe => {
      saveList('claude', probe.models)
      asked.value = { ...probe, limits: asked.value?.limits ?? null, why: asked.value?.why, windows: asked.value?.windows ?? probe.windows }
    }).then(value => {
      // An answer cut by a slow machine does not erase the list already known.
      const next = value.models.length ? value : { ...asked.value ?? value, at: value.at, failed: true }
      if (claude === asked) claude = { value: next }
      return next
    })
  }
  return claude
}
export const forgetClaude = () => { claude = {} }

// ---- The others.

/** agy usage --json: the command of Antigravity that shows the quota. It says what is left. */
export function antigravityLimits(output: string): Plan {
  let groups: Data[] | undefined
  try { groups = JSON.parse(output).command?.data?.groups } catch { /* Another version. */ }
  const limits = (Array.isArray(groups) ? groups : []).flatMap(group => (Array.isArray(group?.buckets) ? group.buckets as Data[] : []).map((item): PlanLimit => ({
    id: String(item.id ?? group.name + item.window), window: item.window === '5h' ? '5h' : item.window === 'weekly' ? 'week' : 'other', scope: String(group.name ?? '').slice(0, 60),
    used: typeof item.remaining_fraction === 'number' ? percent(100 - item.remaining_fraction * 100) : null, ...timeOf(item.reset_time),
  })))
  return limits.length ? { limits } : { limits: null, why: 'O Antigravity não informou os limites agora.' }
}

/** account/rateLimits/read of the app-server of Codex. The windows are named by how long they last. */
export function codexLimits(answer: Data | undefined): Plan {
  const buckets = Object.entries<Data>(answer?.rateLimitsByLimitId ?? {}).filter(([, item]) => item)
  const all: [string, Data][] = buckets.length ? buckets : answer?.rateLimits ? [['codex', answer.rateLimits]] : []
  const limits = all.flatMap(([id, item]) => [item.primary, item.secondary].filter(Boolean).map((window: Data): PlanLimit => {
    const minutes = Number(window.windowDurationMins), resets = Number(window.resetsAt) * 1000
    return { id: id + '-' + minutes, window: minutes === 300 ? '5h' : minutes === 10_080 ? 'week' : 'other', ...(all.length > 1 && item.limitName ? { scope: String(item.limitName).slice(0, 60) } : {}), used: percent(window.usedPercent), ...(resets ? { resetsAt: resets } : {}) }
  }))
  return limits.length ? { limits } : { limits: null, why: 'O Codex não informou os limites desta conta.' }
}

const FRESH = 300_000
const plans = new Map<string, { at: number; value?: Plan; pending?: Promise<void> }>()

async function ask(agent: string): Promise<Plan> {
  if (agent === 'claude') { const known = claudeKnown(FRESH); return await known.pending ?? known.value ?? { limits: null } }
  if (agent === 'codex') {
    const probe = await probeCodex(agentEnv())
    return probe.signedIn ? codexLimits(await codexRateLimits(agentEnv())) : { limits: null, why: probe.reason ?? undefined }
  }
  const { stdout } = await exec('agy', ['usage', '--json'], { env: agentEnv(), cwd: tmpdir(), timeout: 20_000, maxBuffer: 256 * 1024 })
  return antigravityLimits(stdout)
}

/** The limits as last told, asking again in the background when they are old: the screen never waits for an agent. */
export function planOf(agent: string): Plan & { at?: number } {
  const known = plans.get(agent) ?? { at: 0 }
  if (!known.pending && Date.now() - known.at > FRESH) {
    known.pending = ask(agent).catch((): Plan => ({ limits: null, why: 'O agente não respondeu sobre os limites.' }))
      .then(value => { plans.set(agent, { at: Date.now(), value: value.limits || !known.value?.limits ? value : known.value }) })
  }
  plans.set(agent, known)
  return known.value ? { ...known.value, at: known.at } : { limits: null, why: 'Perguntando ao agente…' }
}
