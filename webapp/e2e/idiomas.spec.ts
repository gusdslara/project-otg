// Com a tela em inglês, nada do que o OTG escreve aparece em português: nem o texto da tela, nem a frase que veio do servidor.
// Cada texto da página passa pela tradução: se ela o reconhece e o mudaria, ele foi mostrado sem traduzir. O que a pessoa e a IA
// escreveram não está na tradução, e por isso não conta.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { hearing } from '../../shared/heard'
import { expect, login, test } from './helpers'

const folder = join(import.meta.dirname, '../../shared/i18n/en')
const read = (name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as Record<string, string>
const words: Record<string, string> = Object.assign({}, ...readdirSync(folder).map(read))
const heard = hearing(Object.keys(read('frases.json')), key => key in words, (key, params = {}) => words[key]!.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => params[name] ?? ''))
/** Nomes que a pessoa deu aos custos dela no simulador, iguais a um rótulo do OTG. */
const OWN = new Set(['Assinatura de IA', 'Servidor de produção'])
/** Uma palavra só pode ser um nome igual nas duas línguas ou parte de um texto da pessoa: confere-se a partir de duas. */
export const leftover = (texts: string[]) => [...new Set(texts.map(text => text.replace(/\s+/g, ' ').trim()))].filter(text => text.includes(' ') && !OWN.has(text) && heard(text) !== text)

const seen = (page: Page) => page.evaluate(() => {
  const found: string[] = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.parentElement?.checkVisibility() && !node.parentElement.closest('script, style, [data-raw]')) found.push(node.textContent ?? '')
  for (const node of document.querySelectorAll('[aria-label], [title], [placeholder]')) for (const name of ['aria-label', 'title', 'placeholder']) if (node.getAttribute(name)) found.push(node.getAttribute(name)!)
  return found
})
const card = (n: number) => '#/kanban/00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const SCREENS = ['#/', '#/sessoes', '#/s/casa/s-perm', '#/s/casa/s-limite', '#/s/casa/s-erro', '#/kanban', card(6), card(11), card(12), '#/projetos', '#/maquinas', '#/maquinas/vps', '#/maquinas/casa',
  ...['ferramentas', 'seguranca', 'rede', 'ajustes'].flatMap(tab => ['#/maquinas/vps?aba=' + tab, '#/maquinas/casa?aba=' + tab]), '#/?lado=avisos~vps', '#/ajustes', '#/ajustes/maquinas', '#/ajustes/contas', '#/ajustes/registro', '#/financeiro']

test('em inglês, nenhuma frase do OTG aparece em português', async ({ page }) => {
  test.setTimeout(180_000)
  expect(leftover(['Sem swap: se a RAM acabar, programas fecham.', 'RAM em 88%.', 'Corrija a fila de pedidos'])).toEqual(['Sem swap: se a RAM acabar, programas fecham.', 'RAM em 88%.'])
  await page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = 'en'; await route.fulfill({ response, json }) })
  await login(page)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  const found: string[] = []
  for (const hash of SCREENS) {
    await page.goto('/' + hash)
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {})
    await expect(page.locator('.skeleton').filter({ visible: true })).toHaveCount(0)
    const texts = await seen(page)
    expect(texts.length, hash).toBeGreaterThan(10)
    found.push(...leftover(texts).map(text => hash + ': ' + text))
  }
  expect(found).toEqual([])
})
