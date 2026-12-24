// Contas de cor para os testes de contraste (WCAG 2.x). Só o que os tokens de index.css usam: hex e oklch(L C H / A).
export type Rgb = [number, number, number]
export interface Color { rgb: Rgb; alpha: number }

const linear = (channel: number) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
const encoded = (channel: number) => channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055
const clamp = (value: number) => Math.min(1, Math.max(0, value))

export function parseColor(text: string): Color {
  const value = text.trim()
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) return { rgb: [0, 2, 4].map(at => parseInt(hex[1]!.slice(at, at + 2), 16) / 255) as Rgb, alpha: 1 }
  const ok = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(value)
  if (!ok) throw new Error('Cor que o teste não entende: ' + text)
  const [l, c, h] = [Number(ok[1]), Number(ok[2]), Number(ok[3]) * Math.PI / 180]
  const [a, b] = [c * Math.cos(h), c * Math.sin(h)]
  const [l3, m3, s3] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map(v => v ** 3) as Rgb
  const rgb = [4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3, -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3, -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3]
  return { rgb: rgb.map(v => clamp(encoded(v))) as Rgb, alpha: ok[4] === undefined ? 1 : Number(ok[4]) }
}
/** Cor com transparência vista sobre um fundo opaco. */
export const over = (top: Color, bottom: Rgb): Rgb => top.rgb.map((v, i) => v * top.alpha + bottom[i]! * (1 - top.alpha)) as Rgb
/** color-mix(in srgb, cor N%, transparent) sobre um fundo: o mesmo que a cor com alpha N. */
export const tint = (color: Rgb, share: number, bottom: Rgb): Rgb => over({ rgb: color, alpha: share }, bottom)
export const luminance = (rgb: Rgb) => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
/** Lê `--nome: light-dark(claro, escuro);` de um CSS. */
export function tokens(css: string, theme: 'light' | 'dark'): Record<string, Color> {
  const found: Record<string, Color> = {}
  for (const match of css.matchAll(/--([\w-]+):\s*light-dark\((oklch\([^)]*\)|#[0-9a-f]{6}),\s*(oklch\([^)]*\)|#[0-9a-f]{6})\)/gi)) found[match[1]!] = parseColor(theme === 'light' ? match[2]! : match[3]!)
  return found
}
