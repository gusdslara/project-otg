import { defineConfig } from '@playwright/test'

const port = 4873
export default defineConfig({
  testDir: 'e2e', testIgnore: ['real/**', 'base/**', 'voz/**'], outputDir: '/dev/shm/otg-web-e2e', workers: 1, retries: 0, timeout: 30_000, expect: { timeout: 7000 }, reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:' + port, locale: 'pt-BR', timezoneId: 'America/Cuiaba', trace: 'off', serviceWorkers: 'block' },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1360, height: 860 } } },
    { name: 'celular', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
  // Serve o build de verdade, com a mesma CSP do servidor.
  webServer: { command: 'bun mock/server.ts --dist', url: 'http://127.0.0.1:' + port + '/v1/access', env: { OTG_MOCK_PORT: String(port), OTG_MOCK_STEP: '30' }, reuseExistingServer: false },
})
