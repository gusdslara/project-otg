import { HttpError } from '../common.ts'

export type Step = { env: Record<string, string>; file: string; args: string[] }

/**
 * Commands run without a shell. This accepts what a build line needs (quotes, NAME=value prefixes and &&)
 * and refuses everything only a shell would interpret.
 */
export function parseCommand(value: unknown, label = 'Comando'): Step[] {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000 || /[\x00\r\n]/.test(value)) throw new HttpError(400, label + ' inválido.')
  const steps: string[][] = [[]]
  let word: string | undefined
  let quote = ''
  const end = () => { if (word !== undefined) steps.at(-1)!.push(word); word = undefined }
  for (let i = 0; i < value.length; i++) {
    const char = value[i]
    if (quote) {
      if (char === quote) quote = ''
      else if (quote === '"' && (char === '$' || char === '\x60')) throw new HttpError(400, label + ': variáveis e substituições não são aceitas. Use um script do projeto.')
      else if (quote === '"' && char === '\\' && /["\\]/.test(value[i + 1] ?? '')) word += value[++i]
      else word += char
    } else if (char === '"' || char === "'") { quote = char; word ??= '' }
    else if (/\s/.test(char)) end()
    else if (char === '&' && value[i + 1] === '&') { end(); steps.push([]); i++ }
    else if (/[|;&<>()$\x60\\*?{}\[\]~#!]/.test(char)) throw new HttpError(400, label + ': “' + char + '” exige um shell. Coloque a lógica em um script do projeto.')
    else word = (word ?? '') + char
  }
  if (quote) throw new HttpError(400, label + ': aspas sem fechamento.')
  end()
  return steps.map(words => {
    const env: Record<string, string> = {}
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      const [name] = words[0].split('=', 1)
      env[name] = words.shift()!.slice(name.length + 1)
    }
    if (!words.length || !words[0]) throw new HttpError(400, label + ' incompleto.')
    return { env, file: words[0], args: words.slice(1) }
  })
}
