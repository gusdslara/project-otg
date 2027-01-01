import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { returnOf } from '../../shared/signin.ts'
import { OpError, run } from '../system/exec.ts'
import { text, type OpHandle } from '../system/operation.ts'
import { timing } from '../system/places.ts'
import type { ACCOUNTS } from './accounts.ts'

type Account = (typeof ACCOUNTS)[keyof typeof ACCOUNTS]
const NAME = 'entrar'
/** The program says how it ended in a file: tmux sometimes loses the status of a program that ends together with its terminal. */
const WRAP = '"$@"; echo $? >"$0.novo"; mv "$0.novo" "$0"'

/**
 * Gives the program the answer that the browser of another device received. Only what comes after the "?" is used, and only at the address
 * the program itself asked for: what is pasted never chooses where this machine goes.
 */
async function deliver(link: string, pasted: string) {
  const back = returnOf(link)!, sent = URL.canParse(pasted) ? new URL(pasted) : undefined
  if (sent?.port !== back.port || sent.pathname !== back.pathname || !sent.searchParams.get('state')) throw new OpError('Este não é o endereço da página que não abriu. Comece de novo e cole o endereço inteiro, que começa com http://.')
  if (sent.searchParams.get('state') !== new URL(link).searchParams.get('state')) throw new OpError('Este endereço é de outra tentativa. Comece de novo.')
  if (sent.searchParams.get('error')) throw new OpError('O site não liberou a entrada. Comece de novo e aceite o pedido.')
  let next: URL | undefined = new URL(back)
  next.search = sent.search
  // The page of success is the last one, and the program only ends after somebody opens it.
  for (let hops = 0; next && hops < 4; hops++) {
    // It may end before answering. Whether it worked is told by how it ended.
    const answer: Response | undefined = await fetch(next, { redirect: 'manual', signal: AbortSignal.timeout(60_000) }).catch(() => undefined)
    const to: string | null | undefined = answer?.headers.get('location')
    await answer?.body?.cancel().catch(() => {})
    const following: URL | undefined = to && URL.canParse(to, next.href) ? new URL(to, next.href) : undefined
    next = following?.port === back.port && ['127.0.0.1', 'localhost'].includes(following.hostname) ? new URL(following.pathname + following.search, back) : undefined
  }
}

/**
 * Runs the sign-in of a program in a terminal of its own, which nobody sees. What is written there stays there: the task only tells the
 * address to open and the code to type, and takes back what the person pastes, without passing it as an argument.
 */
export async function signIn(task: OpHandle, { login, link, code, paste, back }: Pick<Account, 'login' | 'link' | 'code' | 'paste' | 'back'>) {
  const env = { TERM: 'xterm-256color', BROWSER: 'true', ...login.env }, folder = mkdtempSync(join(tmpdir(), 'otg-entrar-')), end = join(folder, 'fim')
  const ended = () => { try { return readFileSync(end, 'utf8').trim() } catch { return undefined } }
  const tmux = (args: string[], input?: string) => run('tmux', ['-S', join(folder, 'tmux'), '-f', '/dev/null', ...args], { env, input })
  try {
    // Wide, so that an address of a thousand letters stays in a single line.
    const started = await tmux(['start-server', ';', 'set-option', '-g', 'remain-on-exit', 'on', ';', 'set-option', '-g', 'history-limit', '2000', ';', 'new-session', '-d', '-s', NAME, '-x', '2000', '-y', '100', 'sh', '-c', WRAP, end, login.file, ...login.args])
    if (started.code !== 0) throw new OpError('Não consegui abrir o terminal para entrar na conta. Confira se o tmux está instalado.')
    let shown = '', pressed = false, pasted: string | undefined, asked = false, answered = false, refused: unknown
    for (const until = Date.now() + timing.loginMs; Date.now() < until; await wait(timing.loginStepMs)) {
      if (task.signal.aborted) return
      if (refused) throw refused
      const [screen, state] = await Promise.all([tmux(['capture-pane', '-p', '-J', '-S', '-', '-t', NAME]), tmux(['display-message', '-p', '-t', NAME, '#{pane_dead}'])]), status = ended()
      if (status === '0') return
      if (status !== undefined || state.code !== 0 || state.out.trim() === '1') {
        throw new OpError(pasted && paste ? 'O programa não aceitou o código. Tente de novo.' : 'O programa não terminou de entrar na conta. Tente de novo.')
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
      } else if (back && !asked && returnOf(url)) {
        asked = true
        // With the browser in this same machine, the program gets the answer by itself and the question goes away.
        void task.ask({ kind: 'input', label: text('Abra {{url}}, entre na conta e cole aqui o endereço da página que não abriu no fim.', { url }) }).then(answer => answer ? deliver(url, answer) : undefined).catch(error => { refused = error })
      }
    }
    throw new OpError('O prazo para entrar na conta passou. Comece de novo.')
  } finally { await tmux(['kill-server']); rmSync(folder, { recursive: true, force: true }) }
}
