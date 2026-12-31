import { useMemo } from 'react'
import { Field, Select } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { boardOnce } from '@/lib/sameProject'
import type { KanbanProject } from '@/lib/types'
import { useMachines, type MachineView } from '@/live/machines'

/** Em que máquina o trabalho do projeto começa: onde a automação está ligada e, entre essas, numa que responda e não seja a que serve os sites. */
export function boardPlace(places: KanbanProject[], machines: Pick<MachineView, 'id' | 'state' | 'role'>[]): KanbanProject {
  const score = (place: KanbanProject) => { const machine = machines.find(item => item.id === place.host); return (place.available === false ? 8 : 0) + (place.enabled ? 0 : 4) + (machine && machine.state !== 'online' ? 2 : 0) + (machine?.role === 'deploy' ? 1 : 0) }
  return [...places].sort((a, b) => score(a) - score(b))[0]!
}

/**
 * O projeto, uma vez só, e a máquina quando ele está em mais de uma. O quadro guarda um projeto por máquina: value é o de uma delas.
 * marked: diz em quais a automação está desligada.
 */
export function ProjectFields({ projects, value, onChange, disabled, marked, className }: { projects: KanbanProject[]; value: string; onChange(id: string): void; disabled?: boolean; marked?: boolean; className?: string }) {
  const t = useT(), { machines } = useMachines()
  const once = useMemo(() => boardOnce(projects), [projects]), chosen = once.find(item => item.places.some(place => place.id === value))
  const say = (name: string, on: boolean | undefined) => marked && !on ? t('{{name}} (desligado)', { name }) : name
  const machineName = (place: KanbanProject) => {
    const name = machines.find(item => item.id === place.host)?.name ?? place.host ?? place.name
    // Duas cópias na mesma máquina: o nome da cópia é o que as separa.
    return chosen!.places.filter(item => item.host === place.host).length > 1 ? name + ' · ' + place.name : name
  }
  return <>
    <Field label={t('Projeto')} className={className}><Select value={chosen?.key ?? ''} disabled={disabled} required onChange={event => onChange(boardPlace(once.find(item => item.key === event.target.value)!.places, machines).id)}>{once.map(item => <option key={item.key} value={item.key}>{say(item.name, item.places.some(place => place.enabled))}</option>)}</Select></Field>
    {chosen && chosen.places.length > 1 ? <Field label={t('Máquina')} className={className}><Select value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>{chosen.places.map(place => <option key={place.id} value={place.id}>{say(machineName(place), place.enabled)}</option>)}</Select></Field> : null}
  </>
}
