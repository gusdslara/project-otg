import type { TestReport } from './contract.ts'
import { clip, mask } from './kanban/text.ts'

export type TestCounts = Pick<TestReport, 'total' | 'passed' | 'failed' | 'skipped' | 'failures'>

const MAX_NAMES = 5
const none: TestCounts = { total: null, passed: null, failed: null, skipped: null, failures: [] }
const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n')

// "tests", "test:unit" and "check" are script names; the rest are runners called directly.
const SCRIPT = /^(?:(?:npm|pnpm|yarn|bun|deno)(?:\s+(?:run|run-script|task|-s|--silent|--if-present))*\s+(?:test|tests|t|check|e2e|test[:_-][\w:.-]+)|make\s+(?:test|check))(?=\s|$)/
const RUNNER = /^(?:(?:npx|bunx|pnpm(?:\s+(?:exec|dlx))?|yarn(?:\s+(?:exec|dlx))?|bun\s+x|uv\s+run|poetry\s+run|python3?\s+-m)\s+)?(?:vitest|jest|mocha|ava|pytest|unittest|playwright\s+test|cypress\s+run|phpunit|rspec)(?=\s|$)/
const TOOL = /^(?:node\s+(?:\S+\s+)*?--test(?=\s|$)|go\s+test\b|cargo\s+(?:\+\S+\s+)?(?:test|nextest)\b|dotnet\s+test\b|(?:\.\/)?gradlew?\s.*?(?:\btest|Test|\bcheck)(?=\s|$|\b)|(?:\.\/)?mvnw?\s.*?\b(?:test|verify)\b|swift\s+test\b|flutter\s+test\b|(?:ba|z)?sh\s+\S*test\S*\.sh\b|\.\/\S*test\S*\.sh\b)/

/** What a command writes into a file or hands to a program ("cat > x <<'EOF'") is text, not commands. */
const spoken = (command: string) => command.replace(/<<-?\s*(["']?)([A-Za-z_]\w*)\1[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g, '\n')

const runsTests = (part: string) => {
  const text = part.trim().replace(/^(?:(?:[A-Za-z_]\w*=\S*|env|time|timeout\s+\S+|command)\s+)+/, '')
  return SCRIPT.test(text) || RUNNER.test(text) || TOOL.test(text)
}

/** False when the exit code of the line may come from something else, as in "npm test | tail" and "npm test; ls". */
function exitTells(command: string): boolean {
  const parts = spoken(command).trim().split(/(&&|\|\||[;|\n]+)/)
  for (let at = parts.findLastIndex((part, index) => index % 2 === 0 && runsTests(part)) + 1; at < parts.length; at += 2) {
    if (parts[at] !== '&&' && parts.slice(at + 1).some((part, index) => index % 2 === 0 && part.trim())) return false
  }
  return true
}

/** True when one of the commands of the line runs a test suite; "cat test.ts" and "grep test" do not. */
export function isTestCommand(command: string): boolean {
  return spoken(command).split(/&&|\|\||[;|\n]/).some(runsTests)
}

type Reader = (text: string) => { passed: number; failed: number; skipped: number }[]
const number = (text: string | undefined) => Number(text ?? 0)
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)]
const word = (line: string, name: string) => number(new RegExp('(\\d+) ' + name + '\\b').exec(line)?.[1])

// Each reader answers one entry per suite that printed a summary, so "a && b" adds up.
const readers: Reader[] = [
  // node:test, both its readable output and TAP.
  text => all(text, /^(?:ℹ|#) tests \d+\n(?:(?:ℹ|#) \w+ [\d.]+\n?)+/gm).map(([block]) => {
    const value = (name: string) => number(new RegExp('^(?:ℹ|#) ' + name + ' (\\d+)$', 'm').exec(block)?.[1])
    return { passed: value('pass'), failed: value('fail') + value('cancelled'), skipped: value('skipped') + value('todo') }
  }),
  // jest and vitest: "Tests:  1 failed, 2 skipped, 11 passed, 14 total" and "Tests  1 failed | 11 passed (12)".
  text => all(text, /^\s*Tests:?\s+(?=\d+ (?:failed|passed|skipped|todo|pending)\b).*$/gm).map(([line]) =>
    ({ passed: word(line, 'passed'), failed: word(line, 'failed'), skipped: word(line, 'skipped') + word(line, 'todo') + word(line, 'pending') })),
  // bun
  text => all(text, /^\s*(\d+) pass\n(?:\s*\d+ \w+(?: \w+)*\n)*?\s*(\d+) fail\n[\s\S]{0,400}?^Ran \d+ tests? across/gm).map(match =>
    ({ passed: number(match[1]), failed: number(match[2]), skipped: number(/^\s*(\d+) skip$/m.exec(match[0])?.[1]) + number(/^\s*(\d+) todo$/m.exec(match[0])?.[1]) })),
  // pytest
  text => all(text, /^=*\s*\d+ (?:passed|failed|errors?|skipped|xfailed|xpassed|warnings?|deselected)(?:, \d+ \w+)* in [\d.]+s\b.*$/gm).map(([line]) =>
    ({ passed: word(line, 'passed') + word(line, 'xpassed'), failed: word(line, 'failed') + word(line, 'errors?'), skipped: word(line, 'skipped') + word(line, 'xfailed') })),
  // cargo
  text => all(text, /^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/gm).map(match => ({ passed: number(match[1]), failed: number(match[2]), skipped: number(match[3]) })),
  // Maven repeats the line for each class; the last one is the total.
  text => all(text, /Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)(?!.*Time elapsed)/g).slice(-1).map(match => {
    const failed = number(match[2]) + number(match[3])
    return { passed: number(match[1]) - failed - number(match[4]), failed, skipped: number(match[4]) }
  }),
  // Gradle only counts when something failed.
  text => all(text, /^(\d+) tests? completed, (\d+) failed(?:, (\d+) skipped)?/gm).map(match =>
    ({ passed: number(match[1]) - number(match[2]) - number(match[3]), failed: number(match[2]), skipped: number(match[3]) })),
  // Playwright
  text => all(text, /(?:^ +\d+ (?:failed|flaky|skipped|did not run|interrupted)\n(?: {4,}.*\n)*)*^ +\d+ passed \([\d.]+m?s\)/gm).map(([block]) =>
    ({ passed: word(block, 'passed') + word(block, 'flaky'), failed: word(block, 'failed') + word(block, 'interrupted'), skipped: word(block, 'skipped') + word(block, 'did not run') })),
  // go test -v; without -v it prints no count, and none is invented.
  text => {
    const count = (name: string) => all(text, new RegExp('^--- ' + name + ': ', 'gm')).length
    return /^=== RUN /m.test(text) ? [{ passed: count('PASS'), failed: count('FAIL'), skipped: count('SKIP') }] : []
  },
]

const NAMES = [
  /^\s*✖ (.+?)(?: \([\d.]+m?s\))?(?: #.*)?$/gm, /^\s*not ok \d+ - (.+?)(?: #.*)?$(?!\n\s*---\n.*\n\s*type: 'suite')/gm, /^\s*● (.+ › .+)$/gm, /^\s*FAIL\s+(\S+ > .+)$/gm,
  /^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/gm, /^FAILED (\S+::\S+)/gm, /^test (\S+) \.\.\. FAILED$/gm, /^\s*--- FAIL: (\S+)/gm, /^(\S+ > .+) FAILED$/gm, /^\s+\d+\) (\[.+?\] › .+?)(?: ─+)?$/gm,
]

function names(text: string): string[] {
  // This part of node:test lists only the tests, without the groups around them.
  text = text.split('✖ failing tests:').at(-1)!
  const found = NAMES.flatMap(pattern => all(text, pattern).map(match => clip(mask(match[1].trim()), 200)))
  return [...new Set(found)].slice(0, MAX_NAMES)
}

/** Numbers printed by a known runner; null where nothing was recognized, never a guess. */
export function countTests(output: string): TestCounts {
  const text = plain(output)
  const failures = names(text)
  const suites = readers.flatMap(read => read(text))
  if (!suites.length) return { ...none, failures }
  const sum = (key: 'passed' | 'failed' | 'skipped') => suites.reduce((total, suite) => total + suite[key], 0)
  const [passed, failed, skipped] = [sum('passed'), sum('failed'), sum('skipped')]
  return { total: passed + failed + skipped, passed, failed, skipped, failures: failed ? failures : [] }
}

/** JUnit XML, for tools such as Gradle that say nothing about what passed. */
export function countJUnit(files: string[]): TestCounts {
  const cases = files.flatMap(xml => all(xml, /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g))
  if (!cases.length) return none
  const attribute = (text: string, name: string) => (new RegExp('\\b' + name + '="([^"]*)"').exec(text)?.[1] ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  const broken = cases.filter(([, , body]) => /<(failure|error)\b/.test(body ?? ''))
  const skipped = cases.filter(([, , body]) => /<skipped\b/.test(body ?? '')).length
  return { total: cases.length, failed: broken.length, skipped, passed: cases.length - broken.length - skipped,
    failures: [...new Set(broken.map(([, head]) => clip(mask([attribute(head, 'classname').split('.').at(-1), attribute(head, 'name')].filter(Boolean).join(' › ')), 200)))].slice(0, MAX_NAMES) }
}

function sentence(state: TestReport['state'], counts: TestCounts): string {
  if (state === 'running') return 'Testes rodando.'
  const { total, passed, failed } = counts
  if (state === 'passed') return total ? passed + ' de ' + total + ' testes passaram.' : 'Testes passaram.'
  return total && failed ? failed + ' de ' + total + ' testes falharam.' : 'Os testes falharam.'
}

/**
 * What a command says about the tests. Null when it does not run tests. "exit" is null while it is still running.
 * For a run made by the engine the exit code is the only verdict; in a conversation a pipe may hide it, so printed failures count too.
 */
export function parseTests(command: string, output: string, exit: number | null,
  options: { source?: TestReport['source']; startedAt?: number | null; at?: number; counts?: TestCounts } = {}): TestReport | null {
  const source = options.source ?? 'agent'
  if (source === 'agent' && !isTestCommand(command)) return null
  const counts = exit === null ? none : options.counts?.total ? options.counts : countTests(output)
  // Nothing recognized in the text and an exit code of another command: better to say nothing than to say it passed.
  if (source === 'agent' && exit !== null && counts.total === null && !exitTells(command)) return null
  const state = exit === null ? 'running' : exit !== 0 || (source === 'agent' && counts.failed) ? 'failed' : 'passed'
  const at = options.at ?? Date.now(), startedAt = options.startedAt ?? null
  return { state, ...counts, summary: sentence(state, counts), command: clip(mask(command), 2000), startedAt, at,
    durationMs: startedAt === null || exit === null ? null : Math.max(0, at - startedAt), source }
}
