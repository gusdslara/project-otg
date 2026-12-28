/**
 * Frases que o servidor já manda prontas em português: o motivo de um card parado, o que a IA faz agora, a recusa de uma máquina antiga.
 * O texto novo sai como { text, params } e se traduz direto. Aqui o caminho é o inverso: a frase pronta é reconhecida por um dos modelos de
 * shared/i18n/<idioma>/frases.json ("Conflito com {{branch}}. …"), e o que preenchia os espaços volta para a tradução.
 * O que não é de nenhum modelo, como a saída de um programa, fica como veio.
 */
export type Say = (key: string, params?: Record<string, string>) => string
interface Model { key: string; names: string[]; pattern: RegExp; weight: number }

/** Espaços que levam outra frase, e não um nome, um caminho ou um número: a frase deles também se traduz. */
export const SPOKEN: ReadonlySet<string> = new Set(['reason', 'text', 'question', 'what', 'field', 'when'])
const PARAM = /\{\{\s*(\w+)\s*\}\}/g
const plain = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function modelOf(key: string): Model {
  const names: string[] = []
  let pattern = '', at = 0
  for (const found of key.matchAll(PARAM)) {
    names.push(found[1]!)
    // Um nome não atravessa o fim de uma frase: senão o começo de uma e o fim de outra pareceriam uma só.
    pattern += plain(key.slice(at, found.index)) + (SPOKEN.has(found[1]!) ? '([^]+?)' : '((?:(?![.!?]\\s+\\p{Lu})[^\\n])+?)')
    at = found.index + found[0].length
  }
  return { key, names, pattern: new RegExp('^' + pattern + plain(key.slice(at)) + '$', 'u'), weight: key.replace(PARAM, '').length }
}

/**
 * "keys" são os modelos; "has" diz se um texto inteiro tem tradução; "say" traduz. O mesmo texto se repete a cada desenho da tela, então
 * a resposta fica guardada.
 */
export function hearing(keys: Iterable<string>, has: (text: string) => boolean, say: Say): (text: string) => string {
  // O modelo com mais palavras próprias primeiro: "A IA pediu o endereço X. Quem administra…" antes de "A IA pediu o endereço X.".
  const models = [...keys].filter(key => key.includes('{{')).map(modelOf).sort((a, b) => b.weight - a.weight)
  const kept = new Map<string, string>()
  const whole = (text: string, depth: number): string | undefined => {
    if (!text.trim() || depth > 4) return
    if (has(text)) return say(text)
    for (const { key, names, pattern } of models) {
      const found = pattern.exec(text)
      if (found) return say(key, Object.fromEntries(names.map((name, at) => [name, SPOKEN.has(name) ? inside(found[at + 1]!, depth + 1) : found[at + 1]!])))
    }
  }
  /** Uma frase dentro de outra perde o ponto do fim, que é o da frase de fora: ela se procura como veio e também com ele. */
  const inside = (text: string, depth: number): string => {
    const said = hear(text, depth), whole = /[\p{L}\p{N}”)]$/u.test(text) ? hear(text + '.', depth) : text + '.'
    return whole === text + '.' ? said : whole.replace(/\.$/, '')
  }
  /** Várias frases coladas: a maior sequência que forma uma frase conhecida, e o resto como veio. */
  const pieces = (text: string, depth: number): string => {
    const parts = text.split(/(?<=[.!?])( +)(?=\p{Lu})/u), out: string[] = []
    if (parts.length > 41) return text
    for (let from = 0; from < parts.length;) {
      let to = parts.length, said: string | undefined
      // A volta inteira já foi tentada por quem chamou.
      for (; to > from; to -= 2) if ((from || to < parts.length) && (said = whole(parts.slice(from, to).join(''), depth)) !== undefined) break
      if (said === undefined) to = from + 1
      out.push(said ?? parts[from]!, parts[to] ?? '')
      from = to + 1
    }
    return out.join('')
  }
  function hear(text: string, depth = 0): string {
    return whole(text, depth) ?? text.split(/(\n+)/).map((line, at) => at % 2 ? line : whole(line, depth) ?? pieces(line, depth)).join('')
  }
  return text => {
    const before = kept.get(text)
    if (before !== undefined) return before
    // Um texto enorme é saída de programa ou conversa, não frase do servidor.
    const said = text.length > 6000 ? text : hear(text)
    if (kept.size >= 2000) kept.clear()
    kept.set(text, said)
    return said
  }
}
