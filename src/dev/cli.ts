import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { DevServer } from '../../shared/dev.ts'
import { doorOf, knock, type Asked, type Told } from './door.ts'

const USE = `Uso: otg dev up|status|logs|down [--nome web] [--linhas 100] [pasta]

  up       Liga o servidor de desenvolvimento do projeto desta pasta e espera ele abrir.
  status   Mostra os servidores do projeto e o endereço de cada um.
  logs     Mostra o fim do que o servidor escreveu.
  down     Para o servidor.

O comando, a política e quem pode abrir mudam só pelo painel.`

const words = (text: string, params: Record<string, unknown> = {}) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name] ?? ''))
const line = ({ name, state, url, port, error }: DevServer) => name + ': ' + ({ running: 'ligado em ', starting: 'abrindo em ', failed: 'não abriu', stopped: 'desligado' })[state] + (state === 'running' || state === 'starting' ? url ?? 'http://localhost:' + port : '') + (error && state !== 'running' ? '\n  ' + words(error.text, error.params) : '')

/** Where the OTG of this machine keeps its things: the same places of the setup. */
export function stateDir(): string | undefined {
  if (process.env.OTG_STATE_DIR) return process.env.OTG_STATE_DIR
  try { const { database } = JSON.parse(readFileSync(process.env.OTG_CONFIG ?? join(homedir(), '.config', 'project-otg', 'host.json'), 'utf8')); return typeof database === 'string' ? dirname(database) : undefined } catch { return undefined }
}

/** "otg dev": the dev servers of the folder one is in, for a person at the terminal and for the AIs. */
export async function runDev(args: string[]) {
  const fail = (text: string) => { console.error(text); process.exitCode = 1 }
  const options: { nome?: string; linhas?: string } = {}, rest: string[] = []
  for (let index = 0; index < args.length; index++) {
    const name = /^--(nome|linhas)$/.exec(args[index]!)?.[1] as keyof typeof options | undefined
    if (name) options[name] = args[++index]
    else if (args[index]!.startsWith('-') && args[index] !== '--help') return fail('Opção desconhecida: ' + args[index] + '\n\n' + USE)
    else rest.push(args[index]!)
  }
  const [action = 'status', folder = '.'] = rest
  if (args.includes('--help')) return console.log(USE)
  if (!['up', 'status', 'logs', 'down'].includes(action) || rest.length > 2) return fail(USE)
  const dir = stateDir(), path = dir && doorOf(dir)
  if (!path) return fail('Não achei o OTG desta máquina.')
  const asked: Asked = { action: action as Asked['action'], folder: resolve(folder), ...(options.nome ? { name: options.nome } : {}), ...(options.linhas ? { lines: Number(options.linhas) } : {}) }
  let said = await knock(path, asked)
  if (!said) return fail('O serviço do OTG não está ligado nesta máquina.')
  if (said.error) return fail(said.error)
  if (action === 'logs') return console.log((said.lines ?? []).join('\n'))
  // It answers at once; who typed it wants to know whether it opened.
  while (action === 'up' && said?.items?.[0]?.state === 'starting') {
    await wait(500)
    const id: string = said.items[0]!.id, now: Told | undefined = await knock(path, { ...asked, action: 'status' })
    if (!now?.items) return fail('O serviço do OTG parou de responder.')
    said = { items: now.items.filter(item => item.id === id) }
  }
  if (!said?.items?.length) return console.log('Nenhum servidor de desenvolvimento neste projeto. Use otg dev up.')
  console.log(said.items.map(line).join('\n'))
  if (action === 'up' && said.items[0]!.state !== 'running') process.exitCode = 1
}
