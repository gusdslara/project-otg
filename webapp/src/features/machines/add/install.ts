import type { Helper, NewMachine } from '@/lib/contract'
import { msg } from '@/lib/i18n'

/** O que se pode adicionar. Cada tipo muda o comando e o que a tela pergunta. */
export type Kind = 'vps' | 'pc' | 'phone' | 'other'
export const kinds: Record<Kind, { label: string; hint: string; example: string; role: NewMachine['role'] }> = {
  vps: { label: msg('VPS ou servidor'), hint: msg('Fica ligado sempre, com Linux.'), example: 'vps-dev', role: 'dev' },
  pc: { label: msg('PC ou notebook'), hint: msg('Linux ou macOS. No Windows, use o WSL.'), example: 'notebook', role: 'dev' },
  phone: { label: msg('Celular com Termux'), hint: msg('Android com o Termux instalado pelo F-Droid.'), example: 'celular', role: 'phone' },
  other: { label: msg('Outra máquina'), hint: msg('Qualquer Linux com terminal e internet.'), example: 'servidor-de-casa', role: 'other' },
}
/** O id que vai no endereço: o nome sem acento, em minúsculas, com hífen. */
export const slug = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)

/** O instalador deste painel. O código fica de fora: ele é pedido na tela, para não parar no histórico do terminal. */
export const installCommand = (origin: string, machine?: string) => `curl -fsSL ${origin}/instalar.sh | sh${machine ? ` -s -- --relay ${origin} --host ${machine}` : ''}`
/** O Termux novo vem sem o curl. */
export const withOptions = (command: string, { phone, login, agents = [] }: { phone?: boolean; login?: string; agents?: string[] }) =>
  (phone ? 'pkg install -y curl && ' : '') + command + (login ? ' --login ' + login : '') + (agents.length ? ' --agents ' + agents.join(',') : '')
/** O mesmo formato que o servidor aceita. */
export const LOGIN = '[a-z][a-z0-9_\\-]{0,27}'
export const helperOf = (read: boolean, full: boolean): Helper => !read ? 'none' : full ? 'full' : 'read'
