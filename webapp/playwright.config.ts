import { defineConfig } from '@playwright/test'

// O simulador roda no fuso do navegador: com fusos diferentes, os dois discordam do mês nas horas da virada.
// OTG_E2E_PORT troca a porta quando outra cópia do repositório roda a suíte ao mesmo tempo.
const port = Number(process.env.OTG_E2E_PORT ?? 4873)
// O que roda com outra configuração (playwright.real.config.ts, playwright.base.config.ts e playwright.voz.config.ts).
const other = ['real/**', 'base/**', 'voz/**']
export default defineConfig({
  testDir: 'e2e', testIgnore: other, outputDir: '/dev/shm/otg-web-e2e', workers: 1, retries: 0, timeout: 30_000, expect: { timeout: 7000 }, reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:' + port, locale: 'pt-BR', timezoneId: 'America/Cuiaba', trace: 'off', serviceWorkers: 'block' },
  projects: [
    { name: 'desktop', testIgnore: [...other, 'a11y.spec.ts'], use: { browserName: 'chromium', viewport: { width: 1360, height: 860 } } },
    { name: 'celular', testIgnore: [...other, 'a11y.spec.ts', 'estados.spec.ts'], use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    // Mede todas as telas em seis larguras e dois temas; abre os próprios navegadores e simuladores (e2e/a11y.spec.ts).
    { name: 'acessibilidade', testMatch: 'a11y.spec.ts', use: { browserName: 'chromium' } },
  ],
  // Serve o build de verdade, com a mesma CSP do servidor.
  webServer: { command: 'bun mock/server.ts --dist', url: 'http://127.0.0.1:' + port + '/v1/access', env: { OTG_MOCK_PORT: String(port), OTG_MOCK_STEP: '30', TZ: 'America/Cuiaba' }, reuseExistingServer: false },
})
