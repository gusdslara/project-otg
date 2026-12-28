import { createStore, saved } from '@/lib/store'

export type Theme = 'system' | 'light' | 'dark'
export const currentTheme = (): Theme => { const value = saved.get('otg-theme'); return value === 'light' || value === 'dark' ? value : 'system' }
/** O tema escolhido, para o menu da conta, a barra lateral e os Ajustes mostrarem o mesmo. */
export const themeStore = createStore<Theme>(currentTheme())
export function applyTheme(theme = currentTheme()) {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
}
export function setTheme(theme: Theme) {
  if (theme === 'system') saved.remove('otg-theme'); else saved.set('otg-theme', theme)
  themeStore.set(theme)
  applyTheme(theme)
}
/** O que está na tela agora, com "Sistema" já resolvido. */
export const isDark = () => { const theme = themeStore.get(); return theme === 'system' ? Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches) : theme === 'dark' }
