import { expect, test, type Locator } from '@playwright/test'
import { quickCommand } from '../helpers'
import { closeBrowser, login, microphone, phrase, same, shot, words, type Microphone } from './navegador'

test.afterEach(closeBrowser)

/** Toca o microfone, espera a fala acabar, para e devolve o que ficou no campo. */
async function dictate({ page, seconds, asked }: Microphone, area: Locator, field: Locator, patience = 60_000): Promise<string> {
  await area.getByRole('button', { name: 'Ditar', exact: true }).click()
  // O Chromium do Playwright tem o reconhecedor só no nome, sem o serviço do Google: a gravação assume sozinha.
  await expect(area.getByText('Ouvindo…')).toBeVisible()
  await page.waitForTimeout(seconds * 1000 + 500)
  await area.getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(field).not.toHaveValue('', { timeout: patience })
  await expect(area.getByRole('button', { name: 'Ditar', exact: true })).toBeVisible()
  expect(asked.length, 'quem transcreveu foi a máquina').toBeGreaterThan(0)
  return field.inputValue()
}
test('Ajustes diz que a fala vira texto nesta máquina, sem chave', async () => {
  const { page } = await microphone()
  await login(page, '#/ajustes/maquinas')
  const field = page.getByLabel(/^Transcrição e ditado por voz/)
  await expect(field).toHaveValue('auto')
  await expect(field.getByRole('option', { name: 'Automática (nesta máquina)' })).toBeAttached()
  await expect(page.getByText('o áudio não sai dela', { exact: false })).toBeVisible()
  await field.scrollIntoViewIfNeeded()
  await shot(page, 'ajustes')
})

test('ditar uma mensagem, que o agente recebe', async () => {
  const mic = await microphone('mensagem'), { page } = mic
  await login(page, '#/nova')
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  await dialog.getByRole('button', { name: /^Agente:/ }).click()
  await page.getByRole('menuitemcheckbox', { name: /Antigravity/ }).or(page.getByRole('menuitem', { name: /Antigravity/ })).click()
  const field = dialog.getByRole('textbox')
  same(await dictate(mic, dialog, field), 'mensagem', 'branch', 'commit', 'deploy')
  await shot(page, 'mensagem')
  const text = await field.inputValue()
  await dialog.getByRole('button', { name: 'Iniciar conversa' }).click()
  await expect(page.getByRole('log')).toContainText('eco: ' + text)
})

// Numa máquina ocupada a transcrição passa dos 22 s que o relay espera pela máquina: o pedido é repetido e espera o trabalho em andamento.
test('fala longa chega inteira, mesmo quando a transcrição demora mais que o prazo do relay', async () => {
  const mic = await microphone('longa'), { page } = mic
  await login(page, '#/nova')
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  const heard = words(await dictate(mic, dialog, dialog.getByRole('textbox'), 200_000)), said = words(phrase('longa'))
  console.log('longa: ' + mic.asked.length + ' pedido(s) de transcrição, ' + said.filter(word => !heard.includes(word)).length + ' de ' + said.length + ' palavras faltando')
  // Do começo ao fim, sem trecho perdido no caminho.
  expect(heard.slice(0, 4)).toEqual(said.slice(0, 4))
  expect(heard.slice(-3)).toEqual(said.slice(-3))
  expect(said.filter(word => !heard.includes(word)).length).toBeLessThanOrEqual(said.length * 0.06)
  expect(Math.abs(heard.length - said.length)).toBeLessThanOrEqual(said.length * 0.06)
  await shot(page, 'longa')
})

test('ditar a resposta de uma pergunta da IA', async () => {
  const mic = await microphone('resposta'), { page } = mic
  await login(page, '#/sessoes?situacao=voce')
  const card = page.getByRole('article').filter({ hasText: 'Qual banco usar?' }).first()
  same(await dictate(mic, card, card.getByLabel('Outra resposta')), 'resposta', 'banco', 'tabela')
  await shot(page, 'resposta')
  // A resposta ditada é a que vai: o pedido sai da lista.
  await card.getByRole('button', { name: 'Enviar resposta' }).click()
  await expect(card).toBeHidden()
})

test('ditar um card novo e um comentário nele', async () => {
  let mic = await microphone('card')
  await login(mic.page, '#/kanban')
  await mic.page.getByRole('button', { name: 'Novo card' }).first().click()
  const form = mic.page.getByRole('dialog', { name: 'Novo card' })
  const title = await dictate(mic, form.getByRole('group', { name: 'Falar o nome do card' }), form.getByLabel('Título'))
  same(title, 'card', 'kanban', 'card')
  await shot(mic.page, 'card')
  await form.getByRole('button', { name: 'Criar card' }).click()
  await expect(mic.page.getByRole('article', { name: new RegExp(title.replace(/[.]$/, '')) })).toBeVisible()

  mic = await microphone('comentario')
  await login(mic.page, '#/kanban')
  await mic.page.getByRole('article', { name: /Kanban/ }).getByRole('button', { name: /Kanban/ }).first().click()
  const timeline = mic.page.getByRole('region', { name: 'Linha do tempo' })
  same(await dictate(mic, timeline, timeline.getByLabel('Comentário')), 'comentario', 'merge', 'celular')
  await timeline.getByLabel('Comentário').scrollIntoViewIfNeeded()
  await shot(mic.page, 'comentario')
  await timeline.getByRole('button', { name: 'Comentar', exact: true }).click()
  await expect(timeline.getByRole('list').first()).toContainText('ainda não funciona no celular')
})

test('ditar o comando rápido', async () => {
  const mic = await microphone('comando'), { page } = mic
  await login(page, '#/')
  const dialog = await quickCommand(page)
  same(await dictate(mic, dialog, dialog.getByLabel('O que você quer fazer?')), 'comando', 'card', 'projeto', 'conversa')
  await shot(page, 'comando')
})

test('microfone mudo: nada é escrito, e a tela diz que não ouviu', async () => {
  const { page, seconds } = await microphone()
  await login(page, '#/')
  const dialog = await quickCommand(page)
  await dialog.getByRole('button', { name: 'Ditar', exact: true }).click()
  await expect(dialog.getByText('Ouvindo…')).toBeVisible()
  await page.waitForTimeout(seconds * 1000)
  await dialog.getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(dialog.getByRole('status').filter({ hasText: 'Não ouvi nada. Tente de novo.' })).toBeVisible({ timeout: 60_000 })
  await expect(dialog.getByLabel('O que você quer fazer?')).toHaveValue('')
  await shot(page, 'silencio')
})

test('uma pausa de quase um minuto não para o microfone; o silêncio longo avisa e para sozinho, com tudo o que foi dito no campo', async () => {
  const { page, seconds } = await microphone('mensagem', { pause: 50, name: 'comentario' })
  await login(page, '#/')
  const dialog = await quickCommand(page), field = dialog.getByLabel('O que você quer fazer?')
  await dialog.getByRole('button', { name: 'Ditar', exact: true }).click()
  await expect(dialog.getByText('Ouvindo…')).toBeVisible()
  await page.waitForTimeout(seconds * 1000 - 3000)
  // Chegou à segunda fala ainda ouvindo, sem aviso.
  await expect(dialog.getByText('Ouvindo…')).toBeVisible()
  await expect(dialog.getByRole('status').filter({ hasText: 'Não ouço ninguém' })).toBeVisible({ timeout: 90_000 })
  await shot(page, 'aviso')
  await expect(dialog.getByRole('status').filter({ hasText: 'Parei de ouvir depois de um bom tempo de silêncio.' })).toBeVisible({ timeout: 60_000 })
  await shot(page, 'parou')
  const heard = words(await field.inputValue()), said = [...words(phrase('mensagem')), ...words(phrase('comentario'))]
  console.log('com pausa: ' + await field.inputValue())
  expect(said.filter(word => !heard.includes(word)).length).toBeLessThanOrEqual(2)
  expect(Math.abs(heard.length - said.length)).toBeLessThanOrEqual(2)
})
