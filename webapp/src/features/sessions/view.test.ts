import { describe, expect, it } from 'vitest'
import { session } from '@/test/helpers'
import { pendingBySession, sessionView } from './view'

describe('estado da conversa para a tela', () => {
  it('trabalhando mostra o que a IA faz e desde quando', () => {
    const view = sessionView(session({ situation: 'working', situationText: 'Executando bun test', situationAt: 500, activity: { phase: 'tool', label: 'bun test', since: 900 } }))
    expect(view).toMatchObject({ situation: 'working', text: 'Executando bun test', since: 900 })
    expect(view.info.label).toBe('Trabalhando')
  })
  it('impedida, falhou e interrompida trazem o motivo e a hora em que pararam', () => {
    expect(sessionView(session({ status: 'erro', situation: 'blocked', situationText: 'Limite de uso até 14:30', situationAt: 7 }))).toMatchObject({ situation: 'blocked', text: 'Limite de uso até 14:30', at: 7 })
    expect(sessionView(session({ status: 'erro', situation: 'error', situationText: 'Falhou', reason: 'O agente foi fechado.', finished: 9 }))).toMatchObject({ situation: 'error', text: 'O agente foi fechado.', at: 9 })
    expect(sessionView(session({ status: 'interrompida', situation: 'interrupted', situationText: 'Você interrompeu a IA.' })).info.label).toBe('Interrompida')
  })
  it('pergunta e permissão são estados diferentes, também em PC que ainda não manda situation', () => {
    expect(sessionView(session({ status: 'aguardando' }), { pending: [{ kind: 'permission' }] }).situation).toBe('permission')
    expect(sessionView(session({ status: 'aguardando' }), { pending: [{ kind: 'question' }] }).situation).toBe('question')
  })
  it('com o PC desligado, o que estava em andamento vira "PC desligado"; o que já terminou continua como estava', () => {
    expect(sessionView(session({ situation: 'working' }), { offline: true })).toMatchObject({ situation: 'offline', text: 'O PC está desligado. Continua quando ele ligar.' })
    expect(sessionView(session({ situation: 'permission', status: 'aguardando' }), { offline: true }).situation).toBe('offline')
    expect(sessionView(session({ situation: 'done', status: 'pronta' }), { offline: true }).situation).toBe('done')
  })
  it('não repete o rótulo como frase', () => {
    expect(sessionView(session({ situation: 'done', status: 'pronta', situationText: 'Concluída' })).text).toBe('')
  })
})
it('agrupa os pedidos por conversa e por PC', () => {
  const map = pendingBySession([{ pc: 'casa', session: 's1', id: 'a' }, { pc: 'casa', session: 's1', id: 'b' }, { pc: 'note', session: 's1', id: 'c' }])
  expect(map.get('casa/s1')?.map(item => item.id)).toEqual(['a', 'b'])
  expect(map.get('note/s1')).toHaveLength(1)
})
