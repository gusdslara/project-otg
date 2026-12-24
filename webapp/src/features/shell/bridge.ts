import { newSession } from '@/features/sessions/NewSession'
import { native, sharedFiles, tell } from '@/lib/native'
import { goBack } from './nav'

/** Botão voltar do Android: fecha o que está por cima, depois volta de tela. false: o app decide o que fazer. */
export function handleBack(): boolean {
  if (document.querySelector('[role=dialog], [role=menu]')) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    return true
  }
  const closers = document.querySelectorAll<HTMLElement>('[data-back]')
  const last = closers[closers.length - 1]
  if (last) { last.click(); return true }
  if (/^(#\/?)?$/.test(location.hash)) return false
  goBack('/')
  return true
}

export function installBridge() {
  if (!native()) return
  window.otgBack = handleBack
  window.otgOpen = hash => { if (/^#?\//.test(hash)) location.hash = hash.startsWith('#') ? hash : '#' + hash }
  window.otgShare = value => { const files = sharedFiles(value); if (files.length) newSession({ files }) }
  document.addEventListener('click', event => {
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[target=_blank]')
    if (link && /^(https?|mailto):/.test(link.href) && tell('openExternal', link.href)) event.preventDefault()
  })
}
