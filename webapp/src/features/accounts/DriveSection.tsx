import { ArrowDownToLine, ArrowUpFromLine, ChevronRight, CircleAlert, CircleCheck, Copy, ExternalLink, File, Folder, FolderOpen, HardDrive, LoaderCircle, Plus, RefreshCw, Unplug } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useState, type FormEvent } from 'react'
import { Bar } from '@/components/Meter'
import { Facts, Field, Hint, Input, Section, Select, Skeletons, Toggle } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { Trouble } from '@/features/machines/state'
import { runOp } from '@/features/ops/run'
import { attempt, confirmDialog, copy, toast } from '@/features/shell/feedback'
import { request, said } from '@/lib/api'
import { bytes } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import { can, onReturned } from '@/lib/native'
import { ago, useNow, when } from '@/lib/time'
import { useMachines, type MachineView } from '@/live/machines'
import { returnOf } from '../../../../shared/signin'
import { DRIVE_FOLDERS, DRIVE_ROOT, type DriveMachine, type StorageReport } from '../../../../shared/storage'
import { useFiles, useStorage, useStorageSend } from './data'

/** Um Google Drive para todas as máquinas: conectar, quem já o alcança, os arquivos, as cópias e o espaço das máquinas. */
export function DriveSection() {
  const t = useT(), { data, error, refetch } = useStorage(), [again, setAgain] = useState(false)
  return (
    <Section title={t('Google Drive')} icon={HardDrive}>
      <Hint>{t('Entre uma vez e o Drive vira uma pasta em todas as máquinas, para jogos, cópias, documentos e o que ocupa espaço. O acesso fica no cofre do painel; cada máquina tem só uma chave que o painel pode cortar.')}</Hint>
      {error ? <Trouble error={error} what={t('Não deu para ler o Google Drive.')} retry={refetch} /> : !data ? <Skeletons /> : !data.drive || again || data.drive.state === 'refused' ? <Connect report={data} onDone={() => setAgain(false)} onCancel={again ? () => setAgain(false) : undefined} /> : <Connected report={data} drive={data.drive} onAgain={() => setAgain(true)} />}
    </Section>
  )
}

/** Exemplos do formato, iguais em todo idioma. */
const SAMPLES = { back: 'http://127.0.0.1:53682/?state=…', client: '….apps.googleusercontent.com', path: '/home/…' }
const OpenLink = ({ href }: { href: string }) => { const t = useT(); return <LinkButton size="sm" className="mt-1.5 flex w-fit" href={href} target="_blank" rel="noreferrer" icon={ExternalLink}>{t('Abrir link')}</LinkButton> }
const NEW_APP = 'novo', KEPT = 'guardado'
/** Dois passos: escolher o app do Google e entrar. O Google volta para um endereço que não abre, e ele é colado aqui. */
function Connect({ report, onDone, onCancel }: { report: StorageReport; onDone(): void; onCancel?: () => void }) {
  const t = useT(), send = useStorageSend(), { machines } = useMachines()
  const apps = report.machines.flatMap(({ id, apps = [] }) => apps.map(app => ({ ...app, pc: id, machine: machines.find(item => item.id === id)?.name ?? id })))
  const [source, setSource] = useState<string>(), chosen = source ?? (report.app ? KEPT : apps[0] ? apps[0].pc + '|' + apps[0].name : NEW_APP)
  const [id, setId] = useState(''), [secret, setSecret] = useState(''), [url, setUrl] = useState(''), [answer, setAnswer] = useState(''), [busy, setBusy] = useState(false)
  const work = async (action: () => Promise<void>) => { setBusy(true); try { await attempt(action) } finally { setBusy(false) } }
  const begin = (event: FormEvent) => { event.preventDefault(); void work(async () => {
    const cut = chosen.indexOf('|'), body = chosen === KEPT ? {} : chosen === NEW_APP ? { id: id.trim(), secret: secret.trim() } : { from: chosen.slice(0, cut), name: chosen.slice(cut + 1) }
    setUrl((await send<{ url: string }>('storage/begin', body)).url); setAnswer('')
  }) }
  const conclude = (address: string) => work(async () => { await send('storage/finish', { answer: address }); toast(tr('Google Drive conectado. As máquinas estão se preparando.')); setSecret(''); onDone() })
  const finish = (event: FormEvent) => { event.preventDefault(); void conclude(answer.trim()) }
  // No app, a página do Google volta para ele, e não há o que copiar.
  const alone = Boolean(returnOf(url)) && can('signIn'), arrived = useEffectEvent((address: string) => { void conclude(address) })
  useEffect(() => url ? onReturned(url, arrived) : undefined, [url])
  const paste = <div className="grid gap-3"><p>{t('No fim o navegador mostra uma página que não abre, em 127.0.0.1. É assim mesmo: copie o endereço inteiro dela.')}</p>
    <Field label={t('Endereço da página que não abriu')}><Input value={answer} onChange={event => setAnswer(event.target.value)} placeholder={SAMPLES.back} autoComplete="off" spellCheck={false} required /></Field></div>
  const connect = <Button type="submit" variant="primary" className="justify-self-start" busy={busy} disabled={!answer.trim()}>{t('Conectar')}</Button>
  return (
    <div className="grid gap-4">
      {report.drive?.state === 'refused' ? <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{t('O Google não aceita mais o acesso de {{account}}. Conecte de novo. Se isso acontece toda semana, o app do Google está em teste: publique-o em Público-alvo, no console do Google.', { account: report.drive.account })}</p> : null}
      {url ? (
        <form className="grid gap-4" onSubmit={finish}>
          <ol className="grid list-decimal gap-3 pl-5 text-sm">
            <li><span className="grid justify-items-start gap-1.5">{t('Abra a página do Google, escolha a conta e aceite o acesso ao Drive.')}<LinkButton href={url} target="_blank" rel="noreferrer" variant="tonal" icon={ExternalLink}>{t('Entrar no Google')}</LinkButton></span></li>
            {alone ? <li role="status">{busy ? t('Conferindo a sua conta…') : t('No fim você volta para cá e a conta entra sozinha.')}</li> : <li>{paste}</li>}
          </ol>
          {alone ? <details className="text-sm"><summary className="min-h-11 content-center text-muted underline underline-offset-4">{t('Entrou em outro aparelho?')}</summary><div className="grid gap-3">{paste}{connect}</div></details> : null}
          <div className="flex flex-wrap gap-2">{alone ? null : connect}<Button variant="ghost" onClick={() => setUrl('')}>{t('Voltar')}</Button></div>
        </form>
      ) : (
        <form className="grid gap-4" onSubmit={begin}>
          {report.app || apps.length ? <Field label={t('App do Google')} hint={t('É a identificação que o Google pede. Você só a cria uma vez.')}><Select value={chosen} onChange={event => setSource(event.target.value)}>
            {report.app ? <option value={KEPT}>{t('O último que usei ({{tail}}…)', { tail: report.app.tail })}</option> : null}
            {apps.map(app => <option key={app.pc + app.name} value={app.pc + '|' + app.name}>{t('{{name}}, do rclone de {{machine}} ({{tail}}…)', { name: app.name, machine: app.machine, tail: app.tail })}</option>)}
            <option value={NEW_APP}>{t('Outro app')}</option>
          </Select></Field> : null}
          {chosen === NEW_APP ? <>
            <details className="text-sm" open={!apps.length && !report.app}><summary className="min-h-11 content-center font-medium">{t('Como criar o app do Google')}</summary>
              <ol className="grid list-decimal gap-3 pl-5 text-muted">
                <li>{t('No console do Google Cloud, crie um projeto e ative a API do Google Drive.')}<OpenLink href="https://console.cloud.google.com/apis/library/drive.googleapis.com" /></li>
                <li>{t('Em Público-alvo, publique o app. Em teste, o acesso vence a cada 7 dias.')}<OpenLink href="https://console.cloud.google.com/auth/audience" /></li>
                <li>{t('Em Clientes, crie um do tipo App para computador e copie o ID e a chave secreta.')}<OpenLink href="https://console.cloud.google.com/auth/clients" /></li>
              </ol></details>
            <Field label={t('ID do cliente')}><Input value={id} onChange={event => setId(event.target.value)} placeholder={SAMPLES.client} autoComplete="off" spellCheck={false} required /></Field>
            <Field label={t('Chave secreta do cliente')} hint={t('Fica fechada no cofre do painel e não aparece de novo.')}><Input type="password" value={secret} onChange={event => setSecret(event.target.value)} autoComplete="off" required /></Field>
          </> : null}
          <div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" busy={busy}>{t('Conectar o Google Drive')}</Button>{onCancel ? <Button variant="ghost" onClick={onCancel}>{t('Cancelar')}</Button> : null}</div>
        </form>
      )}
    </div>
  )
}

function Connected({ report, drive, onAgain }: { report: StorageReport; drive: NonNullable<StorageReport['drive']>; onAgain(): void }) {
  const t = useT(), send = useStorageSend(), now = useNow(30), { backup } = report
  const leave = () => attempt(async () => {
    if (!await confirmDialog(tr('Desconectar o Google Drive?'), tr('Todas as máquinas perdem o acesso na hora, e os atalhos do que foi levado param de abrir. Nada é apagado do Drive.'), tr('Desconectar'), true)) return
    await send('storage', undefined, 'DELETE')
  })
  const open = (enabled: boolean) => attempt(async () => {
    if (enabled && !await confirmDialog(tr('Abrir os lançamentos para todos?'), tr('Qualquer pessoa com o endereço baixa o que estiver em {{folder}}. As outras pastas continuam fechadas.', { folder: DRIVE_ROOT + '/' + DRIVE_FOLDERS.releases }), tr('Abrir'))) return
    await send('storage', { enabled }, 'PATCH')
  })
  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <Facts items={[
          [t('Conta'), drive.account],
          [t('Espaço'), drive.used === null ? '' : <span key="space" className="grid max-w-72 gap-1.5"><span className="tabular-nums">{drive.total ? t('{{used}} de {{total}}', { used: bytes(drive.used), total: bytes(drive.total) }) : bytes(drive.used)}</span>{drive.total ? <Bar percent={drive.used / drive.total * 100} /> : null}</span>],
          [t('Cópia do painel'), backup?.why ? <span key="why" className="text-warn">{said(backup.why)}</span> : backup?.at ? t('{{when}}. Uma por dia, com as conversas de cada máquina.', { when: when(backup.at) }) : t('Vai junto com a próxima cópia do dia.')],
        ]} />
        <div className="flex flex-wrap gap-2"><LinkButton size="sm" href={drive.link} target="_blank" rel="noreferrer" icon={ExternalLink}>{t('Abrir no Drive')}</LinkButton><Button size="sm" icon={RefreshCw} onClick={onAgain}>{t('Trocar a conta')}</Button><Button size="sm" variant="danger" icon={Unplug} onClick={() => void leave()}>{t('Desconectar')}</Button></div>
      </div>
      <section className="grid gap-2" aria-label={t('Nas máquinas')}><h3>{t('Nas máquinas')}</h3><ul className="divide-y border-y">{report.machines.map(item => <MachineDrive key={item.id} item={item} now={now} />)}</ul></section>
      <Files isPublic={report.public} />
      <Toggle label={t('Endereço público para os lançamentos')} hint={t('Para sites e launchers baixarem APKs e instaladores da pasta {{folder}}. Nunca ponha jogos com direitos de terceiros lá.', { folder: DRIVE_FOLDERS.releases })} checked={report.public} onChange={value => void open(value)} />
    </div>
  )
}

const states = { ready: CircleCheck, preparing: LoaderCircle, failed: CircleAlert, away: CircleAlert, old: CircleAlert }
function MachineDrive({ item, now }: { item: DriveMachine; now: number }) {
  const t = useT(), send = useStorageSend(), machine = useMachines().machines.find(found => found.id === item.id), [space, setSpace] = useState(false), Icon = states[item.state]
  if (!machine) return null
  const line = item.state === 'ready' ? item.path ? t('Pasta {{path}}', { path: item.path }) : t('Pelo rclone, com o nome otg:') : item.state === 'preparing' ? t('Preparando…') : item.state === 'away' ? t('Sem conexão. Ela se prepara quando voltar.') : item.state === 'old' ? t('Atualize o OTG desta máquina para usar.') : item.why ? said(item.why) : t('Não deu para preparar o Drive nesta máquina.')
  return (
    <li className="grid gap-3 py-3" aria-label={machine.name}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Icon className={item.state === 'ready' ? 'size-4 shrink-0 text-accent' : item.state === 'preparing' ? 'size-4 shrink-0 text-muted motion-safe:animate-spin' : 'size-4 shrink-0 text-warn'} aria-hidden />
        <span className="grid min-w-0 flex-1 basis-52 text-sm"><span className="font-medium">{machine.name}</span><span className="text-muted [overflow-wrap:anywhere]">{line}{item.state === 'ready' && item.seenAt ? ' · ' + t('usou {{when}}', { when: ago(item.seenAt, now) }) : ''}</span></span>
        {item.state === 'ready' ? <Button size="sm" aria-expanded={space} onClick={() => setSpace(!space)}>{t('Liberar espaço')}</Button> : null}
        {item.state === 'failed' ? <Button size="sm" variant="tonal" onClick={() => void attempt(() => send('storage/machines', { machine: item.id }))}>{t('Preparar de novo')}</Button> : null}
      </div>
      {space ? <Room machine={machine} /> : null}
    </li>
  )
}

interface Found { items: { path: string; bytes: number }[]; moved: { path: string; bytes: number; at: number }[] }
/** O que é grande nesta máquina e pode ir para o Drive, e o que já foi. */
function Room({ machine }: { machine: MachineView }) {
  const t = useT(), [found, setFound] = useState<Found>(), [busy, setBusy] = useState(false), [path, setPath] = useState('')
  const look = useCallback(async () => { setBusy(true); try { await attempt(async () => { const device = liveFor(machine.id)?.device; if (!device) throw new Error(tr('Máquina sem conexão.')); setFound(await request<Found>(device, 'storage', { action: 'space' }, { timeout: 100_000 })) }) } finally { setBusy(false) } }, [machine.id])
  // O que terminou de ir ou de voltar muda a lista que está na tela.
  useEffect(() => liveFor(machine.id)?.on(event => { if (event.type === 'task' && event.task.op.startsWith('drive.') && event.task.state === 'done') void look() }), [machine.id, look])
  const take = (path: string) => void runOp(machine, 'drive.offload', { path }), bring = (path: string) => void runOp(machine, 'drive.recall', { path })
  const row = (item: { path: string; bytes: number }, back?: boolean) => (
    <li key={item.path} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm"><span className="min-w-0 flex-1 basis-32 font-mono text-[0.8rem] [overflow-wrap:anywhere]">{item.path}</span><span className="tabular-nums text-muted">{bytes(item.bytes)}</span>
      <Button size="sm" icon={back ? ArrowDownToLine : ArrowUpFromLine} aria-label={back ? t('Trazer {{path}} de volta', { path: item.path }) : t('Levar {{path}} para o Drive', { path: item.path })} onClick={() => back ? bring(item.path) : take(item.path)}>{back ? t('Trazer de volta') : t('Levar')}</Button></li>)
  return (
    <div className="grid gap-4 rounded-lg bg-surface-2/60 p-3">
      <Hint>{t('O que você levar é copiado, conferido e só então apagado daqui. No lugar fica um atalho, ou uma nota quando a pasta vai compactada.')}</Hint>
      {found ? <>
        {found.items.length ? <section aria-label={t('O que mais ocupa')}><h4 className="text-sm font-medium">{t('O que mais ocupa')}</h4><ul className="divide-y">{found.items.map(item => row(item))}</ul></section> : <Hint>{t('Nada acima de 200 MB que possa sair daqui.')}</Hint>}
        {found.moved.length ? <section aria-label={t('Já no Drive')}><h4 className="text-sm font-medium">{t('Já no Drive')}</h4><ul className="divide-y">{found.moved.map(item => row(item, true))}</ul></section> : null}
      </> : null}
      <div className="flex flex-wrap items-end gap-2"><Button size="sm" busy={busy} onClick={() => void look()}>{found ? t('Procurar de novo') : t('Procurar o que é grande')}</Button></div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); take(path.trim()) }}><Field label={t('Ou diga a pasta ou o arquivo')} className="min-w-0 flex-1 basis-60"><Input value={path} onChange={event => setPath(event.target.value)} placeholder={SAMPLES.path} autoComplete="off" spellCheck={false} required /></Field><Button type="submit" icon={Plus}>{t('Levar')}</Button></form>
    </div>
  )
}

function Files({ isPublic }: { isPublic: boolean }) {
  const t = useT(), [path, setPath] = useState<string>(DRIVE_ROOT), { data, error, refetch } = useFiles(path), parts = path ? path.split('/') : []
  return (
    <section className="grid gap-2" aria-label={t('Arquivos do Drive')}>
      <h3>{t('Arquivos do Drive')}</h3>
      <nav aria-label={t('Pasta aberta')} className="flex flex-wrap items-center gap-x-1 text-sm">{[t('Meu Drive'), ...parts].map((name, index) => <span key={index} className="flex min-w-0 items-center gap-1">{index ? <ChevronRight className="size-3.5 shrink-0 text-muted" aria-hidden /> : null}<Button variant="link" size="sm" className="max-w-56 truncate px-1" aria-current={index === parts.length ? 'page' : undefined} onClick={() => setPath(parts.slice(0, index).join('/'))}>{name}</Button></span>)}</nav>
      {error ? <Trouble error={error} what={t('Não deu para ler esta pasta.')} retry={refetch} /> : !data ? <Skeletons /> : data.items.length ? <ul className="divide-y border-y">{data.items.map(item => (
        <li key={item.id} className="flex min-h-11 items-center gap-2.5 text-sm">
          {item.folder ? <Folder className="size-4 shrink-0 text-muted" aria-hidden /> : <File className="size-4 shrink-0 text-muted" aria-hidden />}
          {item.folder ? <Button variant="link" className="min-w-0 flex-1 justify-start truncate px-0 text-ink" onClick={() => setPath([...parts, item.name].join('/'))}>{item.name}</Button> : <a className="hit min-w-0 flex-1 truncate" href={item.link} target="_blank" rel="noreferrer">{item.name}</a>}
          {item.bytes === null ? null : <span className="shrink-0 tabular-nums text-muted">{bytes(item.bytes)}</span>}
          {data.address && isPublic && !item.folder ? <Button size="icon" variant="ghost" icon={Copy} aria-label={t('Copiar o endereço de {{name}}', { name: item.name })} onClick={() => void copy(data.address + encodeURIComponent(item.name))} /> : null}
        </li>))}</ul> : <Hint className="flex items-center gap-2 py-2"><FolderOpen className="size-4" aria-hidden />{t('Pasta vazia. O que você puser nela aparece em todas as máquinas.')}</Hint>}
      {data?.cut ? <Hint>{t('Aqui estão os primeiros 200. Abra no Drive para ver todos.')}</Hint> : null}
    </section>
  )
}
