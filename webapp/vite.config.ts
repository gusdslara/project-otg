import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import * as icons from 'simple-icons'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import table from '../shared/situations.json' with { type: 'json' }
import { tonesCss } from './src/lib/tones.ts'

const mock = 'http://127.0.0.1:' + (process.env.OTG_MOCK_PORT ?? '4871')
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** As cores de estado vêm de shared/situations.json, o mesmo arquivo que o servidor e os apps Android leem: entram no fim de index.css. */
function tones(): Plugin {
  return { name: 'otg-tones', enforce: 'pre', transform: (code, id) => id.split('?')[0]!.endsWith('/src/index.css') ? { code: code + '\n' + tonesCss(table.tones), map: null } : undefined }
}

/** O Vite junta o aviso de cada biblioteca que entrou no código. As fontes, que entram pelo CSS, os logos com licença própria e o que não vem do npm são somados aqui. */
const NOTICES = 'licencas.txt'
function notices(): Plugin {
  let folder = ''
  const fonts = ['geist', 'geist-mono'].map(name => `\n\n## @fontsource-variable/${name} (OFL-1.1)\n\n` + readFileSync(at(`./node_modules/@fontsource-variable/${name}/LICENSE`), 'utf8').trim())
  // O noVNC só cita estes textos, e o build tira os comentários em que eles estavam.
  const vnc = (file: string) => readFileSync(at('./node_modules/@novnc/novnc/' + file), 'utf8')
  const novnc = '\n\n## noVNC: o código-fonte, sem mudança nossa, está em https://github.com/novnc/noVNC\n\n' + [vnc('docs/LICENSE.MPL-2.0'), 'vendor/pako\n\n' + vnc('vendor/pako/LICENSE'), 'core/crypto/des.js\n\n' + /^\/\*[^]*?\*\/(?:\s*\/\*[^]*?\*\/)*/.exec(vnc('core/crypto/des.js'))![0]].map(text => text.trim()).join('\n\n')
  const used = new Set(readFileSync(at('./src/lib/brands-tech.ts'), 'utf8').match(/\bsi[A-Z]\w+/g))
  const logos = [...used].flatMap(name => { const icon = icons[name as keyof typeof icons]; return icon?.license ? [`- ${icon.title}: ${icon.license.type}, ${icon.license.url}. Desenho de ${icon.source}`] : [] }).sort()
  const credits = '\n\n## Logos de tecnologias com licença própria (redesenhados pelo simple-icons em uma cor)\n\n' + logos.join('\n')
  return {
    name: 'otg-notices', apply: 'build',
    configResolved(config) { folder = join(config.root, config.build.outDir) },
    closeBundle: { order: 'post', handler() { appendFileSync(join(folder, NOTICES), fonts.join('') + novnc + credits + '\n\n' + readFileSync(at('../THIRD-PARTY-NOTICES.md'), 'utf8')) } },
  }
}

// O modo "gallery" monta a página de componentes que e2e/base abre num navegador de verdade; ela nunca entra no dist.
export default defineConfig(({ mode }) => ({
  base: '/',
  plugins: [tones(), react(), tailwindcss(), ...(mode === 'gallery' ? [] : [notices()])],
  resolve: { alias: { '@': at('./src') } },
  // The server sends style-src/script-src 'self': nothing may be inlined as data: except images.
  build: {
    outDir: mode === 'gallery' ? process.env.OTG_GALLERY_DIR ?? 'node_modules/.otg-gallery' : 'dist', emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false }, target: 'es2023',
    license: mode === 'gallery' ? false : { fileName: NOTICES },
    ...(mode === 'gallery' ? { rollupOptions: { input: at('./gallery.html') } } : {}),
  },
  server: { host: '127.0.0.1', port: 4870, proxy: { '/v1': mock, '/pc': mock, '/__mock': mock }, fs: { allow: [at('.'), at('../shared')] } },
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}', 'mock/rotas.test.ts', 'mock/frases.test.ts'], setupFiles: ['src/test/setup.ts'], restoreMocks: true },
}))
