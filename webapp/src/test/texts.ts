// Acha no código os textos da tela: as chaves de t(), tr() e msg(), e o que ficou escrito fora delas.
// É a base de src/lib/i18n.test.ts. Lê a árvore do TypeScript, não a linha: comentário, classe e endereço não contam.
import ts from 'typescript'

export interface Place { text: string; at: string }
export interface Texts { keys: Place[]; plurals: Place[]; loose: Place[]; pending: boolean }

/** No topo de um arquivo de outro pacote, até ele ser traduzido: // i18n: pendente (P08) */
const PENDING = /^\/\/ i18n: pendente \(P\d\d\)/m
const CALLS = new Set(['t', 'tr', 'msg'])
/** Atributos que a pessoa lê ou ouve. */
const SAID = new Set(['label', 'title', 'aria-label', 'placeholder', 'hint', 'alt', 'subtitle', 'description', 'confirm', 'why', 'text'])
/** Funções cujo primeiro texto aparece na tela. */
const SPOKEN = new Set(['toast', 'confirmDialog', 'Error', 'ApiError'])
/** Nomes próprios, siglas, teclas e os idiomas no próprio nome: iguais em todo lugar. */
const NAMES = /^(Project OTG|Ctrl K|MB\/s|Gemini|OpenAI|gemini-flash-latest|Ruby on Rails|Português|Español|English|Français|PR|[A-Z]{1,3})$/
/** Valores que a máquina manda e o código compara: nunca aparecem na tela. */
const VALUES = new Set(['em execução'])
const letters = /\p{L}{2,}/u
const phrase = (text: string) => letters.test(text) && !NAMES.test(text.trim()) && !VALUES.has(text)
/** Um texto em português, mesmo fora dos lugares conhecidos: tem acento, ou é uma frase começada em maiúscula. */
const portuguese = (text: string) => phrase(text) && (/[ãõçáéíóúâêôà]/i.test(text) || /^\p{Lu}\p{Ll}+ \p{Ll}/u.test(text))

export function textsOf(file: string, source: string): Texts {
  const found: Texts = { keys: [], plurals: [], loose: [], pending: PENDING.test(source) }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const at = (node: ts.Node) => file + ':' + (tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1)
  const literals = (node: ts.Expression): ts.StringLiteralLike[] => ts.isStringLiteralLike(node) ? [node]
    : ts.isConditionalExpression(node) ? [...literals(node.whenTrue), ...literals(node.whenFalse)]
    : ts.isParenthesizedExpression(node) ? literals(node.expression) : []
  const walk = (node: ts.Node, quiet: boolean) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return
    if (ts.isJsxText(node)) { if (!quiet && phrase(node.text)) found.loose.push({ text: node.text.trim(), at: at(node) }); return }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && CALLS.has(node.expression.text) && node.arguments[0]) {
      const params = node.arguments[1]
      const plural = params && ts.isObjectLiteralExpression(params) && params.properties.some(item => item.name?.getText(tree) === 'count')
      for (const text of literals(node.arguments[0])) (plural ? found.plurals : found.keys).push({ text: text.text, at: at(text) })
      node.arguments.forEach((item, index) => { if (index || !literals(item).length) walk(item, quiet) })
      return
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(tree)
      const texts = !node.initializer ? [] : ts.isStringLiteral(node.initializer) ? [node.initializer] : ts.isJsxExpression(node.initializer) && node.initializer.expression ? literals(node.initializer.expression) : []
      if (SAID.has(name)) for (const text of texts) if (!quiet && phrase(text.text)) found.loose.push({ text: text.text, at: at(text) })
      // Classe, endereço e afins nunca são texto de tela.
      if (SAID.has(name) || ts.isJsxExpression(node.initializer ?? node)) ts.forEachChild(node, child => walk(child, quiet || !SAID.has(name) && !/^on[A-Z]|children|action|state|menu|trigger/.test(name)))
      return
    }
    if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression) && SPOKEN.has(node.expression.text) && node.arguments?.[0])
      for (const text of literals(node.arguments[0])) if (!quiet && phrase(text.text) && !portuguese(text.text)) found.loose.push({ text: text.text, at: at(text) })
    // <code> e <kbd> mostram comando e tecla, iguais em todo idioma.
    if (ts.isJsxElement(node) && /^(code|kbd|pre)$/.test(node.openingElement.tagName.getText(tree))) { ts.forEachChild(node, child => walk(child, true)); return }
    if (!quiet && (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) && portuguese(node.text) && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) found.loose.push({ text: node.text, at: at(node) })
    ts.forEachChild(node, child => walk(child, quiet))
  }
  walk(tree, false)
  return found
}

/** Traduções de um idioma, com todas as áreas juntas. */
export type Pack = Record<string, string>
const params = (text: string) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(match => match[1]).sort().join(' ')
/** O que falta para estes textos aparecerem num idioma: a chave sem tradução, sem uma das formas do plural ou com os parâmetros trocados. */
export function gaps({ keys, plurals }: Pick<Texts, 'keys' | 'plurals'>, pack: Pack): string[] {
  const lacks = (key: string, text: string, at: string) => !pack[key] ? [key + '  (' + at + ')'] : params(pack[key]) !== params(text) ? [key + '  (parâmetros diferentes)'] : []
  return [...new Set([...keys.flatMap(({ text, at }) => lacks(text, text, at)), ...plurals.flatMap(({ text, at }) => [...lacks(text + '_one', text, at), ...lacks(text + '_other', text, at)])])]
}
