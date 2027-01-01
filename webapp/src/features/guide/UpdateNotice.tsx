import { ArrowUpCircle, ChevronRight, RefreshCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { MachineName } from '@/components/Origin'
import { Hint } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Markdown } from '@/features/chat/Markdown'
import { runOp } from '@/features/ops/run'
import { attempt, copy, openDialog, toast } from '@/features/shell/feedback'
import { machinePath } from '@/features/shell/nav'
import { tr, useT } from '@/lib/i18n'
import { createStore, saved, useStore } from '@/lib/store'
import { when } from '@/lib/time'
import { useMachines, usePerson } from '@/live/machines'
import { isNewer } from '../../../../shared/version'
import type { Updates } from '../../../../shared/guide'
import { administers, updating, useUpdates } from './api'

export const SOURCE = 'https://github.com/gusdslara/project-otg'
const LATER = 'otg-update-later', DAY = 86_400_000
interface Later { version: string; until: number | null }
const readLater = (): Later | undefined => { try { return JSON.parse(saved.get(LATER) ?? 'null') as Later ?? undefined } catch { return undefined } }
const later = createStore<Later | undefined>(readLater())
/** Agora não: amanhã o aviso volta. Pular: só a próxima versão o traz. As duas valem neste navegador; em Ajustes, Sobre, a versão continua lá. */
const putOff = (version: string, until: number | null) => { const value = { version, until }; saved.set(LATER, JSON.stringify(value)); later.set(value) }
export const quiet = (version: string, held: Later | undefined, now = Date.now()) => held?.version === version && (held.until === null || held.until > now)
/** O instalador do painel em Docker, no servidor dele: guarda a cópia, troca e volta sozinho se a versão nova não subir. */
export const dockerCommand = (host: string) => `curl -fsSL -o instalar.sh ${SOURCE}/releases/latest/download/instalar.sh && sh instalar.sh --setup-relay ${host}`

export const showUpdate = (updates: Updates) => openDialog<null>(null, (finish, cancel) => <UpdateDialog updates={updates} close={() => { finish(null); cancel() }} />)

function UpdateDialog({ updates: { version, latest = '', notes, how, machine }, close }: { updates: Updates; close(): void }) {
  const t = useT(), { machines } = useMachines(), here = machines.find(item => item.id === machine)
  const behind = machines.filter(item => item.id !== machine && item.otg && isNewer(latest, item.otg.version))
  const command = dockerCommand(location.hostname)
  const start = async () => {
    close()
    if (await runOp({ id: machine! }, 'otg.update', { version: latest })) updating.set(latest)
  }
  return (
    <Dialog wide title={t('OTG {{version}}', { version: latest })} description={t('Este painel está na {{version}}.', { version })} onClose={close} footer={<>
      <Button variant="ghost" onClick={() => { putOff(latest, null); close() }}>{t('Pular esta versão')}</Button>
      <Button onClick={() => { putOff(latest, Date.now() + DAY); close() }}>{t('Agora não')}</Button>
      {how === 'machine' && machine ? <Button variant="primary" icon={ArrowUpCircle} disabled={here?.state !== 'online'} onClick={() => void start()}>{t('Atualizar agora')}</Button>
        : how === 'docker' ? <Button variant="primary" onClick={() => void copy(command)}>{t('Copiar o comando')}</Button> : <LinkButton variant="primary" href={SOURCE + '/releases/tag/v' + latest} target="_blank" rel="noreferrer">{t('Abrir a página da versão')}</LinkButton>}
    </>}>
      <div className="grid gap-5">
        <section aria-label={t('O que mudou')} className="grid gap-3"><h3 className="font-semibold">{t('O que mudou')}</h3>
          {notes.length ? notes.map(note => <article key={note.version} lang="pt-BR" className="grid gap-1.5 text-sm">{notes.length > 1 ? <h4 className="font-mono text-sm font-semibold">{note.version}</h4> : null}<Markdown text={note.text} /></article>)
            : <Hint>{t('A lista do que mudou não pôde ser lida agora.')} <a className="hit underline" href={SOURCE + '/releases/tag/v' + latest} target="_blank" rel="noreferrer">{t('Ver na página da versão')}</a></Hint>}</section>
        <section aria-label={t('Como atualizar')} className="grid gap-2 border-t pt-4 text-sm">
          <h3 className="font-semibold">{t('Como atualizar')}</h3>
          <p className="text-muted">{how === 'docker' ? t('Rode no servidor do painel. Uma cópia do banco e da configuração é guardada antes e, se a versão nova não subir, a de agora volta sozinha. A página fica fora por alguns segundos.')
            : how === 'machine' ? t('O painel e a máquina são atualizados juntos. Uma cópia é guardada antes e, se a versão nova não ligar, a de agora volta sozinha. Ele fica fora por cerca de um minuto.') : t('Este painel foi instalado à mão. Atualize do mesmo jeito que o instalou, com uma cópia do banco antes.')}</p>
          {how === 'docker' ? <pre tabIndex={0} aria-label={t('Comando de atualização')} className="overflow-x-auto rounded-xl bg-surface-2 p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{command}</pre> : null}
        </section>
        {behind.length ? <section aria-label={t('Máquinas com uma versão anterior')} className="grid gap-1 border-t pt-4 text-sm"><h3 className="font-semibold">{t('Máquinas com uma versão anterior')}</h3><p className="text-muted">{t('Primeiro o painel, depois elas. Cada uma pede a sua confirmação.')}</p>
          <ul className="divide-y">{behind.map(item => <li key={item.id}><a href={'#' + machinePath(item.id, 'ajustes')} onClick={close} className="flex min-h-11 items-center gap-2"><span className="min-w-0 flex-1 truncate"><MachineName machine={item} /></span><span className="font-mono text-xs text-muted">{item.otg!.version}</span><ChevronRight className="size-4 shrink-0 text-muted" aria-hidden /></a></li>)}</ul></section> : null}
      </div>
    </Dialog>
  )
}

/** Na Home de quem administra as máquinas. Só avisa: trocar de versão é sempre uma resposta da pessoa. */
export function UpdateNotice() {
  const t = useT(), { data } = useUpdates(), held = useStore(later), target = useStore(updating)
  // O painel voltou na versão pedida: a página aberta ainda é a anterior.
  if (target && data?.version === target) return <Box title={t('O OTG foi atualizado para a {{version}}', { version: target })} text={t('Recarregue para usar a versão nova.')}><Button variant="primary" icon={RefreshCw} onClick={() => location.reload()}>{t('Recarregar')}</Button></Box>
  if (!data?.latest || quiet(data.latest, held)) return null
  return <Box title={t('O OTG {{version}} saiu', { version: data.latest })} text={t('Veja o que mudou e escolha quando atualizar. Nada é trocado sem você pedir.')}><Button variant="tonal" onClick={() => void showUpdate(data)}>{t('Ver o que mudou')}</Button></Box>
}
const Box = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <section aria-label={title} className="flex flex-wrap items-center gap-3 rounded-xl border bg-surface px-4 py-3"><ArrowUpCircle className="size-5 shrink-0 text-accent" aria-hidden /><p className="min-w-0 flex-1 basis-56 text-sm"><strong className="font-semibold">{title}</strong><span className="block text-muted">{text}</span></p>{children}</section>
)

/** Em Ajustes, Sobre: a versão do painel e perguntar agora. */
export function PanelVersion() {
  const t = useT(), person = usePerson(), { data, look } = useUpdates(), [busy, setBusy] = useState(false)
  if (!data || !administers(person)) return null
  const ask = async () => {
    setBusy(true)
    const found = await attempt(look)
    setBusy(false)
    if (!found) return
    if (found.failed) toast(tr('Não deu para perguntar agora. Confira a internet do servidor do painel.'), 'error')
    else if (found.latest) void showUpdate(found); else toast(tr('O painel já está na versão mais nova.'))
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y py-3 text-sm">
      <p className="min-w-0 flex-1 basis-52"><span className="font-medium">{t('Painel')}</span> <span className="font-mono">{data.version}</span><span className="block text-muted">{data.latest ? t('tem a {{version}}', { version: data.latest }) : data.off ? t('A procura por versões novas está desligada neste painel.') : data.at ? t('é a mais nova') + ' · ' + t('conferido {{when}}', { when: when(data.at) }) : t('ainda não conferido')}</span></p>
      {data.latest ? <Button variant="tonal" icon={ArrowUpCircle} onClick={() => void showUpdate(data)}>{t('Ver o que mudou')}</Button> : null}
      {data.off ? null : <Button icon={RefreshCw} busy={busy} onClick={() => void ask()}>{t('Procurar agora')}</Button>}
    </div>
  )
}
