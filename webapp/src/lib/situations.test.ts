import * as lucide from 'lucide-react'
import { describe, expect, it } from 'vitest'
import table from '../../../shared/situations.json'
import { card, session } from '@/test/helpers'
import { byUrgency, cardSituation, iconByName, needsYou, percentOf, progressText, sessionSituation, situationInfo, SITUATIONS, TESTS, testsText } from './situations'
import type { Situation, TestReport } from './types'

const pascal = (name: string) => name.split('-').map(part => part[0]!.toUpperCase() + part.slice(1)).join('')
const report = (change: Partial<TestReport>): TestReport => ({ state: 'passed', total: null, passed: null, failed: null, skipped: null, failures: [], summary: '', command: 'bun test', startedAt: null, at: 1, durationMs: null, source: 'engine', ...change })

describe('tabela única de estados', () => {
  it('todo estado e todo resultado de teste tem o ícone Lucide que a tabela manda', () => {
    const rows = [...Object.entries(table.situations), ...Object.entries(table.tests)]
    expect(rows.length).toBeGreaterThan(14)
    for (const [id, row] of rows) {
      const wanted = (lucide as unknown as Record<string, unknown>)[pascal(row.icon)]
      expect(wanted, id + ': ' + row.icon + ' não existe no lucide-react').toBeTruthy()
      expect(iconByName(row.icon), id + ' ficou sem ícone no console').toBe(wanted)
    }
    for (const id of Object.keys(table.situations) as Situation[]) expect(SITUATIONS[id].icon).toBe(iconByName(table.situations[id].icon))
    expect(TESTS.failed.icon).toBe(lucide.CircleX)
  })
  it('rótulo, tom e urgência vêm da tabela, sem cópia no código', () => {
    for (const [id, row] of Object.entries(table.situations)) expect(situationInfo(id)).toMatchObject({ label: row.label, short: row.short, tone: row.tone, needsYou: row.needsYou, rank: row.rank })
    expect(Object.keys(table.tones)).toEqual(expect.arrayContaining([...new Set(Object.values(table.situations).map(row => row.tone))]))
    expect(SITUATIONS.working.spin).toBe(true)
    expect(SITUATIONS.done.spin).toBe(false)
  })
  it('um valor desconhecido aparece como parado e não precisa do dono', () => {
    expect(situationInfo('novidade').id).toBe('idle')
    expect(situationInfo(undefined).id).toBe('idle')
    expect(needsYou('toString')).toBe(false)
    expect(needsYou('permission')).toBe(true)
  })
  it('ordena pelo que precisa do dono primeiro', () => {
    expect((['idle', 'working', 'done', 'question', 'error', 'permission'] as Situation[]).sort(byUrgency)).toEqual(['permission', 'question', 'error', 'working', 'done', 'idle'])
  })
})

describe('estado de sessão e de card', () => {
  it('usa situation quando o servidor manda', () => {
    expect(sessionSituation(session({ status: 'pronta', situation: 'blocked' }))).toBe('blocked')
    expect(cardSituation(card({ stage: 'coding', situation: 'offline' }))).toBe('offline')
  })
  it('PC antigo, sem situation: lê os campos de antes', () => {
    expect(sessionSituation(session({ status: 'aguardando' }), [{ kind: 'permission' }])).toBe('permission')
    expect(sessionSituation(session({ status: 'aguardando' }))).toBe('question')
    expect(sessionSituation(session({ status: 'em execução' }))).toBe('working')
    expect(sessionSituation(session({ status: 'ativa fora do OTG', live: 'busy' }))).toBe('working')
    expect(sessionSituation(session({ status: 'erro' }))).toBe('error')
    expect(sessionSituation(session({ status: 'interrompida' }))).toBe('interrupted')
    expect(sessionSituation(session({ status: 'pronta' }))).toBe('done')
    expect(sessionSituation(session({ status: 'histórico local' }))).toBe('idle')
  })
  it('relay antigo, sem situation: lê coluna, etapa e selo', () => {
    expect(cardSituation(card({ column: 'coding', stage: 'testing', flag: 'failed' }))).toBe('error')
    expect(cardSituation(card({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'question' }))).toBe('question')
    expect(cardSituation(card({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'limit' }))).toBe('blocked')
    expect(cardSituation(card({ column: 'coding', stage: 'coding', flag: 'paused' }))).toBe('paused')
    expect(cardSituation(card({ column: 'ready', stage: 'waiting_review' }))).toBe('review')
    expect(cardSituation(card({ column: 'review', stage: 'waiting_publish' }))).toBe('publish')
    expect(cardSituation(card({ column: 'todo', stage: 'queued' }))).toBe('queued')
    expect(cardSituation(card({ column: 'delivered', stage: 'done' }))).toBe('delivered')
    expect(cardSituation(card({ column: 'coding', stage: 'testing' }))).toBe('working')
    expect(cardSituation(card())).toBe('idle')
  })
})

describe('progresso e testes em texto', () => {
  it('nunca inventa um percentual', () => {
    expect(percentOf(null)).toBeNull()
    expect(percentOf({ percent: null, done: 0, total: 0, label: '' })).toBeNull()
    expect(percentOf({ percent: 141.6, done: 0, total: 0, label: '' })).toBe(100)
    expect(percentOf({ percent: -3, done: 0, total: 0, label: '' })).toBe(0)
    expect(progressText({ percent: null, done: 0, total: 0, label: '' })).toBe('')
    expect(progressText({ percent: null, done: 2, total: 5, label: '' })).toBe('2 de 5')
    expect(progressText({ percent: 42.4, done: 3, total: 7, label: 'Rodando testes' })).toBe('42% · 3 de 7')
  })
  it('conta os testes quando o servidor informa e usa o rótulo da tabela quando não', () => {
    expect(testsText(report({ state: 'passed', total: 128, passed: 128 }))).toBe('128 passaram')
    expect(testsText(report({ state: 'passed', total: 1, passed: 1 }))).toBe('1 passou')
    expect(testsText(report({ state: 'failed', total: 131, failed: 4 }))).toBe('4 de 131 falharam')
    expect(testsText(report({ state: 'failed', failed: 1 }))).toBe('1 falhou')
    expect(testsText(report({ state: 'failed' }))).toBe(table.tests.failed.label)
    expect(testsText(report({ state: 'running', total: 131 }))).toBe(table.tests.running.label)
    expect(testsText({ state: 'passed', summary: '64 testes passaram' })).toBe(table.tests.passed.label)
  })
})
