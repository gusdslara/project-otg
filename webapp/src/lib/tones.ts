/**
 * Gera o CSS dos tons a partir de shared/situations.json. Roda no build (vite.config.ts), não no navegador:
 * um elemento com data-tone="busy" ganha --tone, e as classes text-tone, bg-tone, border-tone e bg-tone-soft usam essa cor.
 */
export type ToneTable = Record<string, { light: string; dark: string }>

export function tonesCss(tones: ToneTable): string {
  return Object.entries(tones).map(([name, color]) => {
    for (const value of [color.light, color.dark]) if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Cor inválida em shared/situations.json: ' + name + ' ' + value)
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('Nome de tom inválido em shared/situations.json: ' + name)
    return '[data-tone=\'' + name + '\']{--tone:light-dark(' + color.light + ',' + color.dark + ')}'
  }).join('\n') + '\n'
}
