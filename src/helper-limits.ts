import type { Data } from './common.ts'
import type { HelperEffort, HelperFamily, ResourceRules } from '../shared/resources.ts'

const WORDS: Record<string, number> = Object.fromEntries(([
  [1, 'um uma one un una une'], [2, 'dois duas two dos deux'], [3, 'três tres three trois'], [4, 'quatro four cuatro quatre'], [5, 'cinco five cinq'], [6, 'seis six'], [7, 'sete seven siete sept'],
  [8, 'oito eight ocho huit'], [9, 'nove nine nueve neuf'], [10, 'dez ten diez dix'], [11, 'onze eleven once'], [12, 'doze twelve doce douze'], [15, 'quinze fifteen quince'], [20, 'vinte twenty veinte vingt'], [30, 'trinta thirty treinta trente'],
] as [number, string][]).flatMap(([value, names]) => names.split(' ').map(name => [name, value])))
const HELPERS = 'sub-?\\s?agentes?|sub-?\\s?agents?|agentes?|agents?', SESSIONS = 'sub-?\\s?sess(?:ão|ao|ões|oes)|sub-?\\s?sessions?|subsesi(?:ón|on|ones)|sous-sessions?'
const MOST = 100

/** How many the person asked for, as in "crie 10 subagentes" or "dez agentes para revisar". The largest one said, and undefined without a number. */
export function askedFor(text: string, what: 'helpers' | 'sessions' = 'helpers'): number | undefined {
  const names = Object.keys(WORDS).join('|'), wanted = what === 'helpers' ? HELPERS : SESSIONS
  // Up to two words between, as in "3 outros subagentes" or "10 parallel agents". A number of something else, such as "2 bugs. Os agentes", does not pass over a mark.
  const found = [...text.toLowerCase().matchAll(new RegExp(`(?<![\\p{L}\\d.,])(\\d{1,3}|${names})\\s+(?:[\\p{L}-]+\\s+){0,2}?(?:${wanted})(?![\\p{L}])`, 'gu'))]
    // "um agente" is how one speaks of any agent, and asks for no more than the limits already give.
    .map(([, value]) => /^\d/.test(value!) ? Number(value) : WORDS[value!]!).filter(value => value > 1)
  return found.length ? Math.min(MOST, Math.max(...found)) : undefined
}

const EFFORTS: HelperEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const familyOf = (model: unknown): HelperFamily => (['fable', 'opus', 'sonnet', 'haiku'] as const).find(name => String(model ?? '').toLowerCase().includes(name)) ?? 'other'
const NAMES: Record<HelperFamily, string> = { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', other: 'outro modelo' }

export type GateAnswer = { deny: string } | { input: Data } | undefined
/**
 * How many helpers an AI creates by itself in each request. When the person said a number, that is the number and nothing else is limited;
 * a command of the agent that the person called, such as /code-review, brings its own helpers and is what they asked for too.
 */
export function createHelperGate({ rules, text, model, effort }: { rules: () => ResourceRules['helpers']; text: string; model?: () => string | undefined; effort?: () => string | undefined }) {
  let used: Record<HelperFamily, number>, total: number, asked: number | undefined, free: boolean
  function heard(text: string) {
    used = { fable: 0, opus: 0, sonnet: 0, haiku: 0, other: 0 }
    total = 0
    asked = askedFor(text)
    free = /^\s*\/[\w:-]+/.test(text) || (/\bultracode\b|\bworkflows?\b/i.test(text) && asked === undefined)
  }
  heard(text)
  return {
    heard,
    asked: () => asked,
    /** Codex only takes one number, for all of them. */
    most: () => asked ?? (free ? undefined : rules().other),
    /** Called before each helper starts. */
    use(tool: string, input: Data): GateAnswer {
      if (free) return
      if (tool === 'Workflow') return asked === undefined ? { deny: 'Um workflow cria muitos subagentes, e a pessoa não pediu. Faça você mesmo, ou use poucos subagentes, dentro do limite. Se for mesmo preciso, pergunte a ela antes.' } : undefined
      if (asked !== undefined) {
        if (total >= asked) return { deny: 'A pessoa pediu ' + asked + ' subagentes, e todos já foram criados. Continue com eles.' }
        total++
        return
      }
      const limits = rules(), family = familyOf(input.model ?? model?.()), most = limits[family]
      if (used[family] >= most) {
        const left = (['fable', 'opus', 'sonnet', 'haiku'] as const).filter(name => used[name] < limits[name]).map(name => NAMES[name] + ' (' + (limits[name] - used[name]) + ')')
        return { deny: 'Limite de subagentes por conta própria neste pedido: ' + most + ' com ' + NAMES[family] + '. ' + (left.length ? 'Ainda dá para usar: ' + left.join(', ') + '. ' : '') + 'Faça o resto você mesmo. A pessoa pode pedir um número maior ou mudar o limite em Ajustes.' }
      }
      used[family]++
      // The effort of the conversation passes to the helper, so without one it may be above the limit too.
      const wanted = EFFORTS.indexOf((input.effort ?? effort?.()) as HelperEffort), top = EFFORTS.indexOf(limits.effort)
      return wanted > top ? { input: { ...input, effort: limits.effort } } : undefined
    },
  }
}
export type HelperGate = ReturnType<typeof createHelperGate>
