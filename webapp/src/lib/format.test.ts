import { afterEach, describe, expect, it, vi } from 'vitest'
import { compact, fileSize, money } from './format'
import { setLanguage } from './i18n'
import { dayName, duration } from './time'

afterEach(async () => { vi.useRealTimers(); await setLanguage('pt-BR', false) })
describe('números e datas no idioma da tela', () => {
  it.each([
    ['pt-BR', '16/11', '16/11/2025', '1,5 s', '2,5 MB', ['999', '1,2 mil', '1,5 mi'], 'US$ 1,50'],
    ['es', '16/11', '16/11/2025', '1,5 s', '2,5 MB', ['999', '1,2 mil', '1,5 M'], '1,50 US$'],
    ['en', '11/16', '11/16/2025', '1.5 s', '2.5 MB', ['999', '1.2K', '1.5M'], '$1.50'],
    ['fr', '16/11', '16/11/2025', '1,5 s', '2,5 MB', ['999', '1,2 k', '1,5 M'], '1,50 $US'],
  ] as const)('%s', async (id, day, old, time, size, amounts, cost) => {
    vi.useFakeTimers({ now: new Date(2026, 11, 26, 12) })
    await setLanguage(id, false)
    expect([dayName(+new Date(2026, 10, 16)), dayName(+new Date(2025, 10, 16))]).toEqual([day, old])
    expect([duration(1500), fileSize(2.5 * 1024 * 1024), money(1.5)]).toEqual([time, size, cost])
    expect([999, 1200, 1_500_000].map(compact)).toEqual(amounts)
  })
})
