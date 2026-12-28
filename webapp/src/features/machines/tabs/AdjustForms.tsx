import { useQueryClient } from '@tanstack/react-query'
import { BellRing, Server } from 'lucide-react'
import { useState } from 'react'
import { machineRoles } from '@/components/Origin'
import { Field, Input, Section, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt, toast } from '@/features/shell/feedback'
import { ApiError, request, rootRequest } from '@/lib/api'
import { ALERT_LIMITS, type AlertLimits, type MachineRole } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { measureLabel } from '@/lib/measures'
import { useDevice, useDevices } from '@/live/hooks'
import { keys } from '@/live/live'
import { machinesKey, type MachineView } from '@/live/machines'
import { useMachineNow } from '@/live/reads'
import { confirmName } from './confirm-name'

/** Reler o que mostra a máquina: a lista do relay, o inventário e a página dela. */
function useReread(pc: string) {
  const queries = useQueryClient()
  return () => Promise.all([machinesKey, keys.inventory(pc), keys.machine(pc, 'alerts')].map(queryKey => queries.invalidateQueries({ queryKey })))
}
const roles: Exclude<MachineRole, 'phone'>[] = ['dev', 'deploy', 'other']

/** Nome e papel são do cadastro, no relay; o endereço do selo é da máquina, que precisa estar ligada para mudar. */
export function IdentityForm({ machine }: { machine: MachineView }) {
  const t = useT()
  const devices = useDevices(), device = useDevice(machine.id), reread = useReread(machine.id)
  const now = useMachineNow(machine.id)
  const [name, setName] = useState(machine.name), [role, setRole] = useState(machine.role), [address, setAddress] = useState(machine.address ?? '')
  const [busy, setBusy] = useState(false)
  const reachable = Boolean(device) && machine.state === 'online' && !machine.outdated, known = now.data?.machine.addresses ?? machine.addresses ?? []
  const moved = reachable && address.trim() !== (machine.address ?? ''), changed = { ...(name.trim() !== machine.name ? { name: name.trim() } : {}), ...(role !== machine.role ? { role } : {}) }
  // Deploy é a marca de produção: tirá-la é um ato à parte. O servidor confere o nome e pede uma senha de poucos minutos.
  const leaves = machine.role === 'deploy' && changed.role !== undefined
  const save = () => attempt(async () => {
    if (leaves && !await confirmName({ title: tr('Tirar {{name}} do papel Deploy?', { name: machine.name }), verb: tr('Tirar do Deploy'), name: machine.name, pc: machine.id, children: <>
      <p>{tr('Deploy marca a máquina como de produção.')}</p>
      <ul className="grid list-disc gap-1 pl-5"><li>{tr('O que está no ar aqui deixa de contar como produção.')}</li><li>{tr('As proteções de produção, como nunca parar sozinha, deixam de valer para ela.')}</li></ul>
    </> })) return
    setBusy(true)
    try {
      if (Object.keys(changed).length) {
        const change = { ...changed, ...(leaves ? { confirm: machine.name } : {}) }
        const own = () => request(device!, 'machine', { action: 'configure', ...change })
        // Num acesso direto não há relay: quem guarda o nome é a própria máquina.
        if (device?.prefix === '') await own()
        else try { await rootRequest(device ?? devices[0]!, 'machines/' + encodeURIComponent(machine.id), change, { method: 'PATCH' }) }
        catch (error) { if (!reachable || !(error instanceof ApiError) || ![404, 405, 501].includes(error.status)) throw error; await own() }
      }
      if (moved) await request(device!, 'machine', { action: 'configure', address: address.trim() || null })
      toast(tr('Máquina salva.')); await reread()
    } finally { setBusy(false) }
  })
  return (
    <Section title={t('Esta máquina')} icon={Server}>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void save() }}>
        <Field label={t('Nome')} hint={t('Curto, para caber nos cartões.')}><Input required maxLength={60} autoComplete="off" value={name} onChange={event => setName(event.target.value)} /></Field>
        <Field label={t('Papel')} hint={role === 'phone' ? t('Um celular não muda de papel.') : t('Diz a ordem e o que o bloco dela mostra.')}><Select value={role} disabled={role === 'phone'} onChange={event => setRole(event.target.value as MachineRole)}>{(machine.role === 'phone' ? ['phone' as const] : roles).map(item => <option key={item} value={item}>{t(machineRoles[item].label)}</option>)}</Select></Field>
        <Field className="sm:col-span-2" label={t('Endereço')} hint={reachable ? t('O que aparece ao lado do usuário em todo cartão. Só um IP ou um domínio; vazio, a máquina escolhe.') : t('Só muda com a máquina conectada e na versão 3.')}>
          <Input list={'enderecos-' + machine.id} disabled={!reachable} autoComplete="off" autoCapitalize="none" spellCheck={false} className="font-mono text-sm" value={address} onChange={event => setAddress(event.target.value)} /><datalist id={'enderecos-' + machine.id}>{known.map(item => <option key={item} value={item} />)}</datalist></Field>
        <Button type="submit" variant="primary" className="justify-self-start" busy={busy} disabled={!name.trim() || !moved && !Object.keys(changed).length}>{t('Salvar')}</Button>
      </form>
    </Section>
  )
}

type Kind = keyof AlertLimits
const kinds: Kind[] = ['load', 'ram', 'swap', 'disk']
const typed = (limits: AlertLimits) => Object.fromEntries(kinds.map(kind => [kind, limits[kind].map(String)])) as Record<Kind, [string, string]>
const asNumber = (value: string) => value.trim() ? Number(value.replace(',', '.')) : NaN
/** O que há de errado num par, como o servidor confere: dentro da faixa, e o crítico nunca abaixo do de atenção. */
export function limitProblem(kind: Kind, [warn, danger]: [string, string]): string | undefined {
  const low = kind === 'load' ? 0.1 : 1, pair = [asNumber(warn), asNumber(danger)] as const
  if (pair.some(value => Number.isNaN(value) || value < low || value > 100)) return kind === 'load' ? tr('De 0,1 a 100.') : tr('De 1 a 100.')
  return pair[0] > pair[1] ? tr('O crítico não pode ser menor que o de atenção.') : undefined
}
/** Quando uma medida vira atenção e quando vira crítica. A cor das barras e os avisos saem daqui. */
export function LimitsForm({ machine, limits }: { machine: MachineView; limits: AlertLimits }) {
  const t = useT()
  const device = useDevice(machine.id), reread = useReread(machine.id)
  const [values, setValues] = useState(() => typed(limits))
  const [busy, setBusy] = useState(false)
  const problems = kinds.flatMap(kind => { const why = limitProblem(kind, values[kind]); return why ? [[kind, why] as const] : [] })
  const same = JSON.stringify(values) === JSON.stringify(typed(limits)), usual = JSON.stringify(values) === JSON.stringify(typed(ALERT_LIMITS))
  const set = (kind: Kind, at: 0 | 1, value: string) => setValues(all => ({ ...all, [kind]: at ? [all[kind][0], value] : [value, all[kind][1]] }))
  const save = () => attempt(async () => {
    setBusy(true)
    try {
      const changed = Object.fromEntries(kinds.filter(kind => values[kind].join() !== limits[kind].join()).map(kind => [kind, values[kind].map(asNumber)]))
      await request(device!, 'machine', { action: 'configure', limits: changed }); toast(tr('Limites salvos.')); await reread()
    } finally { setBusy(false) }
  })
  return (
    <Section title={t('Quando avisar')} icon={BellRing}>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <table className="w-full max-w-md text-sm"><thead><tr className="text-left text-xs text-muted"><th className="font-medium">{t('Medida')}</th><th className="w-28 pb-1 font-medium">{t('Atenção')}</th><th className="w-28 pb-1 font-medium">{t('Crítico')}</th></tr></thead>
          <tbody>{kinds.map(kind => { const name = t(measureLabel[kind]), why = problems.find(([id]) => id === kind)?.[1]; return (
            <tr key={kind} className="align-top"><th scope="row" className="py-1 pr-3 text-left font-normal"><span className="flex min-h-10 flex-col justify-center">{name}<span className="text-xs text-muted">{kind === 'load' ? t('vezes os núcleos') : '%'}</span></span>{why ? <span role="alert" className="block text-xs text-danger">{why}</span> : null}</th>
              {([0, 1] as const).map(at => <td key={at} className="py-1 pr-2"><Input inputMode="decimal" aria-label={at ? t('{{measure}}, crítico', { measure: name }) : t('{{measure}}, atenção', { measure: name })} aria-invalid={Boolean(why)} value={values[kind][at]} onChange={event => set(kind, at, event.target.value)} /></td>)}</tr>
          ) })}</tbody></table>
        <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" busy={busy} disabled={same || problems.length > 0}>{t('Salvar limites')}</Button>{usual ? null : <Button variant="ghost" onClick={() => setValues(typed(ALERT_LIMITS))}>{t('Voltar ao padrão')}</Button>}</div>
      </form>
    </Section>
  )
}
