import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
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

// O modo "gallery" monta a página de componentes que e2e/base abre num navegador de verdade; ela nunca entra no dist.
export default defineConfig(({ mode }) => ({
  base: '/',
  plugins: [tones(), react(), tailwindcss()],
  resolve: { alias: { '@': at('./src') } },
  // The server sends style-src/script-src 'self': nothing may be inlined as data: except images.
  build: {
    outDir: mode === 'gallery' ? process.env.OTG_GALLERY_DIR ?? 'node_modules/.otg-gallery' : 'dist', emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false }, target: 'es2023',
    ...(mode === 'gallery' ? { rollupOptions: { input: at('./gallery.html') } } : {}),
  },
  server: { host: '127.0.0.1', port: 4870, proxy: { '/v1': mock, '/pc': mock, '/__mock': mock }, fs: { allow: [at('.'), at('../shared')] } },
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], setupFiles: ['src/test/setup.ts'], restoreMocks: true },
}))
