import { common, createLowlight } from 'lowlight'

const lowlight = createLowlight(common)
const byExtension: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', py: 'python', rs: 'rust', kt: 'kotlin', kts: 'kotlin', java: 'java', go: 'go', sh: 'bash', zsh: 'bash', yml: 'yaml', md: 'markdown', html: 'xml', svelte: 'xml', vue: 'xml', svg: 'xml', rb: 'ruby', cs: 'csharp', h: 'c', toml: 'ini', env: 'ini' }
export const languageOf = (name: string) => { const ext = name.split('.').pop()?.toLowerCase() ?? ''; return byExtension[ext] ?? ext }

export interface Token { text: string; className?: string }
interface Node { type: string; value?: string; children?: Node[]; properties?: { className?: string[] } }
/** Devolve pedaços de texto com classe, nunca HTML. */
export function highlight(code: string, language: string): Token[] {
  const name = byExtension[language] ?? language
  if (!lowlight.registered(name) || code.length > 100_000) return [{ text: code }]
  const tokens: Token[] = []
  const walk = (nodes: Node[], className?: string) => {
    for (const node of nodes) {
      if (node.type === 'text') tokens.push({ text: node.value ?? '', className })
      else walk(node.children ?? [], node.properties?.className?.join(' ') ?? className)
    }
  }
  walk(lowlight.highlight(name, code).children as Node[])
  return tokens
}
