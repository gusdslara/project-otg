import type { Signal } from '../signal.ts'

const KIND = { working: 'session', asking: 'question', waiting: 'queue', queued: 'queue' } as const
const WORDS = { working: 'Conversa “{{title}}”', asking: 'Conversa “{{title}}”, esperando uma resposta', waiting: 'Conversa “{{title}}”, esperando para continuar', queued: 'Conversa “{{title}}”, com mensagem na fila' }
/** The title of a general conversation is only of who opened it, and this goes to the relay. */
const PRIVATE = { working: 'Conversa geral', asking: 'Conversa geral, esperando uma resposta', waiting: 'Conversa geral, esperando para continuar', queued: 'Conversa geral, com mensagem na fila' }

/** Conversations that work, that wait for a person and that go on by themselves. The ones of a card in course are told by the card. */
export const talks: Signal = {
  failed: { text: 'Não deu para conferir as conversas.' },
  read({ activity, services }) {
    const cards = new Set(services.cards?.running().map(({ card }) => card))
    return activity().talks.filter(({ card }) => !card || !cards.has(card)).map(({ state, title, general, project, owner, since, until }) => ({
      kind: KIND[state], what: general ? { text: PRIVATE[state] } : { text: WORDS[state], params: { title } }, project: general ? 'geral' : project, owner, ...(since ? { since } : {}), ...(until ? { until } : {}),
    }))
  },
}
