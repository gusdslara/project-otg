import { saved } from '@/lib/store'

export type Theme = 'system' | 'light' | 'dark'
export const currentTheme = (): Theme => { const value = saved.get('otg-theme'); return value === 'light' || value === 'dark' ? value : 'system' }
export function applyTheme(theme = currentTheme()) {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
}
export function setTheme(theme: Theme) {
  if (theme === 'system') saved.remove('otg-theme'); else saved.set('otg-theme', theme)
  applyTheme(theme)
}
