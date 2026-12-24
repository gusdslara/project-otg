import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './app'
import { queryClient } from './features/auth/access'
import { applyTheme, setTheme } from './features/settings/theme'
import { installBridge } from './features/shell/bridge'
import { native, nativeSession } from './lib/native'

const wanted = native() ? nativeSession()?.theme : undefined
if (wanted === 'light' || wanted === 'dark' || wanted === 'system') setTheme(wanted)
else applyTheme()
installBridge()
createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}><App /></QueryClientProvider></StrictMode>,
)

if ('serviceWorker' in navigator && !native() && import.meta.env.PROD) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {})
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent<{ type?: string; hash?: string }>) => {
    if (event.data?.type === 'open' && event.data.hash?.startsWith('#/')) location.hash = event.data.hash
  })
}
