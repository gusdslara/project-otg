import { useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { MachineGlyph, machineIcons } from '@/components/Origin'
import { Field, Input } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { attempt, openDialog, toast } from '@/features/shell/feedback'
import { ApiError, request, rootRequest } from '@/lib/api'
import { MACHINE_ICONS, type MachineIcon, type MachineRole } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useDevices } from '@/live/hooks'
import { keys } from '@/live/live'
import { machinesKey, type MachineView } from '@/live/machines'

/** Reler o que mostra a máquina: a lista do relay, o inventário e a página dela. */
export function useReread(pc: string) {
  const queries = useQueryClient()
  return () => Promise.all([machinesKey, keys.inventory(pc), keys.machine(pc, 'alerts')].map(queryKey => queries.invalidateQueries({ queryKey })))
}

/** Nome, papel e ícone são do cadastro, no relay. Num acesso direto não há relay: quem os guarda é a própria máquina. */
export async function saveIdentity(machine: MachineView, change: object, device: Device | undefined, devices: Device[], reachable: boolean) {
  const own = () => request(device!, 'machine', { action: 'configure', ...change })
  if (device?.prefix === '') return own()
  try { await rootRequest(device ?? devices[0]!, 'machines/' + encodeURIComponent(machine.id), change, { method: 'PATCH' }) }
  catch (error) { if (!reachable || !(error instanceof ApiError) || ![404, 405, 501].includes(error.status)) throw error; await own() }
}

/** O ícone da máquina: o do papel ou um escolhido. Setas do teclado passam de um para outro, como em qualquer grupo de opções. */
export function IconPicker({ value, role, onChange, className }: { value?: MachineIcon; role: MachineRole; onChange(value: MachineIcon | undefined): void; className?: string }) {
  const t = useT(), name = useId()
  const option = 'grid size-11 cursor-pointer place-items-center rounded-lg border transition-colors hover:bg-surface-2 has-checked:border-accent has-checked:bg-surface-2 has-checked:text-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent'
  return (
    <fieldset className={cn('min-w-0', className)}>
      <legend className="mb-1.5 text-sm font-medium">{t('Ícone')}</legend>
      <div className="flex flex-wrap gap-1.5">
        <label className={cn(option, 'w-auto grid-flow-col gap-1.5 px-3 text-sm')}><input type="radio" className="sr-only" name={name} checked={value === undefined} onChange={() => onChange(undefined)} /><MachineGlyph machine={{ role }} className="size-5" aria-hidden />{t('O do papel')}</label>
        {MACHINE_ICONS.map(id => { const { label, icon: Icon } = machineIcons[id]; return (
          <label key={id} title={t(label)} className={option}><input type="radio" className="sr-only" name={name} aria-label={t(label)} checked={value === id} onChange={() => onChange(id)} /><Icon className="size-5" aria-hidden /></label>
        ) })}
      </div>
    </fieldset>
  )
}

function LookForm({ machine, onClose }: { machine: MachineView; onClose(): void }) {
  const t = useT(), devices = useDevices(), device = useDevice(machine.id), reread = useReread(machine.id)
  const [name, setName] = useState(machine.name), [icon, setIcon] = useState(machine.icon), [busy, setBusy] = useState(false)
  const change = { ...(name.trim() !== machine.name ? { name: name.trim() } : {}), ...(icon !== machine.icon ? { icon: icon ?? null } : {}) }
  const save = () => attempt(async () => {
    setBusy(true)
    try { await saveIdentity(machine, change, device, devices, Boolean(device) && machine.state === 'online' && !machine.outdated); toast(tr('Máquina salva.')); onClose(); await reread() } finally { setBusy(false) }
  })
  return (
    <Dialog title={t('Nome e ícone')} onClose={onClose}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void save() }}>
        <Field label={t('Nome')} hint={t('Curto, para caber nos cartões.')}><Input required autoFocus maxLength={60} autoComplete="off" value={name} onChange={event => setName(event.target.value)} /></Field>
        <IconPicker value={icon} role={machine.role} onChange={setIcon} />
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy} disabled={!name.trim() || !Object.keys(change).length}>{t('Salvar')}</Button></div>
      </form>
    </Dialog>
  )
}
/** Renomear uma máquina e dar um ícone a ela, de qualquer menu. */
export const lookDialog = (machine: MachineView) => openDialog(null, (_finish, cancel) => <LookForm machine={machine} onClose={cancel} />)
