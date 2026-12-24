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

/** Shells and Python, with the short options that take the next word as their value. */
const INTERPRETERS: [name: RegExp, code: RegExp, valued: RegExp][] = [
  [/^(?:ba|z|da|a|k|mk|c|tc|fi)?sh$/, /^(?:-[a-zA-Z]*c|--command(?:=|$))/, /^(?:[-+][a-zA-Z]*[oO]|--rcfile|--init-file)$/],
  [/^(?:python|pypy)[\d.]*$/, /^-[^-mWX]*c/, /^-[a-zA-Z]*[WX]$/],
]

/** Code written inside the command would be a shell again, by another door: "bash -c", also behind "env" or "timeout". */
function inlineCode({ file, args }: Step): boolean {
  const words = [file, ...args]
  return words.some((word, at) => INTERPRETERS.some(([name, code, valued]) => {
    if (!name.test(word.split('/').at(-1)!)) return false
    for (let i = at + 1; /^[-+]./.test(words[i] ?? ''); i++) {
      if (code.test(words[i])) return true
      if (valued.test(words[i])) i++
    }
    return false
  }))
}

/** A command the owner saves in a project, to run later without anybody looking. */
export function savedCommand(value: unknown, label: string): string {
  if (parseCommand(value, label).some(inlineCode)) throw new HttpError(400, label + ': código dentro do comando (como “bash -c”) não é aceito. Coloque a lógica em um script do projeto.')
  return (value as string).trim()
}
