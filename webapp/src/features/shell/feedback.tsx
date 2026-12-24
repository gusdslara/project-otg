import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { Field, Input, Textarea } from '@/components/ui/basics'
import { Dialog } from '@/components/ui/dialog'
import { errorText } from '@/lib/api'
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
  setTimeout(() => dismiss(id), tone === 'error' ? 9000 : 6000)
}
/** Executa e mostra o erro como aviso. Devolve undefined quando falhou. */
export async function attempt<T>(action: () => Promise<T>): Promise<T | undefined> {
  try { return await action() } catch (error) { toast(errorText(error), 'error') }
}
export async function copy(text: string, message = 'Copiado.') {
  if (await copyText(text)) toast(message); else toast('Não foi possível copiar.', 'error')
}
const toastIcon = { info: CircleCheck, warn: TriangleAlert, error: CircleAlert }

export function Toasts() {
  const list = useStore(toasts)
  return (
    // No celular os avisos ficam logo abaixo do cabeçalho: embaixo eles cobriam o campo de mensagem e os botões dos diálogos.
    <div aria-live="polite" className="pointer-events-none fixed inset-x-3 top-[calc(3.75rem+env(safe-area-inset-top))] z-70 grid justify-items-end gap-2 lg:left-auto lg:right-4 lg:top-auto lg:bottom-4">
      {list.map(item => {
        const Icon = toastIcon[item.tone]
        return (
          <div key={item.id} role={item.tone === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex w-full max-w-sm animate-pop items-center gap-2.5 rounded-xl border bg-surface py-1.5 pl-3 pr-1.5 text-sm shadow-lift">
            <Icon aria-hidden className={cn('size-4 shrink-0', item.tone === 'info' ? 'text-accent' : item.tone === 'warn' ? 'text-warn' : 'text-danger')} />
            <span className="min-w-0 flex-1">{item.message}</span>
            {item.action ? <Button variant="link" size="sm" onClick={() => { dismiss(item.id); item.action!.run() }}>{item.action.label}</Button> : null}
            <IconButton icon={X} label="Fechar aviso" onClick={() => dismiss(item.id)} />
          </div>
        )
      })}
    </div>
  )
}

// ---------- perguntas ao usuário ----------
interface Ask { id: number; node(close: () => void): ReactNode }
const asks = createStore<Ask[]>([])
function open<T>(empty: T, render: (finish: (value: T) => void, cancel: () => void) => ReactNode): Promise<T> {
  return new Promise(resolve => {
    const id = ++counter
    const finish = (value: T) => { asks.set(list => list.filter(a => a.id !== id)); resolve(value) }
    asks.set(list => [...list, { id, node: () => render(finish, () => finish(empty)) }])
  })
}
export const Dialogs = () => useStore(asks).map(ask => <div key={ask.id}>{ask.node(() => {})}</div>)

export const confirmDialog = (title: string, message: string, confirm = 'Confirmar', danger = false) => open(false, (finish, cancel) => (
  <Dialog title={title} description={message} onClose={cancel} footer={<>
    <Button variant="ghost" onClick={cancel}>Cancelar</Button>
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
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={cancel}>Cancelar</Button><Button type="submit" variant="primary" disabled={!value.trim()}>{options.confirm ?? 'Confirmar'}</Button></div>
      </form>
    </Dialog>
  )
}
export const textDialog = (options: TextOptions) => open<string | null>(null, (finish, cancel) => <TextForm options={options} finish={finish} cancel={cancel} />)
export const chooseDialog = <T,>(title: string, values: T[], label: (value: T) => string) => open<T | null>(null, (finish, cancel) => (
  <Dialog title={title} onClose={cancel}><div className="grid gap-1.5">{values.map((value, index) => <Button key={index} className="justify-start text-left" onClick={() => finish(value)}>{label(value)}</Button>)}</div></Dialog>
))
