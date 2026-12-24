export type Trigger = { kind: 'command' | 'file'; query: string; start: number }

/** Descobre se o cursor está em um /comando (só no início) ou em um @arquivo. */
export function findTrigger(text: string, caret: number): Trigger | null {
  const head = text.slice(0, caret)
  const command = /^\/([\w:-]*)$/.exec(head)
  if (command) return { kind: 'command', query: command[1]!, start: 0 }
  const mention = /(?:^|\s)@([^\s@]*)$/.exec(head)
  return mention ? { kind: 'file', query: mention[1]!, start: caret - mention[1]!.length - 1 } : null
}
export function applySuggestion(text: string, caret: number, trigger: Trigger, value: string): { text: string; caret: number } {
  const next = text.slice(0, trigger.start) + value
  return { text: next + text.slice(caret), caret: next.length }
}
/** "src/comp" procura "comp" dentro de "src". */
export function splitPath(query: string): { dir: string; name: string } {
  const cut = query.lastIndexOf('/')
  return cut < 0 ? { dir: '', name: query } : { dir: query.slice(0, cut), name: query.slice(cut + 1) }
}
