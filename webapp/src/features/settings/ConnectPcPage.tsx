import { ChevronRight, KeyRound, Lock, Monitor, RotateCw, Smartphone, SquareTerminal } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Badge, Empty, Expires, Hint, PageHead, Section, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { access } from '@/features/auth/access'
import { CodeBlock } from '@/features/chat/CodeBlock'
import { attempt, toast } from '@/features/shell/feedback'
import { Page } from '@/features/shell/Shell'
import { rootRequest } from '@/lib/api'
import { createStore, useStore } from '@/lib/store'
import { useDevice, useInventory } from '@/live/hooks'
import { isTermux, onboardingCommands, type Env } from './onboarding'

// O código temporário vive só na memória, nunca na URL nem no armazenamento.
const enrollments = createStore(new Map<string, { code: string; expiresAt: number }>())

function More({ icon: Icon, title, children }: { icon: typeof Lock; title: string; children: ReactNode }) {
  return <details className="group border-t py-1"><summary className="flex min-h-11 items-center gap-2.5 text-sm font-medium"><Icon className="size-4 text-muted" aria-hidden /><span className="flex-1">{title}</span><ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden /></summary><div className="grid gap-4 pb-4 pt-1">{children}</div></details>
}
const Step = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => <div className="grid min-w-0 gap-1.5"><strong className="text-sm font-medium">{title}</strong>{hint ? <Hint>{hint}</Hint> : null}{children}</div>

export default function ConnectPcPage() {
  const { pc = '' } = useParams()
  const device = useDevice(pc)
  const { passwordLogin } = useStore(access)
  const inventory = useInventory(pc)
  const saved = useStore(enrollments).get(pc)
  const navigate = useNavigate()
  const [env, setEnv] = useState<Env>(() => isTermux(pc, device?.name ?? '') ? 'termux' : 'linux')
  const [tab, setTab] = useState<'fresh' | 'existing'>('fresh')
  const [busy, setBusy] = useState(false)
  const offline = Boolean(inventory.error) || !inventory.data
  const [wasOffline] = useState(offline)
  useEffect(() => { if (wasOffline && !offline) { toast('PC conectado.'); void navigate('/') } }, [wasOffline, offline, navigate])
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => enrollments.set(map => { const next = new Map(map); next.delete(pc); return next }), Math.max(0, saved.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [saved, pc])
  if (!device) return <Page><Empty icon={Monitor} title="PC não encontrado">Ele não está pareado com este navegador.</Empty></Page>
  const termux = env === 'termux'
  const name = termux && pc === 'termux' && device.name === 'termux' ? 'Celular (Termux)' : inventory.data?.machine.name ?? device.name ?? pc
  const canIssue = passwordLogin && device.prefix !== ''
  const cmds = onboardingCommands(location.origin, pc, name, env, saved?.code)
  const issue = () => attempt(async () => {
    setBusy(true)
    try {
      const result = await rootRequest<{ code: string; expiresAt?: number }>(device, 'hosts/' + encodeURIComponent(pc) + '/enrollment', {}, { method: 'POST' })
      enrollments.set(map => new Map(map).set(pc, { code: result.code, expiresAt: Number(result.expiresAt) || Date.now() + 600_000 }))
      toast('Código temporário gerado (uso único, 10 min).')
    } finally { setBusy(false) }
  })
  const revoke = () => attempt(async () => {
    setBusy(true)
    try { await rootRequest(device, 'hosts/' + encodeURIComponent(pc) + '/enrollment', undefined, { method: 'DELETE' }); enrollments.set(map => { const next = new Map(map); next.delete(pc); return next }); toast('Código temporário revogado.') } finally { setBusy(false) }
  })
  const needsCode = canIssue && !saved ? <p className="flex flex-wrap items-center gap-2 rounded-lg bg-warn-soft px-3 py-2 text-sm"><span className="min-w-0 flex-1">Gere o código no Passo 1 antes de copiar: ele entra sozinho neste comando.</span><Button size="sm" busy={busy} onClick={() => void issue()}>Gerar agora</Button></p> : null
  return (
    <Page width="max-w-3xl">
      <PageHead title={offline ? 'Conectar ' + name : name} subtitle={offline ? 'O OTG verifica a cada 5 s e abre tudo sozinho assim que o PC conectar.' : 'Este PC está conectado. Use os comandos abaixo para atualizar ou reinstalar.'}>
        <Badge tone={offline ? 'warn' : 'done'}>{offline ? 'Offline' : 'Online'}</Badge><Button icon={RotateCw} busy={inventory.isFetching} onClick={() => void inventory.refetch()}>Verificar agora</Button>
      </PageHead>
      <Tabs<Env> label="Ambiente" value={env} onChange={setEnv} items={[{ id: 'linux', label: <><Monitor aria-hidden />Linux / PC</> }, { id: 'termux', label: <><Smartphone aria-hidden />Termux (Android)</> }]} />
      <Section title="Passo 1: gerar o código de conexão" icon={KeyRound}>
        <Hint>É um convite de uso único que vale 10 minutos. O dispositivo troca o código por uma chave definitiva, salva em ~/.config/project-otg/host.json (chmod 600), e o código deixa de valer na hora.</Hint>
        {!canIssue ? <Hint>Entre com a senha do console para gerar códigos temporários automaticamente, ou substitua SEU_TOKEN_AQUI pela chave do host.</Hint>
          : saved ? <div className="flex flex-wrap items-center gap-2"><Badge tone="done">Pronto para copiar</Badge><Expires until={saved.expiresAt} /><span className="ml-auto flex gap-2"><Button size="sm" busy={busy} onClick={() => void issue()}>Gerar novo código</Button><Button size="sm" variant="danger" disabled={busy} onClick={() => void revoke()}>Revogar código</Button></span></div>
          : <Button variant="primary" icon={KeyRound} className="justify-self-start" busy={busy} onClick={() => void issue()}>Gerar código seguro</Button>}
      </Section>
      <Section title="Passo 2: copiar e colar" icon={SquareTerminal}>
        <Tabs<'fresh' | 'existing'> label="Situação atual" value={tab} onChange={setTab} items={[{ id: 'fresh', label: 'Do zero' }, { id: 'existing', label: 'Já instalado' }]} />
        {tab === 'fresh' ? <>
          <Step title="Um comando completo: instala, clona e conecta" hint={termux ? 'No Termux limpo: instala curl, git e nodejs, clona o Project OTG em ~/project-otg, cria o host.json, pula o SDK do Claude (usa Antigravity/AGY direto) e inicia o otg-host.' : 'Clona o Project OTG em ~/project-otg, configura o host.json e ativa o serviço systemd do usuário.'}>{needsCode}<CodeBlock language="bash" code={cmds.oneLiner} /></Step>
          <div><More icon={SquareTerminal} title="Passo a passo manual">
            <Step title="1. Instalar dependências"><CodeBlock language="bash" code={cmds.installDeps} /></Step>
            <Step title="2. Clonar o repositório" hint="Público, por HTTPS: não precisa de chave SSH."><CodeBlock language="bash" code={cmds.cloneRepo} /></Step>
            <Step title="3. Configurar e iniciar o serviço" hint="Opcional: adicione --dir ~/sua-pasta (pode repetir) para escolher exatamente quais pastas expor.">{needsCode}<CodeBlock language="bash" code={cmds.manualSetup} /></Step>
          </More>
          <More icon={Lock} title="Chaves de segurança e repositórios privados">
            <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted"><li>O repositório Project OTG é público e clonado por HTTPS, sem exigir chave SSH ou token do GitHub.</li><li>A chave de conexão fica só em ~/.config/project-otg/host.json com permissão 600 (somente seu usuário lê).</li><li>O código temporário expira em 10 minutos, vale para um único uso e nunca passa na URL.</li><li>Para seus projetos privados no Termux, crie uma chave SSH própria no aparelho ou autentique com gh auth login (evite copiar chaves privadas do PC).</li></ul>
            <CodeBlock language="bash" code={cmds.privateReposTip} />
          </More></div>
        </> : <>
          <Step title="Só iniciar ou checar os logs" hint={termux ? 'Se o Termux foi fechado ou o celular reiniciou. Não precisa de código.' : 'Verifica ou reinicia o serviço nesta máquina. Não precisa de código.'}><CodeBlock language="bash" code={cmds.existingStart} /></Step>
          <Step title="Atualizar e reconectar" hint="Atualiza ~/project-otg para a versão mais recente, aplica a chave (chmod 600) e reinicia o serviço.">{needsCode}<CodeBlock language="bash" code={cmds.existingUpdate} /></Step>
          <Step title="Rodar em primeiro plano" hint="Útil para testar ou ver a saída direto no terminal, com o host.json já salvo."><CodeBlock language="bash" code={cmds.existingDirectRun} /></Step>
        </>}
      </Section>
    </Page>
  )
}
