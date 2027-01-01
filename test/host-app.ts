import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data, Request } from '../src/common.ts'
import { createHost } from '../src/host.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './temporary.ts'

/** The limit only ends what will never come. It measures nothing: a full machine takes many times what an idle one does. */
export async function until<T>(check: () => T | undefined | false | Promise<T | undefined | false>, ms = 30_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(15)) { const value = await check(); if (value) return value }
  throw new Error('Tempo de espera do teste excedido.')
}

// "autorizar" runs the tests only after the owner allows it. The words of the prompt choose what this agent does. "espera" keeps the turn open until the file "pode" appears.
// While the file "semrede" exists, it gives up like the real one without network: half of the work, the notice in the place of the answer and a turn that ended well.
const mock = (path: string) => `const readline = require('node:readline'), fs = require('node:fs');
const send = message => console.log(JSON.stringify({jsonrpc:'2.0',...message}));
const update = value => send({method:'session/update',params:{sessionId:'s',update:value}});
const say = text => update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});
let turn;
readline.createInterface({input: process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') {
    if (fs.existsSync(${JSON.stringify(join(path, 'recusa'))})) process.exit(3);
    // While the file "abrindo" exists it is still opening, and heard nothing yet.
    const open = () => fs.existsSync(${JSON.stringify(join(path, 'abrindo'))}) ? setTimeout(open, 15) : send({id:m.id,result:{protocolVersion:1,agentCapabilities:{promptCapabilities:{image:true},sessionCapabilities:{resume:{}}}}});
    open();
  }
  if (m.method === 'session/new' || m.method === 'session/resume') send({id:m.id,result:{sessionId:m.params.sessionId || 's-' + process.pid}});
  if (m.method === 'session/cancel' && turn) send({id:turn,result:{stopReason:'cancelled'}});
  // Depois da resposta a IA ainda trabalha um pouco, como uma de verdade: sem isso o fim chega junto e "trabalhando" nem é avisado.
  if (m.id === 900) { say('Decisão recebida.'); setTimeout(() => send({id:turn,result:{stopReason:'end_turn'}}), 150); }
  if (m.id === 901) {
    const allowed = m.result.outcome.optionId === 'allow_once';
    update({sessionUpdate:'tool_call_update',toolCallId:'v',status:allowed ? 'completed' : 'failed',content:[{type:'content',content:{type:'text',text:allowed ? ' 3 pass\\n 0 fail\\nRan 3 tests across 1 file. [1s]' : 'Permission denied'}}]});
    say('Resposta: ' + m.result.outcome.outcome);
    return send({id:turn,result:{stopReason:'end_turn'}});
  }
  if (m.method !== 'session/prompt') return;
  turn = m.id;
  const text = m.params.prompt.at(-1).text, asked = text.replace(/<otg-afiar>[^]*?<\\/otg-afiar>/g, ''), has = word => asked.includes(word);
  fs.appendFileSync(${JSON.stringify(join(path, 'prompts'))}, JSON.stringify(text) + '\\n');
  const end = (stopReason = 'end_turn') => send({id:m.id,result:{stopReason}});
  if (fs.existsSync(${JSON.stringify(join(path, 'semrede'))})) {
    if (has('metade')) { say('Vou começar.'); update({sessionUpdate:'tool_call',toolCallId:'m',title:'Editar a.txt',kind:'edit',status:'completed',rawInput:{path:'a.txt'}}); }
    if (has('dizendo')) say('Falta pouco.');
    say('\\n⚠ There was a network issue connecting to the server, please try again.\\n');
    return end();
  }
  if (fs.existsSync(${JSON.stringify(join(path, 'cota'))})) return send({id:m.id,error:{code:8,message:'Quota exhausted for this model'}});
  if (has('calada')) return end();
  if (has('recusar')) { say('Não posso.'); return end('refusal'); }
  if (has('tokens')) return end('max_tokens');
  if (has('quebra')) process.exit(7);
  if (has('permissão')) return send({id:900,method:'session/request_permission',params:{sessionId:'s',toolCall:{toolCallId:'p',title:'Publicar o site',kind:'execute'},options:[{optionId:'allow_once',kind:'allow_once',name:'Permitir'},{optionId:'reject_once',kind:'reject_once',name:'Negar'}]}});
  if (has('autorizar')) {
    const tool = () => update({sessionUpdate:'tool_call',toolCallId:'v',title:'Run bun test',kind:'execute',status:'pending',rawInput:{CommandLine:'bun test'}});
    if (has('antes')) setTimeout(tool, 40);
    else tool();
    return send({id:901,method:'session/request_permission',params:{sessionId:'s',toolCall:{toolCallId:'v',title:'Run bun test',kind:'execute',rawInput:{CommandLine:'bun test'}},options:[{optionId:'allow_once',kind:'allow_once',name:'Permitir'},{optionId:'reject_once',kind:'reject_once',name:'Negar'}]}});
  }
  if (has('fundo')) {
    update({sessionUpdate:'tool_call',toolCallId:'f',title:'Run bun test',kind:'execute',status:'pending',rawInput:{CommandLine:'bun test'}});
    update({sessionUpdate:'tool_call_update',toolCallId:'f',status:'completed',content:[{type:'content',content:{type:'text',text:'Command running in background with ID: 1'}}]});
  }
  if (has('etapas')) update({sessionUpdate:'tool_call',toolCallId:'e',name:'update_steps',title:'Run update_steps',kind:'other',status:'completed',rawInput:{steps:[{status:'done',title:'Ler'},{status:'in_progress',title:'Escrever a tela'},{status:'pending',title:'Testar'},{status:'pending',title:'Revisar'}]}});
  // "sem-testes": like an AI that answers about the tests without running them again.
  if (has('testes') && fs.existsSync(${JSON.stringify(join(path, 'sem-testes'))})) { say('A falha é antiga, e o CI passou.'); return end(); }
  if (has('testes')) {
    update({sessionUpdate:'tool_call',toolCallId:'t',title:'Run bun test',kind:'execute',status:'pending',rawInput:{CommandLine:'bun test'}});
    update({sessionUpdate:'tool_call_update',toolCallId:'t',status:'completed',content:[{type:'content',content:{type:'text',text:' 12 pass\\n 0 fail\\nRan 12 tests across 2 files. [1.2s]'}}]});
  }
  if (has('aberta')) update({sessionUpdate:'tool_call',toolCallId:'a',title:'Run sleep',kind:'execute',status:'pending',rawInput:{CommandLine:'sleep 999'}});
  if (has('aviso')) { say('⚠ A tabela de preços está sem índice.'); return end(); }
  if (has('entrega')) {
    // Like an agent that edits a file and stops there. Asked to finish, it commits and sends, unless the person said "teimosa".
    const cp = require('node:child_process'), file = require('node:path').join(process.cwd(), 'loja.ts'), git = (...args) => cp.execFileSync('git', ['-c','user.name=T','-c','user.email=t@exemplo.com',...args]);
    if (!has('Aviso do OTG')) { fs.writeFileSync(file, text); update({sessionUpdate:'tool_call',toolCallId:'x' + m.id,title:'Editar loja.ts',kind:'edit',status:'completed',content:[{type:'diff',path:file,oldText:null,newText:text}]}); }
    else if (!fs.existsSync(${JSON.stringify(join(path, 'teimosa'))})) { git('add','.'); git('commit','-qm','loja'); git('push','-q','origin','HEAD'); }
  }
  if (has('imagem')) {
    update({sessionUpdate:'tool_call',toolCallId:'i',title:'Captura',kind:'other',status:'pending'});
    update({sessionUpdate:'tool_call_update',toolCallId:'i',status:'completed',content:[{type:'content',content:{type:'image',mimeType:'image/png',data:fs.readFileSync(${JSON.stringify(join(path, 'tela.png'))}).toString('base64')}}]});
  }
  if (has('inglês')) update({sessionUpdate:'session_info_update',title:'Fix the login screen'});
  if (has('título')) update({sessionUpdate:'session_info_update',title:'Corrige o login sem internet'});
  if (has('gasto')) for (const outputTokens of [2, 5]) update({sessionUpdate:'usage_update',used:500,size:1000,_meta:{antigravity:{turnUsage:{inputTokens:10,outputTokens}}}});
  say('Feito: ' + text);
  if (has('atrasada')) { end(); return setTimeout(() => update({sessionUpdate:'tool_call',toolCallId:'d',title:'Run bun test',kind:'execute',status:'pending',rawInput:{CommandLine:'bun test'}}), 5); }
  if (!has('espera')) return setTimeout(end, 40);
  const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(join(path, 'pode'))})) { clearInterval(timer); end(); } }, 15);
});`

/** Puts the pretend Antigravity in a folder of the PATH. */
export function pretendAgy(path: string) {
  writeFileSync(join(path, 'mock.cjs'), mock(path))
  writeFileSync(join(path, 'agy'), `#!/bin/sh\ncase "$1" in models|--version) echo 1.0.0; exit 0;; esac\nexec "${process.execPath}" "${join(path, 'mock.cjs')}" "$@"\n`, { mode: 0o700 })
}

type Options = { config?: Data; timing?: Parameters<typeof createHost>[2]; before?: (path: string) => void; /** As it comes: the requests go with the instruction to sharpen them. */ sharpen?: boolean }

/** A host with a pretend Antigravity and a pretend "claude agents", in a home folder of its own. */
export function hostApp({ config: more = {}, timing: times = {}, before, sharpen = false }: Options = {}) {
  // Nothing here looks at the real services: a test that needs them away says so.
  const timing = { observe: 60, resume: 30, retries: [40, 40], look: 40, online: async () => undefined, machine: () => ({ at: 0 }), ...times }
  const path = temporaryFolder('otg-host-'), saved = { PATH: process.env.PATH, HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }
  pretendAgy(path)
  writeFileSync(join(path, 'claude'), `#!/bin/sh\n[ "$1" = agents ] && { [ -f "${path}/claude-lento" ] && sleep 1; [ -f "${path}/claude-falha" ] && exit 1; cat "${path}/claude.json"; exit 0; }\necho 2.1.0\n`, { mode: 0o700 })
  writeFileSync(join(path, 'claude.json'), '[]')
  Object.assign(process.env, { PATH: path + ':' + saved.PATH, HOME: path, CLAUDE_CONFIG_DIR: join(path, '.claude') })
  delete process.env.CODEX_HOME
  const project = join(path, 'projeto'), file = join(path, 'db.sqlite')
  mkdirSync(project)
  before?.(path)
  // Counting reads histories and opens the agents to ask for their models: only the tests of it do.
  const config = { id: 'casa', name: 'Casa', usage: false, published: false, database: file, projects: [{ id: 'otg', name: 'OTG', cwd: project }], ...more }
  let store = new Store(file), host = createHost(config, store, timing)
  // The pretend agent asks for permissions because these tests look at what a request does. The usual, not asking, has a test of its own.
  store.configure('permissions', 'ask')
  // And it answers with what it heard, which these tests compare with what was written.
  if (!sharpen) store.configure('sharpen', 'off')
  const token = store.pair(store.issuePairing(), 'Web')
  const items: Data[] = []
  const listen = () => host.hub.subscribe(item => { if (item) items.push(item) })
  listen()
  const call = (method: 'GET' | 'POST', route: string, body: Data = {}, extra: Partial<Request> = {}) =>
    host.handle({ method, path: '/v1/' + route, token, ...(method === 'POST' ? { body, requestId: randomUUID() } : {}), ...extra })
  return {
    path, project, call, items, get host() { return host }, get store() { return store },
    /** Only whole lines: the pretend agent may still be writing the last one. */
    prompts: (): string[] => existsSync(join(path, 'prompts')) ? readFileSync(join(path, 'prompts'), 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line)) : [],
    async start(text: string, agent = 'antigravity') { return (await call('POST', 'start', { project: 'otg', agent, text })).body.session as Data },
    /** The line of a session as the screens get it, once it is in the wanted state. */
    line: (id: string, situation?: string): Promise<Data> => until(async () => {
      const row = (await call('GET', 'inventory')).body.sessions.find((item: Data) => item.id === id)
      return row && (!situation || row.situation === situation) ? row : undefined
    }),
    /** States of a session in the order they were told. */
    told: (id: string) => items.filter(item => item.type === 'session' && item.session.id === id).map(item => item.session.situation as string),
    claude: (rows: Data[]) => writeFileSync(join(path, 'claude.json'), JSON.stringify(rows)),
    restart(between: (path: string) => void = () => {}) { host.close(); store.close(); between(path); store = new Store(file); host = createHost(config, store, timing); listen() },
    close() {
      host.close(); store.close()
      for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value
      // An agent opened only to be asked for its models may still be writing in this HOME when it is ended.
      rmSync(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    },
  }
}
