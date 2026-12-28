/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import table from '../../../shared/situations.json'
import { contrast, parseColor, tint, tokens, type Rgb } from '@/test/color'
import { tonesCss } from './tones'

// O Vitest esvazia qualquer import de CSS, então o arquivo é lido do disco.
const css = readFileSync(fileURLToPath(import.meta.resolve('../index.css')), 'utf8')
const themes = ['light', 'dark'] as const
const surfaces = ['bg', 'side', 'surface', 'surface-2'] as const
const mix = (a: Rgb, b: Rgb, share: number): Rgb => a.map((value, i) => value * share + b[i]! * (1 - share)) as Rgb
/** A porcentagem de color-mix que index.css usa para uma cor derivada. Definida em mais de um lugar, tem de ser a mesma conta. */
const share = (name: string) => {
  const all = [...css.matchAll(new RegExp('--' + name + ':\\s*([^;]+);', 'g'))].map(found => found[1]!)
  const [first] = all, percent = /^color-mix\(in srgb, var\(--[\w-]+\) (\d+)%/.exec(first ?? '')
  if (!percent || all.some(value => value !== first)) throw new Error('index.css tem de definir --' + name + ' com uma só conta de color-mix(in srgb, ...): ' + all.join(' | '))
  return Number(percent[1]) / 100
}

describe('tons de estado', () => {
  it('o CSS gerado tem uma regra por tom, com a cor clara e a escura da tabela', () => {
    const text = tonesCss(table.tones)
    for (const [name, color] of Object.entries(table.tones)) expect(text).toContain("[data-tone='" + name + "']{--tone:light-dark(" + color.light + ',' + color.dark + ')}')
    expect(text.trim().split('\n')).toHaveLength(Object.keys(table.tones).length)
  })
  it('recusa uma cor ou um nome que quebraria o CSS', () => {
    expect(() => tonesCss({ busy: { light: 'red', dark: '#000000' } })).toThrow(/Cor inválida/)
    expect(() => tonesCss({ 'x]{}': { light: '#ffffff', dark: '#000000' } })).toThrow(/Nome de tom inválido/)
  })
  it.each(themes)('contraste AA no tema %s: ícone e texto do tom sobre todos os fundos', theme => {
    const token = tokens(css, theme)
    for (const [name, color] of Object.entries(table.tones)) for (const surface of surfaces) {
      expect(contrast(parseColor(color[theme]).rgb, token[surface]!.rgb), name + ' sobre ' + surface).toBeGreaterThanOrEqual(4.5)
    }
  })
  it.each(themes)('contraste AA no tema %s: chip (texto do tom sobre o fundo suave) e chip cheio', theme => {
    const token = tokens(css, theme)
    const [soft, ink] = [share('tone-soft'), share('tone-ink')]
    for (const [name, color] of Object.entries(table.tones)) {
      const tone = parseColor(color[theme]).rgb
      for (const surface of surfaces) {
        const under = token[surface]!.rgb
        expect(contrast(mix(tone, token.text!.rgb, ink), tint(tone, soft, under)), 'chip ' + name + ' sobre ' + surface).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrast(token.bg!.rgb, tone), 'chip cheio ' + name).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('tokens da base', () => {
  it('nenhuma cor é escrita fora dos tokens, a não ser nas marcas', () => {
    // O tema apaga a paleta do Tailwind, então uma classe como bg-red-500 nem existe: só sobra a cor escrita à mão.
    expect(css).toContain('--color-*: initial;')
    const root = fileURLToPath(import.meta.resolve('..')), color = /(?<![\w&/])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b(?![-/])|\b(?:rgba?|hsla?|oklch|oklab)\(\s*[\d.]/gi
    // O QR é preto no branco, que é o que a câmera lê, e o cinza do terminal só vale onde não há canvas para ler o token.
    const meant = ['features/auth/SecondFactor.tsx #000', 'features/auth/SecondFactor.tsx #fff', 'features/terminal/Screen.tsx #888888']
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.test\.|^test[\\/]|^lib[\\/]brands/.test(name))
    expect(files.length).toBeGreaterThan(150)
    expect([...new Set(files.flatMap(name => [...readFileSync(join(root, name), 'utf8').matchAll(color)].map(found => name + ' ' + found[0])))].sort()).toEqual(meant)
  })
  it.each(themes)('contraste AA no tema %s: texto, texto secundário e cores de ação sobre todos os fundos', theme => {
    const token = tokens(css, theme)
    // tok-*: cores do código e, com as de ação, as 16 cores do terminal.
    for (const name of ['text', 'muted', 'accent', 'warn', 'busy', 'danger', 'tok-key', 'tok-str', 'tok-num', 'tok-fn']) for (const surface of surfaces) {
      expect(contrast(token[name]!.rgb, token[surface]!.rgb), name + ' sobre ' + surface).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(token['accent-ink']!.rgb, token.accent!.rgb), 'botão principal').toBeGreaterThanOrEqual(4.5)
    expect(contrast(token.bg!.rgb, token.danger!.rgb), 'botão de perigo').toBeGreaterThanOrEqual(4.5)
  })
  it.each(themes)('contraste AA no tema %s: botão tonal dentro de um aviso (era 4,38:1)', theme => {
    const token = tokens(css, theme)
    const text = mix(token.accent!.rgb, token.text!.rgb, share('accent-deep'))
    const paint = (name: string, under: Rgb) => tint(token[name]!.rgb, token[name]!.alpha, under)
    for (const surface of surfaces) {
      expect(contrast(text, paint('accent-soft', paint('warn-soft', token[surface]!.rgb))), 'sobre aviso em ' + surface).toBeGreaterThanOrEqual(4.5)
      expect(contrast(text, paint('accent-soft', token[surface]!.rgb)), 'sobre ' + surface).toBeGreaterThanOrEqual(4.5)
    }
  })
  it.each(themes)('no tema %s o contorno de campo se distingue de todos os fundos, inclusive os tingidos (3:1; era 1,6 a 2,1)', theme => {
    const token = tokens(css, theme)
    const paint = (name: string, under: Rgb) => tint(token[name]!.rgb, token[name]!.alpha, under)
    for (const surface of surfaces) {
      expect(contrast(token.control!.rgb, token[surface]!.rgb), 'sobre ' + surface).toBeGreaterThanOrEqual(3)
      for (const soft of ['warn-soft', 'danger-soft', 'accent-soft', 'busy-soft']) expect(contrast(token.control!.rgb, paint(soft, token[surface]!.rgb)), 'sobre ' + soft + ' em ' + surface).toBeGreaterThanOrEqual(3)
    }
    // O campo usa este contorno, e não a linha comum da interface.
    expect(css).toMatch(/@utility field \{[^}]*border: 1px solid var\(--control\)/)
  })
  it.each(themes)('no tema %s o ponto de sessão parada se distingue do fundo (3:1)', theme => {
    const token = tokens(css, theme)
    for (const surface of surfaces) expect(contrast(parseColor(table.tones.muted[theme]).rgb, token[surface]!.rgb)).toBeGreaterThanOrEqual(3)
  })
})
