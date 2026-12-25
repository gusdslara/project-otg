import { Bell, BellRing, KeyRound, Lock, LogOut, Monitor, Palette, Plus, SlidersHorizontal, Unplug } from 'lucide-react'
import { useState } from 'react'
import { Badge, Dot, Field, Hint, Input, PageHead, Section, Select, Skeletons, Tabs, Toggle } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { access, logout, unpair } from '@/features/auth/access'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { notifyOn, notifySupported, toggleNotify } from '@/features/shell/notices'
import { Page } from '@/features/shell/Shell'
import { request } from '@/lib/api'
import { useStore } from '@/lib/store'
import { pcFilter, useFleet, useInventory } from '@/live/hooks'
import type { Device } from '@/lib/types'
import { native } from '@/lib/native'
import { DevicesSection } from './DevicesSection'
import { currentTheme, setTheme, type Theme } from './theme'
import { commandVoice, transcriptionVoice } from './voice'

const secrets = [
  { key: 'githubToken', label: 'Token GitHub', hint: 'Escopos repo e project' }, { key: 'claudeKey', label: 'Chave Claude', hint: 'Opcional: usa a conta já conectada no PC' },
  { key: 'geminiKey', label: 'Chave Gemini', hint: 'Para o comando rápido' }, { key: 'openaiKey', label: 'Chave OpenAI', hint: 'Para o comando rápido' },
]

export default function SettingsPage() {
  const fleet = useFleet(true)
  const { passwordLogin } = useStore(access)
  // Qual PC ajustar é escolha desta tela. O filtro do menu não muda aqui: mudá-lo escondia os pedidos dos outros PCs.
  const [chosen, setChosen] = useState(() => pcFilter.get())
  const notify = useStore(notifyOn)
  const [theme, setThemeState] = useState<Theme>(currentTheme)
  const online = fleet.devices.filter(d => !fleet.offline.has(d.id))
  const device = online.find(d => d.id === chosen) ?? online[0]
  const name = (id: string) => fleet.inventories.get(id)?.machine.name ?? fleet.devices.find(d => d.id === id)?.name ?? id
  const managed = passwordLogin || Boolean(native())
  // Dentro do app Android quem avisa é o app (som, vibração e quais situações): o ajuste fica na tela dele.
  const app = native()
  return (
    <Page width="max-w-3xl" className="gap-9">
      <PageHead title="Ajustes" />
      <Section title="Aparência" icon={Palette}>
        <Tabs<Theme> label="Tema" className="sm:w-80" value={theme} onChange={next => { setTheme(next); setThemeState(next) }} items={[{ id: 'system', label: 'Sistema' }, { id: 'light', label: 'Claro' }, { id: 'dark', label: 'Escuro' }]} />
      </Section>
      <Section title="Notificações" icon={Bell}>
        {native() ? <div className="flex flex-wrap items-center justify-between gap-3">
          <Hint className="min-w-0 flex-1 basis-64">Neste celular quem avisa é o app do OTG: quando uma IA termina, falha, fica impedida ou precisa de você. O som, a vibração e o que avisa ficam nos ajustes do app.</Hint>
          {typeof app?.settings === 'function' ? <Button icon={BellRing} onClick={() => app.settings!()}>Avisos do app</Button> : null}
        </div>
          : notifySupported() ? <Toggle label="Avisar neste navegador" hint="Quando uma IA termina, falha, fica impedida ou precisa de você." checked={notify} onChange={() => void attempt(toggleNotify)} />
          : <Hint>Este navegador não oferece notificações.</Hint>}
      </Section>
      <Section title="PCs" icon={Monitor} count={fleet.devices.length} action={managed ? null : <Button size="sm" icon={Plus} onClick={() => access.set(s => ({ ...s, adding: true }))}>Adicionar PC</Button>}>
        <ul className="divide-y border-y">{fleet.devices.map(d => {
          const offline = fleet.offline.has(d.id)
          return <li key={d.id} className="flex min-h-14 flex-wrap items-center gap-3 py-2"><Dot tone={offline ? 'idle' : 'live'} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{name(d.id)}</span><span className="text-xs text-muted">{offline ? 'Offline' : 'Online'} · {d.prefix ? d.id : 'acesso direto'}</span></span>
            <LinkButton size="sm" variant={offline ? 'tonal' : 'ghost'} href={'#/pcs/' + encodeURIComponent(d.id)}>{offline ? 'Como conectar' : 'Instalar ou atualizar'}</LinkButton>
            {managed ? null : <Button size="sm" variant="danger" icon={Unplug} onClick={() => void attempt(async () => { if (await confirmDialog('Desparear ' + name(d.id) + '?', 'Este navegador perde o acesso a esse PC até um novo pareamento.', 'Desparear', true)) await unpair(d) })}>Desparear</Button>}</li>
        })}</ul>
      </Section>
      {fleet.devices.length > 1 ? <Field label="Ajustes do PC" hint="As seções abaixo valem só para este PC."><Select value={device?.id ?? ''} onChange={event => setChosen(event.target.value)}>{fleet.devices.map(d => <option key={d.id} value={d.id} disabled={fleet.offline.has(d.id)}>{name(d.id)}{fleet.offline.has(d.id) ? ' (offline)' : ''}</option>)}</Select></Field> : null}
      {device ? <><DevicesSection key={'a' + device.id} device={device} /><PcSettings key={device.id} device={device} /></> : fleet.loading ? <Skeletons /> : <Hint>Conecte um PC para mudar as integrações e o comportamento dele.</Hint>}
      {native() ? null : <Section title="Acesso" icon={Lock}>
        {passwordLogin ? <div className="flex flex-wrap items-center justify-between gap-3"><Hint>Você entrou com a senha do site. Sair encerra o acesso neste navegador.</Hint><Button variant="danger" icon={LogOut} onClick={() => void attempt(async () => { if (await confirmDialog('Sair do OTG?', 'Você precisará da senha para entrar de novo neste navegador.', 'Sair')) await logout() })}>Sair</Button></div>
          : <div className="flex flex-wrap items-center justify-between gap-3"><Hint>O acesso aos PCs fica cifrado neste navegador com a sua senha.</Hint><Button icon={Lock} onClick={() => location.reload()}>Bloquear navegador</Button></div>}
      </Section>}
    </Page>
  )
}

function PcSettings({ device }: { device: Device }) {
  const { data, refetch } = useInventory(device.id)
  const settings = data?.settings
  const save = (key: string, value: string) => attempt(async () => { await request(device, 'settings', { key, value }); toast('Salvo no PC.'); await refetch(); return true })
  if (!data) return <Skeletons />
  const command = commandVoice(data)
  const transcription = transcriptionVoice(data)
  return (
    <>
      <Section title="Integrações" icon={KeyRound}>
        <Hint>As chaves ficam guardadas em {data.machine.name} e nunca voltam para o navegador.</Hint>
        <div className="grid gap-3">{secrets.map(secret => {
          const on = settings?.configured?.includes(secret.key)
          return <form key={secret.key} className="grid grid-cols-[1fr_auto] items-end gap-2" onSubmit={event => { event.preventDefault(); const form = event.currentTarget; const value = String(new FormData(form).get('value') ?? ''); void attempt(async () => {
            if (!value && !(on && await confirmDialog('Remover ' + secret.label + '?', 'A integração para de funcionar neste PC.', 'Remover', true))) return
            if (await save(secret.key, value)) form.reset()
          }) }}>
            <Field label={secret.label + ' · ' + secret.hint}><Input name="value" type="password" autoComplete="off" placeholder={on ? 'Configurada · digite para trocar' : 'Não configurada'} /></Field><Button type="submit">Salvar</Button></form>
        })}</div>
      </Section>
      <Section title="Comportamento" icon={SlidersHorizontal}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Aprovação do Codex"><Select value={settings?.codexPolicy || 'default'} onChange={event => void save('codexPolicy', event.target.value)}><option value="default">Pedir quando necessário</option><option value="review">Revisar cada comando</option></Select></Field>
          <Field label="IA do comando rápido" hint={command.hint}><Select value={command.value} onChange={event => void save('voiceKind', event.target.value)}>{command.value === 'claude' || command.chooseClaude ? <option value="claude" disabled={!command.chooseClaude}>Claude deste PC</option> : null}<option value="gemini">Gemini</option><option value="openai">OpenAI</option></Select></Field>
          {settings?.autoCards !== undefined ? <Field label="Card automático das conversas" hint="Uma conversa iniciada sem card ganha um no Kanban, com o nome dado pela IA."><Select value={settings.autoCards} onChange={event => void save('autoCards', event.target.value)}><option value="all">Toda conversa nova</option><option value="otg">Só as iniciadas pelo OTG</option><option value="off">Não criar</option></Select></Field> : null}
          {settings?.transcription !== undefined ? <Field label="Transcrição e ditado por voz" hint={transcription.hint}><Select value={transcription.value} onChange={event => void save('transcription', event.target.value === 'auto' ? '' : event.target.value)}><option value="auto">{transcription.auto}</option>{transcription.local === undefined ? null : <option value="local" disabled={!transcription.local}>{transcription.local ? 'Neste PC, sem chave' : 'Neste PC (não instalada)'}</option>}<option value="gemini">Gemini</option><option value="openai">OpenAI</option><option value="off">Desligada</option></Select></Field> : null}
          {settings?.autoResume !== undefined ? <Field label="Depois de reiniciar o OTG" hint="Vale para conversas interrompidas pelo reinício."><Select value={settings.autoResume} onChange={event => void save('autoResume', event.target.value)}><option value="on">Continuar as conversas</option><option value="off">Esperar por mim</option></Select></Field> : null}
        </div>
        <form className="grid grid-cols-[1fr_auto] items-end gap-2" onSubmit={event => { event.preventDefault(); void save('voiceModel', String(new FormData(event.currentTarget).get('model') ?? '')) }}>
          <Field label="Modelo do comando rápido"><Input name="model" key={settings?.voiceModel} defaultValue={settings?.voiceModel ?? ''} placeholder="ex.: gemini-flash-latest" /></Field><Button type="submit">Salvar</Button></form>
        {data.discovering ? <Badge>Procurando sessões…</Badge> : null}
      </Section>
    </>
  )
}
