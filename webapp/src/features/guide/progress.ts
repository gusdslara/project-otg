import type { TutorialProgress } from '../../../../shared/guide'
import type { Module, Step } from './course'

export interface Standing { module: Module; seen: number; total: number; done: boolean }
export interface Course {
  modules: Standing[]; steps: { step: Step; module: Module }[]
  seen: number; total: number; percent: number; done: boolean
  /** Por onde continuar: o último passo aberto, se ainda não foi visto; senão, o primeiro que falta. Com tudo visto, nenhum. */
  next?: Step
}
/** Só conta o que o curso tem agora: um passo que saiu dele não soma, e um novo aparece por ver. */
export function courseOf(modules: readonly Module[], { seen, last }: Pick<TutorialProgress, 'seen' | 'last'>): Course {
  const known = new Set(seen)
  const steps = modules.flatMap(module => module.steps.map(step => ({ step, module })))
  const list = modules.map(module => { const count = module.steps.filter(step => known.has(step.id)).length; return { module, seen: count, total: module.steps.length, done: count === module.steps.length } })
  const count = list.reduce((sum, item) => sum + item.seen, 0), missing = steps.filter(({ step }) => !known.has(step.id))
  return { modules: list, steps, seen: count, total: steps.length, percent: steps.length ? Math.floor(count / steps.length * 100) : 0, done: steps.length > 0 && !missing.length, next: (missing.find(({ step }) => step.id === last) ?? missing[0])?.step }
}
