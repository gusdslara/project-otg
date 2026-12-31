import { native, returned, sharedFiles, tell } from '@/lib/native'
import { attempt } from './feedback'
import { goBack } from './nav'
import { receiveShare } from './share'
import { returnOf } from '../../../../shared/signin'

const LAYERS = '[role=dialog], [role=menu]'
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

/** Botão voltar do Android: fecha o que está por cima, depois volta de tela. false: o app decide o que fazer. */
export function handleBack(): boolean {
  if (document.querySelector(LAYERS)) { escape(); return true }
  const closers = document.querySelectorAll<HTMLElement>('[data-back]')
  const last = closers[closers.length - 1]
  if (last) { last.click(); return true }
  if (/^(#\/?)?$/.test(location.hash)) return false
  goBack('/')
  return true
}

/** Fecha diálogos e menus abertos, um por vez, do de cima para o de baixo. */
export async function closeLayers() {
  for (let round = 0; round < 6 && document.querySelector(LAYERS); round++) {
    escape()
    await new Promise(resolve => setTimeout(resolve))
  }
}

export function installBridge() {
  if (!native()) return
  window.otgBack = handleBack
  // Uma notificação tocada com um diálogo aberto: sem fechar antes, a tela nova abriria por baixo dele.
  window.otgOpen = hash => { if (/^#?\//.test(hash)) void closeLayers().then(() => { location.hash = hash.startsWith('#') ? hash : '#' + hash }) }
  // Não espera a escolha do destino: o app só precisa saber que o console recebeu o conteúdo.
  window.otgShare = (value, text) => { void attempt(() => closeLayers().then(() => receiveShare({ files: sharedFiles(value), text: typeof text === 'string' ? text.trim() : '' }))) }
  window.otgReturned = returned
  document.addEventListener('click', event => {
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[target=_blank]')
    if (link && /^(https?|mailto):/.test(link.href) && ((returnOf(link.href) && tell('signIn', link.href)) || tell('openExternal', link.href))) event.preventDefault()
  })
}
