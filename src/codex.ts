import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { agentEnv, toolSummary, type Activity, type Ask, type Draft, type Event, type Grants } from './agents.ts'
import type { Data } from './common.ts'

export function codexHistory(cwd: string): Data[] {
  // The local index belongs to Codex. Open it read-only and scope every query to this project.
  const file = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'state_5.sqlite')
  const db = new DatabaseSync(file, {readOnly:true})
  try {
    return db.prepare('SELECT id,title,approval_mode AS approval, updated_at * 1000 AS updatedAt FROM threads WHERE cwd=? AND archived=0 ORDER BY updated_at DESC LIMIT 100').all(cwd)
  } finally { db.close() }
}

export async function codexTurn(cwd: string, text: string, thread: string | null, signal: AbortSignal,
  ask: Ask, event: Event, provider: (id: string) => void, policy: string, draft?: Draft, extra: { activity?: Activity; grants?: Grants; model?: string; effort?: string } = {}) {
  const args: string[] = []
  if (extra.model) args.push('-m', extra.model)
  if (extra.effort) args.push('-c', `model_reasoning_effort=${extra.effort}`)
  args.push('app-server', '--listen', 'stdio://')
  const child = spawn('codex', args, { cwd, env: agentEnv(), stdio: 'pipe' })
  child.stderr.resume()
  const calls = new Map<number, ReturnType<typeof Promise.withResolvers<Data>>>()
  const completed = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<never>()
  stopped.promise.catch(() => {})
  completed.promise.catch(() => {})
  let next = 0
  let drafting = ''
  const send = (msg: Data) => child.stdin.write(JSON.stringify(msg) + '\n')
  function call(method: string, params: Data) {
    const id = ++next
    const wait = Promise.withResolvers<Data>()
    calls.set(id, wait)
    send({ id, method, params })
    return Promise.race([wait.promise, stopped.promise])
  }
  async function receive(msg: Data) {
    if (!msg.method) {
      const wait = calls.get(msg.id)
      calls.delete(msg.id)
      if (msg.error) wait?.reject(new Error('Codex recusou a operação: ' + String(msg.error.message).slice(0,300)))
      else wait?.resolve(msg.result)
      return
    }
    const p = msg.params ?? {}
    if (msg.id != null) {
      if (['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(msg.method)) {
        const command = msg.method === 'item/commandExecution/requestApproval'
        const signature = command ? 'codex:cmd:' + String(p.command ?? '') : 'codex:file:' + String(p.grantRoot ?? '')
        if (extra.grants?.has(signature)) { send({id:msg.id,result:{decision:'acceptForSession'}}); return }
        const amendment = command && Array.isArray(p.proposedExecpolicyAmendment) && p.proposedExecpolicyAmendment.length
          && p.proposedExecpolicyAmendment.every((part: unknown) => typeof part === 'string') ? p.proposedExecpolicyAmendment as string[] : null
        const answer = await ask({ kind:'permission', tool: command ? 'Comando' : 'Editar arquivos',
          title: command ? 'Codex quer executar um comando' : 'Codex quer alterar arquivos',
          summary: String(command ? p.command ?? '' : p.reason ?? p.grantRoot ?? '').slice(0,220), detail:JSON.stringify(p,null,2),
          options:[{id:'accept',kind:'once',label:'Permitir desta vez'},{id:'acceptForSession',kind:'session',label:'Permitir nesta conversa'},
            ...(amendment ? [{id:'always',kind:'always',label:('Permitir sempre ' + amendment.join(' ')).slice(0,80)}] : []),
            {id:'decline',kind:'deny',label:'Negar'}] })
        if (answer.option === 'acceptForSession') extra.grants?.add(signature)
        send({id:msg.id,result:{decision: answer.option === 'always' && amendment ? {acceptWithExecpolicyAmendment:{execpolicy_amendment:amendment}}
          : ['accept','acceptForSession'].includes(answer.option) ? answer.option : 'decline'}})
      } else if (msg.method === 'item/tool/requestUserInput') {
        const answer = await ask({kind:'question', title:'Pergunta do Codex', questions:p.questions.map((q: Data) => ({...q,options:q.options ?? []}))})
        const answers = Object.fromEntries(p.questions.map((q: Data) => [q.id,{answers:answer.answers?.[q.question] ? [answer.answers[q.question]].flat() : []}]))
        send({id:msg.id,result:{answers}})
      } else send({id:msg.id,error:{code:-32601,message:'Solicitação não suportada'}})
    } else if (msg.method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
      if (!drafting) extra.activity?.('writing')
      drafting += p.delta
      draft?.(drafting)
    } else if (msg.method === 'turn/started' || (msg.method === 'item/started' && p.item?.type === 'reasoning')) extra.activity?.('thinking')
    else if (msg.method === 'item/started' && ['commandExecution','fileChange','mcpToolCall','webSearch'].includes(p.item?.type)) {
      const item = p.item
      const summary = item.type === 'commandExecution' ? toolSummary('Comando',{command:item.command})
        : item.type === 'fileChange' ? toolSummary('Editar',{path:(item.changes ?? []).map((c: Data) => c.path).join(', ')})
        : item.type === 'webSearch' ? toolSummary('Busca na web',{query:item.query}) : toolSummary(String(item.tool ?? 'Ferramenta'))
      event('tool',summary)
      extra.activity?.('tool',summary)
    }
    else if (msg.method === 'item/completed' && ['commandExecution','fileChange','mcpToolCall','webSearch'].includes(p.item?.type)) extra.activity?.('thinking')
    else if (msg.method === 'item/completed' && p.item?.type === 'agentMessage') {
      drafting = ''
      draft?.(null)
      event('assistant',p.item.text)
    }
    else if (msg.method === 'turn/completed') {
      if (p.turn.status === 'completed') completed.resolve()
      else completed.reject(new Error(p.turn.error?.message || 'Turno do Codex interrompido.'))
    }
  }
  const stop = () => stopped.reject(new Error('Codex desconectado ou interrompido.'))
  child.once('error', stop)
  child.once('exit', stop)
  child.stdin.on('error', stop)
  signal.addEventListener('abort',stop,{once:true})
  createInterface({input:child.stdout}).on('line', line => {
    try { void receive(JSON.parse(line)).catch(stop) } catch { stop() }
  })
  extra.activity?.('starting')
  try {
    await call('initialize',{clientInfo:{name:'project_otg',version:'0.1.0'},capabilities:{experimentalApi:true}})
    send({method:'initialized'})
    const options = {cwd,approvalPolicy:policy === 'review' ? 'untrusted' : 'on-request',sandbox:'workspace-write'}
    const result = thread ? await call('thread/resume',{...options,threadId:thread}) : await call('thread/start',options)
    provider(result.thread.id)
    await call('turn/start',{threadId:result.thread.id,input:[{type:'text',text,text_elements:[]}]})
    await Promise.race([completed.promise, stopped.promise])
  } finally {
    draft?.(null)
    signal.removeEventListener('abort',stop)
    child.kill()
  }
}

export async function codexMessages(cwd: string, thread: string) {
  const root = process.env.CODEX_HOME || join(homedir(), '.codex')
  const index = new DatabaseSync(join(root,'state_5.sqlite'),{readOnly:true})
  let rollout: string
  try {
    const entry = index.prepare('SELECT rollout_path FROM threads WHERE id=? AND cwd=?').get(thread,cwd)
    if (!entry) throw Error('Sessão fora do projeto.')
    rollout = String(entry.rollout_path)
  } finally { index.close() }
  const messages: {role:string,text:string}[] = []
  const {existsSync,createReadStream} = await import('node:fs')
  if (existsSync(join(root,'thread_history_1.sqlite'))) {
    const db = new DatabaseSync(join(root,'thread_history_1.sqlite'),{readOnly:true})
    try {
      for (const row of db.prepare("SELECT item_json FROM thread_items WHERE thread_id=? AND item_type IN ('userMessage','agentMessage') ORDER BY rollout_ordinal").iterate(thread)) {
        const item=JSON.parse(String(row.item_json))
        const text=item.type==='agentMessage' ? item.text : item.content?.filter((c:Data)=>c.type==='text').map((c:Data)=>c.text).join('\n')
        if(text)messages.push({role:item.type==='agentMessage'?'assistant':'user',text})
      }
    } finally { db.close() }
    if(messages.length)return messages
  }
  const {createZstdDecompress}=await import('node:zlib')
  const stream=existsSync(rollout)?createReadStream(rollout):createReadStream(rollout+'.zst')
  const input=existsSync(rollout)?stream:stream.pipe(createZstdDecompress())
  if(input!==stream)stream.on('error',err=>input.destroy(err))
  for await(const line of createInterface({input})){
    if(!line.trim())continue
    const {type,payload}=JSON.parse(line)
    if(type==='event_msg' && ['user_message','agent_message'].includes(payload?.type) && typeof payload.message==='string')
      messages.push({role:payload.type==='user_message'?'user':'assistant',text:payload.message})
  }
  return messages
}
