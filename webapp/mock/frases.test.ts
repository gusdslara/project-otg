// O simulador fala com as palavras do servidor: assim as telas de exemplo em outro idioma mostram o que a pessoa vai ver de verdade.
// Uma frase que o simulador inventa não tem tradução e derruba este teste. Roda com o Vitest.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { hearing } from '../../shared/heard.ts'

const root = join(import.meta.dirname, '../..'), folder = join(root, 'shared/i18n/en')
const read = (name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as Record<string, string>
const words: Record<string, string> = Object.assign({}, ...readdirSync(folder).map(read))
const heard = hearing(Object.keys(read('frases.json')), key => key in words, (key, params = {}) => words[key]!.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => params[name] ?? ''))
const known = (text: string) => text in words || heard(text) !== text

/** Onde o simulador fala pelo servidor: text('…'), new Fail(400, '…') e os campos que o servidor preenche com uma frase dele. */
const CALLS = /^(text|Fail)$/, FIELDS = /^(what|reason|locked|blocked|flagReason|now)$/
/** O que não é frase do servidor: o que a pessoa ou a IA escreveu, nomes, e a resposta de quem usa o simulador errado. */
const OTHERS = new Set(['Falta Idempotency-Key.', 'Os avisos do navegador não estão configurados.', 'O console novo deve usar full=1.', 'Falha simulada na parte.', 'Claude Code, Codex', 'completed', '/home/demo/.local/share/project-otg/otg-node'])

/** Os textos que uma expressão pode dar, com um nome qualquer no lugar do que só se sabe na hora. */
function forms(node: ts.Node | undefined): string[] {
  if (!node) return []
  if (ts.isParenthesizedExpression(node)) return forms(node.expression)
  if (ts.isStringLiteralLike(node)) return [node.text]
  if (ts.isConditionalExpression(node)) return [...forms(node.whenTrue), ...forms(node.whenFalse)]
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return forms(node.left).flatMap(left => forms(node.right).map(right => left + right))
  if (ts.isTemplateExpression(node)) return [node.head.text + node.templateSpans.map(span => 'x1' + span.literal.text).join('')]
  return ['x1']
}
function spoken(source: string): string[] {
  const found = new Set<string>(), tree = ts.createSourceFile('a.ts', source, ts.ScriptTarget.Latest, true)
  const add = (node: ts.Node | undefined) => { for (const text of forms(node)) if (/\p{Ll}{2} |\p{Ll}{2}[.!?]?$/u.test(text) && !OTHERS.has(text)) found.add(text) }
  const walk = (node: ts.Node) => {
    // Com "template" vai o texto do servidor com os espaços, e é ele que a tela traduz.
    const template = ts.isNewExpression(node) && node.arguments?.[2] && ts.isObjectLiteralExpression(node.arguments[2]) ? node.arguments[2].properties.find(item => item.name?.getText(tree) === 'template') : undefined
    if (template && ts.isPropertyAssignment(template)) add(template.initializer)
    else if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && CALLS.test(node.expression.getText(tree))) add(node.arguments?.[ts.isNewExpression(node) ? 1 : 0])
    if (ts.isPropertyAssignment(node) && FIELDS.test(node.name.getText(tree)) && !ts.isObjectLiteralExpression(node.initializer)) add(node.initializer)
    // Os botões de um pedido: { id, label, kind }.
    if (ts.isPropertyAssignment(node) && node.name.getText(tree) === 'label' && ts.isObjectLiteralExpression(node.parent) && node.parent.properties.some(item => /^kind: '(once|session|always|deny)'$/.test(item.getText(tree)))) add(node.initializer)
    // { what: { text: '…' } }
    if (ts.isPropertyAssignment(node) && node.name.getText(tree) === 'text' && ts.isPropertyAssignment(node.parent.parent) && FIELDS.test(node.parent.parent.name.getText(tree))) add(node.initializer)
    ts.forEachChild(node, walk)
  }
  walk(tree)
  return [...found]
}

it('o que o simulador diz pelo servidor é frase do servidor, com tradução', () => {
  const files = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  const said = files.flatMap(name => spoken(readFileSync(join(import.meta.dirname, name), 'utf8')).map(text => ({ name, text })))
  expect(said.length).toBeGreaterThan(200)
  expect(said.filter(({ text }) => text !== 'x1' && !known(text)).map(({ name, text }) => name + ': ' + text)).toEqual([])
})
it('uma frase inventada é reconhecida', () => {
  const invented = spoken("const a = { reason: 'A lua sumiu do céu.', what: { text: 'Imagens soltas' } }\nthrow new Fail(400, 'Erro ' + n + ' inventado.')").filter(text => !known(text))
  expect(new Set(invented)).toEqual(new Set(['A lua sumiu do céu.', 'Imagens soltas', 'Erro x1 inventado.']))
})
