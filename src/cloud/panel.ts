import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { Capability, Principal, Text } from '../../shared/contract.ts'
import { SYSTEM } from '../access/principal.ts'
import { bootId } from '../always/boot.ts'
import { HttpError, type Data, type Reply } from '../common.ts'
import type { RelayContext } from '../relay-modules.ts'
import { LOCKED_HERE } from '../routes.ts'
import type { CloudStore, Link } from './store.ts'
import { say, within } from './text.ts'

/** The tests put another machine here: in them the relay and the hosts are all in the same one. */
export const here = {
  bootId: (): string | undefined => bootId(),
  resolve: async (name: string): Promise<string[]> => (await lookup(name, { all: true })).map(({ address }) => address),
}
/** What a person said once: the machine the relay is in, or none of the ones of the panel. ips: where the address of the panel led to then. */
interface Answer { machine: string | null; by: string | null; at: number; ips: string[]; moved?: true
  /** The names the panel was opened by until then. They are never pushed out by others. unseen: the ones that led nowhere from here, and that who answered knows about. */
  names?: string[]; unseen?: string[] }
/** A plan of POST ops that passed by here. reboot: it restarts the whole machine. */
interface SeenPlan { reboot: boolean; until: number }
const PLAN_MS = 3_600_000, RESOLVE_MS = 2000, KEEP_MS = 60_000, APART_MS = 120_000, DAY_MS = 86_400_000, KINDS = ['relay', 'needed', 'production'] as const, NAME = /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i
const LOOPBACK = /^(?:127\.|0\.|::1$|::$|localhost$)/

export const EXPIRED = 'A prévia venceu ou já foi usada. Peça outra.'
export const HERE = 'O painel roda nesta máquina. Parada, ninguém a liga de volta por aqui.'
export const NEEDED = 'O painel depende desta máquina. Sem ela, ele sai do ar.'
export const ASK = 'Antes, diga em que máquina o painel roda. A pergunta está em Ajustes da máquina, na parte Provedor.'
export const ALWAYS = 'Reiniciar a máquina do painel só com “Sempre ligado” sem pendências: sem isso, ele pode não voltar.'
export const MOVED = 'O endereço do painel mudou de lugar. Confirme em que máquina ele roda antes de parar qualquer uma.'
export const CLAIM = '{{guest}} diz rodar na mesma máquina que {{host}}. Se for verdade, abra Provedor em {{guest}} e escolha a mesma máquina do provedor. Se não for, confira o que roda em {{guest}} e gere outro código para ela.'
export const LOST = 'Não deu para conferir para onde o endereço do painel aponta ({{name}}). Tente de novo em um minuto, ou responda outra vez em que máquina o painel roda, em Ajustes da máquina, na parte Provedor.'

/**
 * Which machines are one and the same, which of them the panel is in or depends on, and which are production. All of it is decided here and
 * written down: what a host says of itself can put a mark, and never takes one away.
 */
export function createPanel({ context, store }: { context: Pick<RelayContext, 'told' | 'machines' | 'tellAdmins' | 'ask' | 'accounts' | 'person'>; store?: CloudStore }) {
  const { told, machines } = context, own = here.bootId(), apart = new Map<string, number>(), warned = new Map<string, number>()
  const ready = () => store?.ready() === true
  const quietly = (work: Promise<unknown>) => { void work.catch(() => {}) }

  // ---------- the same machine ----------

  const pairs = () => (ready() ? store!.setting<string[]>('together') : undefined) ?? []
  const pairOf = (a: string, b: string) => [a, b].sort().join(' ')
  function related(a: string, b: string): boolean {
    if (kin(a, b)) return true
    const boot = told(a)?.bootId
    return Boolean(boot && boot === told(b)?.bootId) || pairs().includes(pairOf(a, b))
  }
  /** Every OTG of the same physical machine, this one first. */
  function same(machine: string): string[] {
    const found = [machine], left = machines.list().map(({ id }) => id).filter(id => id !== machine)
    for (const one of found) for (const other of left.filter(id => !found.includes(id))) if (related(one, other)) found.push(other)
    return found
  }
  /** After a restart one of the OTGs calls before the other, so what was seen together stays together until both say otherwise for a while. */
  function pairUp(machine: string) {
    const boot = told(machine)?.bootId
    if (!boot || !ready()) return
    let list = pairs()
    for (const { id } of machines.list()) {
      const pair = pairOf(machine, id), other = told(id)
      if (id === machine || !other?.bootId) continue
      if (other.bootId === boot) { apart.delete(pair); if (!list.includes(pair)) list = [...list, pair] }
      else if (list.includes(pair) && other.state === 'online') {
        const since = apart.get(pair) ?? Date.now()
        apart.set(pair, since)
        if (Date.now() - since > APART_MS) { apart.delete(pair); list = list.filter(item => item !== pair); if (agreed().includes(pair)) quietly(store!.set('agreed', agreed().filter(item => item !== pair))) }
      } else apart.delete(pair)
    }
    if (list.length !== pairs().length) quietly(store!.set('together', list))
  }

  /**
   * What a machine says of its own start is enough to be careful with it, and not to give it anything: anybody who runs an OTG could say the start of
   * another. So an OTG only counts as the machine of a link of another one after somebody who takes care of the machines said so.
   */
  const agreed = () => (ready() ? store!.setting<string[]>('agreed') : undefined) ?? []
  const kin = (a: string, b: string) => { const one = machines.get(a), two = machines.get(b); return Boolean(one?.parent === b || two?.parent === a || (one?.parent && one.parent === two?.parent)) }
  /** The OTGs known to be of the same machine because the panel says so, this one first. */
  function trusted(machine: string): string[] {
    const found = [machine], left = same(machine), sure = agreed()
    for (const one of found) for (const other of left.filter(id => !found.includes(id))) if (kin(one, other) || (sure.includes(pairOf(one, other)) && related(one, other))) found.push(other)
    return found
  }
  async function agree(machine: string, other: string) { const pair = pairOf(machine, other); if (!agreed().includes(pair)) await store!.set('agreed', [...agreed(), pair]) }
  /** The ones that say they are in this machine and that nobody confirmed. */
  const claims = (machine: string) => { const sure = trusted(machine); return same(machine).filter(id => !sure.includes(id)) }
  /** Said to who takes care of the machines when there is something to take: a link or a mark. Not again for a day, however many times it comes and goes. */
  function tellClaims(machine: string) {
    for (const other of claims(machine)) {
      const [one, two] = [machine, other].sort(), pair = pairOf(one!, two!), told = store!.setting<Record<string, number>>('claims') ?? {}, holds = (id: string) => Boolean(store!.link(id)) || KINDS.some(kind => store!.mark('machine:' + id, kind))
      if (Date.now() - Math.max(told[pair] ?? 0, warned.get(pair) ?? 0) < DAY_MS || !(holds(one!) || holds(two!))) continue
      warned.set(pair, Date.now())
      quietly(store!.set('claims', { ...Object.fromEntries(Object.entries(told).filter(([, at]) => Date.now() - at < DAY_MS)), [pair]: Date.now() }))
      const [guest, host] = store!.link(one!) && !store!.link(two!) ? [two!, one!] : [one!, two!], nameOf = (id: string) => context.accounts.machines({ hash: '', kind: 'web' }).find(item => item.id === id)?.name ?? machines.get(id)?.name ?? id
      context.tellAdmins({ title: say('Duas máquinas dizem ser a mesma'), body: say(CLAIM, { guest: nameOf(guest), host: nameOf(host) }), hash: '#/ajustes/maquinas?maquina=' + encodeURIComponent(guest) })
    }
  }
  /** Of the other OTGs of the machine, the ones this person does not reach with this permission. The OTG itself reaches all of them. */
  const beyond = (machine: string, who: Pick<Principal, 'id' | 'credential'>, can: Capability): string[] => who.id === SYSTEM ? [] : trusted(machine).filter(id => id !== machine && !context.person(who.credential, id)?.can.includes(can))
  /** Every OTG of the machine as this person sees it. null: of the same machine for sure, and out of their reach. One that only says so, and is out of their reach, is not there. */
  function seen(machine: string, who: Principal): { id: string; who: Principal | null }[] {
    if (who.id === SYSTEM) return same(machine).map(id => ({ id, who }))
    const sure = trusted(machine)
    return same(machine).map(id => { const as = id === machine ? who : context.person(who.credential, id); return { id, who: as?.can.includes('machines.view') || id === machine ? as : null } }).filter(({ id, who: as }) => as || sure.includes(id))
  }

  const linkOf = (machine: string): Link | undefined => ready() ? store!.link(machine) ?? trusted(machine).map(id => store!.link(id)).find(Boolean) : undefined
  /** The same, also of the ones that only say they are of the same machine: what protects one protects all of them. */
  const nearest = (machine: string): Link | undefined => ready() ? linkOf(machine) ?? same(machine).map(id => store!.link(id)).find(Boolean) : undefined
  /** What each OTG of the machine is linked to, once each. More than one, and one of them is wrong for sure. */
  const linksOf = (machine: string): Link[] => [...new Map((ready() ? same(machine) : []).flatMap(id => store!.link(id) ?? []).map(link => [link.provider + ':' + link.uid, link])).values()]
  const subjectOf = (machine: string) => { const link = linkOf(machine); return link ? link.provider + ':' + link.uid : 'machine:' + same(machine).sort()[0] }
  /** A mark goes on the machine and on what it is at the provider, so another link or another OTG does not lose it. */
  const subjects = (machine: string) => { const link = nearest(machine); return [...same(machine).map(id => 'machine:' + id), ...(link ? [link.provider + ':' + link.uid] : [])] }
  const marked = (machine: string, kind: 'relay' | 'needed' | 'production') => ready() ? subjects(machine).map(subject => store!.mark(subject, kind)).find(Boolean) : undefined
  async function setMark(machine: string, kind: 'relay' | 'needed' | 'production', on: boolean, why?: string) { for (const subject of subjects(machine)) await store!.setMark(subject, kind, on, why) }

  // ---------- where the panel is ----------

  const answer = () => ready() ? store!.setting<Answer>('relay') : undefined
  const boots = (machine: string) => Boolean(own && same(machine).some(id => told(id)?.bootId === own))
  const isHere = (machine: string) => boots(machine) || Boolean(marked(machine, 'relay'))
  const located = () => ready() && (store!.marked('relay').length > 0 || Boolean(answer())) && !answer()?.moved
  function fixed(machine: string): Text | undefined {
    if (isHere(machine)) return say(HERE)
    if (marked(machine, 'needed')) return say(NEEDED)
    return located() ? undefined : say(answer()?.moved ? MOVED : ASK)
  }

  const names = () => (ready() ? store!.setting<string[]>('addresses') : undefined) ?? []
  /** ips: where all of them lead. lost: the ones that lead nowhere and never did, so nothing is known of them. */
  let resolved: { at: number; ips: string[]; lost: string[] } | undefined
  /** The names people open the panel by. Behind a service that hides the address this finds nothing, so it is the second check and not the only one. The name comes in the request, so whoever calls only gives the one of who takes care of the machines. */
  async function opened(origin: string | undefined): Promise<void> {
    let name: string
    try { name = new URL(origin ?? '').hostname.replace(/^\[|\]$/g, '') } catch { return }
    if (LOOPBACK.test(name) || !(isIP(name) || NAME.test(name)) || names().includes(name) || !ready()) return
    const kept = answer()?.names ?? []
    await store!.set('addresses', [...kept, ...[...names().filter(one => !kept.includes(one)), name].slice(-6)]).catch(() => {})
    resolved = undefined
  }
  async function addresses(origin?: string): Promise<{ ips: string[]; lost: string[] }> {
    await opened(origin)
    if (resolved && Date.now() - resolved.at < KEEP_MS) return resolved
    const known = (ready() ? store!.setting<Record<string, string[]>>('address-ips') : undefined) ?? {}, now: Record<string, string[]> = {}, lost: string[] = []
    let failed = false
    await Promise.all(names().map(async name => {
      if (isIP(name)) { now[name] = [name]; return }
      const found = await within(here.resolve(name), RESOLVE_MS)
      if (found?.length) { now[name] = found.filter(ip => !LOOPBACK.test(ip)); return }
      // Without an answer of now the last one stands: a name that fails for a moment does not let go of the machine it leads to.
      failed = true
      if (known[name]?.length) now[name] = known[name]; else lost.push(name)
    }))
    if (ready() && JSON.stringify(Object.entries(now).sort()) !== JSON.stringify(Object.entries(known).sort())) await store!.set('address-ips', now).catch(() => {})
    const found = { at: Date.now(), ips: [...new Set([...Object.values(now).flat(), ...(failed ? answer()?.ips ?? [] : [])])], lost }
    if (!failed) resolved = found
    return found
  }
  /** Asked again right before a machine stops. ips: what the provider says are its addresses. */
  async function check(machine: string, ips: string[], origin?: string): Promise<Text | undefined> {
    const { ips: now, lost } = await addresses(origin), said = answer()
    // Nobody saw the relay in a machine: it is only known because a person said so, and now it answers somewhere else.
    if (said && !said.moved && said.ips.length && now.length && !now.some(ip => said.ips.includes(ip)) && !machines.list().some(({ id }) => boots(id))) await store!.set('relay', { ...said, moved: true })
    if (now.some(ip => ips.includes(ip))) { await setMark(machine, 'needed', true, 'address'); return say(isHere(machine) ? HERE : NEEDED) }
    const unknown = lost.find(name => !said?.unseen?.includes(name))
    return fixed(machine) ?? (unknown ? say(LOST, { name: unknown }) : undefined)
  }
  async function locate({ machine, needs = [], by, origin }: { machine: string | null; needs?: string[]; by: string | null; origin?: string }) {
    resolved = undefined
    const { ips, lost: unseen } = await addresses(origin)
    for (const { id } of machines.list()) {
      // A machine that is seen with the same start as this process keeps its mark, whatever anybody says.
      if (boots(id)) continue
      await setMark(id, 'relay', false)
      await setMark(id, 'needed', false)
    }
    if (machine) await setMark(machine, 'relay', true, 'person')
    for (const id of needs) if (!isHere(id)) await setMark(id, 'needed', true, 'person')
    await store!.set('relay', { machine, by, at: Date.now(), ips, names: names().slice(-12), unseen } satisfies Answer)
  }

  /** The panel comes back by itself, or its machine does not restart. */
  async function comesBack(machine: string, who: Principal): Promise<boolean> {
    const answer = await within(context.ask(machine, who, { method: 'GET', path: '/v1/machine/always' }), 10_000), checks = answer?.status === 200 && Array.isArray(answer.body.checks) ? answer.body.checks as Data[] : []
    return checks.length > 0 && checks.every(({ state }) => state === 'ok' || state === 'ask')
  }

  const plans = new Map<string, SeenPlan>()
  /** Every plan of POST ops is noted, whatever it does: one that this process did not see may be the restart of the machine of the panel, planned before a fall. */
  function notePlan(machine: string, body: Data, { status, body: answer }: Reply) {
    for (const [id, { until }] of plans) if (until < Date.now()) plans.delete(id)
    if (body.action !== 'plan' || status !== 200 || typeof answer.id !== 'string') return
    // The machine chooses the id: it is worth in it only, so it does not replace the plan of another one.
    plans.set(machine + ' ' + answer.id, { reboot: body.op === 'machine.reboot', until: Date.now() + PLAN_MS })
    if (plans.size > 5000) plans.delete(plans.keys().next().value!)
  }
  /** Whether what is about to run restarts the whole machine. */
  function restarts(machine: string, plan: unknown): boolean {
    const seen = plans.get(machine + ' ' + String(plan))
    // Closed in the machine itself, a new preview would not open it.
    if (!seen && context.accounts.machines({ hash: '', kind: 'web' }).find(({ id }) => id === machine)?.features?.ops?.reason === LOCKED_HERE) throw new HttpError(403, LOCKED_HERE, { lock: 'ops' })
    if (!seen || seen.until < Date.now()) throw new HttpError(409, EXPIRED, { expired: true })
    return seen.reboot
  }

  // ---------- production ----------

  const sitesOf = (machine: string) => (told(machine)?.work?.busy ?? []).filter(({ kind }) => kind === 'site').map(({ what }) => String(what.params?.address ?? what.text)).sort()
  /** Decision 32: the role Deploy, a role nobody chose, the mark, or a public site. */
  const production = (machine: string) => Boolean(marked(machine, 'production')) || same(machine).some(id => { const entry = machines.get(id); return !entry?.role || entry.role === 'deploy' || machines.production(id) })
  /** A site that was not there when somebody said "this is not production" puts the mark again. */
  function watchSites(machine: string) {
    const known = store!.setting<string[]>('sites:' + machine) ?? []
    if (!marked(machine, 'production') && sitesOf(machine).some(site => !known.includes(site))) quietly(setMark(machine, 'production', true, 'site'))
  }
  async function setProduction(machine: string, on: boolean) {
    if (on) return setMark(machine, 'production', true, 'person')
    for (const id of same(machine)) { await store!.set('sites:' + id, sitesOf(id)); machines.markProduction(id, false) }
    await setMark(machine, 'production', false)
  }

  return {
    same, trusted, agree, claims, beyond, seen, linkOf, linksOf, subjectOf, notePlan, restarts, fixed, isHere, comesBack, located, check, locate, production, setProduction, opened, answer, needed: (machine: string) => Boolean(marked(machine, 'needed')),
    /** What the question of the screen needs: who the panel already knows it is in. */
    where: () => machines.list().map(({ id }) => id).filter(id => isHere(id)), needs: () => machines.list().map(({ id }) => id).filter(id => !isHere(id) && marked(id, 'needed')),
    /** A link that was just made takes the marks the machine had, and the other way round. */
    async carry(machine: string) { for (const kind of ['relay', 'needed', 'production'] as const) { const mark = marked(machine, kind); if (mark) await setMark(machine, kind, true, mark.why ?? undefined) } },
    /** Every call of a machine passes here. */
    heard(machine: string) {
      if (!ready()) return
      pairUp(machine)
      tellClaims(machine)
      if (told(machine)?.work) watchSites(machine)
      if (!own || told(machine)?.bootId !== own || marked(machine, 'relay')) return
      const said = answer()
      quietly(setMark(machine, 'relay', true, 'boot'))
      if (said?.machine && !same(machine).includes(said.machine)) context.tellAdmins({ title: say('O painel está em outra máquina'), body: say('O OTG viu que o painel roda em {{machine}}, e não na que foi informada. Confira em Provedor.', { machine: machines.get(machine)?.name ?? machine }), hash: '#/ajustes/maquinas?maquina=' + encodeURIComponent(machine) })
    },
  }
}
export type Panel = ReturnType<typeof createPanel>
