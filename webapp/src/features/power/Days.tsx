import { cn } from '@/lib/utils'
import { dayNames, EVERY_DAY } from './rule'

/** Cabe também a hora com AM e PM, que o navegador escreve no idioma dele. */
export const HOUR_BOX = 'w-33 min-w-0 px-2.5'
/** Os sete dias, cada um um botão que liga e desliga. */
export function Days({ value, onChange, label }: { value: number[]; onChange(days: number[]): void; label: string }) {
  const short = dayNames(), long = dayNames('long')
  return <div role="group" aria-label={label} className="grid w-full grid-cols-4 gap-1 sm:flex sm:w-auto">{EVERY_DAY.map(day => { const on = value.includes(day); return <button key={day} type="button" aria-pressed={on} aria-label={long[day]} onClick={() => onChange(on ? value.filter(item => item !== day) : [...value, day].sort())} className={cn('min-h-8 min-w-11 rounded-lg border px-1.5 text-[0.8rem] pointer-coarse:min-h-11', on ? 'border-accent bg-accent-soft font-medium' : 'border-control text-muted hover:text-ink')}>{short[day]}</button> })}</div>
}
