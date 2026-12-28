import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { failure, networkNotice } from '../../src/situation.ts'
import { hostApp } from '../host-app.ts'

const NOTICE = '\n⚠ There was a network issue connecting to the server, please try again.\n'

test('aviso de rede da CLI não é resposta; aviso da IA sobre outra coisa é', () => {
  assert.ok(networkNotice(NOTICE, true) && networkNotice(NOTICE, false))
  assert.ok(networkNotice('⚠ Sem conexão com o servidor.', true))
  assert.ok(!networkNotice('⚠ A tabela de preços está sem índice.', true))
  assert.ok(!networkNotice('⚠ A conexão com o banco abre uma vez por pedido.', false), 'depois de um texto, só as palavras da falha contam')
  assert.ok(!networkNotice('A rede caiu durante o teste.', true))
  assert.ok(!networkNotice('⚠ Rede\n\nO que muda no servidor:\n- a', true), 'uma resposta de várias linhas')
  assert.deepEqual([failure('stream disconnected before completion: error sending request').network, failure('You have hit your limit').network, failure('TypeError').network], [true, undefined, undefined])
})

test('Antigravity sem rede: o turno termina em erro, o aviso não vira resposta e o que ele já tinha dito fica', async () => {
  const a = hostApp()
  try {
    a.store.configure('autoResume', 'off')
    writeFileSync(join(a.path, 'semrede'), '')
    for (const [text, said] of [['faça', []], ['faça metade', ['Vou começar.']], ['faça metade dizendo', ['Vou começar.', 'Falta pouco.']]] as const) {
      const { id } = await a.start(text)
      const line = await a.line(id, 'error')
      assert.deepEqual([line.status, line.situationText], ['erro', 'O Antigravity ficou sem rede e parou antes de terminar.'])
      const page = a.store.page(id)
      assert.deepEqual(page.filter(row => row.role === 'assistant').map(row => row.text), [...said])
      assert.equal(a.host.automation.lastAnswer(id).includes('⚠'), false)
      assert.ok(!a.told(id).includes('done'), 'ninguém foi avisado de que terminou')
    }
    rmSync(join(a.path, 'semrede'))
    const { id } = await a.start('aviso')
    assert.equal((await a.line(id, 'done')).situationText, '⚠ A tabela de preços está sem índice.')
  } finally { a.close() }
})
