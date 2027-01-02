import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '@/app'
import { STEP_ID, STEPS_MAX } from '../../../../shared/guide'
import type { Tool } from '@/lib/contract'
import { matchRoutes } from 'react-router'
import { applied } from './api'
import { COURSE, courseFor } from './course'
import { courseOf } from './progress'
import { endTour, find, setStage, showStep, tour } from './stage'
import { checks, onlyHere } from './start'
import { dockerCommand, quiet } from './UpdateNotice'

const steps = COURSE.flatMap(module => module.steps.map(step => ({ ...step, module: module.id })))
const source = (folder = join(import.meta.dirname, '../..')) => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.tsx')).map(name => readFileSync(join(folder, name), 'utf8')).join('\n')

describe('o curso', () => {
  it('cada passo tem um id único, do módulo dele, que o servidor aceita guardar', () => {
    expect(new Set(steps.map(step => step.id)).size).toBe(steps.length)
    for (const step of steps) { expect(step.id.startsWith(step.module + '.'), step.id).toBe(true); expect(step.id).toMatch(STEP_ID) }
    expect(steps.length).toBeLessThan(STEPS_MAX)
  })
  it('todo passo abre uma tela que existe, e o alvo dele está escrito em alguma tela', () => {
    const written = source()
    for (const step of steps) {
      expect(matchRoutes(routes, step.route)?.at(-1)?.route.path, step.id).not.toBe('*')
      // Os itens do menu ganham o nome pelo rótulo (menuTarget em Shell.tsx).
      if (step.target && !step.target.startsWith('menu.')) expect(written, step.target).toMatch(new RegExp('data-tutorial="[^"]*' + step.target.replace('.', '\\.')))
    }
  })
  it('quem não alcança uma parte não tem o módulo dela, nem na conta', () => {
    const mine = courseFor(can => can === 'sessions.view').map(module => module.id)
    expect(mine).toEqual(expect.arrayContaining(['painel', 'sessoes', 'permissoes', 'contas']))
    expect(mine).not.toContain('kanban'); expect(mine).not.toContain('terminal')
  })
})

describe('o progresso', () => {
  const all = steps.map(step => step.id)
  it('conta por módulo e no total, e continua do passo aberto por último', () => {
    const now = courseOf(COURSE, { seen: ['painel.home', 'painel.busca', 'passo.que.saiu'], last: 'kanban.card' })
    expect([now.seen, now.total, now.modules[0]!.seen, now.modules[0]!.done, now.next?.id]).toEqual([2, all.length, 2, false, 'kanban.card'])
    expect(courseOf(COURSE, { seen: ['painel.home'], last: 'painel.home' }).next?.id).toBe('painel.espera')
  })
  it('um passo novo reabre o curso terminado, e 100% só com todos vistos', () => {
    expect(courseOf(COURSE, { seen: all, last: null })).toMatchObject({ done: true, percent: 100, next: undefined })
    expect(courseOf(COURSE, { seen: all.slice(1), last: null })).toMatchObject({ done: false, percent: Math.floor((all.length - 1) / all.length * 100) })
  })
  it('a tela aplica a mudança como o servidor', () => {
    const old = { firstUse: { state: 'pending' as const, step: 'ias', skipped: [] }, tutorial: { seen: ['a.b', 'a.c'], last: 'a.b', offered: false, finishedAt: 5 } }
    expect(applied(old, { tutorial: { see: ['a.d'], unsee: ['a.b'], offered: true } }).tutorial).toEqual({ seen: ['a.c', 'a.d'], last: 'a.b', offered: true, finishedAt: 5 })
    expect(applied(old, { tutorial: { restart: true } }).tutorial).toMatchObject({ seen: [], last: null, finishedAt: null })
  })
})

describe('o palco', () => {
  afterEach(() => { endTour(); document.body.replaceChildren() })
  it('quem liga um palco recebe o passo, e ele é desfeito ao trocar, ao fechar e ao desligar', () => {
    const show = vi.fn(), hide = vi.fn(), off = setStage({ show, hide }), [first, second] = steps
    showStep(first!); expect(location.hash).toBe('#' + first!.route)
    showStep(second!); endTour(); off()
    expect(show.mock.calls.map(([step]) => (step as { id: string }).id)).toEqual([first!.id, second!.id])
    expect(hide).toHaveBeenCalledTimes(4); expect(tour.get().step).toBeUndefined()
  })
  it('acha o alvo que está à vista, entre a barra lateral e a de baixo', () => {
    const [side, bottom] = ['menu.maquinas', 'busca menu.maquinas'].map(name => { const node = document.createElement('a'); node.dataset.tutorial = name; document.body.append(node); return node })
    side!.id = 'lado'; bottom!.id = 'baixo'; bottom!.getClientRects = () => [{}] as unknown as DOMRectList
    expect(find({ target: 'menu.maquinas' })?.id).toBe('baixo'); expect(find({ target: 'menu.home' })).toBeUndefined()
  })
})

describe('os primeiros passos', () => {
  const tool = (id: string, state?: 'ok' | 'expired') => ({ id, name: id, installed: Boolean(state), login: state ? { state } : undefined, actions: [], usedBy: [], group: 'agents' }) as unknown as Tool
  it('só vale o que a máquina confirma: conta vencida, máquina desligada e conversa geral não contam', () => {
    const done = checks({ machines: [{ name: 'Casa', state: 'online' }, { name: 'VPS', state: 'offline' }], tools: [tool('claude', 'ok'), tool('codex', 'expired'), tool('antigravity'), tool('github', 'expired')], projects: [{ id: 'geral', name: 'Conversa geral' }] })
    expect(done).toEqual({ onde: ['Casa'], ias: ['claude'], codigo: [], projeto: [] })
  })
  it('sabe quando o painel só abre neste computador', () => expect(['localhost', '127.0.0.1', '[::1]', 'otg.exemplo.com', '192.168.0.9'].map(onlyHere)).toEqual([true, true, true, false, false]))
})

describe('a versão nova', () => {
  it('agora não vale um dia e pular vale só para aquela versão', () => {
    expect([quiet('1.1.0', undefined), quiet('1.1.0', { version: '1.1.0', until: null }), quiet('1.2.0', { version: '1.1.0', until: null }), quiet('1.1.0', { version: '1.1.0', until: 50 }, 40), quiet('1.1.0', { version: '1.1.0', until: 50 }, 60)]).toEqual([false, true, false, true, false])
  })
  it('o comando do painel em Docker leva o endereço dele', () => expect(dockerCommand('otg.exemplo.com')).toMatch(/releases\/latest\/download\/instalar\.sh && sh instalar\.sh --setup-relay otg\.exemplo\.com$/))
})
