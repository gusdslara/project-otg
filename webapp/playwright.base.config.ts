import { defineConfig } from '@playwright/test'

// Os componentes da base num navegador de verdade, com os dados do simulador: bun run e2e:base. Precisa de Linux com /dev/shm.
const port = Number(process.env.OTG_E2E_BASE_PORT ?? 4874), dist = '/dev/shm/otg-web-gallery'
export default defineConfig({
  testDir: 'e2e/base', outputDir: '/dev/shm/otg-web-base', workers: 1, retries: 0, timeout: 30_000, expect: { timeout: 7000 }, reporter: [['list']],
  // O microfone é o de mentira do Chromium: o caminho "grava e transcreve no PC" roda inteiro, sem pedir permissão.
  use: { baseURL: 'http://127.0.0.1:' + port, locale: 'pt-BR', trace: 'off', serviceWorkers: 'block', permissions: ['microphone'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1360, height: 860 } } },
    { name: 'celular', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
  webServer: { command: 'bunx vite build --mode gallery && bun mock/server.ts --dist', url: 'http://127.0.0.1:' + port + '/v1/access', timeout: 120_000, reuseExistingServer: false,
    env: { OTG_MOCK_PORT: String(port), OTG_MOCK_STEP: '30', OTG_GALLERY_DIR: dist, OTG_MOCK_DIST: dist } },
})
