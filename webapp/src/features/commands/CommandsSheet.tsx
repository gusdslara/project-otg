import { useQueryClient } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { isLocalAddress, sshProblem, type Command } from '../../../../shared/commands'
import { Copy } from '@/components/Copy'
import { Empty, Field, Hint, Input, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { useProjectDetail } from '@/features/projects/actions'
import { attempt, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { agentFullNames, resolveAgents } from '@/lib/agents'
import { errorText, request } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { usePrefs } from '@/lib/prefs'
import { useDevice, useInventory, useSessionDetail } from '@/live/hooks'
import { keys } from '@/live/live'
import { machinesKey, useMachine, type MachineView } from '@/live/machines'
import { commandsOf, mayCommand, sessionCommands, sshPlace, whyNot } from './commands'

/** lado=comandos:<máquina>, .../s/<conversa> ou .../p/<projeto>: os comandos para seguir no terminal, inteiros, cada um com um toque para copiar. */
export default function CommandsSheet({ pc, item }: SheetProps) {
  const t = useT()
  return <Sheet title={item.startsWith('s/') ? t('Continuar no terminal') : t('Comandos para o terminal')} pc={pc}><CommandsBody pc={pc} item={item} /></Sheet>
}

/** O mesmo conteúdo, para o diálogo do card, que fica por cima dos painéis. */
export function CommandsBody({ pc, item }: { pc: string; item: string }) {
  const t = useT(), machine = useMachine(pc)
  if (!mayCommand(machine)) return <Hint>{t('Sua conta não abre terminal nesta máquina.')}</Hint>
  const id = item.slice(2)
  return (
    <div className="grid content-start gap-5">
      {item.startsWith('s/') ? <OfSession machine={machine} id={id} /> : item.startsWith('p/') ? <OfProject machine={machine} id={id} /> : null}
      <Line label={t('Só entrar na máquina')} machine={machine} command={commandsOf(machine, { agent: '' }).ssh} />
      <SshNotes machine={machine} />
    </div>
  )
}

function Line({ label, hint, machine, command }: { label: string; hint?: string; machine: MachineView; command: Command }) {
  const { hideAddresses } = usePrefs()
  const t = useT()
  const text = 'command' in command ? command.command : '', shown = hideAddresses && machine.address ? text.replaceAll(machine.address, '•••') : text
  return (
    <section aria-label={label} className="grid gap-1.5">
      <h3 className="text-sm">{label}</h3>
      {text ? <Copy value={text} label={t('Copiar: {{name}}', { name: label })} className="flex min-h-11 w-full items-start gap-2 rounded-lg border bg-side px-3 py-2.5 font-mono text-[0.78rem] hover:bg-surface-2"><code className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{shown}</code></Copy>
        : <Hint>{whyNot(command)}</Hint>}
      {hint && text ? <Hint className="text-xs">{hint}</Hint> : null}
    </section>
  )
}
const Warn = ({ children }: { children: ReactNode }) => <p role="note" className="flex items-start gap-3 rounded-lg bg-warn-soft px-3 py-2 text-sm"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0">{children}</span></p>

function OfSession({ machine, id }: { machine: MachineView; id: string }) {
  const t = useT(), { data, error } = useSessionDetail(machine.id, id)
  if (!data) return error ? <Hint>{errorText(error)}</Hint> : <Skeletons count={2} />
  const { session } = data, made = sessionCommands(machine, session, data.cwd ?? session.cwd, data.running), agent = agentFullNames[session.agent] ?? session.agent
  return <>
    {data.running ? <Warn>{t('A IA trabalha nesta conversa agora. Espere ela terminar ou interrompa antes de continuar no terminal: duas ao mesmo tempo se atrapalham. O comando também avisa.')}</Warn>
      : session.openAt ? <Warn>{session.openAt.tty ? t('Já está aberta no terminal {{tty}} da máquina. Continue por lá.', { tty: session.openAt.tty }) : t('Já está aberta em um terminal da máquina. Continue por lá.')}</Warn> : null}
    <Line label={t('Do seu computador, direto na conversa')} hint={t('Entra na máquina, vai à pasta e abre a conversa no {{agent}}.', { agent }) + ' ' + t('O trecho em letras embaralhadas é o comando para quem já está na máquina, codificado para que nenhum shell no caminho o altere.')} machine={machine} command={made.direct} />
    <Line label={t('Já dentro da máquina')} hint={t('É a mesma conversa: o que for dito lá aparece aqui quando a resposta termina.')} machine={machine} command={made.inside} />
  </>
}

function OfProject({ machine, id }: { machine: MachineView; id: string }) {
  const t = useT(), { data: project, error } = useProjectDetail(machine.id, id), inventory = useInventory(machine.id).data
  if (!project) return error ? <Hint>{errorText(error)}</Hint> : machine.state === 'online' ? <Skeletons count={2} /> : <Hint>{t('A pasta deste projeto aparece quando a máquina conectar.')}</Hint>
  const agents = resolveAgents(inventory).filter(agent => agent.available)
  if (!agents.length) return <Empty icon={TriangleAlert} title={t('Nenhuma CLI de IA nesta máquina')} />
  return <>{agents.map(agent => { const made = commandsOf(machine, { agent: agent.id, path: project.path }), name = agentFullNames[agent.id] ?? agent.name; return (
    <div key={agent.id} className="grid gap-3">
      <Line label={t('{{agent}}: do seu computador', { agent: name })} machine={machine} command={made.direct} />
      <Line label={t('{{agent}}: já dentro da máquina', { agent: name })} machine={machine} command={made.inside} />
    </div>
  ) })}<Hint className="text-xs">{t('Abre uma conversa nova na pasta do projeto. Ela aparece aqui sozinha.')} {t('O trecho em letras embaralhadas é o comando para quem já está na máquina, codificado para que nenhum shell no caminho o altere.')}</Hint></>
}

/** O que falta para o ssh funcionar, e o campo para dizer. */
function SshNotes({ machine }: { machine: MachineView }) {
  const t = useT(), queries = useQueryClient(), device = useDevice(machine.id)
  const problem = sshProblem(sshPlace(machine)), [open, setOpen] = useState(false), [busy, setBusy] = useState(false)
  const [address, setAddress] = useState(machine.address ?? ''), [port, setPort] = useState(String(machine.sshPort ?? ''))
  const may = machine.can.includes('machines.manage') && Boolean(device) && machine.state === 'online' && !machine.outdated
  const save = () => attempt(async () => {
    setBusy(true)
    try {
      await request(device!, 'machine', { action: 'configure', ...(address.trim() !== (machine.address ?? '') ? { address: address.trim() || null } : {}), sshPort: port.trim() ? Number(port) : null })
      toast(tr('Endereço do ssh salvo.')); setOpen(false)
      await Promise.all([machinesKey, keys.inventory(machine.id)].map(queryKey => queries.invalidateQueries({ queryKey })))
    } finally { setBusy(false) }
  })
  return (
    <div className="grid gap-3">
      {!problem && machine.address && isLocalAddress(machine.address) ? <Hint className="text-xs">{t('Este endereço é de uma rede local ou VPN: o ssh só funciona de um aparelho que esteja nela.')}</Hint> : null}
      {machine.role === 'phone' ? <Hint className="text-xs">{t('No Termux, o servidor de ssh precisa estar ligado: rode sshd no celular.')}</Hint> : null}
      {!may ? problem ? <Hint className="text-xs">{t('Quem administra a máquina pode informar o endereço e a porta aqui, com ela conectada.')}</Hint> : null
        : problem || open ? (
          <form className="grid gap-3 rounded-lg border p-3" onSubmit={event => { event.preventDefault(); void save() }}>
            <Field label={t('Endereço')} hint={t('Um IP ou um domínio que chegue nela de fora.')}><Input list={'ssh-' + machine.id} autoComplete="off" autoCapitalize="none" spellCheck={false} className="font-mono text-sm" value={address} onChange={event => setAddress(event.target.value)} /></Field>
            <datalist id={'ssh-' + machine.id}>{machine.addresses?.map(item => <option key={item} value={item} />)}</datalist>
            <Field label={t('Porta do ssh')} hint={t('Quase sempre 22; no Termux, 8022. Vazia, a máquina procura sozinha.')}><Input type="number" inputMode="numeric" min={1} max={65535} className="font-mono text-sm" value={port} onChange={event => setPort(event.target.value)} /></Field>
            <Button type="submit" variant="primary" busy={busy} className="justify-self-start">{t('Salvar')}</Button>
          </form>
        ) : <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setOpen(true)}>{t('Mudar endereço ou porta')}</Button>}
    </div>
  )
}
