import type { CloudFound, CloudInstance, CloudReport } from '../../shared/cloud.ts'
import { LOCAL_OWNER, type MachineRole, type Principal, type Text } from '../../shared/contract.ts'
import { HttpError, string, type Data } from '../common.ts'
import type { RelayContext } from '../relay-modules.ts'
import type { Accounts } from './accounts.ts'
import type { Panel } from './panel.ts'
import type { Power } from './power.ts'
import { providers } from './providers.ts'
import type { CloudStore, Link } from './store.ts'
import { say, within } from './text.ts'

const ROLES: readonly MachineRole[] = ['dev', 'deploy', 'other', 'phone'], METRICS_MS = 5 * 60_000
const NOT_THE_NAME = 'O nome digitado não é o do alvo. Nada foi feito.'
const plain = (name: string) => name.toLowerCase().split('.')[0].replace(/[^a-z0-9]+/g, '')

/** Which machine of the panel is which machine at the provider. Everything here only suggests; the person who sees the name, the address and the region is who says yes. */
export function createLinks({ context, store, accounts, panel, power }: { context: RelayContext; store: CloudStore; accounts: Accounts; panel: Panel; power: Power }) {
  const { told, machines } = context
  const same = (instance: CloudInstance, uid: string | undefined) => Boolean(uid && (uid === instance.uid || uid === instance.alias))

  async function found(id: string): Promise<{ items: CloudFound[]; failed: { where: string; reason: Text }[] }> {
    accounts.known(id)
    const { items, failed } = await accounts.driver(id).list(), known = power.look(true)
    return {
      failed: failed.map(({ where, reason }) => ({ where, reason: say(reason) })),
      items: items.map(instance => {
        const linked = store.links().find(link => link.provider === instance.provider && link.uid === instance.uid)?.machine
        const suggests = machines.list().flatMap(({ id: machine }): NonNullable<CloudFound['suggests']> => {
          const view = known.get(machine), said = told(machine)?.cloud, ips = power.addressesOf(machine)
          if (same(instance, said?.uid)) return [{ machine, by: 'uid', ...(said!.uid === instance.uid ? { confirmed: true as const } : {}) }]
          if (instance.publicIps.some(ip => ips.includes(ip))) return [{ machine, by: 'ip' }]
          return [plain(machine), plain(view?.name ?? '')].includes(plain(instance.name)) && plain(instance.name) ? [{ machine, by: 'name' }] : []
        })
        const claims = linked ? panel.claims(linked) : []
        return { ...instance, ...(linked ? { machine: linked } : {}), ...(claims.length ? { claims } : {}), ...(suggests.length ? { suggests } : {}) }
      }),
    }
  }

  const named = (machine: string, data: Data) => { if (typeof data.confirm !== 'string' || data.confirm.trim() !== power.nameOf(machine)) throw new HttpError(400, NOT_THE_NAME) }
  const audit = (who: Principal, machine: string, action: string, link: Link | undefined, result: 'ok' | 'failed' = 'ok', detail?: string) => context.audit({
    user: who.id === LOCAL_OWNER ? null : { id: who.id, name: who.name }, ip: who.ip ?? null, machine, action, target: link?.name ?? power.nameOf(machine), result,
    ...(link ? { params: { provider: link.provider, account: store.account(link.account)?.name ?? null, region: link.region } } : {}), ...(detail ? { detail } : {}),
  })

  /** The role that was chosen, in the entry of the machine as well: without one it counts as production. */
  async function setRole(machine: string, role: unknown, data: Data) {
    if (role === undefined) return
    if (!ROLES.includes(role as MachineRole)) throw new HttpError(400, 'Papel da máquina inválido.')
    if (role !== 'deploy' && panel.production(machine)) named(machine, data)
    machines.update(machine, { role: role as MachineRole })
    await panel.setProduction(machine, role === 'deploy')
  }

  async function change(machine: string, who: Principal, data: Data, origin?: string) {
    power.look(true)
    const before = panel.linkOf(machine)
    if (data.action === 'relay') {
      if (typeof data.here !== 'boolean') throw new HttpError(400, 'Diga se o painel roda nesta máquina.')
      const needs = Array.isArray(data.needs) ? data.needs : []
      if (needs.some(id => typeof id !== 'string' || !machines.get(id))) throw new HttpError(404, 'Máquina indisponível.')
      named(machine, data)
      await panel.locate({ machine: data.here ? machine : null, needs: needs as string[], by: who.id, origin })
      return audit(who, machine, data.here ? 'cloud panel here' : 'cloud panel outside', before)
    }
    if (power.current(machine)) throw new HttpError(409, 'Outra ação desta máquina ainda está em curso.')
    if (data.action === 'unlink') {
      if (!before) return
      if (panel.production(machine)) named(machine, data)
      await store.removeLink(before.machine)
      power.forget(before)
      return audit(who, machine, 'cloud unlink', before)
    }
    if (data.action !== 'link') throw new HttpError(400, 'Ação inválida.')
    const id = string(data.account, 'Conta', 64), ref = string(data.ref, 'Máquina do provedor', 300), uid = string(data.uid, 'Máquina do provedor', 200), { provider } = accounts.known(id)
    const instance = await accounts.driver(id).get(ref)
    if (instance.uid !== uid) throw new HttpError(409, 'No provedor, este nome agora é de outra máquina. Escolha de novo.')
    if (instance.state === 'deleted') throw new HttpError(409, 'Esta máquina não existe mais no provedor.')
    const other = store.links().find(link => link.provider === provider && link.uid === uid && link.machine !== machine), says = told(machine)?.cloud?.uid
    // Another OTG that says to be in the machine of this link: to choose the same one is how somebody confirms it.
    const joins = other && !store.link(machine) && panel.same(machine).includes(other.machine) ? other : undefined
    if (other && !joins) throw new HttpError(409, panel.same(machine).includes(other.machine) ? 'Esta máquina já está vinculada por outro OTG que roda nela.' : 'Esta máquina do provedor já é de outra máquina do painel. Desvincule a outra antes.')
    // It says so today, and it is the one that would be stopped.
    if (says && !same(instance, says)) throw new HttpError(409, 'A máquina diz que é outra no provedor. Confira se escolheu a certa.')
    const holder = power.holderOf(machine, instance.publicIps, uid)
    if (holder) throw new HttpError(409, 'Pelo IP, esta máquina do provedor é outra máquina do painel. Confira se escolheu a certa.')
    const again = joins !== undefined || (before?.uid === uid && before.provider === provider)
    if (before && !again && panel.production(machine)) named(machine, data)
    const addresses = power.addressesOf(machine), old = joins ?? before
    const link: Link = { machine: old?.machine ?? machine, account: id, provider, ref, uid, region: instance.region, name: instance.name, ips: instance.publicIps, byIp: joins ? joins.byIp : !says && instance.publicIps.some(ip => addresses.includes(ip)), startedAt: again && old?.account === id ? old.startedAt : null }
    // The role comes first: a name typed wrong changes nothing.
    await setRole(machine, data.role, data)
    // The provider took its time to answer, and somebody may have asked for something meanwhile.
    if (power.current(machine)) throw new HttpError(409, 'Outra ação desta máquina ainda está em curso.')
    // Written over the one before, and never first without it: who follows an action would read that nobody linked this machine.
    await store.saveLink(link, who.id)
    if (joins) await panel.agree(machine, joins.machine)
    if (before && !again) power.forget(before)
    await panel.carry(machine)
    audit(who, machine, 'cloud link', link)
    await power.read(link).catch(() => {})
    await power.readRights(link).catch(() => {})
  }

  const measures = new Map<string, { at: number; value: CloudReport['measured'] }>()
  async function measured(link: Link): Promise<CloudReport['measured']> {
    const key = link.provider + ':' + link.uid, kept = measures.get(key)
    if (kept && Date.now() - kept.at < METRICS_MS) return kept.value
    const driver = accounts.driver(link.account), value = await within(driver.metrics?.(link.ref) ?? Promise.resolve(undefined), 8000)
    measures.set(key, { at: Date.now(), value: value && Object.keys(value).length > 1 ? value : undefined })
    return measures.get(key)!.value
  }

  async function report(machine: string, who: Principal): Promise<CloudReport> {
    const base = await power.report(machine, who), link = panel.linkOf(machine), powers = who.can.includes('machines.power') && (link?.machine === machine || panel.beyond(machine, who, 'machines.power').length === 0), manages = who.can.includes('machines.manage'), said = panel.answer(), offline = told(machine)?.state !== 'online'
    const view = { here: panel.isHere(machine), needed: panel.needed(machine), asked: !panel.located(), moved: said?.moved === true, where: manages ? panel.where() : [], needs: manages ? panel.needs() : [] }
    const names = manages ? panel.claims(machine) : [], claims = names.length ? { claims: names } : {}
    if (!link) return { ...base, panel: view, ...claims }
    const account = accounts.known(link.account), reading = power.reading(link), instance = reading?.instance, { snapshots, console } = accounts.abilities(link.provider), problem = power.differs(machine, link, instance) ?? (reading?.problem ? power.problemOf(reading.problem) : undefined)
    const values = offline && providers[link.provider] && accounts.abilities(link.provider).metrics && instance?.state === 'running' ? await measured(link).catch(() => undefined) : undefined
    // Who only sees the machine, or does not reach the OTG that is linked, needs nothing of the account.
    if (!powers) return { ...base, panel: view, ...(values ? { measured: values } : {}), link: { provider: link.provider } }
    return {
      ...base, panel: view, ...claims, ...(problem ? { problem } : {}), ...(values ? { measured: values } : {}),
      link: { provider: link.provider, name: instance?.name ?? link.name, region: link.region, ip: (instance?.publicIps[0] ?? link.ips[0]) || null, ...(instance?.size ? { size: instance.size } : {}), ref: link.ref, uid: link.uid,
        account: manages ? account.id : null, accountName: account.name, accountState: accounts.stateOf(account), expiresAt: account.expiresAt, confirmed: told(machine)?.cloud?.uid === link.uid, startedAt: link.startedAt, snapshots, console },
    }
  }
  return { found, change, report }
}
