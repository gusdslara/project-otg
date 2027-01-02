import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import table from '../../../shared/situations.json'
import { gaps, textsOf, type Pack } from '@/test/texts'
import { ROLES } from './contract'
import { detectLanguage, language, LANGUAGES, setLanguage, tr } from './i18n'

const root = join(import.meta.dirname, '..'), folder = join(root, '../../shared/i18n')
const AREAS = ['casca', 'painel', 'sessoes', 'conversa', 'kanban', 'projetos', 'maquina', 'ferramentas', 'terminal', 'tela', 'contas', 'instalar', 'uso', 'financeiro', 'nuvem', 'energia', 'dev', 'sempre', 'guia', 'servidor', 'github', 'frases']
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.test\.|^test[\\/]/.test(name)
  // As cores do build: um erro ali é de quem compila, não da tela.
  && !name.endsWith('tones.ts')).sort()
const texts = files.map(name => ({ name, ...textsOf(name, readFileSync(join(root, name), 'utf8')) }))
const area = (id: string, name: string): Pack => JSON.parse(readFileSync(join(folder, id, name + '.json'), 'utf8')) as Pack
const pack = (id: string): Pack => Object.assign({}, ...AREAS.map(name => area(id, name))) as Pack
/** Textos que chegam à tela por uma tabela de fora do console. */
const tables = [...Object.values(table.situations).flatMap(item => [item.label, item.short]), ...Object.values(table.tests).map(item => item.label), ...Object.values(ROLES).map(item => item.label)]
const used = { keys: [...texts.flatMap(item => item.keys), ...tables.map(text => ({ text, at: 'shared' }))], plurals: texts.flatMap(item => item.plurals) }
const others = LANGUAGES.map(item => item.id).filter(id => id !== 'pt-BR')

describe('textos da tela', () => {
  it.each(others)('toda chave tem tradução em %s', id => expect(gaps(used, pack(id))).toEqual([]))
  it('o português tem as duas formas de cada plural', () => expect(gaps({ keys: [], plurals: used.plurals }, pack('pt-BR'))).toEqual([]))
  it('apagar uma tradução derruba a conferência', () => {
    const full = pack('en')
    const without = (key: string) => Object.fromEntries(Object.entries(full).filter(([name]) => name !== key))
    expect(gaps(used, without('Painel')).join()).toMatch(/^Painel /)
    expect(gaps(used, without('{{count}} rodando_one')).join()).toMatch(/^\{\{count\}\} rodando_one /)
    expect(gaps(used, { ...full, '{{index}} de {{total}}': '{{index}} of all' }).join()).toContain('parâmetros diferentes')
  })
  it('nenhum texto visível fica fora de t()', () => expect(texts.filter(item => !item.pending).flatMap(item => item.loose.map(({ text, at }) => at + '  ' + text))).toEqual([]))
  it('a marca de pendente sai do arquivo que já foi traduzido', () => expect(texts.filter(item => item.pending && !item.loose.length).map(item => item.name)).toEqual([]))
  it('não sobra tradução de texto que saiu da tela', () => {
    const known = new Set([...used.keys.map(item => item.text), ...used.plurals.flatMap(({ text }) => [text + '_one', text + '_other'])])
    // Os textos do servidor vêm de src/, que tem o teste dele.
    for (const id of others) expect(AREAS.filter(name => name !== 'servidor' && name !== 'frases').flatMap(name => Object.keys(area(id, name)).filter(key => !known.has(key)).map(key => id + '/' + name + ': ' + key))).toEqual([])
  })
  it('a mesma chave em duas áreas diz a mesma coisa', () => {
    for (const id of others) {
      const seen: Pack = {}
      for (const name of AREAS) for (const [key, text] of Object.entries(area(id, name))) { expect(seen[key] ?? text, id + ': ' + key).toBe(text); seen[key] = text }
    }
  })
})

describe('achar texto fora de t()', () => {
  const loose = (source: string) => textsOf('Tela.tsx', source).loose.map(item => item.text)
  it('vê texto solto, atributo lido em voz alta e frase no meio do código', () => {
    expect(loose('const a = <p>Nova sessão</p>')).toEqual(['Nova sessão'])
    expect(loose('const a = <IconButton label="Fechar" />')).toEqual(['Fechar'])
    expect(loose('toast(ok ? "Salvo." : "Falhou.")')).toEqual(['Salvo.', 'Falhou.'])
    expect(loose('const a = { hint: "Só lê o plano" }')).toEqual(['Só lê o plano'])
  })
  it('não confunde com classe, endereço, comando ou texto já marcado', () => {
    expect(loose('const a = <p className="grid gap-2" data-tone="muted">{t("Nova sessão")}</p>')).toEqual([])
    expect(loose('const a = <code>bun run test</code>, b = { label: msg("Painel") }')).toEqual([])
  })
})

describe('idioma', () => {
  afterEach(() => setLanguage('pt-BR', false))
  it('troca sem recarregar, com plural de cada língua, e fica guardado', async () => {
    expect([tr('Sessões'), tr('{{count}} sessões', { count: 1 }), tr('{{count}} sessões', { count: 3 })]).toEqual(['Sessões', '1 sessão', '3 sessões'])
    await setLanguage('en')
    expect([language(), document.documentElement.lang, tr('Sessões'), tr('{{count}} sessões', { count: 1 })]).toEqual(['en', 'en', 'Sessions', '1 session'])
    expect(detectLanguage(['pt-BR'])).toBe('en')
    await setLanguage('fr', false)
    expect(tr('{{count}} projetos', { count: 2 })).toBe('2 projets')
  })
  it('começa no idioma do navegador; sem um conhecido, em inglês', () => {
    expect([detectLanguage(['pt-PT']), detectLanguage(['es-MX', 'en']), detectLanguage(['de', 'fr-CA']), detectLanguage(['ja'])]).toEqual(['pt-BR', 'es', 'fr', 'en'])
  })
  it('um texto sem tradução aparece em português, nunca vazio', async () => {
    await setLanguage('es', false)
    expect(tr('Texto que ninguém traduziu ainda')).toBe('Texto que ninguém traduziu ainda')
  })
})
