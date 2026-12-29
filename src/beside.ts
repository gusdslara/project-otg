import { randomUUID } from 'node:crypto'
import type { Aside } from '../shared/slash.ts'
import { answerOf, askAside, TIMEOUT, type AsideAnswer, type Said } from './aside.ts'
import { HttpError, type Data } from './common.ts'
import type { Store } from './store.ts'

/** How many go at the same time in one conversation, and how many of the ones before a new one takes along. */
const MOST = 3, ALONG = 10
type Live = { aside: (question: string, history: Said[]) => Promise<Data | null> } | undefined
export type BesideOptions = {
  store: Store; tell: (session: string, aside: Aside) => void
  /** The program of the conversation, while it is open. */
  program: (session: string) => Live
  /** Where and with what a copy of the conversation is opened. */
  place: (session: Data) => { cwd: string; model?: string; apiKey?: string }
}

/** Questions at the side of a conversation. Neither the question nor the answer enters what the AI has of it. */
export function createBeside({ store, tell, program, place }: BesideOptions) {
  // What was being answered when the service stopped has nobody waiting for it any more.
  store.dropAsking('O OTG reiniciou antes da resposta. Pergunte de novo.')
  let closed = false
  const keep = (aside: Aside) => { if (closed) return; store.putAside(aside); tell(aside.session, aside) }

  async function answer(row: Data, question: string, history: Said[]): Promise<AsideAnswer> {
    const live = program(row.id)
    if (live) {
      let timer: NodeJS.Timeout | undefined
      try {
        return answerOf(await Promise.race([live.aside(question, history), new Promise<never>((_, no) => { timer = setTimeout(() => no(new HttpError(504, 'A IA demorou demais para responder.')), TIMEOUT) })]))
      } catch (error) {
        // The turn ended in the middle of it, and the copy of the conversation still answers.
        if (closed || program(row.id) === live) throw error
      } finally { clearTimeout(timer) }
    }
    return askAside(row.agent, { ...place(row), session: String(row.providerId), question, history })
  }

  return {
    ask(row: Data, question: string, after?: string): Aside {
      if (!row.providerId) throw new HttpError(409, 'A conversa ainda não começou.')
      const all = store.asides(row.id)
      if (all.filter(item => item.state === 'asking').length >= MOST) throw new HttpError(409, 'Espere a resposta das perguntas à parte que já fez.')
      const before = after === undefined ? undefined : all.find(item => item.id === after)
      if (after !== undefined && !before) throw new HttpError(404, 'Pergunta não encontrada.')
      const id = randomUUID(), aside: Aside = { id, session: row.id, thread: before?.thread ?? id, question, answer: null, state: 'asking', at: Date.now() }
      const history = before ? all.filter(item => item.thread === before.thread && item.answer).slice(-ALONG).map(item => ({ question: item.question, response: item.answer! })) : []
      keep(aside)
      void answer(row, question, history).then(({ text, unfinished }): Aside => ({ ...aside, state: 'done', answer: text, endedAt: Date.now(), ...(unfinished ? { reason: 'A resposta parou no meio.' } : {}) }),
        (error): Aside => ({ ...aside, state: 'error', reason: error instanceof Error ? error.message.slice(0, 500) : 'A IA não respondeu.', endedAt: Date.now() })).then(keep).catch(() => {})
      return aside
    },
    list: (session: string) => store.asides(session),
    forget(session: string, thread: string) { if (!store.dropAsides(session, thread)) throw new HttpError(404, 'Pergunta não encontrada.') },
    close() { closed = true },
  }
}
