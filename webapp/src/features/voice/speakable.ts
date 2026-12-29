import type { Message } from '@/lib/types'

/** O que dá para ler em voz alta de um texto em Markdown: sem código, tabela, endereço nem marcas. */
export function plain(markdown: string): string {
  const lines: string[] = []
  let fence = ''
  for (const raw of markdown.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1]
    if (fence) { if (mark?.startsWith(fence)) fence = ''; continue }
    if (mark) { fence = mark; continue }
    if (/^\s*\|/.test(raw) || /^\s*([-*_]\s*){3,}$/.test(raw)) continue
    const line = raw.replace(/^\s*(>\s*)+/, '').replace(/^\s*#{1,6}\s+/, '').replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<?https?:\/\/[^\s>)]+>?/g, '')
      .replace(/`+([^`]*)`+/g, '$1').replace(/(\*\*|__|~~)(.*?)\1/g, '$2').replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=$|[\s).,;:!?])/g, '$1$2')
      .replace(/<[^>]+>/g, '').replace(/\p{Extended_Pictographic}\u{fe0f}?/gu, '').replace(/\s+/g, ' ').trim()
    // Um título ou um item sem ponto ainda é uma frase: a voz faz a pausa.
    if (/[\p{L}\p{N}]/u.test(line)) lines.push(/[.!?…:;,]$/.test(line) ? line : line + '.')
  }
  return lines.join(' ')
}

/** Até onde o texto que ainda está sendo escrito já pode ser lido: frases inteiras, nunca o meio de um bloco de código. */
function settled(text: string): number {
  let at = 0, safe = 0, fence = ''
  for (const line of text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1], end = at + line.length + 1, whole = end <= text.length
    if (fence) { if (whole && mark?.startsWith(fence)) { fence = ''; safe = end } }
    else if (mark) { if (!whole) return safe; fence = mark }
    else if (whole) safe = end
    else if (!/^\s*[|`~]/.test(line)) {
      const ends = [...line.matchAll(/[\p{L}\p{N})"'*`][.!?…]+["')*]*\s/gu)]
      // "3. Item" e "1. " são numeração, não fim de frase.
      const last = ends.findLast(match => !/^\s*\d+[.)]\s$/.test(line.slice(0, match.index + match[0].length)))
      if (last) safe = at + last.index + last[0].length
    }
    at = end
  }
  return safe
}

const LONGEST = 280
/** Pedaços que a voz diz de uma vez: frases curtas juntas, uma comprida cortada numa pausa. */
export function pieces(text: string): string[] {
  const said: string[] = []
  for (let sentence of text.match(/[^.!?…]+(?:[.!?…]+(?!\s)[^.!?…]*)*[.!?…]*\s*/gu) ?? []) {
    while (sentence.length > LONGEST) {
      const cut = Math.max(sentence.lastIndexOf(', ', LONGEST), sentence.lastIndexOf('; ', LONGEST), sentence.lastIndexOf(': ', LONGEST)), at = cut > 60 ? cut + 1 : sentence.lastIndexOf(' ', LONGEST) > 0 ? sentence.lastIndexOf(' ', LONGEST) : LONGEST
      said.push(sentence.slice(0, at).trim()); sentence = sentence.slice(at)
    }
    const last = said.at(-1)
    // A primeira vai sozinha: é ela que diz em quanto tempo a resposta começa.
    if (last && said.length > 1 && last.length + sentence.length < 180) said[said.length - 1] = last + ' ' + sentence.trim()
    else if (/[\p{L}\p{N}]/u.test(sentence)) said.push(sentence.trim())
  }
  return said
}

/** Depois disto a leitura cansa, e o resto fica na tela. */
const MOST = 900
export interface Reader { feed(messages: readonly Message[], draft: string | null): string[]; /** Não lê o resto do que está sendo escrito agora. */ skip(): void }
/**
 * Lê em voz alta só o que chega depois de aberta, na ordem e uma vez só: a resposta vai sendo lida enquanto é escrita,
 * e a mensagem pronta continua de onde o rascunho parou.
 */
export function createReader(messages: readonly Message[], draft: string | null, rest: { more: string; onScreen: string }): Reader {
  let after = messages.at(-1)?.sequence ?? -1, done = draft?.length ?? 0, spent = 0, any = done > 0, skipped = false
  const read = (text: string, final: boolean): string[] => {
    if (spent > MOST || skipped) return []
    const until = final ? text.length : settled(text)
    if (until <= done) return []
    const words = pieces(plain(text.slice(done, until)))
    done = until
    const said: string[] = []
    for (const piece of words) {
      if (spent > MOST) break
      spent += piece.length; any = true
      said.push(piece)
    }
    if (spent > MOST) said.push(rest.more)
    return said
  }
  return {
    feed(messages, draft) {
      const said: string[] = []
      for (const message of messages) {
        if (message.sequence <= after) continue
        after = message.sequence
        if (message.role !== 'assistant') continue
        said.push(...read(message.text, true))
        if (!any && message.text.trim()) said.push(rest.onScreen)
        done = spent = 0; any = skipped = false
      }
      if (draft) said.push(...read(draft, false))
      return said
    },
    skip() { if (done) skipped = any = true },
  }
}

const words = (text: string): string[] => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? []
/** O microfone ouviu a própria voz da IA: o que ele entendeu é o que ela dizia. */
export function isEcho(heard: string, said: string): boolean {
  const got = words(heard), source = words(said)
  if (!got.length) return true
  if ((' ' + source.join(' ') + ' ').includes(' ' + got.join(' ') + ' ')) return got.length > 1
  return got.length > 3 && got.filter(word => source.includes(word)).length / got.length >= 0.75
}
/** "Pare" e parecidos, ditos por cima da IA, só a calam: não são um pedido para ela. */
export const isHush = (heard: string) => /^(?:(?:pode |ok |ta bom |please |por favor )?(?:pare|para|parar|chega|silencio|quieto|quieta|espera|espere|stop|quiet|enough|wait|calla|callate|basta|silence|arrete|stoppe|attends)(?: de falar| talking| de hablar| de parler| ai| por favor| please)?)$/.test(words(heard).join(' '))
