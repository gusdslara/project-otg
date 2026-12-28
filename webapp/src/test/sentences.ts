// As frases que o servidor escreve, também as que ele monta com pedaços: 'A pasta ' + path + ' sumiu.' vira "A pasta {{}} sumiu.".
// É a base de src/lib/servidor.test.ts, que confere se cada uma tem tradução.
import ts from 'typescript'

const plus = (node: ts.Node): node is ts.BinaryExpression => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken
/** Os textos que uma expressão pode dar. O que só se sabe na hora é {{}}. */
function forms(node: ts.Node): string[] {
  if (ts.isParenthesizedExpression(node)) return forms(node.expression)
  if (ts.isStringLiteralLike(node)) return [node.text]
  if (ts.isConditionalExpression(node)) return [...forms(node.whenTrue), ...forms(node.whenFalse)]
  if (plus(node)) return forms(node.left).flatMap(left => forms(node.right).map(right => left + right)).slice(0, 64)
  if (ts.isTemplateExpression(node)) return [node.head.text + node.templateSpans.map(span => '{{}}' + span.literal.text).join('')]
  return ['{{}}']
}
/** Tem um pedaço escrito: uma soma só de valores não é frase. */
const written = (node: ts.Node): boolean => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ((plus(node) || ts.isParenthesizedExpression(node) || ts.isConditionalExpression(node)) && ts.forEachChild(node, child => written(child) || undefined) === true)
const inside = (node: ts.Node): boolean => { const up = node.parent; return ts.isParenthesizedExpression(up) || ts.isConditionalExpression(up) ? inside(up) : plus(up) }
/** Só no registro do serviço ou no banco: ninguém lê na tela. */
const quiet = (node: ts.Node, tree: ts.SourceFile) => ts.isImportDeclaration(node) || ts.isTypeNode(node) || (ts.isCallExpression(node) && /^(console\.\w+|log|trouble|.*\.(query|exec|prepare))$/.test(node.expression.getText(tree)))

/** Um texto com os espaços sem nome, para comparar o do código com a chave da tradução. */
export const bare = (text: string) => text.replace(/\{\{\s*\w*\s*\}\}/g, '{{}}').replace(/(\{\{\}\})+/g, '{{}}')
const WORDS = /\p{Ll}{2,}/u
/** Uma frase começa em maiúscula, em número ou em um valor, e tem mais de uma palavra. Um pedaço que só existe somado a outro não é frase. */
const sentence = (text: string) => /^(\p{Lu}[\p{L}-]*[ :.]|\d+ \p{Ll}|\{\{\}\}[ :.])/u.test(text) && WORDS.test(text.replace(/\{\{\}\}/g, '')) && (/ /.test(text) || /[ãõçáéíóúâêôà]/i.test(text))

export function sentences(source: string): string[] {
  const found = new Set<string>(), tree = ts.createSourceFile('a.ts', source, ts.ScriptTarget.Latest, true)
  const walk = (node: ts.Node) => {
    if (quiet(node, tree)) return
    if (written(node) && !ts.isParenthesizedExpression(node) && !ts.isConditionalExpression(node) && !inside(node)) for (const text of forms(node)) if (sentence(bare(text))) found.add(bare(text))
    ts.forEachChild(node, walk)
  }
  walk(tree)
  return [...found]
}
