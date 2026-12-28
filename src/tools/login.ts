import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { OpError, run } from '../system/exec.ts'
import { text, type OpHandle } from '../system/operation.ts'
import { timing } from '../system/places.ts'
import type { ACCOUNTS } from './accounts.ts'

type Account = (typeof ACCOUNTS)[keyof typeof ACCOUNTS]
const NAME = 'entrar'
/** The program says how it ended in a file: tmux sometimes loses the status of a program that ends together with its terminal. */
const WRAP = '"$@"; echo $? >"$0.novo"; mv "$0.novo" "$0"'

/**
 * Runs the sign-in of a program in a terminal of its own, which nobody sees. What is written there stays there: the task only tells the
 * address to open and the code to type, and takes back what the person pastes, without passing it as an argument.
 */
export async function signIn(task: OpHandle, { login, link, code, paste }: Pick<Account, 'login' | 'link' | 'code' | 'paste'>) {
  const env = { TERM: 'xterm-256color', BROWSER: 'true' }, folder = mkdtempSync(join(tmpdir(), 'otg-entrar-')), end = join(folder, 'fim')
  const ended = () => { try { return readFileSync(end, 'utf8').trim() } catch { return undefined } }
  const tmux = (args: string[], input?: string) => run('tmux', ['-S', join(folder, 'tmux'), '-f', '/dev/null', ...args], { env, input })
  try {
    // Wide, so that an address of a thousand letters stays in a single line.
    const started = await tmux(['start-server', ';', 'set-option', '-g', 'remain-on-exit', 'on', ';', 'set-option', '-g', 'history-limit', '2000', ';', 'new-session', '-d', '-s', NAME, '-x', '2000', '-y', '100', 'sh', '-c', WRAP, end, login.file, ...login.args])
    if (started.code !== 0) throw new OpError('Não consegui abrir o terminal para entrar na conta. Confira se o tmux está instalado.')
    let shown = '', pressed = false, pasted: string | undefined, asked = false, answered = false
    for (const until = Date.now() + timing.loginMs; Date.now() < until; await wait(timing.loginStepMs)) {
      if (task.signal.aborted) return
      const [screen, state] = await Promise.all([tmux(['capture-pane', '-p', '-J', '-S', '-', '-t', NAME]), tmux(['display-message', '-p', '-t', NAME, '#{pane_dead}'])]), status = ended()
      if (status === '0') return
      if (status !== undefined || state.code !== 0 || state.out.trim() === '1') {
        throw new OpError(pasted ? 'O programa não aceitou o código. Tente de novo.' : 'O programa não terminou de entrar na conta. Tente de novo.')
      }
      if (/Authenticate Git with your GitHub credentials/i.test(screen.out) && !answered) { answered = true; await tmux(['send-keys', '-t', NAME, 'Enter']); await wait(timing.loginStepMs); continue }
      const url = link.exec(screen.out)?.[0].replace(/[).,]+$/, ''), given = code?.exec(screen.out)?.[0]
      if (code && given && /Press Enter to open/i.test(screen.out) && !pressed) { pressed = true; await tmux(['send-keys', '-t', NAME, 'Enter']) }
      if (!url || (code && !given)) continue
      if (code) {
        // Nothing to answer here: the program notices by itself that the person signed in.
        if (shown !== given) { shown = given!; void task.ask({ kind: 'link', url, code: given }).catch(() => {}) }
      } else if (paste && !asked) {
        asked = true
        void task.ask({ kind: 'input', label: text('Abra {{url}} em qualquer aparelho, entre na conta e cole aqui o código que aparecer.', { url }) }).then(async answer => {
          if (!answer) return
          pasted = answer
          const set = await tmux(['load-buffer', '-b', 'codigo', '-'], answer)
          if (set.code === 0) await tmux(['paste-buffer', '-d', '-b', 'codigo', '-t', NAME, ';', 'send-keys', '-t', NAME, 'Enter'])
        }).catch(() => {})
      }
    }
    throw new OpError('O prazo para entrar na conta passou. Comece de novo.')
  } finally { await tmux(['kill-server']); rmSync(folder, { recursive: true, force: true }) }
}
