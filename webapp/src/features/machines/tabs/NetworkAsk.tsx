import { TriangleAlert } from 'lucide-react'
import { Facts } from '@/components/ui/basics'
import { confirmLight } from '@/features/ops/confirm'
import { tr } from '@/lib/i18n'
import { isDocker, sensitive } from '../../../../../shared/databases'

export interface Opening { pc: string; mode: 'ssh' | 'dev-proxy'; port: number; /** O que escuta nela agora, quando se sabe. */ program?: string; image?: string; kind?: string }
/** Um túnel põe a porta na internet: antes dele, a pessoa lê qual porta, de qual programa, e quem passa a alcançá-la. */
export function askTunnel({ pc, mode, port, program, image, kind }: Opening) {
  const name = sensitive({ port: String(port), process: program, image }) ?? (kind === 'database' ? program || tr('Banco') : undefined)
  return confirmLight({
    pc, title: tr('Abrir a porta {{port}} para fora?', { port }), verb: tr('Abrir para fora'),
    message: mode === 'ssh' ? tr('A porta fica pública: quem tiver o endereço entra nela pela internet, sem passar pelo login do OTG.') : tr('O dev-proxy dá um endereço a esta porta: quem alcançar o endereço entra nela, sem passar pelo login do OTG.'),
    children: <>
      <Facts items={[[tr('Porta'), String(port)], [tr('Programa'), program || tr('nada escuta nesta porta agora')]]} />
      {name ? <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />{isDocker(name) ? tr('Esta porta manda no Docker: quem entrar nela controla a máquina inteira.') : tr('Aqui atende um banco de dados ({{name}}). Aberto para fora, qualquer pessoa pode tentar entrar, ler e apagar os dados.', { name })}</p> : null}
    </>,
  })
}

export interface DnsRow { name: string; type: string; values: string[] }
/** O que o DNS diz hoje para este nome. O provedor devolve o nome curto ou o completo. */
export const recordsOf = (rows: DnsRow[], name: string, fqdn: string) => rows.filter(row => row.values.length && [name, fqdn].includes(row.name.replace(/\.$/, '').toLowerCase()))
/** Publicar troca para onde um endereço aponta, para todo mundo. now: o que há hoje; sem ele, o provedor não deixa ler. */
export function askDns({ pc, fqdn, type, value, now }: { pc: string; fqdn: string; type: string; value: string; now?: DnsRow[] }) {
  const same = now?.filter(row => row.type === type) ?? []
  const today = !now ? tr('o webhook não deixa ler') : now.length ? now.flatMap(row => row.values.map(item => row.type + ' ' + item)).join(', ') : tr('nada, o nome está livre')
  return confirmLight({
    pc, title: same.length ? tr('Trocar o DNS de {{name}}?', { name: fqdn }) : tr('Publicar o DNS de {{name}}?', { name: fqdn }), verb: same.length ? tr('Trocar') : tr('Publicar'),
    message: same.length ? tr('O que hoje atende neste endereço deixa de ser alcançado por ele.') : tr('O endereço passa a apontar para o destino abaixo, para qualquer pessoa.'),
    children: <Facts items={[[tr('Endereço'), fqdn], [tr('Tipo'), type], [tr('Hoje'), today], [tr('Novo'), value]]} />,
  })
}
