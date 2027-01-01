import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { activate } from '../access/accounts.ts'
import { createDirectory } from '../access/directory.ts'
import { agentEnv } from '../agents.ts'
import { HttpError, type Data } from '../common.ts'
import { address, isLocal, openBrowser, readHere, runSetupLocal } from '../local/index.ts'
import { readDatabase, urlOf } from '../local/postgres.ts'
import { firstAccount, screen } from '../setup-relay.ts'
import { installAgents, runSetup } from '../setup.ts'
import { run, which } from '../system/exec.ts'
import { ACCOUNTS } from '../tools/accounts.ts'

/** The same steps of the console (webapp/src/features/guide/start.ts), for who is in the terminal. */
type Tool = 'claude' | 'codex' | 'antigravity' | 'github' | 'gitlab'
const AIS = ['claude', 'codex', 'antigravity'] as const, FORGES = ['github', 'gitlab'] as const
const NAMES: Record<Tool, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', github: 'GitHub', gitlab: 'GitLab' }

export interface Machine {
  /** Where the panel is, whether it answers, whether everything is in this machine, and whether its first account is still missing. */
  panel(): Promise<{ url: string; up: boolean; here: boolean; pending: boolean }>
  account(): Promise<void>
  /** undefined: not installed. false: installed, without an account. */
  tool(id: Tool): Promise<string | false | undefined>
  install(id: (typeof AIS)[number]): boolean
  signIn(id: Tool): boolean
  projects(): string[]
  addProject(folder: string): Promise<void>
  /** The guide got to the end: from now on, otg alone opens the panel. */
  finish(): void; finished(): boolean
  open(url: string): boolean
}
export interface Talk { ask(text: string): Promise<string>; say(text: string): void }

const BACK = 'voltar'
/** Returns whether to go on or back. Every answer may be left for later with Enter. */
type Step = (talk: Talk, machine: Machine) => Promise<'next' | typeof BACK>
const isBack = (said: string) => /^v(oltar)?$/i.test(said)

const where: Step = async ({ ask, say }, machine) => {
  const { url, up, here, pending } = await machine.panel()
  say(here ? 'Tudo roda nesta máquina: o painel, o banco e as IAs. Só ela abre o painel.' : 'As IAs trabalham nesta máquina, e o painel fica em outro servidor.')
  say(up ? `  Conferido: o painel responde em ${url}` : `  O painel não respondeu em ${url}. Para saber o motivo: otg doctor`)
  say('  Outro computador ou um servidor entra depois, pelo painel, em Máquinas. Para isso ele precisa de um domínio: docs/instalacao.md explica.')
  if (pending && up) {
    const said = await ask('Falta criar a sua conta. Criar aqui agora? [S/n, ou "n" para criar no navegador]')
    if (!/^n/i.test(said)) await machine.account()
    return 'next'
  }
  return isBack(await ask('Enter para continuar')) ? BACK : 'next'
}
/** One list for the AIs and one for the code: the state of each, and what the number does with it. */
const accounts = (ids: readonly Tool[], why: string, missing: string): Step => async ({ ask, say }, machine) => {
  say(why)
  for (;;) {
    const states = await Promise.all(ids.map(id => machine.tool(id)))
    ids.forEach((id, at) => say(`  ${at + 1}. ${NAMES[id].padEnd(12)} ${states[at] === undefined ? 'não instalado' : states[at] === false ? 'sem conta conectada' : 'conectado' + (states[at] === '' ? '' : ': ' + states[at])}`))
    const good = states.some(state => typeof state === 'string')
    if (!good) say('  ' + missing)
    const said = await ask(`Número para instalar ou conectar, Enter para ${good ? 'continuar' : 'deixar para depois'}, v para voltar:`)
    if (!said) return 'next'
    if (isBack(said)) return BACK
    const at = Number(said) - 1, id = ids[at]
    if (!id) { say('Não entendi. Escolha um dos números da lista.'); continue }
    if (states[at] === undefined) {
      if (id === 'github' || id === 'gitlab') { say(`O ${NAMES[id]} se instala pelo painel, em Máquinas, Ferramentas: lá ele escolhe o jeito certo para este sistema.`); continue }
      say(`Instalando o ${NAMES[id]} com o instalador oficial dele…`)
      if (!machine.install(id)) { say('Não instalou. O motivo está acima.'); continue }
    }
    if (typeof states[at] === 'string') { say('Esta já está conectada.'); continue }
    say(`Entre na sua conta do ${NAMES[id]}. Ela fica guardada só nesta máquina.`)
    if (!machine.signIn(id)) say('A entrada não terminou. Dá para tentar de novo, ou fazer pelo painel.')
  }
}
const project: Step = async ({ ask, say }, machine) => {
  say('Um projeto é uma pasta em que a IA trabalha. Repositórios do GitHub e do GitLab se clonam pelo painel, em Projetos.')
  for (;;) {
    const have = machine.projects()
    say(have.length ? '  Já no painel: ' + have.slice(0, 6).join(', ') + (have.length > 6 ? ` e mais ${have.length - 6}` : '') : '  Nenhum projeto ainda.')
    const said = await ask(`Caminho de uma pasta para pôr no painel, Enter para ${have.length ? 'continuar' : 'deixar para depois'}, v para voltar:`)
    if (!said) return 'next'
    if (isBack(said)) return BACK
    const folder = resolve(said.replace(/^~(?=\/|$)/, homedir()))
    if (!existsSync(folder) || !statSync(folder).isDirectory()) { say('Esta pasta não existe: ' + folder); continue }
    say('O OTG recomeça por alguns segundos para ler a pasta.')
    await machine.addProject(folder)
  }
}
const STEPS: [string, Step][] = [
  ['Onde ele roda', where],
  ['Conectar as IAs (o essencial)', accounts(AIS, 'Sem uma IA conectada nada acontece. Uma já basta, e você usa a sua própria conta.', 'Falta conectar pelo menos uma.')],
  ['GitHub e GitLab', accounts(FORGES, 'Com a conta conectada, a IA baixa repositórios privados e envia o que fez. Dá para usar sem.', 'Nenhuma conectada.')],
  ['O primeiro projeto', project],
]

export async function guide(talk: Talk, machine: Machine) {
  talk.say('\nPrimeiros passos do Project OTG. Dá para pular qualquer um: eles continuam no painel e em "otg guia".')
  for (let at = 0; at < STEPS.length;) {
    talk.say(`\n${at + 1} de ${STEPS.length} · ${STEPS[at]![0]}`)
    at = await STEPS[at]![1](talk, machine) === BACK ? Math.max(0, at - 1) : at + 1
  }
  machine.finish()
  const { url } = await machine.panel()
  talk.say(`\nPronto. O painel está em:\n\n  ${url}\n\nPara abrir de novo: otg`)
  machine.open(url)
}

/** This machine, as it is. */
function real(config: Data): Machine {
  const mark = join(dirname(String(config.database)), 'guia-visto')
  const inherit = (file: string, args: string[], env = {}) => spawnSync(which(file) ?? file, args, { stdio: 'inherit', env: { ...agentEnv(), ...env } }).status === 0
  const now = () => readHere() ?? config
  return {
    async panel() {
      const here = isLocal(config), base = String(config.relay?.url)
      const up = await fetch(base + '/health', { signal: AbortSignal.timeout(5000) }).then(answer => answer.ok, () => false)
      const found = here && up ? await address(config).catch(() => undefined) : undefined
      return { url: found?.url ?? base, up, here, pending: found?.pending ?? false }
    },
    async account() {
      const directory = createDirectory({ databaseUrl: urlOf(readDatabase(config.painel)) })
      try {
        await directory.open(); await directory.refresh()
        await firstAccount(async account => { try { await activate(directory, account) } catch (error) { if (error instanceof HttpError && error.status !== 409) return error.message; throw error } })
        console.log('Conta criada. É com ela que você entra no painel.')
      } finally { await directory.close() }
    },
    async tool(id) {
      const { status, read } = ACCOUNTS[id]
      if (!which(status.file)) return
      const { code, out, err } = await run(status.file, status.args, { timeout: 12_000 })
      // The GitLab account is read from its server by the service; here, how the program itself ends is enough.
      if (id === 'gitlab') return code === 0 ? '' : false
      const found = read(code, out + '\n' + err), { state, account = '' } = typeof found === 'string' ? { state: found } : found
      return state === 'ok' && account
    },
    install: id => !installAgents([id]).length,
    // In a terminal of its own the program talks with the person by itself: it opens the browser and takes the code.
    signIn: id => { const { login } = ACCOUNTS[id]; return id === 'gitlab' ? inherit('glab', ['auth', 'login']) : inherit(login.file, login.args.filter(arg => arg !== '--no-browser'), login.env) },
    projects: () => (Array.isArray(now().projects) ? now().projects as Data[] : []).map(item => String(item.name ?? item.cwd)),
    addProject: folder => isLocal(config) ? runSetupLocal(['--dir', folder, '--no-open']) : runSetup(['--dir', folder]),
    finish() { mkdirSync(dirname(mark), { recursive: true }); writeFileSync(mark, '') }, finished: () => existsSync(mark),
    open: url => openBrowser(url),
  }
}

const HELP = `Uso: otg guia

Os primeiros passos, no terminal: onde o OTG roda, as IAs, o GitHub e o GitLab, e o primeiro projeto. São os mesmos do painel.
Depois de ver uma vez, "otg" sozinho abre o painel. "otg guia" mostra os passos de novo.`

/** otg, and otg guia. Without a person in front it only tells how things are. */
export async function runGuide(args: string[]) {
  if (args.includes('--help')) return console.log(HELP)
  const config = readHere()
  if (!config) throw new Error('O OTG ainda não foi configurado nesta máquina. Rode: otg setup local, ou o instalador.')
  const machine = real(config)
  if (args.includes('--uma-vez') && machine.finished()) { const { url } = await machine.panel(); console.log(url); machine.open(url); return }
  if (!process.stdin.isTTY) {
    const { url, up } = await machine.panel(), tools = await Promise.all([...AIS, ...FORGES].map(async id => NAMES[id] + ': ' + (await machine.tool(id).then(state => state === undefined ? 'não instalado' : state === false ? 'sem conta' : 'conectado'))))
    return console.log(['Painel: ' + url.replace(/ativar\/.*/, 'ativar/…') + (up ? '' : ' (não responde)'), ...tools, 'Projetos: ' + machine.projects().length].join('\n'))
  }
  // Each question opens and closes the input: between them, the program of an AI may be the one reading it.
  await guide({ say: text => console.log(text), async ask(text) { const { ask, close } = screen(); try { return await ask(text) } finally { close() } } }, machine)
}
