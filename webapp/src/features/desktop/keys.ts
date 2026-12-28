import { msg } from '@/lib/i18n'

/** Os números que o RFB dá às teclas (keysym do X11). */
export const KEY = { backspace: 0xff08, tab: 0xff09, enter: 0xff0d, escape: 0xff1b, left: 0xff51, up: 0xff52, right: 0xff53, down: 0xff54, f4: 0xffc1, shift: 0xffe1, control: 0xffe3, alt: 0xffe9, super: 0xffeb } as const
export const HELD: { id: 'control' | 'alt' | 'super' | 'shift'; label: string; code: string }[] = [
  { id: 'control', label: 'Ctrl', code: 'ControlLeft' }, { id: 'alt', label: 'Alt', code: 'AltLeft' }, { id: 'shift', label: 'Shift', code: 'ShiftLeft' }, { id: 'super', label: 'Super', code: 'MetaLeft' },
]
export type Held = (typeof HELD)[number]['id']
/** Combinações que o navegador ou o sistema de quem olha ficariam para si. */
export const COMBOS: { label: string; hint: string; keys: [keysym: number, code: string][] }[] = [
  { label: 'Alt Tab', hint: msg('Trocar de janela'), keys: [[KEY.alt, 'AltLeft'], [KEY.tab, 'Tab']] },
  { label: 'Alt F4', hint: msg('Fechar a janela'), keys: [[KEY.alt, 'AltLeft'], [KEY.f4, 'F4']] },
  { label: 'Super', hint: msg('Abrir o menu do sistema'), keys: [[KEY.super, 'MetaLeft']] },
  { label: 'Esc', hint: msg('Em tela cheia o navegador fica com ela'), keys: [[KEY.escape, 'Escape']] },
]

export const CTRL_ALT_DEL = 'Ctrl Alt Del'
export const PLAIN: { label: string; keysym: number; code: string }[] = [{ label: 'Esc', keysym: KEY.escape, code: 'Escape' }, { label: 'Tab', keysym: KEY.tab, code: 'Tab' }]

/** Latin-1 usa o próprio código; o resto do Unicode leva um prefixo. */
export function keysym(letter: string): number {
  const code = letter.codePointAt(0)!
  return code === 10 || code === 13 ? KEY.enter : code === 9 ? KEY.tab : (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) ? code : 0x01000000 | code
}
/** O teclado do celular não manda teclas: muda um texto, e às vezes a palavra inteira. Daqui sai o que apagar e o que digitar. */
export function typed(before: string, after: string): { back: number; add: string[] } {
  const a = [...before], b = [...after]
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same++
  return { back: a.length - same, add: b.slice(same) }
}
