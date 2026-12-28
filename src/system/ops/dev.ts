import type { Principal, Text } from '../../../shared/contract.ts'
import { devOf } from '../../dev/index.ts'
import { globalFor, nginxFor, siteFor, type Web } from '../../dev/site.ts'
import type { HostContext } from '../../modules.ts'
import { effectsOf } from '../effects.ts'
import { OpError, written } from '../exec.ts'
import { helperOf } from '../helper.ts'
import { fields, invalid, text, type Operation } from '../operation.ts'
import { peek } from '../places.ts'
import { byHelper } from '../root.ts'

/** A name with at least one dot, as a domain is written. The same rule is in scripts/otg-admin. */
export const ZONE = /^(?=.{4,190}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/
const OLD = /verbo desconhecido/
/** The question about certificates is one for the whole Caddy: a site that already gets them on demand would stop getting them. The helper looks again, also in the files that this one imports. */
const SHARED = 'Outro site deste Caddy já usa certificado sob demanda (on_demand), e a pergunta do OTG valeria para ele também: os nomes dele deixariam de ganhar certificado. Dê a ele um certificado comum, ou use um ask que aprove os dois.'
const ALREADY = 'Se algum site desse Caddy já usa certificado sob demanda (on_demand), não cole o ask do OTG: ele valeria para esse site também, e os nomes dele deixariam de ganhar certificado.'
function sharesDemand(gate: number): boolean {
  const own = peek('/etc/caddy/Caddyfile')?.replace(/^# Endereços de dev do Project OTG: início\.[^]*?^# Endereços de dev do Project OTG: fim\.$/gm, '')
  return own !== undefined && /^\s*on_demand\s*$/m.test(own) && !own.includes('ask http://127.0.0.1:' + gate + '/ask')
}

const HOW: Partial<Record<Web, string>> = {
  'caddy-container': 'O Caddy desta máquina roda em um contêiner. Cole o trecho na configuração dele. Para ele alcançar o OTG, o contêiner precisa usar a rede da máquina (network_mode: host).',
  nginx: 'Esta máquina usa o Nginx. Cole o trecho na configuração dele, com um certificado que valha para todos os nomes da zona. Este trecho ainda não foi testado com um Nginx de verdade.',
  traefik: 'O Traefik não escolhe a porta pela resposta do OTG. Mande os nomes desta zona para um Caddy na mesma máquina, com o trecho abaixo.',
  other: 'Outro programa usa as portas 80 e 443 desta máquina. Mande os nomes desta zona para um Caddy na mesma máquina, com o trecho abaixo.',
  none: 'Falta um servidor web nesta máquina. Instale o Caddy em Ferramentas e peça de novo, ou cole o trecho no que for usar.',
}
const snippet = (web: Web, zone: string, gate: number) => web === 'nginx' ? [nginxFor(zone, gate)] : ['# No começo do Caddyfile. Se já existir um bloco global, ponha só o on_demand_tls dentro dele.\n' + globalFor(gate), '# No fim do Caddyfile.\n' + siteFor(zone, gate)]

/** What happens on this machine: the helper writes, or the person pastes and the OTG only checks. */
async function situation(context: HostContext): Promise<{ web: Web; helper: boolean; lacking?: Text }> {
  const web = await devOf(context.services)?.site.web() ?? 'none', lacking = web === 'caddy' ? await helperOf(context).missing() : undefined
  return { web, helper: web === 'caddy' && !lacking, ...(lacking ? { lacking } : {}) }
}

/** One block of the web server for every dev address of the machine, written once. */
export const devSite: Operation<'dev.site'> = {
  alone: true,
  validate(params) {
    const { zone, on } = fields(params, ['zone', 'on'])
    if (typeof zone !== 'string' || !ZONE.test(zone)) throw invalid('domínio dos endereços de dev')
    if (typeof on !== 'boolean') throw invalid('ligar ou desligar')
    return { zone, on }
  },
  async plan({ zone, on }, context, who: Principal) {
    const dev = devOf(context.services), { web, helper, lacking } = await situation(context)
    // Only looks: the door opens when it runs. The number is the one it will have.
    const gate = dev?.site.port() ?? 18_470
    if (!on) return {
      title: text('Tirar os endereços de dev de *.{{zone}}', { zone }), steps: [text(helper ? 'Tirar o bloco do Caddy e recarregar' : 'Fechar a entrada dos endereços')],
      commands: helper ? [written(helperOf(context).command('dev-site', 'off'))] : [], effects: effectsOf(context, who, { notes: [text('Os servidores continuam ligados, sem endereço.'), ...(helper || web === 'none' ? [] : [text('Tire também o bloco que foi colado no servidor web.')])] }),
    }
    const other = dev?.servers.zone(), shares = web === 'caddy' && sharesDemand(gate)
    return {
      title: text('Preparar os endereços de dev em *.{{zone}}', { zone }),
      steps: [text('Abrir a entrada dos endereços, só dentro da máquina'), ...(helper ? [text('Escrever o bloco no Caddy, conferir e recarregar')] : []), text('Conferir se o servidor web chega ao OTG')],
      commands: helper ? [written(helperOf(context).command('dev-site', 'on', zone, String(gate)))] : snippet(web, zone, gate),
      effects: effectsOf(context, who, { notes: [
        ...(helper ? [text('A configuração é conferida antes. Se o Caddy não a aceitar, nada muda.')] : web === 'caddy' ? [lacking!, text('Cole o trecho no Caddyfile, recarregue o Caddy e confirme para o OTG conferir.')] : [text(HOW[web]!), text('Depois de colar, confirme para o OTG conferir.')]),
        ...(helper || web === 'nginx' ? [] : [text(shares ? SHARED : ALREADY)]),
        text('O certificado de cada nome sai na primeira visita. O domínio *.{{zone}} precisa apontar para esta máquina.', { zone }), ...(other && other.name !== zone ? [text('Os endereços de *.{{zone}} deixam de valer.', { zone: other.name })] : []),
      ] }),
      ...(!dev ? { blocked: text('Os servidores de dev não estão disponíveis nesta máquina.') } : helper && shares ? { blocked: text(SHARED) } : {}),
    }
  },
  async run({ zone, on }, _secrets, task, context) {
    const dev = devOf(context.services)!, { helper } = await situation(context)
    const admin = async (...verb: string[]) => { try { await byHelper(task, context, ['dev-site', ...verb]) } catch (error) { if (error instanceof OpError && OLD.test(error.message)) throw new OpError('O ajudante com root desta máquina é de uma versão anterior do OTG. Rode o instalador de novo nela.'); throw error } }
    if (!on) {
      task.step(0, 'running')
      if (helper) await admin('off')
      await dev.site.off()
      return task.step(0, 'done')
    }
    task.step(0, 'running')
    const gate = await dev.site.open()
    task.step(0, 'done')
    let step = 1
    if (helper) { task.step(step, 'running'); await admin('on', zone, String(gate)); task.step(step++, 'done') }
    task.step(step, 'running')
    dev.site.keep(zone, gate, false)
    if (!await dev.site.check(zone)) throw new OpError(helper ? 'O Caddy recarregou, mas o pedido não chegou ao OTG. Confira se ele atende nas portas 80 e 443.' : 'O pedido não chegou ao OTG. Confira o trecho colado, recarregue o servidor web e tente de novo.')
    dev.site.keep(zone, gate, true)
    task.step(step, 'done')
  },
}
