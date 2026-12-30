import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative } from 'node:path'
import type { Data } from './common.ts'
import type { createHost } from './host.ts'
import { ASKED, dirtyOf, git, names, ownCommits, REFUSED, repositoriesOf, unsent, workOf, WRITES, type Work } from './finish.ts'
import type { Store } from './store.ts'

/**
 * When the owner wants it, a request is only over when its work reached the main branch and the air: committed, sent, merged, deployed, and
 * released if it is an app. The end of each turn is looked at, and an AI that stopped before that goes back to finish, once for each request.
 */

/** The person said not to. "Você não fez o commit" is a complaint, not a refusal. */
const DELIVERY = '(commit\\w*|push\\w*|merge\\w*|deploy\\w*|publi\\w*)'
const FORBIDS = new RegExp([
  '\\bsem\\s+(fazer\\s+|dar\\s+|nenhum\\s+)?(o\\s+)?' + DELIVERY,
  '\\b(n[ãa]o|nunca)\\s+(é para\\s+|precisa\\s+|quero\\s+(que\\s+)?(voc[êe]\\s+)?)?(faça|faca|fazer|dê|dar|suba|subir)[^.;,\\n]{0,20}\\b' + DELIVERY,
  '\\b(n[ãa]o|nunca)\\s+(é para\\s+|precisa\\s+)?(commite|commitar|commit|publique|publicar|push|merge|mergear|mergeie|deploy)\\b',
].join('|'), 'i')
export const forbids = (text: string) => FORBIDS.test(text)

const NATIVE = /(^|\/)(android|ios|wear|src-tauri)\/|\.(kt|swift)$/, ASIDE = /(^|\/)(docs?|tests?|e2e|__tests__|androidTest)\/|(^|\/)test[A-Z]?\w*\/|\.(md|txt)$|\.(test|spec)\.\w+$|(^|\/)\.[^/]+$/i

/** The branch everything ends in, as the remote says. */
async function mainOf(top: string): Promise<string | undefined> {
  const said = (await git(top, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim()
  for (const name of [said, 'origin/main', 'origin/master']) if (name && (await git(top, ['rev-parse', '--verify', '-q', name]).catch(() => '')).trim()) return name
}

/** How many commits of this work are not in the main branch. A pull request merged as a single commit leaves its own ones out, with nothing in them that main does not have. */
async function outsideMain(top: string, work: Work): Promise<{ main: string; count: number } | undefined> {
  const main = await mainOf(top)
  if (!main) return undefined
  const left = async () => (await ownCommits(top, work, ['--no-merges', 'HEAD', '--not', main])).length
  let count = await left()
  // A merge made on the site is not known here yet.
  if (count) { await git(top, ['fetch', '--quiet', 'origin']).catch(() => ''); count = await left() }
  if (!count) return undefined
  const [merged, tree] = await Promise.all([git(top, ['merge-tree', '--write-tree', main, 'HEAD']).catch(() => ''), git(top, ['rev-parse', main + '^{tree}'])])
  return merged.trim() === tree.trim() ? undefined : { main: main.replace(/^origin\//, ''), count }
}

/** The files of the commits this conversation made. */
async function filesSent(top: string, work: Work): Promise<string[]> {
  const own = await ownCommits(top, work, ['--no-merges', 'HEAD'])
  return own.length ? (await git(top, ['show', '--format=', '--name-only', ...own.slice(0, 200)])).split('\n').filter(Boolean) : []
}

/** What stands between this work and the end of the delivery, in words for the person and for the AI. */
export async function missingOf(work: Work, cwd: string): Promise<string[]> {
  if (!work.worked || work.requests.some(forbids)) return []
  const missing: string[] = [], changed: string[] = [], tops: string[] = []
  const commands = work.typed.filter(command => WRITES.test(command))
  for (const top of (await repositoriesOf(work, cwd)).slice(0, 12)) {
    try {
      const { mine, others } = await dirtyOf(top, work), project = basename(top)
      // A file changed by a command is told by its name in it. Any other may be of another conversation in the same folder.
      const dirty = [...mine, ...others.filter(file => commands.some(command => command.includes(basename(file))))]
      const edited = [...work.edited ?? []].filter(file => file.startsWith(top + '/'))
      const sent = work.committed ? await filesSent(top, work).catch(() => []) : []
      const here = [...new Set([...edited.map(file => relative(top, file)), ...dirty.map(file => relative(top, file)), ...sent])]
      if (!here.length) continue
      tops.push(top)
      changed.push(...here.map(file => (existsSync(join(top, 'src-tauri')) && !existsSync(join(top, 'vps-deploy.json')) ? 'src-tauri/' : '') + file))
      if (dirty.length) missing.push('Sem commit em ' + project + ': ' + names(dirty) + '.')
      if (!sent.length && !edited.length) continue
      const commits = await unsent(top, work)
      if (commits) missing.push('Commits sem push em ' + project + ': ' + commits + '.')
      const out = await outsideMain(top, work)
      if (out) missing.push('Commits fora da ' + out.main + ' em ' + project + ': ' + out.count + '.')
    } catch { /* A repository that cannot be read asks nothing of the AI. */ }
  }
  const real = changed.filter(file => !ASIDE.test(file)), native = real.some(file => NATIVE.test(file))
  const asked = work.requests.some(text => ASKED.test(text) && !REFUSED.test(text)), usual = tops.some(top => existsSync(join(top, 'vps-deploy.json')))
  if (real.length && (asked || usual) && !work.shipped && !(work.released && !usual)) missing.push('Nenhum deploy foi visto depois da última mudança.')
  if (native && !work.released) missing.push('O aplicativo mudou, e nenhuma versão nova dele foi publicada.')
  return missing
}

export const FINISH = (missing: string[]) => `Aviso do OTG, não da pessoa: o turno terminou, e ainda há isto em aberto no último pedido:

${missing.map(item => '- ' + item).join('\n')}

A pessoa deixou combinado que todo trabalho terminado vai até o fim: testes verdes, commit, push, merge na branch principal, deploy e, se é um aplicativo, a versão nova publicada. Isso está autorizado: faça agora o que falta, do jeito que o projeto manda.
- Confira antes: a máquina pode não ter visto o que você já fez. Não repita o que já teve efeito; diga onde ficou.
- Se falta o resultado de algo que ainda roda (CI, build, deploy, atualização), espere terminar e conte como acabou. Se falhou, corrija.
- O que a pessoa pediu para não fazer continua valendo.
- Leve só o que é deste trabalho. Mudança de outra conversa na mesma pasta fica como está.
- Se o trabalho ainda não terminou, termine. Se os testes falham, corrija antes de publicar.
- Continua pedindo a palavra da pessoa: apagar dados, push --force, mexer em segredos e gasto novo. Se você espera uma decisão dela, ou se algo impede a entrega, não contorne: diga em uma frase o que é.`

type Automation = ReturnType<typeof createHost>['automation']
type Options = { automation: Pick<Automation, 'onFinish' | 'finishDelivery'>; store: Store; folder: (project: string) => string | undefined; onError?: (error: unknown) => void }

export function startDelivery({ automation, store, folder, onError = () => {} }: Options) {
  let closed = false
  const looking = new Set<string>()
  async function look(row: Data) {
    const id = String(row.id), cwd = String(row.cwd ?? folder(row.project) ?? homedir())
    // The cards have an engine that delivers them, and a conversation opened by another hands its work over to that one.
    if (store.setting('delivery') !== 'on' || row.card || row.parent || row.mode === 'plan' || row.situation !== 'done' || looking.has(id)) return
    const last = store.lastRequestOf(id)
    if (!last) return
    const from = Number(last.over ?? last.since ?? last.sequence), known = store.setting('delivery:' + id)
    if (known === 'told:' + last.sequence) return
    looking.add(id)
    try {
      const missing = await missingOf(workOf(before => store.page(id, before, 400).filter(message => Number(message.sequence) >= from), cwd), cwd)
      if (closed || !missing.length) return
      // It had its chance: from here on it is the person who decides, and the conversation says what is left.
      if (known === String(last.sequence)) {
        if (automation.finishDelivery(id, last.sequence, null, ['A entrega ainda não terminou.', ...missing].join(' '))) store.configure('delivery:' + id, 'told:' + last.sequence)
      } else if (automation.finishDelivery(id, last.sequence, FINISH(missing), ['O trabalho parou antes do fim da entrega, e a IA voltou para terminar.', ...missing].join(' '))) store.configure('delivery:' + id, String(last.sequence))
    } finally { looking.delete(id) }
  }
  const off = automation.onFinish(row => void look(row).catch(onError))
  return { stop() { closed = true; off() } }
}
