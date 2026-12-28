import { useEffect } from 'react'
import { newSession } from '@/features/sessions/NewSession'
import { msg, tr } from '@/lib/i18n'
import { prefs } from '@/lib/prefs'
import { infoDialog } from './feedback'
import { paletteOpen } from './Palette'

/** Um atalho por ação, e todos também têm botão. Os de uma letra dá para desligar em Ajustes. */
export const SHORTCUTS: readonly { keys: string; label: string; letter?: true }[] = [
  { keys: 'Ctrl K', label: msg('Buscar e executar') },
  { keys: 'N', label: msg('Nova sessão'), letter: true },
  { keys: '/', label: msg('Ir para a busca'), letter: true },
  { keys: '?', label: msg('Ver os atalhos'), letter: true },
  { keys: 'Esc', label: msg('Fechar o que está aberto') },
]
export const showShortcuts = () => void infoDialog(tr('Atalhos do teclado'), (
  <dl className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2.5 text-sm">
    {SHORTCUTS.filter(item => !item.letter || prefs.get().letters).map(item => <div key={item.keys} className="contents"><dt><kbd className="rounded-md border bg-surface-2 px-1.5 py-0.5 font-mono text-xs">{item.keys}</kbd></dt><dd>{tr(item.label)}</dd></div>)}
  </dl>
))

/** Digitando, no terminal, na área de trabalho ou com algo aberto por cima, uma letra é só uma letra. */
const busyWith = (target: EventTarget | null) => {
  const element = target instanceof Element ? target : document.activeElement
  return Boolean(element?.closest('input, textarea, select, [contenteditable=""], [contenteditable=true], .xterm, [data-keys]')) || Boolean(document.querySelector('[role=dialog], [role=menu], [role=listbox]'))
}
/** Vai para o campo de busca da página; sem um à vista, abre a busca geral. */
export function focusSearch() {
  const field = [...document.querySelectorAll<HTMLElement>('#conteudo input[type=search]')].find(item => item.offsetParent !== null || !item.checkVisibility || item.checkVisibility())
  if (field) field.focus(); else paletteOpen.set(true)
}
export function useShortcuts(canStart: boolean) {
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') { event.preventDefault(); paletteOpen.set(value => !value); return }
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.defaultPrevented || !prefs.get().letters || busyWith(event.target)) return
      const run = event.key === '/' ? focusSearch : event.key === '?' ? showShortcuts : event.key.toLowerCase() === 'n' && canStart ? () => newSession() : undefined
      if (run) { event.preventDefault(); run() }
    }
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [canStart])
}
