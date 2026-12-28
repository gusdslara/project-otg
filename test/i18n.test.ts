import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { heard, tr, trText } from '../src/i18n.ts'

test('o motivo dentro do aviso de fila parada também se traduz, com e sem o ponto que ele perde ali', () => {
  for (const [language, words] of [['en', /The queued message was not sent: This conversation is open in/], ['es', /no se envió: Esta conversación está abierta/], ['fr', /n'a pas été envoyé : Cette conversation est ouverte/]] as const)
    for (const reason of ['Esta conversa está aberta no terminal pts/3 da máquina. Feche lá, ou use “Continuar em cópia” para seguir daqui', 'Esta conversa está aberta em um terminal da máquina. Feche lá para continuar daqui', 'Esta conversa está aberta no terminal da máquina. Use “Continuar em cópia” para seguir daqui'])
      for (const end of ['.', '. Ela continua na fila.']) {
        const said = heard(language, 'A mensagem da fila não foi enviada: ' + reason + end)
        assert.match(said, words)
        assert.doesNotMatch(said, /Feche|aberta|daqui|continua na fila|\.\./)
      }
  // What a program said keeps its own end.
  assert.equal(heard('en', 'A mensagem da fila não foi enviada: could not resolve host. Ela continua na fila.'), 'The queued message was not sent: could not resolve host. It stays in the queue.')
})

test('tr() escreve no idioma da pessoa, junta os arquivos por área, usa o plural certo e volta ao português quando falta', () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-i18n-')), folder = pathToFileURL(path + '/')
  const write = (language: string, name: string, words: object | string) => { mkdirSync(join(path, language), { recursive: true }); writeFileSync(join(path, language, name), typeof words === 'string' ? words : JSON.stringify(words)) }
  try {
    write('en', 'avisos.json', { 'Novo aparelho pareado': 'New device paired', '{{name}} voltou': '{{name}} is back', '{{count}} conversas_one': '{{count}} conversation', '{{count}} conversas_other': '{{count}} conversations', Vazio: '' })
    write('en', 'geral.json', { Salvar: 'Save' })
    write('en', 'ruim.json', '{quebrado')
    write('pt-BR', 'geral.json', { '{{count}} conversas_one': '{{count}} conversa', '{{count}} conversas_other': '{{count}} conversas' })
    assert.deepEqual([tr('en', 'Novo aparelho pareado', {}, folder), tr('en', 'Salvar', {}, folder), tr('en', '{{name}} voltou', { name: 'VPS $& {{x}}' }, folder)], ['New device paired', 'Save', 'VPS $& {{x}} is back'])
    assert.deepEqual([1, 2].map(count => tr('en', '{{count}} conversas', { count }, folder)), ['1 conversation', '2 conversations'])
    assert.deepEqual([1, 2].map(count => tr('fr', '{{count}} conversas', { count }, folder)), ['1 conversa', '2 conversas'])
    for (const language of ['es', 'en', 'pt-BR', '../../etc']) assert.equal(tr(language, 'Sem tradução {{x}}', {}, folder), 'Sem tradução {{x}}')
    assert.equal(tr('en', 'Vazio', {}, folder), 'Vazio')
    assert.equal(tr('en', 'Texto que não existe em lugar nenhum'), 'Texto que não existe em lugar nenhum')
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('uma frase que já saiu montada em português chega traduzida ao aviso, também dentro de outra; em português não muda', () => {
  assert.equal(heard('es', 'O Docker respondeu 500.'), 'Docker respondió 500.')
  assert.equal(heard('pt-BR', 'O Docker respondeu 500.'), 'O Docker respondeu 500.')
  assert.equal(trText('en', { text: '{{name}}: {{reason}}', params: { name: 'loja', reason: 'O GitHub demorou demais para responder.' } }), 'loja: GitHub took too long to respond.')
  assert.equal(trText('fr', { text: 'A IA parou por um motivo desconhecido: A IA recusou o pedido.' }), "L'IA s'est arrêtée pour une raison inconnue : L'IA a refusé la demande.")
  assert.equal(trText('en', { text: 'saída crua de um programa' }), 'saída crua de um programa')
})
