import { useState } from 'react'
import { Field, Input } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const LEAST = 12
/** De 0 a 3, só para orientar quem digita. Quem recusa senha fraca ou conhecida é o servidor. */
export function strength(value: string): 0 | 1 | 2 | 3 {
  if (value.length < LEAST) return 0
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\d/, /[^\p{L}\d]/u].filter(kind => kind.test(value)).length
  if (new Set(value.toLowerCase()).size < 6) return 1
  const points = Math.min(value.length - LEAST, 12) / 4 + kinds
  return points >= 5 ? 3 : points >= 3 ? 2 : 1
}
/** O campo de uma senha nova, com o medidor. O nome no formulário é "password", ou o que vier em name. */
export function NewPassword({ label, name = 'password', autoFocus }: { label: string; name?: string; autoFocus?: boolean }) {
  const t = useT()
  const [value, setValue] = useState('')
  const level = strength(value), left = LEAST - value.length
  const said = !value ? t('Pelo menos 12 caracteres. Quatro palavras soltas servem bem.') : left > 0 ? t('Faltam {{count}} caracteres.', { count: left }) : level === 1 ? t('Fácil de adivinhar.') : level === 2 ? t('Boa.') : t('Forte.')
  return (
    <Field label={label} hint={<span aria-live="polite">{said}</span>}>
      <Input name={name} type="password" autoComplete="new-password" required minLength={LEAST} maxLength={200} autoFocus={autoFocus} value={value} onChange={event => setValue(event.target.value)} />
      <span aria-hidden className="grid grid-cols-3 gap-1">{[1, 2, 3].map(step => <span key={step} className={cn('h-1 rounded-full transition-colors', level < step ? 'bg-surface-2' : level === 1 ? 'bg-warn' : 'bg-accent')} />)}</span>
    </Field>
  )
}
