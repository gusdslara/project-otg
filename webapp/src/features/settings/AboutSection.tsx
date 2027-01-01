import { Info } from 'lucide-react'
import { Facts, Hint, Section } from '@/components/ui/basics'
import { PanelVersion, SOURCE } from '@/features/guide/UpdateNotice'
import { useT } from '@/lib/i18n'
import { useMachines, usePerson } from '@/live/machines'
import { organizationOf } from './account'

/** Versão de cada máquina, licença e de quem são as marcas. */
export function AboutSection() {
  const t = useT()
  const { machines } = useMachines()
  const organization = organizationOf(usePerson().me)
  return (
    <Section title={t('Sobre')} icon={Info}>
      <Facts items={[[t('Organização'), organization], [t('Licença'), 'AGPL-3.0'], [t('Código'), <a key="source" className="hit underline" href={SOURCE} target="_blank" rel="noreferrer">github.com/gusdslara/project-otg</a>], ...machines.map((machine): [string, string] => [machine.name, machine.otg?.version ? 'OTG ' + machine.otg.version : ''])]} />
      <PanelVersion />
      <Hint>{t('Os logos dos agentes vêm do lobe-icons (MIT) e os de tecnologias do simple-icons (CC0). As marcas são dos donos delas e aparecem só para dizer qual produto é.')}</Hint>
      <Hint>{t('A lista de senhas fáceis vem do SecLists (MIT).')}</Hint>
      <Hint><a className="hit underline" href="/licencas.txt" target="_blank" rel="noreferrer">{t('Licenças de terceiros')}</a></Hint>
    </Section>
  )
}
