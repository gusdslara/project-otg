import type { GuideChange } from '../../shared/guide.ts'
import { HttpError, object, reply, type Data } from '../common.ts'
import type { RelayCall, RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { createGuideStore } from './store.ts'

const ID = /^[a-z0-9][a-z0-9.-]{0,63}$/, MAX = 300
const word = (value: unknown, what: string): string => { if (typeof value !== 'string' || !ID.test(value)) throw new HttpError(400, what + ' inválido.'); return value }
const words = (value: unknown, what: string): string[] => { if (!Array.isArray(value) || value.length > MAX) throw new HttpError(400, what + ' inválido.'); return [...new Set(value.map(item => word(item, what)))] }
const only = (data: Data, names: string[]) => { const other = Object.keys(data).find(name => !names.includes(name)); if (other) throw new HttpError(400, 'Campo desconhecido: ' + other.slice(0, 40)); return data }

/** What came, checked. The ids are of the screen, which may be newer than this: they are only kept. */
export function guideChange(body: unknown): GuideChange {
  const data = only(object(body), ['firstUse', 'tutorial']), change: GuideChange = {}
  if (data.firstUse !== undefined) {
    const first = only(object(data.firstUse), ['state', 'step', 'skipped'])
    if (first.state !== undefined && !['pending', 'done'].includes(first.state)) throw new HttpError(400, 'Estado inválido.')
    change.firstUse = { ...(first.state ? { state: first.state } : {}), ...(first.step === undefined ? {} : { step: word(first.step, 'Passo') }), ...(first.skipped === undefined ? {} : { skipped: words(first.skipped, 'Passo') }) }
  }
  if (data.tutorial !== undefined) {
    const { see, unsee, last, ...flags } = only(object(data.tutorial), ['see', 'unsee', 'last', 'offered', 'finished', 'restart'])
    for (const value of Object.values(flags)) if (value !== true) throw new HttpError(400, 'Progresso inválido.')
    change.tutorial = { ...flags, ...(see === undefined ? {} : { see: words(see, 'Passo') }), ...(unsee === undefined ? {} : { unsee: words(unsee, 'Passo') }), ...(last === undefined ? {} : { last: word(last, 'Passo') }) }
  }
  return change
}

/** The guide of the first use and the tutorial: each person reads and changes only the own line. */
export const guideModule: RelayModuleFactory = ({ database }): RelayModule => {
  const store = database && createGuideStore(database)
  const mine = (call: RelayCall) => {
    const id = call.who?.account?.id
    if (!store || !id) throw new HttpError(422, 'O progresso do guia fica no Postgres. Configure o banco do painel para usar isto.')
    if (!store.ready()) throw new HttpError(503, 'O banco do painel está fora do ar. Tente de novo em um minuto.')
    return { store, id }
  }
  return {
    routes: {
      async 'GET guide'(call) { const { store, id } = mine(call); return reply({ ...await store.of(id) }) },
      async 'PATCH guide'(call) { const { store, id } = mine(call); return reply({ ...await store.change(id, guideChange(call.body)) }) },
    },
    ...(store ? { open: () => store.open() } : {}),
  }
}
