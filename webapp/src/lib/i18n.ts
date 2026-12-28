import i18next from 'i18next'
import { initReactI18next, useTranslation } from 'react-i18next'
import type { Language } from './contract'
import { saved } from './store'

/**
 * Os textos da tela. A chave é o próprio português: t('Precisa de você'). As traduções ficam em shared/i18n/<idioma>/<área>.json,
 * e pt-BR só tem os plurais. Um teste (i18n.test.ts) falha com chave sem tradução ou texto visível fora de t().
 *
 *   const t = useT()                               // dentro de um componente: a tela troca sozinha com o idioma
 *   t('{{count}} rodando', { count: 3 })           // plural: _one e _other nos quatro idiomas
 *   tr('Salvo.')                                   // fora do React: avisos, diálogos, erros
 *   { label: msg('Painel') }                       // texto de tabela, traduzido depois com t(item.label)
 */
export type Translate = (key: string, params?: Record<string, unknown>) => string
export const LANGUAGES: readonly { id: Language; name: string }[] = [
  { id: 'pt-BR', name: 'Português' }, { id: 'es', name: 'Español' }, { id: 'en', name: 'English' }, { id: 'fr', name: 'Français' },
]
const KEY = 'otg-language'
const plurals = Object.assign({}, ...Object.values(import.meta.glob<Record<string, string>>('../../../shared/i18n/pt-BR/*.json', { eager: true, import: 'default' }))) as Record<string, string>
const packs: Record<Exclude<Language, 'pt-BR'>, () => Promise<{ default: Record<string, string>; models: string[] }>> = {
  es: () => import('./languages/es'), en: () => import('./languages/en'), fr: () => import('./languages/fr'),
}

export const i18n = i18next.createInstance()
void i18n.use(initReactI18next).init({
  lng: 'pt-BR', fallbackLng: 'pt-BR', initAsync: false, resources: { 'pt-BR': { translation: plurals } },
  // Pontos e dois-pontos fazem parte das frases, então não separam nada; e o React já escapa o que desenha.
  keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false }, react: { useSuspense: false },
})

export const tr: Translate = (key, params) => i18n.t(key, params ?? {}) as string
/** Marca um texto de tabela para o teste e para a tradução; devolve o mesmo texto. */
export const msg = (text: string) => text
export const useT = (): Translate => useTranslation(undefined, { i18n }).t as unknown as Translate
export const language = () => i18n.language as Language
export const useLanguage = () => useTranslation(undefined, { i18n }).i18n.language as Language

/** Modelos das frases prontas do servidor, de cada idioma já baixado. Quem usa é lib/heard. */
export const models = new Map<Language, string[]>()

export const isLanguage = (value: unknown): value is Language => LANGUAGES.some(item => item.id === value)
/** O idioma guardado neste navegador ou o primeiro do navegador que o console conhece; senão, inglês. */
export function detectLanguage(wanted: readonly string[] = navigator.languages ?? [navigator.language]): Language {
  const kept = saved.get(KEY)
  if (isLanguage(kept)) return kept
  for (const tag of wanted) {
    const found = LANGUAGES.find(item => item.id.slice(0, 2) === tag.slice(0, 2).toLowerCase())
    if (found) return found.id
  }
  return 'en'
}
/** Troca o idioma da tela sem recarregar. Se o pedaço do idioma não baixar, a tela continua como está e o erro sobe. */
export async function setLanguage(next: Language, keep = true) {
  if (next !== 'pt-BR' && !i18n.hasResourceBundle(next, 'translation')) {
    const pack = await packs[next]()
    models.set(next, pack.models)
    i18n.addResourceBundle(next, 'translation', pack.default)
  }
  await i18n.changeLanguage(next)
  document.documentElement.lang = next
  if (keep) saved.set(KEY, next)
}
