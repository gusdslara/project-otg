import { hearing, SPOKEN } from '../../../shared/heard'
import type { Language, Text } from './contract'
import { i18n, language, models, tr } from './i18n'

const books = new Map<Language, (text: string) => string>()
/**
 * Uma frase que o servidor já mandou pronta em português, no idioma da tela: o motivo de um card, o que a IA faz agora, uma recusa.
 * Sem modelo que a reconheça (a saída de um programa, um texto da pessoa) ela aparece como veio. Veja shared/heard.ts.
 *
 *   heard(card.flagReason)                         // "Conflict with main. The AI will solve it…"
 *   said({ text: 'Não começou: {{reason}}', params: { reason } })  // texto com espaços: a frase dentro dele também se traduz
 */
export function heard(text: string): string {
  const now = language(), known = models.get(now)
  if (!text || now === 'pt-BR' || !known) return text
  let book = books.get(now)
  if (!book) books.set(now, book = hearing(known, key => i18n.exists(key, { lng: now, fallbackLng: [] }), (key, params) => tr(key, params)))
  return book(text)
}
/** O texto que o servidor manda como { text, params }. */
export function said({ text, params }: Text): string {
  if (!params) return heard(text)
  return tr(text, Object.fromEntries(Object.entries(params).map(([name, value]) => [name, SPOKEN.has(name) && typeof value === 'string' ? heard(value) : value])))
}
