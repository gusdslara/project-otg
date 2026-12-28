import phrases from '../../../../shared/i18n/fr/frases.json'

/** Um pedaço só por idioma, com todas as áreas de shared/i18n/fr. */
export default Object.assign({}, ...Object.values(import.meta.glob<Record<string, string>>('../../../../shared/i18n/fr/*.json', { eager: true, import: 'default' }))) as Record<string, string>
/** Os modelos das frases que o servidor já manda prontas (lib/heard). */
export const models = Object.keys(phrases)
