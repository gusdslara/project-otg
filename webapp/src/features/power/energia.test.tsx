import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import { alarmed } from '@/features/shell/Shell'
import * as api from '@/lib/api'
import { ROLES } from '@/lib/contract'
import { clock } from '@/lib/time'
import { enter, inventory, leave, online, pc } from '@/test/app'
import { listMachines, machine } from '@/test/machines'
import { mount } from '@/test/render'
import { keys } from '@/live/live'
import type { MachineView } from '@/live/machines'
import type { PowerHold, PowerReport, PowerRule, PowerView } from '../../../../shared/power'
import { DAY, HOUR, MINUTE, minutesText } from './data'
import { EnergySection } from './EnergySection'
import { Holding } from './Holding'
import { nextAt } from './KeepDialog'
import { ruleTexts, startingRule, stepsOf } from './rule'
import { Strip } from './Strip'

const no = { ready: false, reason: null }, power = (change: Partial<PowerView> = {}): PowerView => ({ state: 'running', provider: 'magalu', at: 1, billing: 'partly', ip: 'keeps', can: { start: no, stop: { ready: true }, restart: { ready: true }, log: no }, ...change })
const rule: PowerRule = { mode: 'idle', afterMin: 60, warnMin: 10, graceMin: 15, zone: 'America/Sao_Paulo', startsPerDay: 6, cards: 'ask', backForLimit: false, personHours: 12 }
const report = (change: Partial<PowerReport> = {}) => ({ power: power(), rule, busy: [], holds: [], actions: [], production: false, panel: false, ...change }) as unknown as PowerReport
const warned = (ms = 9 * MINUTE) => power({ idle: { phase: 'warning', until: Date.now() + ms, since: Date.now() - 51 * MINUTE, why: { text: 'Nada roda nela há {{minutes}} min.', params: { minutes: 51 } } } })
const view = (change: Partial<MachineView> = {}): MachineView => ({ ...machine({ power: power() }), outdated: false, ...change })
const developer = ROLES.dev.can.slice()
/** O que chegou ao painel, e o que ele responde. */
let sent: { path: string; body: unknown; method?: string }[], answer: (path: string, body?: object) => unknown, listed: ReturnType<typeof machine>[]
beforeEach(() => {
  sent = []; listed = []; answer = () => report(); enter(pc()); online()
  vi.spyOn(api, 'rootRequest').mockImplementation(((_device: unknown, path: string, body?: object, options?: { method?: string }) => { if (path === 'machines') return Promise.resolve({ items: listed }); if (body) sent.push({ path, body, method: options?.method }); try { return Promise.resolve(answer(path, body)) } catch (error) { return Promise.reject(error as Error) } }) as never)
})
afterEach(() => { leave(); vi.restoreAllMocks(); Reflect.deleteProperty(navigator, 'serviceWorker') })
const Where = () => { const { pathname, search } = useLocation(); return <output data-testid="where">{pathname + search}</output> }
const strip = (change: Parameters<typeof machine>[0], route = '/') => { listed = [machine(change)]; return mount(<><Strip /><Where /><Dialogs /><Toasts /></>, route, queries => { listMachines(queries, listed); queries.setQueryData(keys.inventory('casa'), inventory({ protocol: 3 })) }) }

it('a faixa conta o tempo, adia por uma hora e, no "Hoje não", até o fim do dia', async () => {
  strip({ power: warned() })
  const at = machine().name, faixa = screen.getByRole('region', { name: 'Vai parar por falta de uso' })
  expect(within(faixa).getByRole('status')).toHaveTextContent(new RegExp(at + ' para às \\d\\d:\\d\\d por falta de uso\\.'))
  expect(faixa).toHaveTextContent(/[89]:\d\d/)
  // O motivo só para quem pergunta.
  expect(screen.queryByText(/Nada roda nela há 51 min/)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Por quê?' }))
  expect(screen.getByText(/Nada roda nela há 51 min\. Qualquer conversa, card, terminal ou pessoa/)).toBeVisible()
  const before = Date.now()
  await userEvent.click(screen.getByRole('button', { name: 'Adiar 1 h' }))
  expect(sent[0]).toMatchObject({ path: 'machines/casa/power/hold', body: { action: 'hold' } })
  const { until } = sent[0]!.body as { until: number }
  expect(until).toBeGreaterThanOrEqual(before + HOUR); expect(until).toBeLessThanOrEqual(Date.now() + HOUR)
  expect(await screen.findByText(new RegExp('^' + at + ' fica ligada até (\\d\\d/\\d\\d às )?' + clock(until) + '\\.$'))).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Hoje não' }))
  expect(sent[1]!.body).toEqual({ action: 'today' })
})
it('quem só vê a máquina lê a contagem sem os botões, e máquina sem aviso não tem faixa', () => {
  const first = strip({ power: { ...warned(), can: { start: no, stop: no, restart: no, log: no } }, can: ['machines.view', 'sessions.view'] })
  expect(screen.getByRole('region', { name: 'Vai parar por falta de uso' })).toBeVisible()
  for (const name of ['Adiar 1 h', 'Hoje não', 'Parar agora']) expect(screen.queryByRole('button', { name })).toBeNull()
  first.unmount()
  strip({ power: power({ idle: { phase: 'busy' } }) })
  expect(screen.queryByRole('region')).toBeNull()
})
it('o botão da notificação que não adiou abre o painel dizendo por quê, e "Parar agora" só abre a confirmação', async () => {
  const first = strip({ power: warned() }, '/maquinas/casa?aviso=nao-adiou')
  expect(screen.getByRole('alert')).toHaveTextContent('Nada foi adiado: o botão do aviso só funciona com o painel aberto e com a sua conta.')
  await userEvent.click(screen.getByRole('button', { name: 'Fechar o aviso' }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByTestId('where')).toHaveTextContent('/maquinas/casa')
  first.unmount()
  strip({ power: warned() }, '/maquinas/casa?aviso=passou').unmount()
  answer = path => path.endsWith('/plan') ? new Promise(() => {}) : report()
  strip({ power: warned() }, '/maquinas/casa?parar=casa')
  expect(await screen.findByRole('dialog')).toHaveTextContent('Parar')
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/maquinas\/casa$/))
  // A prévia não muda nada: nenhum pedido de parar saiu.
  expect(sent.map(({ path }) => path)).toEqual(['machines/casa/power/plan'])
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('"Parar agora" para quem não para máquinas diz o motivo, em vez de só abrir o painel', async () => {
  const at = machine().name
  strip({ power: { ...warned(), can: { start: no, stop: no, restart: no, log: no } } }, '/maquinas/casa?parar=casa').unmount()
  expect(sent).toEqual([])
  strip({ power: { ...warned(), can: { start: no, stop: no, restart: no, log: no } } }, '/maquinas/casa?parar=casa')
  expect((await screen.findAllByText(at + ' não foi parada: seu acesso não permite parar esta máquina.')).at(-1)).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/maquinas\/casa$/)
})
it('o service worker pede e a tela adia com a conta desta pessoa: diz o que fez, ou que não fez', async () => {
  const worker = Object.assign(new EventTarget(), {}); Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true })
  strip({ power: warned() })
  const ask = (data: object) => { const postMessage = vi.fn(); worker.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'power', machine: 'casa', action: 'delay', at: Date.now(), ...data }, ports: [{ postMessage }] })); return postMessage }
  const told = ask({})
  expect(told).toHaveBeenCalledWith({ taken: true })
  await waitFor(() => expect(told).toHaveBeenLastCalledWith({ done: true, title: 'Parada adiada', body: expect.stringMatching(/^Notebook de casa fica ligada até /) as string }))
  // Sem permissão, ou com a conta vencida, o servidor recusa e ninguém finge que adiou.
  answer = () => { throw new api.ApiError('Seu acesso não permite isto.', 403) }
  const refused = ask({ action: 'today' })
  await waitFor(() => expect(refused).toHaveBeenLastCalledWith({ done: false }))
  expect(await screen.findByText('Nada foi adiado: Seu acesso não permite isto.')).toBeVisible()
  // Uma aba que dormia lê o pedido tarde: quem tocou já foi avisado de que nada mudou.
  sent = []
  expect(ask({ at: Date.now() - MINUTE })).not.toHaveBeenCalled()
  expect(ask({ action: 'stop' })).not.toHaveBeenCalled()
  leave()
  expect(ask({})).not.toHaveBeenCalled()
  expect(sent).toEqual([])
})

const hold = (change: Partial<PowerHold & { can: boolean }> = {}) => ({ id: 'h1', until: Date.now() + 3 * HOUR, by: { id: 'u1', name: 'Ana' }, at: 1, kind: 'hold' as const, can: true, ...change })
it('"Ligada por" resume o que segura, abre a lista inteira e só deixa soltar o que a pessoa pode', async () => {
  const text = (value: string) => ({ text: value })
  answer = () => report({ busy: [{ kind: 'session', what: text('Conversa A') }, { kind: 'site', what: text('Site no ar'), holds: false }, { kind: 'hold', id: 'h1', what: text('Mantida ligada por Ana'), until: Date.now() + HOUR }, { kind: 'hold', id: 'h2', what: text('Mantida ligada por Bia') }], holds: [hold(), hold({ id: 'h2', can: false })] } as never)
  const item = view({ power: power({ idle: { phase: 'busy' }, holding: [text('Conversa A'), text('Mantida ligada por Ana'), text('Mantida ligada por Bia')] }) })
  mount(<><Holding machine={item} /><Dialogs /><Toasts /></>)
  await userEvent.click(screen.getByRole('button', { name: 'Ligada por: Conversa A; Mantida ligada por Ana e mais 1' }))
  const list = await screen.findByRole('list')
  await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3))
  // Um site no ar cai com a máquina, mas não a segura.
  expect(list).not.toHaveTextContent('Site no ar')
  expect(screen.queryByRole('button', { name: 'Cancelar: Mantida ligada por Bia' })).toBeNull()
  await userEvent.click(await screen.findByRole('button', { name: 'Cancelar: Mantida ligada por Ana' }))
  expect(sent).toMatchObject([{ path: 'machines/casa/power/hold', body: { action: 'cancel', id: 'h1' } }])
  expect(await screen.findByText('Pedido cancelado. A regra volta a valer.')).toBeVisible()
})
it('manter ligada: quem trabalha escolhe até 24 h, quem administra também dias e sem prazo', async () => {
  const idle = power({ idle: { phase: 'idle', until: Date.now() + HOUR } }), first = mount(<><Holding machine={view({ power: idle, can: developer })} /><Dialogs /><Toasts /></>)
  await userEvent.click(screen.getByRole('button', { name: /^Nada rodando\. O aviso de parada vem às / }))
  await userEvent.click(screen.getByRole('button', { name: 'Manter ligada até…' }))
  expect(screen.getAllByRole('radio').map(input => input.closest('label')!.textContent)).toEqual(['1 h', '3 h', '8 h', '24 h', 'Até uma hora'])
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  first.unmount()
  mount(<><Holding machine={view({ power: idle })} /><Dialogs /><Toasts /></>)
  await userEvent.click(screen.getByRole('button', { name: /^Nada rodando/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Manter ligada até…' }))
  await userEvent.click(screen.getByRole('radio', { name: 'Sem prazo' }))
  await userEvent.type(screen.getByRole('textbox', { name: 'Motivo (opcional)' }), 'importação')
  answer = () => { throw new api.ApiError('A máquina já está parando.', 409, { stopping: true }) }
  await userEvent.click(screen.getByRole('button', { name: 'Manter ligada' }))
  // Recusado, o motivo fica na janela, com o que foi escrito.
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('A máquina já está parando.')
  answer = () => report()
  await userEvent.click(screen.getByRole('button', { name: 'Manter ligada' }))
  expect(await screen.findByText('Notebook de casa fica ligada até alguém cancelar.')).toBeVisible()
  expect(sent.at(-1)!.body).toEqual({ action: 'hold', until: null, note: 'importação' })
})
it('"até uma hora" é a próxima vez que o relógio marca aquela hora', () => {
  const noon = new Date(2026, 11, 27, 12, 0).getTime()
  expect(nextAt('18:30', noon)).toBe(noon + 6.5 * HOUR)
  expect(nextAt('08:00', noon)).toBe(noon + 20 * HOUR)
  expect([nextAt('', noon), nextAt('8:0', noon)]).toEqual([undefined, undefined])
})
it('sem regra de parada, ninguém pergunta por que ela está ligada; bloqueada, diz o que falta', async () => {
  const none = mount(<Holding machine={view({ power: power({ idle: { phase: 'off' } }) })} />)
  expect(none.container).toBeEmptyDOMElement(); none.unmount()
  mount(<Holding machine={view({ power: power({ idle: { phase: 'blocked', block: 'expiring', why: { text: 'A chave vence.' }, fix: { text: 'Troque a chave em Provedor.' } } }) })} />)
  await userEvent.click(screen.getByRole('button', { name: 'Não para sozinha. A chave vence.' }))
  expect(screen.getByText('Troque a chave em Provedor.')).toBeVisible()
})

const section = (item: MachineView, first: PowerReport) => { answer = () => first; return mount(<><EnergySection machine={item} /><Dialogs /><Toasts /></>) }
it('uma máquina de produção só ganha regra com horário e com o nome digitado, depois de ler o que sai do ar', async () => {
  section(view({ role: 'deploy', name: 'vps-deploy', power: power({ provider: 'hostinger', billing: 'continues' }) }), report({ rule: null, production: true, power: power({ provider: 'hostinger', billing: 'continues' }) }))
  expect(await screen.findByText('Nunca para sozinha.')).toBeVisible()
  // Antes de aceitar a regra, o que ela muda na conta.
  expect(screen.getByText('Parar não reduz a conta.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Deixar parar sozinha' }))
  const form = screen.getByRole('form', { name: 'Regra de parada' })
  expect(within(form).getByText('Em produção o horário é obrigatório.')).toBeVisible()
  expect(within(form).queryByRole('tab', { name: 'A qualquer hora' })).toBeNull()
  answer = (_path, body) => { if (body && !('confirm' in body)) throw new api.ApiError('Digite o nome dela.', 409, { confirm: 'vps-deploy', down: ['app.exemplo.com'] }); return report({ production: true, rule: { ...rule, observing: { until: Date.now() + 3 * DAY } } }) }
  await userEvent.click(within(form).getByRole('button', { name: 'Aceitar a regra e observar' }))
  const dialog = await screen.findByRole('dialog', { name: 'Deixar vps-deploy parar sozinha?' })
  expect(dialog).toHaveTextContent('app.exemplo.com')
  expect(within(dialog).getByRole('button', { name: 'Aceitar' })).toBeDisabled()
  await userEvent.type(within(dialog).getByRole('textbox'), 'vps-deploy')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Aceitar' }))
  expect(await screen.findByText('Só observando: nada para ainda.')).toBeVisible()
  expect(sent.map(({ method }) => method)).toEqual(['PATCH', 'PATCH'])
  expect(sent[1]!.body).toMatchObject({ mode: 'idle', afterMin: 60, warnMin: 30, graceMin: 30, hours: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '22:00', to: '07:00' }], startAt: null, confirm: 'vps-deploy' })
  expect(sent[1]!.body).not.toHaveProperty('observing')
})
it('observando, a lista diz quando teria parado, e começar a parar é um segundo ato', async () => {
  const now = Date.now(), wouldStop = Array.from({ length: 8 }, (_, index) => ({ at: now - (index + 2) * 5 * HOUR, ...(index ? { until: now - (index + 2) * 5 * HOUR + 95 * MINUTE } : {}), why: { text: 'Nada rodava.' } }))
  section(view(), report({ rule: { ...rule, observing: { until: now - HOUR } }, wouldStop, savings: { hours: 21.5, cents: 1840, currency: 'BRL' } }))
  expect(await screen.findByText('e ainda estaria parada')).toBeVisible()
  expect(screen.getAllByText('por 1 h 35 min')).toHaveLength(5)
  await userEvent.click(screen.getByRole('button', { name: 'Ver as 8 vezes' }))
  expect(screen.getAllByText('Nada rodava.')).toHaveLength(8)
  expect(screen.getByText(/Em 30 dias ela teria ficado parada 21,5 h\. São até R\$\s18,40 a menos na conta\./)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Começar a parar' }))
  expect(sent).toMatchObject([{ path: 'machines/casa/power', method: 'PATCH', body: { observe: false } }])
})
it('quem não administra lê a regra e o motivo do bloqueio, sem botões de mudar', async () => {
  const idle = { phase: 'blocked' as const, block: 'panel' as const, why: { text: 'O painel depende desta máquina.' }, fix: { text: 'Diga em Provedor onde o painel está.' } }
  const first = section(view({ can: developer, power: power({ idle }) }), report({ power: power({ idle }) }))
  expect(await screen.findByText('Por enquanto ela não para sozinha.')).toBeVisible()
  expect(screen.getByText('O painel depende desta máquina.')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Energia' })).queryAllByRole('button')).toEqual([])
  first.unmount()
  section(view({ power: power({ idle }) }), report({ power: power({ idle }) }))
  expect(await screen.findByRole('button', { name: 'Abrir Provedor' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Nunca parar sozinha' }))
  expect(sent.at(-1)!.body).toEqual({ mode: 'never' })
})
it('o formulário não oferece menos do que o servidor aceita, e um horário sem dia não se salva', async () => {
  expect([stepsOf('afterMin', true, 60)[0], stepsOf('warnMin', true, 30)[0], stepsOf('afterMin', false, 60)[0], stepsOf('warnMin', false, 7).slice(0, 2)]).toEqual([60, 30, 15, [5, 7]])
  expect(startingRule({ ...rule, afterMin: 15, warnMin: 5, graceMin: 5 }, true)).toMatchObject({ afterMin: 60, warnMin: 30, graceMin: 30, hours: [{ from: '22:00', to: '07:00' }] })
  section(view(), report({ rule: { ...rule, hours: [{ days: [1], from: '20:00', to: '08:00' }] } }))
  await userEvent.click(await screen.findByRole('button', { name: 'Mudar a regra' }))
  const save = screen.getByRole('button', { name: 'Salvar a regra' }), monday = screen.getByRole('button', { name: /^segunda/ })
  await userEvent.click(monday)
  expect(save).toBeDisabled()
  await userEvent.click(monday)
  // Começar e terminar na mesma hora não é um horário.
  fireEvent.change(screen.getByLabelText('Até'), { target: { value: '20:00' } })
  expect(save).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Até'), { target: { value: '09:00' } })
  await userEvent.click(save)
  expect(sent.at(-1)!.body).toMatchObject({ mode: 'idle', hours: [{ days: [1], from: '20:00', to: '09:00' }], startAt: null })
})
it('parada para economizar não é alarme; uma dev que caiu é', () => {
  const at = (change: Partial<PowerView>) => alarmed(view({ state: 'offline', power: power(change) }))
  expect([at({ state: 'stopped' }), at({ state: 'starting' }), at({ state: 'running' })]).toEqual([false, false, true])
})
it('a regra se lê em frases', () => {
  const t = ((text: string, params: Record<string, string | number> = {}) => text.replace(/{{(\w+)}}/g, (_, name: string) => String(params[name]))) as never
  expect(ruleTexts(t, { ...rule, hours: [{ days: [1, 2, 3, 4, 5], from: '20:00', to: '07:00' }], startAt: [{ days: [0, 1, 2, 3, 4, 5, 6], at: '08:30' }] })).toEqual([
    'Para depois de 1 h sem nada rodando, com aviso 10 min antes.', 'Só pode parar: de segunda a sexta, das 20:00 às 07:00.', 'Liga sozinha: todos os dias, às 08:30.', 'Se um card chegar com ela parada, quem administra é avisado.', 'Horários no fuso America/Sao_Paulo.'])
  // Quem só observa também não liga: a frase não promete a hora marcada.
  const watching = (change: Partial<PowerRule>) => ruleTexts(t, { ...rule, observing: { until: 1 }, ...change }).includes('Só observando, ela também não liga sozinha: fica anotado no registro.')
  expect([watching({ startAt: [{ days: [1], at: '08:30' }] }), watching({ cards: 'schedule' }), watching({})]).toEqual([true, true, false])
  expect([minutesText(45), minutesText(90), minutesText(120)]).toEqual(['45 min', '1 h 30 min', '2 h'])
})
