// Terminal: abrir, escrever e guardar o arranjo das janelas.
import { Fail, world, type Part, type Pc } from '../core'
import { type Row } from '../data'

export const encode = (text: string) => Buffer.from(text).toString('base64')
export function feed(pc: Pc, term: Row, text: string) { const bytes = Buffer.from(text); term.screen += text; pc.hub.publish('terminal', { id: term.id, epoch: term.epoch, offset: term.offset, data: bytes.toString('base64') }); term.offset += bytes.length }
/** O tamanho em uso e de qual tela ele é, como o host conta às outras. */
const tell = (pc: Pc, term: Row, more: Row) => pc.hub.publish('terminal', { id: term.id, epoch: term.epoch, offset: term.offset, data: '', turn: ++term.turn, ...more })
const shot = (term: Row) => ({ id: term.id, epoch: term.epoch, offset: term.offset, data: encode(term.screen), turn: term.turn, cols: term.cols, rows: term.rows, ...(term.view === undefined ? {} : { screen: term.view }) })
const PER_PERSON = 12
const GONE = 'O terminal não está mais aberto.'
const changed = (pc: Pc) => pc.hub.publish('terminal.layout', { version: (pc.data.layout ??= { version: 0, areas: [] }).version })
/** Onde o terminal começa: a pasta de um projeto ou de uma conversa, a pasta inicial, ou outra máquina cadastrada, por ssh. */
function place(pc: Pc, target: Row = {}): { cwd: string; host: string } {
  if (target.ssh !== undefined) {
    const remote = (pc.data.ssh as Row[] | undefined)?.find(item => item.id === target.ssh)
    if (!remote) throw new Fail(404, 'Este destino de ssh não está cadastrado nesta máquina.')
    return { cwd: '/home/' + remote.user, host: remote.user + '@' + String(remote.name).toLowerCase().replaceAll(' ', '-') }
  }
  return { cwd: target.machine ? '/home/demo' : '/home/demo/dev/project-otg', host: 'demo@' + pc.id }
}
export function terminal(pc: Pc, data: Row): Row {
  if (data.action === 'list') return { items: [...pc.terms.values()].map(({ id, cwd, name, target, created }) => ({ id, name: name ?? null, created, cwd, command: 'bash', target, owner: world.me })) }
  if (data.action === 'open' && !data.id) {
    if (pc.terms.size >= PER_PERSON) throw new Fail(429, PER_PERSON + ' terminais abertos. Feche um para abrir outro.', { limit: PER_PERSON })
    const id = 'otg-' + crypto.randomUUID().replaceAll('-', '').slice(0, 12), { cwd, host } = place(pc, data.target)
    const prompt = '\x1b[32m' + host + '\x1b[0m:\x1b[34m' + cwd.replace('/home/demo', '~') + '\x1b[0m$ '
    const term = { id, cwd, name: data.name ?? null, target: data.target ?? { machine: true }, created: Date.now(), screen: prompt, line: '', prompt, offset: 0, epoch: 'e0', turn: 0, cols: 80, rows: 24, view: undefined }
    pc.terms.set(id, term)
    changed(pc)
    return shot(term)
  }
  const term = pc.terms.get(data.id)
  if (!term) throw new Fail(409, GONE)
  if (data.action === 'snapshot' || data.action === 'open') return shot(term)
  if (data.action === 'close') { pc.terms.delete(term.id); pc.hub.publish('terminal.closed', { id: term.id }); return { ok: true } }
  if (data.action === 'rename') { term.name = data.name; changed(pc); return { ok: true } }
  if (data.action === 'resize') {
    if (!data.leave) { Object.assign(term, { cols: data.cols, rows: data.rows, view: data.screen ?? '' }); tell(pc, term, { cols: term.cols, rows: term.rows, screen: term.view }); return { ok: true, turn: term.turn } }
    if (term.view === data.screen) { term.view = undefined; tell(pc, term, { free: true }) }
    return { ok: true }
  }
  if (data.action === 'input') for (const char of Buffer.from(data.data, 'base64').toString()) {
    // O que o Ctrl+C faz num shell: larga a linha e mostra o prompt de novo.
    if (char === '\x03') { term.line = ''; feed(pc, term, '^C\r\n' + term.prompt); continue }
    if (char !== '\r') { term.line += char; feed(pc, term, char); continue }
    const line = term.line; term.line = ''
    feed(pc, term, '\r\n' + (line.startsWith('echo ') ? line.slice(5) + '\r\n' : line === 'ls' ? 'README.md  \x1b[34msrc\x1b[0m  \x1b[34mtest\x1b[0m\r\n' : line ? 'bash: ' + line.split(' ')[0] + ': comando simulado\r\n' : '') + term.prompt)
  }
  return { ok: true }
}

export const terminais: Part = {
  host: {
    'POST terminal': ({ pc, body }) => {
      const layout = pc.data.layout ??= { version: 0, areas: [] }
      if (body.action === 'layout') return { layout }
      if (body.action === 'save-layout') {
        // Dois aparelhos não se sobrescrevem: quem grava com a versão antiga recebe o arranjo atual.
        if (body.layout.version !== layout.version) throw new Fail(409, 'O arranjo mudou em outro aparelho.', { layout })
        pc.data.layout = { ...body.layout, version: layout.version + 1 }
        pc.hub.publish('terminal.layout', { version: pc.data.layout.version })
        return { layout: pc.data.layout }
      }
      return terminal(pc, body)
    },
    'GET ssh': ({ pc }) => ({ publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExemploDeChavePublicaDoSimulador otg@' + pc.id, items: pc.data.ssh ??= [{ id: 'ssh-1', name: 'Servidor de testes', user: 'deploy', address: '203.0.113.40', port: 22, fingerprint: 'SHA256:exemplo0123456789exemplo0123456789exemplo01' }] }),
    'POST ssh': ({ pc, body }) => {
      const items: Row[] = pc.data.ssh ??= []
      if (body.action === 'remove') { pc.data.ssh = items.filter(item => item.id !== body.id); return { items: pc.data.ssh } }
      const target = { id: 'ssh-' + (items.length + 1), name: body.name, user: body.user, address: body.address, port: body.port ?? 22, ...(body.machine ? { machine: body.machine } : {}), fingerprint: body.fingerprint ?? 'SHA256:novo0123456789novo0123456789novo0123456789n' }
      if (body.action === 'probe') return { target, os: { id: 'ubuntu', name: 'Ubuntu', version: '26.04', arch: 'x86_64' }, cores: 4, ram: 8 * 1024 ** 3, supported: true, hasOtg: false, root: true }
      items.push(target)
      return { items }
    },
  },
  control: {
    /** O que um programa da máquina escreve no terminal, como veio: {id?, text}. Sem id, vai ao primeiro. */
    'terminal-say': (body, pc) => { const term = body.id ? pc.terms.get(body.id) : [...pc.terms.values()][0]; if (term) feed(pc, term, String(body.text)) },
    /** Uma enxurrada: {mb}. O meio não é mandado; a tela inteira chega em um retrato, como o host faz. */
    'terminal-flood': (body, pc) => {
      const term = [...pc.terms.values()][0]
      if (!term) return
      const line = 'x'.repeat(76) + '\r\n', total = Math.round(Number(body.mb ?? 10) * 1024 * 1024 / line.length)
      for (let sent = 0; sent < 400; sent++) feed(pc, term, line)
      term.screen = term.screen.slice(-4000) + 'linha ' + total + ' de ' + total + '\r\nFIM-DA-SAIDA\r\n' + term.prompt
      term.offset += 1
      const bytes = Buffer.from(term.screen)
      pc.hub.publish('terminal', { id: term.id, epoch: term.epoch, offset: term.offset, data: bytes.toString('base64'), snapshot: true })
      term.offset += bytes.length
    },
    /** O OTG da máquina reiniciou: os terminais seguem abertos, com a contagem do começo. */
    'terminal-restart': (_body, pc) => { for (const term of pc.terms.values()) { Object.assign(term, { epoch: term.epoch + '+', offset: 0, turn: 0, view: undefined }); pc.hub.publish('terminal', { id: term.id, epoch: term.epoch, offset: 0, data: '' }) } },
    /** Outro aparelho da mesma pessoa gravou o arranjo: {areas?}. */
    'terminal-layout': (body, pc) => {
      const layout = pc.data.layout ??= { version: 0, areas: [] }
      pc.data.layout = { ...layout, ...(body.areas ? { areas: body.areas } : {}), version: layout.version + 1 }
      pc.hub.publish('terminal.layout', { version: pc.data.layout.version })
      return { layout: pc.data.layout }
    },
  },
}
