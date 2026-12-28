import { readdirSync, readFileSync } from 'node:fs'
import type { Language, Text } from '../shared/contract.ts'
import { hearing, SPOKEN } from '../shared/heard.ts'

/** The dictionaries are the ones of the console: one folder for each language, one file for each area, and the Portuguese text is the key. */
const FOLDER = new URL('../shared/i18n/', import.meta.url)
const known = new Map<string, Record<string, string>>()

function dictionary(language: string, folder: URL): Record<string, string> {
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(language)) return {}
  const place = new URL(language + '/', folder), saved = known.get(place.href)
  if (saved) return saved
  const words: Record<string, string> = {}
  try {
    for (const name of readdirSync(place).filter(name => name.endsWith('.json')).sort()) {
      // One damaged file leaves only its own texts in Portuguese.
      try { Object.assign(words, JSON.parse(readFileSync(new URL(name, place), 'utf8'))) } catch { console.error('Tradução ilegível: ' + language + '/' + name) }
    }
  } catch { /* No such language here. */ }
  known.set(place.href, words)
  return words
}

/** A text in the language of a person. Without the language, the file or the text, it comes back in Portuguese. */
export function tr(language: Language | string, text: string, params: Text['params'] = {}, folder = FOLDER): string {
  let found: unknown
  // The Portuguese files only have the plurals, which also serve a language that lacks this text.
  for (const one of [language, 'pt-BR']) {
    const words = dictionary(one, folder)
    if (!found && typeof params.count === 'number' && words[text + '_other']) found = words[text + '_' + new Intl.PluralRules(one).select(params.count)] ?? words[text + '_other']
    found ||= words[text]
  }
  return (typeof found === 'string' && found ? found : text).replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name) => Object.hasOwn(params, name) ? String(params[name]) : whole)
}

const books = new Map<string, (text: string) => string>()
/** A sentence that already came written in Portuguese, such as why a card stopped, in the language of a person. See shared/heard.ts. */
export function heard(language: Language | string, text: string, folder = FOLDER): string {
  const words = dictionary(language, folder)
  if (language === 'pt-BR' || !Object.keys(words).length) return text
  const place = new URL(language + '/frases.json', folder)
  let book = books.get(place.href)
  if (!book) {
    let models: string[] = []
    try { models = Object.keys(JSON.parse(readFileSync(place, 'utf8'))) } catch { /* Then only whole texts are known. */ }
    books.set(place.href, book = hearing(models, text => Object.hasOwn(words, text), (key, params) => tr(language, key, params, folder)))
  }
  return book(text)
}
/** The text of a notice. What fills it may be another sentence, and a text without a translation of its own may be one already assembled. */
export function trText(language: Language | string, { text, params }: Text): string {
  const filled = params && Object.fromEntries(Object.entries(params).map(([name, value]) => [name, SPOKEN.has(name) && typeof value === 'string' ? heard(language, value) : value]))
  const said = tr(language, text, filled)
  return params || said !== text ? said : heard(language, text)
}
