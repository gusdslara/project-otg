import { useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { errorText } from '@/lib/api'

export const text = (data: FormData, key: string) => String(data.get(key) ?? '')
/** Um passo da entrada: título, campos, o erro junto deles e o botão que envia. O que lançar em submit aparece aqui. */
export function AuthForm({ title, lead, action, submit, children, extra }: { title: string; lead?: ReactNode; action: string; submit(data: FormData): Promise<void>; children: ReactNode; extra?: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true); setError('')
    try { await submit(new FormData(form)) }
    catch (failure) { setError(errorText(failure)); form.querySelector<HTMLInputElement>('input[type=password]')?.select() }
    finally { setBusy(false) }
  }
  return (
    <form className="grid gap-4" onSubmit={event => void onSubmit(event)}>
      <div className="grid gap-1"><h1>{title}</h1>{lead ? <p className="text-sm text-muted">{lead}</p> : null}</div>
      {children}
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="flex gap-2"><Button type="submit" variant="primary" busy={busy} className="flex-1">{action}</Button>{extra}</div>
    </form>
  )
}
