import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './app'
import { memory } from './features/auth/access'
import { applyTheme } from './features/settings/theme'
import { installBridge } from './features/shell/bridge'
import { detectLanguage, setLanguage } from './lib/i18n'
import { native } from './lib/native'
import { useStore } from './lib/store'

applyTheme()
installBridge()
/** A memória em uso: a de sempre ou, durante o tutorial, a das máquinas de exemplo. */
function Root() {
  return <QueryClientProvider client={useStore(memory).client}><App /></QueryClientProvider>
}
const root = createRoot(document.getElementById('root')!)
// O idioma chega antes da primeira tela, para ela não piscar em português. Se o pedaço dele não baixar, o português serve.
void setLanguage(detectLanguage(), false).catch(() => {}).then(() => root.render(
  <StrictMode><Root /></StrictMode>,
))

if ('serviceWorker' in navigator && !native() && import.meta.env.PROD) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {})
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<{ type?: string; hash?: string }>) => {
    if (event.data?.type === 'open' && event.data.hash?.startsWith('#/')) location.hash = event.data.hash
  })
}
