import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { Field, Input, Textarea } from '@/components/ui/basics'
import { Dialog } from '@/components/ui/dialog'
import { ApiError, errorText, problemOf } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { tell } from '@/lib/native'
import { createStore, useStore } from '@/lib/store'
import { cn, copyText } from '@/lib/utils'

// ---------- avisos ----------
type ToastTone = 'info' | 'warn' | 'error'
interface Toast { id: number; message: string; tone: ToastTone; action?: { label: string; run(): void } }
const toasts = createStore<Toast[]>([])
let counter = 0
const dismiss = (id: number) => toasts.set(list => list.filter(t => t.id !== id))
export function toast(message: string, tone: ToastTone = 'info', action?: Toast['action']) {
  const id = ++counter
  if (tone !== 'warn') tell('haptic', tone === 'error' ? 'error' : 'success')
  // O mesmo aviso de novo toma o lugar do anterior, em vez de empilhar duas caixas iguais.
  toasts.set(list => [...list.filter(t => t.message !== message).slice(-3), { id, message, tone, action }])
  // Com um botão (Desfazer), o aviso fica o tempo que ainda dá para desfazer (machines/alerts.ts).
  setTimeout(() => dismiss(id), tone === 'error' ? 9000 : action ? 8000 : 6000)
}
/** Quem recebe "Pedir acesso" (F/shell/request-access). Fica fora daqui porque os avisos não sabem quem está usando. */
let accessRequest: ((error: ApiError) => void) | undefined
export const onAccessRequest = (handler: typeof accessRequest) => { accessRequest = handler }
/** Executa e mostra o erro como aviso. Devolve undefined quando falhou. Desistir da senha não é erro: não avisa nada. */
export async function attempt<T>(action: () => Promise<T>): Promise<T | undefined> {
  try { return await action() }
  catch (error) {
    if (error instanceof ApiError && error.body.cancelled) return
    const ask = accessRequest
    toast(errorText(error), 'error', ask && error instanceof ApiError && problemOf(error) === 'capability' && error.machine ? { label: tr('Pedir acesso'), run: () => ask(error) } : undefined)
  }
}
export async function copy(text: string, message = tr('Copiado.')) {
  if (await copyText(text)) toast(message); else toast(tr('Não foi possível copiar.'), 'error')
}
const toastIcon = { info: CircleCheck, warn: TriangleAlert, error: CircleAlert }

export function Toasts() {
  const t = useT()
  const list = useStore(toasts)
  return (
    // No celular os avisos ficam logo abaixo do cabeçalho: embaixo eles cobriam o campo de mensagem e os botões dos diálogos.
    // No computador ficam no canto de baixo, e sobem quando ali estão o campo de mensagem ou os botões do painel lateral.
    <div aria-live="polite" className="pointer-events-none fixed inset-x-3 top-[calc(5.5rem+env(safe-area-inset-top))] z-70 grid justify-items-end gap-2 lg:left-auto lg:right-4 lg:top-auto lg:bottom-4 lg:[body:has([data-composer],[data-sheet]_footer)_&]:bottom-36">
      {list.map(item => {
        const Icon = toastIcon[item.tone]
        return (
          <div key={item.id} role={item.tone === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex w-full max-w-sm animate-pop items-center gap-2.5 rounded-xl border bg-surface py-1.5 pl-3 pr-1.5 text-sm shadow-lift">
            <Icon aria-hidden className={cn('size-4 shrink-0', item.tone === 'info' ? 'text-accent' : item.tone === 'warn' ? 'text-warn' : 'text-danger')} />
            <span className="min-w-0 flex-1">{item.message}</span>
            {item.action ? <Button variant="link" size="sm" onClick={() => { dismiss(item.id); item.action!.run() }}>{item.action.label}</Button> : null}
            <IconButton icon={X} label={t('Fechar aviso')} onClick={() => dismiss(item.id)} />
          </div>
        )
      })}
    </div>
  )
}

// ---------- perguntas ao usuário ----------
interface Ask { id: number; node(close: () => void): ReactNode }
const asks = createStore<Ask[]>([])
/** Uma janela que devolve um valor; fechar sem escolher devolve `empty`. */
export function openDialog<T>(empty: T, render: (finish: (value: T) => void, cancel: () => void) => ReactNode): Promise<T> {
  return new Promise(resolve => {
    const id = ++counter
    const finish = (value: T) => { asks.set(list => list.filter(a => a.id !== id)); resolve(value) }
    asks.set(list => [...list, { id, node: () => render(finish, () => finish(empty)) }])
  })
}
export const Dialogs = () => useStore(asks).map(ask => <div key={ask.id}>{ask.node(() => {})}</div>)

export const confirmDialog = (title: string, message: string, confirm = tr('Confirmar'), danger = false) => openDialog(false, (finish, cancel) => (
  <Dialog title={title} description={message} onClose={cancel} footer={<>
    <Button variant="ghost" onClick={cancel}>{tr('Cancelar')}</Button>
    <Button variant={danger ? 'solidDanger' : 'primary'} onClick={() => finish(true)}>{confirm}</Button></>} />
))
interface TextOptions { title: string; label: string; value?: string; multiline?: boolean; confirm?: string; hint?: string; password?: boolean; placeholder?: string }
function TextForm({ options, finish, cancel }: { options: TextOptions; finish(value: string): void; cancel(): void }) {
  const [value, setValue] = useState(options.value ?? '')
  const props = { value, placeholder: options.placeholder, onChange: (event: { target: { value: string } }) => setValue(event.target.value), autoFocus: true }
  return (
    <Dialog title={options.title} onClose={cancel}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (value.trim()) finish(options.password ? value : value.trim()) }}>
        <Field label={options.label} hint={options.hint}>
          {options.multiline ? <Textarea rows={5} {...props} /> : <Input type={options.password ? 'password' : 'text'} autoComplete={options.password ? 'current-password' : 'off'} {...props} />}
        </Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={cancel}>{tr('Cancelar')}</Button><Button type="submit" variant="primary" disabled={!value.trim()}>{options.confirm ?? tr('Confirmar')}</Button></div>
      </form>
    </Dialog>
  )
}
export const textDialog = (options: TextOptions) => openDialog<string | null>(null, (finish, cancel) => <TextForm options={options} finish={finish} cancel={cancel} />)
/** Uma janela só para ler, como a lista de atalhos. */
export const infoDialog = (title: string, content: ReactNode) => openDialog(null, (_finish, cancel) => <Dialog title={title} onClose={cancel}>{content}</Dialog>)
export const chooseDialog = <T,>(title: string, values: T[], label: (value: T) => string) => openDialog<T | null>(null, (finish, cancel) => (
  <Dialog title={title} onClose={cancel}><div className="grid gap-1.5">{values.map((value, index) => <Button key={index} className="justify-start text-left" onClick={() => finish(value)}>{label(value)}</Button>)}</div></Dialog>
))
