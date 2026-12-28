import { afterEach, expect, it, vi, type Mock } from 'vitest'
import source from '../../../public/sw.js?raw'

/** Roda o service worker de verdade (public/sw.js) com um navegador de mentira e devolve como entregar um push a ele. */
function worker(visible: boolean, page: 'avisa' | 'calada' = 'calada') {
  const listeners = new Map<string, (event: { data?: { json(): unknown }; notification?: object; action?: string; waitUntil(work: Promise<unknown>): void }) => void>()
  const shown: { title: string; tag?: string; silent?: boolean; body?: string; actions?: { action: string; title: string }[]; close: Mock<() => void> }[] = []
  const open = () => shown.filter(item => !item.close.mock.calls.length)
  const registration = {
    showNotification: vi.fn(async (title: string, options: { tag?: string; silent?: boolean; body?: string }) => {
      // O mesmo tag troca o aviso que estava na tela.
      if (options.tag) for (const old of open().filter(item => item.tag === options.tag)) old.close()
      shown.push({ title, ...options, close: vi.fn<() => void>() })
    }),
    getNotifications: vi.fn(async ({ tag }: { tag?: string }) => open().filter(item => item.tag === tag)),
  }
  // A página de verdade (usePush) responde se já contou aquela novidade; a tela de senha não responde.
  const asked: string[] = []
  const postMessage = (message: { type: string; tag: string; title: string }, [port]: MessagePort[]) => {
    asked.push(message.tag + ' ' + message.title)
    if (page === 'avisa') port!.postMessage(/^(session|card):/.test(message.tag)); else port!.close()
  }
  const clients = { matchAll: async () => [{ visibilityState: visible ? 'visible' : 'hidden', postMessage }], openWindow: vi.fn(async () => {}) }
  const self = { location: { origin: 'https://otg.exemplo' }, registration, clients, addEventListener: (type: string, listener: never) => listeners.set(type, listener), skipWaiting() {} }
  new Function('self', 'caches', source)(self, {})
  const push = async (data: object) => { let work: Promise<unknown> = Promise.resolve(); listeners.get('push')!({ data: { json: () => data }, waitUntil: promise => { work = promise } }); await work }
  /** O toque no aviso, ou num botão dele. windows: as janelas do console que existem na hora. */
  const click = async (notification: object, windows: object[], action = '') => { clients.matchAll = async () => windows as never; let work: Promise<unknown> = Promise.resolve(); listeners.get('notificationclick')!({ notification, action, waitUntil: promise => { work = promise } }); await work }
  return { push, shown, open, asked, click, openWindow: clients.openWindow }
}
afterEach(() => { vi.useRealTimers() })
const away = { title: 'Casa saiu do ar', body: 'Sem contato há mais de 5 minutos.', tag: 'host:casa', hash: '#/' }
const back = { title: 'Casa voltou', body: 'A máquina está conectado de novo.', tag: 'host:casa', hash: '#/', clear: true, silent: true }
const paused = { title: 'Projeto pausado', body: 'Loja: limite de uso', tag: 'project:p1', hash: '#/kanban' }
const asks = { title: 'Claude precisa de você', body: 'Permissão', tag: 'session:casa:s1', hash: '#/s/s1?pc=casa' }

it('aviso comum toca; "silent" aparece calado', async () => {
  const { push, shown } = worker(false)
  await push(asks)
  await push({ title: 'Terminou', body: 'ok', tag: 'session:casa:s2', hash: '#/', silent: true })
  expect(shown.map(item => [item.title, item.silent])).toEqual([['Claude precisa de você', false], ['Terminou', true]])
})
it('"clear" com o console à vista: o aviso daquele tag sai da tela, nada entra no lugar e os outros ficam', async () => {
  const { push, open, shown } = worker(true, 'avisa')
  await push(away)
  await push(paused)
  expect(open().map(item => item.title)).toEqual(['Casa saiu do ar', 'Projeto pausado'])
  await push(back)
  expect(open().map(item => item.title)).toEqual(['Projeto pausado'])
  expect(shown).toHaveLength(2)
})
it('"clear" sem o console à vista: o navegador exige um aviso, então o "voltou" troca o "saiu do ar", sem som', async () => {
  const { push, open } = worker(false)
  await push(away)
  await push(back)
  expect(open().map(item => [item.title, item.silent])).toEqual([['Casa voltou', true]])
})
it('console à vista e avisando por conta própria: o push de conversa ou de card não vira um segundo aviso', async () => {
  const { push, shown, asked } = worker(true, 'avisa')
  await push(asks)
  await push({ title: 'Aguarda revisão', body: '#7 Card', tag: 'card:c7', hash: '#/kanban/c7' })
  expect(asked).toEqual(['session:casa:s1 Claude precisa de você', 'card:c7 Aguarda revisão'])
  expect(shown).toEqual([])
})
it('janela à vista que não responde (tela de senha, página travada): o aviso do sistema sai', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  const { push, shown } = worker(true)
  const done = push(asks)
  await vi.advanceTimersByTimeAsync(1000)
  await done
  expect(shown.map(item => item.title)).toEqual(['Claude precisa de você'])
})
it('console escondido: ninguém é consultado e o aviso do sistema sai na hora', async () => {
  const { push, shown, asked } = worker(false, 'avisa')
  await push(asks)
  expect(asked).toEqual([])
  expect(shown.map(item => item.title)).toEqual(['Claude precisa de você'])
})
it('tocar no aviso abre direto a conversa ou o card dele: na janela que já existe, ou numa nova', async () => {
  const { push, open, click, openWindow } = worker(false)
  await push(asks)
  const [notice] = open()
  const console = { postMessage: vi.fn(), focus: vi.fn(async () => {}) }
  await click(notice!, [console])
  expect(notice!.close).toHaveBeenCalled()
  expect(console.postMessage).toHaveBeenCalledWith({ type: 'open', hash: '#/s/s1?pc=casa' })
  expect(console.focus).toHaveBeenCalled()
  expect(openWindow).not.toHaveBeenCalled()
  await push({ title: 'Aguarda revisão', body: '#7 Card', tag: 'card:c7', hash: '#/kanban/c7' })
  await click(open()[0]!, [])
  expect(openWindow).toHaveBeenCalledWith('/#/kanban/c7')
})

/** O aviso de que uma máquina vai parar, com os botões no idioma da pessoa. */
const idle = (until = Date.now() + 600_000) => ({ title: 'vps-dev para em 10 min', body: 'Nada roda nela há 50 min.', tag: 'power-idle:casa', hash: '#/maquinas/casa', machine: 'casa', until, actions: [{ id: 'delay', title: 'Adiar 1 h' }, { id: 'today', title: 'Hoje não' }, { id: 'stop', title: 'Parar agora' }] })
/** Uma janela do painel. answer: o que ela responde ao pedido de adiar; sem ele, é a tela de senha, que não responde. */
const panel = (...answers: object[]) => {
  const asked: { type: string; machine?: string; action?: string }[] = [], opened: string[] = []
  return { asked, opened, focus: vi.fn(async () => {}), postMessage: (message: { type: string; hash?: string }, ports?: MessagePort[]) => { if (message.type === 'open') { opened.push(message.hash!); return } asked.push(message); for (const answer of answers) ports![0]!.postMessage(answer) } }
}
it('os botões do aviso de parada aparecem na notificação, e quem adia é uma janela do painel, uma só', async () => {
  const { push, open, click, openWindow } = worker(false), done = { done: true, title: 'Parada adiada', body: 'vps-dev fica ligada até 15:30.' }
  await push(idle())
  expect(open()[0]!.actions).toEqual([{ action: 'delay', title: 'Adiar 1 h' }, { action: 'today', title: 'Hoje não' }, { action: 'stop', title: 'Parar agora' }])
  const first = panel({ taken: true }, done), second = panel({ taken: true }, done)
  await click(open()[0]!, [first, second], 'delay')
  expect(first.asked).toEqual([{ type: 'power', machine: 'casa', action: 'delay', at: expect.any(Number) as number }])
  expect(second.asked).toEqual([])
  // O resultado troca o aviso, calado, e nada se abre na frente da pessoa.
  expect(open().map(({ title, body, tag, silent }) => ({ title, body, tag, silent }))).toEqual([{ title: 'Parada adiada', body: 'vps-dev fica ligada até 15:30.', tag: 'power-idle:casa', silent: true }])
  expect([first.opened, first.focus.mock.calls, openWindow.mock.calls]).toEqual([[], [], []])
})
it('sem janela, recusado ou só com a tela de senha: não adia, não diz que adiou e abre o painel com o motivo', async () => {
  const { push, open, shown, click, openWindow } = worker(false)
  await push(idle())
  await click(open()[0]!, [], 'today')
  expect(openWindow).toHaveBeenLastCalledWith('/#/maquinas/casa?aviso=nao-adiou')
  await push(idle())
  const refused = panel({ taken: true }, { done: false })
  await click(open()[0]!, [refused], 'delay')
  expect(refused.opened).toEqual(['#/maquinas/casa?aviso=nao-adiou'])
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await push(idle())
  const locked = panel(), work = click(open()[0]!, [locked], 'delay')
  await vi.advanceTimersByTimeAsync(1000)
  await work
  expect(locked.opened).toEqual(['#/maquinas/casa?aviso=nao-adiou'])
  expect(shown.map(({ title }) => title)).not.toContain('Parada adiada')
})
it('aviso velho não adia, "Parar agora" só abre a confirmação, e o toque fora dos botões abre a máquina', async () => {
  const { push, open, click } = worker(false), window = panel({ taken: true }, { done: true, title: 'Parada adiada', body: '' })
  await push(idle(Date.now() - 1000))
  await click(open()[0]!, [window], 'delay')
  await push(idle())
  await click(open()[0]!, [window], 'stop')
  await push(idle())
  await click(open()[0]!, [window])
  expect(window.asked).toEqual([])
  expect(window.opened).toEqual(['#/maquinas/casa?aviso=passou', '#/maquinas/casa?parar=casa', '#/maquinas/casa'])
})
