import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Inventory, Situation } from '@/lib/types'
import * as feedback from './feedback'
import { cardNews, notifyOn, onScreen, sessionNews, usePush, useSessionNotices } from './notices'
import { pushOn } from './push'

describe('avisos por situação', () => {
  it('avisa quando a conversa passa a precisar do dono, termina, falha ou para sozinha', () => {
    for (const next of ['question', 'permission', 'blocked', 'error', 'done'] as const) expect(sessionNews('working', next, {})).toBe(true)
    expect(sessionNews('working', 'interrupted', { stoppedBy: 'restart' })).toBe(true)
  })
  it('não avisa o que o próprio dono fez, nem o que não é notícia', () => {
    expect(sessionNews('working', 'interrupted', { stoppedBy: 'user' })).toBe(false)
    expect(sessionNews('done', 'working', {})).toBe(false)
    expect(sessionNews('done', 'idle', {})).toBe(false)
  })
  it('não repete o mesmo estado', () => {
    expect(sessionNews('permission', 'permission', {})).toBe(false)
    expect(cardNews('review', 'review', {})).toBe(false)
  })
  it('conversa vista pela primeira vez só avisa se já espera resposta', () => {
    expect(sessionNews(undefined, 'question', {})).toBe(true)
    expect(sessionNews(undefined, 'done', {})).toBe(false)
    expect(sessionNews(undefined, 'error', {})).toBe(false)
  })
  it('conversa com card: o pedido aberto avisa pela conversa e o resto pelo card, uma vez só', () => {
    const carded = { cardRef: { id: 'c1', number: 1, title: 'Card' } }
    expect(sessionNews('working', 'permission', carded)).toBe(true)
    expect(cardNews('working', 'permission', {})).toBe(false)
    expect(sessionNews('working', 'done', carded)).toBe(false)
    expect(cardNews('working', 'done', {})).toBe(true)
    expect(sessionNews('working', 'blocked', carded)).toBe(false)
    expect(cardNews('working', 'blocked', {})).toBe(true)
  })
  it('não avisa do card quando a conversa dele já está aberta', () => {
    expect(onScreen('#/s/casa/s1', 'c1', 's1', undefined)).toBe(true)
    expect(onScreen('#/kanban/c1', 'c1', undefined)).toBe(true)
    expect(onScreen('#/s/casa/s2', 'c1', 's1', undefined, null)).toBe(false)
  })
  it('card avisa quando espera revisão ou publicação, é entregue ou falha; pausa e fila não', () => {
    for (const next of ['review', 'publish', 'delivered', 'error'] as const) expect(cardNews('working', next, {})).toBe(true)
    for (const next of ['queued', 'paused', 'working', 'offline'] as const) expect(cardNews('review', next, {})).toBe(false)
    expect(cardNews('working', 'interrupted', { stoppedBy: 'user' })).toBe(false)
    expect(cardNews(undefined, 'review', {})).toBe(true)
    expect(cardNews(undefined, 'delivered', {})).toBe(false)
  })
})

describe('um aviso só: o da tela em primeiro plano ou o do sistema', () => {
  const worker = Object.assign(new EventTarget(), { getRegistration: () => Promise.resolve(undefined) })
  /** O que o service worker pergunta antes de mostrar um push. */
  const ask = (tag: string, title: string) => {
    const postMessage = vi.fn<(answer: boolean) => void>()
    worker.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'notice', tag, title }, ports: [{ postMessage }] }))
    return postMessage.mock.calls.map(([answer]) => answer)
  }
  const inventory = (id: string, situation: Situation) => new Map([['casa', { machine: { id: 'casa', name: 'Casa' }, pending: [], sessions: [{ id, title: 'Conversa', agent: 'claude', project: 'otg', updated: 0, situation }] } as unknown as Inventory]])
  /** O console aberto, com uma conversa trabalhando; devolve como mudar o estado dela. */
  const open = (id: string) => {
    const view = renderHook(({ list }) => { usePush(); useSessionNotices(list) }, { initialProps: { list: inventory(id, 'working') } })
    return { becomes: (situation: Situation) => view.rerender({ list: inventory(id, situation) }), close: view.unmount }
  }
  const screen = (state: { hidden?: boolean; focus: boolean }) => { vi.spyOn(document, 'hidden', 'get').mockReturnValue(state.hidden === true); vi.spyOn(document, 'hasFocus').mockReturnValue(state.focus) }
  let toast: ReturnType<typeof vi.spyOn>
  beforeEach(() => { toast = vi.spyOn(feedback, 'toast').mockImplementation(() => {}); Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true }); notifyOn.set(true); pushOn.set(true) })
  afterEach(() => { vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker'); notifyOn.set(false); pushOn.set(false) })

  it('em primeiro plano a tela avisa e dispensa o push daquela novidade, uma vez, e de nenhuma outra', () => {
    screen({ focus: true })
    const { becomes, close } = open('s1')
    becomes('done')
    expect(toast).toHaveBeenCalledTimes(1)
    expect(ask('session:casa:s1', 'Falhou')).toEqual([false])
    expect(ask('session:casa:s1', 'Concluída')).toEqual([true])
    // O mesmo estado de novo, sem a tela ter visto a mudança: o aviso do sistema sai.
    expect(ask('session:casa:s1', 'Concluída')).toEqual([false])
    expect(ask('host:casa', 'Casa saiu do ar')).toEqual([false])
    expect(ask('project:p1', 'Projeto pausado')).toEqual([false])
    // Fora do console (tela de senha) ninguém responde: o service worker mostra o aviso dele.
    close()
    expect(ask('session:casa:s1', 'Concluída')).toEqual([])
  })
  it('à vista mas sem o foco (atrás de outra janela, no segundo monitor) quem avisa é o sistema, e só ele', () => {
    screen({ focus: false })
    const { becomes } = open('s2')
    becomes('question')
    expect(toast).not.toHaveBeenCalled()
    // Voltar para o console antes de o push chegar não apaga o aviso: a tela não contou nada.
    screen({ focus: true })
    expect(ask('session:casa:s2', 'Tem pergunta')).toEqual([false])
  })
  it('sem as notificações ligadas, a tela à vista avisa mesmo sem o foco', () => {
    screen({ focus: false }); notifyOn.set(false)
    open('s3').becomes('done')
    expect(toast).toHaveBeenCalledTimes(1)
  })
  it('a parada por falta de uso já está na faixa: o aviso do sistema só sai se ela não estiver à vista', async () => {
    const seen = async () => { const postMessage = vi.fn<(answer: boolean) => void>(); worker.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'notice', tag: 'power-idle:casa', title: 'vps-dev para em 10 min' }, ports: [{ postMessage }] })); await vi.waitFor(() => expect(postMessage).toHaveBeenCalled()); return postMessage.mock.calls[0]![0] }
    screen({ focus: true })
    open('s5')
    expect(await seen()).toBe(false)
    const strip = document.body.appendChild(document.createElement('div')); strip.dataset.strip = 'casa'
    expect(await seen()).toBe(true)
    screen({ focus: false })
    expect(await seen()).toBe(false)
    strip.remove()
  })
  it('conversa que já tinha terminado quando a tela abriu: a tela não contou, então o aviso do sistema sai', () => {
    screen({ focus: true })
    const { becomes } = open('s4')
    expect(ask('session:casa:s4', 'Concluída')).toEqual([false])
    // A lista chega depois do push: a tela não repete.
    becomes('done')
    expect(toast).not.toHaveBeenCalled()
  })
})
