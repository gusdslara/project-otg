const query = selector => document.querySelector(selector)
const status = query('#status')
const inventory = query('#inventory')
const detail = query('#session')
let client
let passwordLogin = false
let devices = []
let unlockedKey, unlockedSalt
sessionStorage.removeItem('otg-device')
const vaultName = 'otg-vault'
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0))
async function vaultKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'}, material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
async function saveDevice(password) {
  const salt = unlockedSalt || crypto.getRandomValues(new Uint8Array(16))
  const key = unlockedKey || await vaultKey(password,salt)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt({name:'AES-GCM',iv}, key,new TextEncoder().encode(JSON.stringify(devices)))
  unlockedKey=key; unlockedSalt=salt
  localStorage.setItem(vaultName,JSON.stringify({salt:encode(salt),iv:encode(iv),data:encode(bytes)}))
}
query('#unlock-form').onsubmit = event => {
  event.preventDefault()
  void run(async () => {
    const vault = JSON.parse(localStorage.getItem(vaultName))
    const field = query('#unlock-password')
    try {
      const key = await vaultKey(field.value, decode(vault.salt))
      const saved = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(vault.iv)}, key, decode(vault.data))))
      devices=Array.isArray(saved)?saved:[saved]
      client=devices[0]
      unlockedKey=key; unlockedSalt=decode(vault.salt)
    } catch { throw Error('Senha incorreta ou pareamento local indisponível.') }
    finally { field.value = '' }
    await refresh()
  })
}
let boardTimer
let boardView = 0
function closeBoard() { clearTimeout(boardTimer); boardView++ }

let selected

function node(tag, text, css) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (css) element.className = css
  return element
}

function button(text, onClick, css) {
  const element = node('button', text, css)
  element.type = 'button'
  element.addEventListener('click', onClick)
  return element
}

async function api(path, data) {
  const headers = { Accept: 'application/json' }
  if (client?.token) headers.Authorization = 'Bearer ' + client.token
  if (data) {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = crypto.randomUUID()
  }
  const result = await fetch((client?.prefix || '') + '/v1/' + path, {
    method: data ? 'POST' : 'GET', headers,
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(26_000),
  })
  const json = await result.json()
  if (!result.ok) throw new Error(json.error || 'PC indisponível.')
  return json
}

async function run(action) {
  status.textContent = ''
  try { await action() }
  catch (error) { status.textContent = error.message }
}

query('#direct').addEventListener('change', event => {
  query('#machine-field').hidden = event.target.checked
  query('#machine').required = !event.target.checked
})

query('#pair-form').addEventListener('submit', event => {
  event.preventDefault()
  void run(async () => {
    const prefix = query('#direct').checked ? '' : '/pc/' + encodeURIComponent(query('#machine').value)
    if(devices.some(d=>d.prefix===prefix)) throw Error('Este PC já está pareado.')
    const previous=client
    client = { prefix }
    try {
      const result = await api('pair', { code: query('#code').value, name: 'Navegador' })
      client.token = result.token
      client.name = result.machine.name
      devices.push(client)
      await saveDevice(query('#password').value)
      query('#password').value = ''
      query('#code').value = ''
      await refresh()
    } catch (error) {
      if (!client.token) client = previous
      throw error
    }
  })
})

query('#refresh').addEventListener('click', () => run(refresh))

async function refresh() {
  closeBoard()
  query('#login').hidden = !passwordLogin || Boolean(client)
  query('#unlock').hidden = passwordLogin || Boolean(client?.token) || !localStorage.getItem(vaultName)
  query('#pair').hidden = passwordLogin || Boolean(client?.token) || !query('#unlock').hidden
  query('#refresh').hidden = !client?.token
  if (!client?.token) return
  const current=client
  inventory.hidden=Boolean(selected)
  if(!selected){
    const bar=node('div','','actions')
    for(const device of devices) bar.append(button(device.name || device.prefix || 'PC local',()=>run(async()=>{
      client=device; selected=null; await refresh()
    }),device===client?'primary':''))
    if(passwordLogin) bar.append(button('Sair',()=>run(async()=>{ await fetch('/v1/logout',{method:'POST',headers:{Authorization:'Bearer '+client.token}});location.reload() })))
    else bar.append(button('Adicionar PC',()=>{
      query('#pair').hidden=false
      query('#password').required=false
      query('#password').parentElement.hidden=true
      query('#pair').scrollIntoView()
    }),button('Bloquear',()=>location.reload()))
    inventory.replaceChildren(bar)
  }
  const data = await api('inventory')
  if(current!==client)return
  inventory.hidden = Boolean(selected)
  detail.hidden = !selected
  if (selected) return showSession(selected)
  inventory.append(node('h2', data.machine.name))
  const leave = button('Desparear este PC', () => run(async () => {
    if(!confirm('Desparear este navegador do PC '+data.machine.name+'?')) return
    await api('revoke', {})
    devices=devices.filter(d=>d!==client)
    client=devices[0]
    if(devices.length) await saveDevice()
    else {localStorage.removeItem(vaultName);location.reload();return}
    inventory.hidden = true
    await refresh()
  }))
  if(!passwordLogin) inventory.append(leave)
  inventory.append(settingsForm(data.settings))
  inventory.append(button('Ditar ou digitar comando',() => run(() => command(data))))
  projectDashboard(data)

}

async function showSession(id,before=null) {
  const data = await api('sessions/' + id + (before===null?'':'/before/'+before))
  selected = id
  inventory.hidden = true
  detail.hidden = false
  detail.replaceChildren(button('Voltar', () => run(() => { selected = null; return refresh() })), node('h2', data.session.title),
    node('p', [data.session.status, data.session.approval && 'Aprovação · '+data.session.approval].filter(Boolean).join(' · '), 'meta'))
  const questions=node('section')
  detail.append(questions)
  let pendingVersion
  function renderQuestions(requests){
    const version=JSON.stringify(requests)
    if(version===pendingVersion)return
    pendingVersion=version
    questions.replaceChildren()
    for(const request of requests)showPending(id,request,questions)
  }
  renderQuestions(data.pending)
  if(!data.session.hook && data.session.status!=='ativa fora do OTG'){
    const form = node('form')
    const input = node('textarea')
    input.placeholder = 'Mensagem para esta sessão'
    input.setAttribute('aria-label', input.placeholder)
    input.required = true
    const send = node('button', 'Enviar', 'primary')
    form.append(input, send)
    form.addEventListener('submit', event => {
      event.preventDefault()
      send.disabled = true
      void run(async () => {
        try {
          if(data.session.external){
            if(data.session.status==='atividade desconhecida' && !confirm('Continuar esta conversa no PC pelo OTG? Confirme que nenhum turno está em execução na IDE.'))return
            const result=await api('resume',{session:id,text:input.value,closedOnPc:true})
            await showSession(result.session.id)
          }else{await api('message',{session:id,text:input.value});await showSession(id)}
        }
        finally { send.disabled = false }
      })
    })
    detail.append(form)
    if (['em execução', 'aguardando'].includes(data.session.status)) detail.append(button('Interromper', () => run(async () => {
      if (confirm('Interromper esta sessão?')) { await api('interrupt', { session: id }); await showSession(id) }
    })))
  }
  if(data.before)detail.append(button('Ver mensagens anteriores',()=>run(()=>showSession(id,data.before))))
  if(before!==null)detail.append(button('Voltar às mais recentes',()=>run(()=>showSession(id))))
  const transcript=node('section')
  detail.append(transcript)
  let messageVersion
  function renderTranscript(messages){
    const version=JSON.stringify(messages)
    if(version===messageVersion)return
    messageVersion=version
    transcript.replaceChildren()
    for(const message of messages){
      const card=node('article')
      card.append(node('strong',message.role==='user'?'Você':message.role==='assistant'?'Agente':'Serviço'),node('pre',message.text))
      transcript.append(card)
    }
  }
  renderTranscript(data.messages)
  updateDetail=next=>{
    if(selected!==id || !transcript.isConnected)return
    detail.querySelector('.meta').textContent=[next.session.status,next.session.approval && 'Aprovação · '+next.session.approval].filter(Boolean).join(' · ')
    renderQuestions(next.pending)
    if(before===null)renderTranscript(next.messages)
  }

}

function showPending(session, request, parent) {
  const card = node('article')
  card.append(node('h3', request.title || 'Pergunta'))
  const decide = values => run(async () => { await api('decision', { pending: request.id, ...values }); await showSession(session) })
  if (request.kind === 'permission') {
    card.append(node('pre', request.detail))
    for (const option of request.options) card.append(button(option.label, () => decide({ option: option.id })))
  } else if (request.kind === 'question') {
    const form = node('form')
    const fields = []
    for (const question of request.questions) {
      const label = node('label', question.question)
      const field = node('input')
      field.placeholder = (question.options || []).map(option => option.label).join(' / ')
      field.required = true
      label.append(field)
      form.append(label)
      fields.push([question, field])
    }
    form.append(node('button', 'Enviar resposta', 'primary'))
    form.addEventListener('submit', event => {
      event.preventDefault()
      decide({ answers: Object.fromEntries(fields.map(([question, field]) => [question.question, field.value])) })
    })
    card.append(form)
  } else {
    const form=node('form')
    const fields=[]
    const schema=request.schema || {}
    for(const [key,prop] of Object.entries(schema.properties || {})){
      const label=node('label',prop.title || key)
      const input=prop.enum || prop.type==='boolean' ? node('select'):node('input')
      const options=prop.enum || (prop.type==='boolean' ? [true,false] : [])
      if(options.length) {
        input.append(node('option',''))
        for(const choice of options) input.append(node('option',String(choice)))
      } else if(['integer','number'].includes(prop.type)) {input.type='number'; input.step=prop.type==='number'?'any':'1'}
      input.required=schema.required?.includes(key) || false
      fields.push([key,prop.type,input]); label.append(input); form.append(label)
    }
    form.append(node('button','Enviar resposta'))
    form.onsubmit=e=>{
      e.preventDefault()
      const answers=Object.fromEntries(fields.filter(([, ,input])=>input.value!=='').map(([key,type,input])=>
        [key,type==='boolean'?input.value==='true':['integer','number'].includes(type)?Number(input.value):input.value]))
      decide({answers})
    }
    card.append(form)
  }
  card.append(button(request.kind === 'permission' ? 'Negar pedido' : 'Cancelar pergunta', () => decide({ cancelled: true })))
  parent.append(card)
}

void run(async () => {
  const response = await fetch('/v1/access')
  if (response.ok) passwordLogin = (await response.json()).passwordLogin === true
  await refresh()
})
query('#login-form').onsubmit = event => {
  event.preventDefault()
  void run(async () => {
    const field=query('#site-password')
    const password=field.value
    field.value=''
    const response=await fetch('/v1/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})})
    const result=await response.json()
    if(!response.ok) throw Error(result.error || 'Falha ao entrar')
    devices=result.machines.map(m=>({name:m.id+(m.online?'':' · offline'),prefix:'/pc/'+encodeURIComponent(m.id),token:result.token,online:m.online}))
    client=devices.find(m=>m.online) || devices[0]
    if(!client) throw Error('Nenhum PC cadastrado na VPS.')
    await refresh()
  })
}

function settingsForm(settings = {}) {
  const box = node('details')
  box.append(node('summary','Integrações e aprovação'))
  const form = node('form')
  const key = node('select')
  const labels = {geminiKey:'Chave Gemini', openaiKey:'Chave OpenAI', claudeKey:'Chave Claude', githubToken:'Token GitHub',
    voiceKind:'IA de voz (gemini ou openai)', voiceModel:'Modelo de voz', codexPolicy:'Aprovação Codex (review ou default)'}
  for (const [id,name] of Object.entries(labels)) {
    const item = node('option',name + (settings.configured?.includes(id) ? ' · configurada' : ''))
    item.value = id
    key.append(item)
  }
  const input = node('input')
  input.autocomplete = 'off'
  key.onchange = () => {input.type = /Key$|Token$/.test(key.value) ? 'password':'text'; input.value = settings[key.value] || ''}
  key.onchange()
  form.append(key,input,node('button','Salvar no PC'))
  form.onsubmit = e => { e.preventDefault(); void run(async () => { await api('settings',{key:key.value,value:input.value}); input.value=''; await refresh() }) }
  box.append(form)
  return box
}

async function githubProject(project) {
  closeBoard()
  const view = boardView
  const github = (action,args={}) => api('github',{project:project.id,action,...args})
  const issues = await github('issues')
  if (view !== boardView) return
  const panel = node('section')
  inventory.replaceChildren(button('Voltar',() => run(refresh)),node('h2',issues.repo),panel)
  const edit = async (action,args,title='') => {
    const value = prompt('Título',title)
    if (value?.trim()) await github(action,{...args,title:value})
    await githubProject(project)
  }
  function sessionActions(item) {
    const actions = node('div','','actions')
    for (const agent of ['claude','codex','antigravity']) actions.append(button(agent,() => run(async () => {
      const text = prompt('Mensagem inicial',item.title + ' ' + (item.content?.url || item.url || ''))
      if (text?.trim()) {closeBoard(); await showSession((await api('start',{project:project.id,agent,text})).session.id)}
    })))
    return actions
  }
  panel.append(button('Nova issue',() => run(() => edit('create',{}))),button('Quadros GitHub Projects',() => run(async () => {
    const boards = await github('boards')
    if (view !== boardView) return
    panel.replaceChildren(node('h3','Quadros'))
    for (const b of boards.items) panel.append(button(b.title,() => run(() => openBoard(b))))
  })))
  for (const issue of issues.items) {
    const row = node('article')
    row.append(node('strong','#'+issue.number+' '+issue.title), node('span',issue.labels.map(l=>l.name).join(' · ')),
      button('Editar título',() => run(() => edit('update',{number:issue.number},issue.title))),sessionActions(issue))
    panel.append(row)
  }
  async function openBoard(board) {
    closeBoard()
    const version = boardView
    const args = {board:board.number}
    const columns = node('div','','columns')
    panel.replaceChildren(node('h3',board.title),button('Novo card',() => run(async () => {
      const title = prompt('Título do card')
      if (title?.trim()) { await github('draft',{...args,title}); await openBoard(board) }
    })),columns)
    async function update() {
      if (version !== boardView) return
      try {
        const {items,statuses} = await github('cards',args)
        if (version !== boardView) return
        const groups = new Map(statuses.map(s=>[s.name,[]]))
        for (const item of items) {
          const key = item.status || 'Sem status'
          if (!groups.has(key)) groups.set(key,[])
          groups.get(key).push(item)
        }
        columns.replaceChildren()
        for (const [name,cards] of groups) {
          const column = node('section')
          column.append(node('h3',name+' · '+cards.length))
          for (const item of cards) {
            const card = node('article')
            card.append(node('strong',item.title),sessionActions(item))
            const move = node('select')
            move.setAttribute('aria-label','Mover '+item.title)
            move.append(node('option','Mover para…'))
            for (const s of statuses) {const opt=node('option',s.name); opt.value=s.id; move.append(opt)}
            move.onchange = () => run(async()=>{ if(move.selectedIndex>0){await github('move',{...args,item:item.id,status:move.value}); await openBoard(board)} })
            card.append(move); column.append(card)
          }
          columns.append(column)
        }
      } finally { if (version === boardView) boardTimer=setTimeout(()=>run(update),8000) }
    }
    await update()
  }
}

async function command(data) {
  const text = prompt('Digite ou use o ditado do teclado')
  if (!text?.trim()) return
  const intent = await api('command',{text})
  function select(values, term, key) {
    const matches = values.filter(item=>!term || [item.id,item[key]].some(v=>String(v).toLowerCase().includes(term.toLowerCase())))
    if (matches.length===1) return matches[0]
    if (!matches.length) throw Error('Nenhum resultado para o comando.')
    const index = prompt(matches.map((m,i)=>(i+1)+'. '+m[key]).join('\n')+'\nEscolha o número')
    if (!index || !matches[Number(index)-1]) throw Error('Seleção cancelada.')
    return matches[Number(index)-1]
  }
  if (intent.machine && ![data.machine.id,data.machine.name].some(n=>n.toLowerCase().includes(intent.machine.toLowerCase()))) throw Error('O PC pareado é '+data.machine.name)
  if (intent.action==='unknown') throw Error('Comando não identificado.')
  if (intent.action==='list_pending') { await refresh(); return }
  if (['open_project','start','issue_create','issue_update','card_create','issue_start','card_start','card_move'].includes(intent.action)) {
    const project = select(data.projects,intent.project,'name')
    if (intent.action==='open_project') {
      const card=document.getElementById('project-'+project.id)
      if(card){card.open=true;card.scrollIntoView()}
      return
    }
    if (['issue_start','card_start','card_move'].includes(intent.action)) {
      const github=(action,options={})=>api('github',{project:project.id,action,...options})
      let item
      if(intent.action==='issue_start') {
        const issues=await github('issues')
        const number=String(intent.session || '').replace(/^#/,'')
        item=issues.items.find(i=>String(i.number)===number) || select(issues.items,intent.session,'title')
      } else {
        const board=select((await github('boards')).items,null,'title')
        const cards=await github('cards',{board:board.number})
        item=select(cards.items,intent.session,'title')
        if(intent.action==='card_move'){
          const status=select(cards.statuses,intent.text,'name')
          if(confirm(item.title+' → '+status.name+'?')) await github('move',{board:board.number,item:item.id,status:status.id})
          return
        }
      }
      intent.text=item.title+' '+(item.content?.url || item.url || '')
      intent.action='start'
    }
    if (intent.action==='start') {
      const agent = intent.agent || prompt('Agente local: claude, codex ou antigravity','codex')
      if (!['claude','codex','antigravity'].includes(agent)) return
      const initial=prompt('Iniciar '+agent+' em '+project.name,intent.text || '')
      if(initial!==null) await showSession((await api('start',{project:project.id,agent,text:initial})).session.id)
      return
    }
    const title=prompt('Confirmar título em '+project.name,intent.text || '')
    if(!title?.trim()) return
    const args={project:project.id,title}
    if(intent.action==='card_create'){
      const boards=await api('github',{project:project.id,action:'boards'})
      args.board=select(boards.items,null,'title').number
      args.action='draft'
    } else if(intent.action==='issue_update'){
      args.number=Number(String(intent.session || '').replace(/^#/,'')); args.action='update'
      if(!Number.isSafeInteger(args.number)||args.number<1) throw Error('Informe o número da issue.')
    } else args.action='create'
    if(confirm('Salvar no GitHub em '+project.name+'?')) await api('github',args)
    await githubProject(project)
    return
  }
  const session=select(data.sessions.filter(s=>!intent.agent||s.agent===intent.agent),intent.session,'title')
  await showSession(session.id)
  if(intent.action==='message'){
    const draft=prompt('Enviar para '+session.title,intent.text || '')
    if(draft?.trim()){await api('message',{session:session.id,text:draft});await showSession(session.id)}
  } else if(intent.action==='interrupt' && confirm('Interromper '+session.title+'?')){
    await api('interrupt',{session:session.id});await showSession(session.id)
  }
}

const ideNames = {claude:'Claude',codex:'Codex',antigravity:'Antigravity'}
let activeIde = 'claude'
const expandedProjects = new Set()
const visibleRows = new Map()
const previousStates = new Map()
const notices = new Map()
let updateDetail
let updateDashboard
const stateLabels = {'em execução':'Em andamento',aguardando:'Pendente',pronta:'Pronta',interrompida:'Interrompida',erro:'Erro'}

function observeSessions(data) {
  const pc = data.machine.id
  const previous = previousStates.get(pc)
  const feed = notices.get(pc) || []
  for (const row of data.sessions) {
    if(previous && stateLabels[row.status] && previous.get(row.id)!==row.status){
      const message=stateLabels[row.status]+' · '+row.title
      feed.unshift({message,id:row.id})
      if(localStorage.getItem('otg-notify')==='on' && window.Notification?.permission==='granted'){
        try { new Notification('Project OTG · '+data.machine.name,{body:message,tag:pc+row.id}) } catch {}
      }
    }
  }
  previousStates.set(pc,new Map(data.sessions.map(s=>[s.id,s.status])))
  notices.set(pc,feed.slice(0,12))
}

function projectDashboard(data) {
  const pc = data.machine.id
  observeSessions(data)
  const dashboard=node('section','','dashboard')
  const tabs=node('nav','','ide-tabs')
  tabs.setAttribute('aria-label','IDE')
  const search=node('input')
  search.type='search'
  search.placeholder='Buscar sessão ou projeto'
  search.setAttribute('aria-label',search.placeholder)
  const projects=node('div','','project-list')
  const activity=node('details','','activity')
  const pending=node('section')
  const create=button('Nova sessão',()=>{
    const dialog=node('dialog'),list=node('section')
    list.append(node('h2','Escolher projeto'))
    for(const p of data.projects)list.append(button(p.name,()=>{dialog.close();composePrompt(p,activeIde)}))
    list.append(button('Cancelar',()=>dialog.close()));dialog.append(list);document.body.append(dialog)
    dialog.onclose=()=>dialog.remove();dialog.showModal()
  })
  dashboard.append(tabs,pending,search,create,projects,activity)
  inventory.append(dashboard)
  function renderRows(){
    tabs.replaceChildren()
    for(const [id,name] of Object.entries(ideNames)){
      const tab=button(name,()=>{activeIde=id;renderRows()},activeIde===id?'primary':'')
      tab.setAttribute('aria-pressed',String(activeIde===id))
      tabs.append(tab)
    }
    pending.replaceChildren()
    const requests=data.pending.filter(p=>data.sessions.some(s=>s.id===p.session && s.agent===activeIde))
    pending.hidden=!requests.length
    if(requests.length)pending.append(node('h3','Aguardando resposta'))
    for(const p of requests)pending.append(button(p.title,()=>run(()=>showSession(p.session)),'primary'))
    projects.replaceChildren()
    const term=search.value.trim().toLocaleLowerCase()
    for(const project of data.projects){
      if(!data.sessions.some(s=>s.project===project.id && s.agent===activeIde))continue
      const key=pc+'/'+project.id
      const pageKey=key+'/'+activeIde
      const rows=data.sessions.filter(s=>s.project===project.id && s.agent===activeIde &&
        (!term || (s.title+' '+project.name).toLocaleLowerCase().includes(term)))
        .sort((a,b)=>Number(b.updated||0)-Number(a.updated||0))
      if(term && !rows.length && !project.name.toLocaleLowerCase().includes(term)) continue
      const panel=node('details','','project-panel')
      panel.id='project-'+project.id
      panel.open=expandedProjects.has(key) || Boolean(term)
      panel.ontoggle=()=>{if(panel.isConnected && !term){if(panel.open)expandedProjects.add(key);else expandedProjects.delete(key)}}
      const summary=node('summary')
      summary.append(node('strong',project.name),node('span',String(rows.length),'count'))
      const body=node('div','','project-body')
      const limitKey='otg-limit/'+key
      const size=Number(localStorage.getItem(limitKey))||3
      const shown=visibleRows.get(pageKey)||size
      for(const session of rows.slice(0,shown)){
        const row=button('',()=>run(()=>showSession(session.id)),'session-row')
        row.append(node('span',session.title),node('small',stateLabels[session.status]||session.status,'state'))
        body.append(row)
      }
      if(!rows.length)body.append(node('p','Nenhuma sessão nesta IDE.','meta'))
      if(rows.length>shown) body.append(button('Ver mais ('+(rows.length-shown)+')',()=>{expandedProjects.add(key);visibleRows.set(pageKey,shown+size);renderRows()}))
      const actions=node('div','','actions')
      actions.append(button('Escrever prompt',()=>composePrompt(project,activeIde),'primary'),button('Issues e quadros',()=>run(()=>githubProject(project))))
      const label=node('label','Sessões por vez')
      const limit=node('select')
      for(const n of [3,5,10])limit.append(node('option',String(n)))
      limit.value=String(size)
      limit.onchange=()=>{localStorage.setItem(limitKey,limit.value);for(const id of Object.keys(ideNames))visibleRows.delete(key+'/'+id);expandedProjects.add(key);renderRows()}
      label.append(limit); actions.append(label);body.append(actions); panel.append(summary,body);projects.append(panel)
    }
    if(!projects.children.length) projects.append(node('p','Nenhum projeto encontrado.','meta'))
    const changes=notices.get(pc)||[]
    activity.replaceChildren(node('summary','Atividade · '+changes.length))
    for(const item of changes) activity.append(button(item.message,()=>run(()=>showSession(item.id))))
    if(!changes.length)activity.append(node('p','As mudanças de estado das sessões aparecem aqui.','meta'))
    if(window.Notification) activity.append(button(localStorage.getItem('otg-notify')==='on'?'Desativar notificações':'Ativar notificações',()=>run(async()=>{
      if(localStorage.getItem('otg-notify')==='on')localStorage.removeItem('otg-notify')
      else if(await Notification.requestPermission()==='granted')localStorage.setItem('otg-notify','on')
      else throw Error('Notificações desativadas no navegador.')
      renderRows()
    })))
  }
  let start
  dashboard.ontouchstart=e=>{start=e.touches.length===1 && !e.target.closest('input,select,textarea') ? e.touches[0]:null}
  dashboard.ontouchend=e=>{
    if(!start)return
    const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY
    start=null
    if(Math.abs(dx)<65 || Math.abs(dx)<2*Math.abs(dy))return
    const ids=Object.keys(ideNames)
    activeIde=ids[Math.max(0,Math.min(2,ids.indexOf(activeIde)+(dx<0?1:-1)))];renderRows()
  }
  search.oninput=renderRows
  renderRows()
  updateDashboard=next=>{
    if(!dashboard.isConnected || next.machine.id!==pc)return
    if(JSON.stringify(data.sessions)!==JSON.stringify(next.sessions) || JSON.stringify(data.projects)!==JSON.stringify(next.projects) || JSON.stringify(data.pending)!==JSON.stringify(next.pending)){
      Object.assign(data,next);renderRows()
    }
  }
}

function composePrompt(project,agent){
  const dialog=node('dialog'),form=node('form'),input=node('textarea')
  input.placeholder='O que você quer fazer neste projeto?';input.required=true
  input.setAttribute('aria-label','Prompt')
  const send=node('button','Iniciar sessão','primary')
  form.append(node('h2',project.name),node('small',ideNames[agent]),input,send,button('Cancelar',()=>dialog.close()))
  form.onsubmit=e=>{e.preventDefault();void run(async()=>{
    if(!input.value.trim())return
    send.disabled=true
    try{const result=await api('start',{project:project.id,agent,text:input.value});dialog.close();await showSession(result.session.id)}
    catch(error){const msg=form.querySelector('output')||form.appendChild(node('output'));msg.textContent=error.message}
    finally{send.disabled=false}
  })}
  dialog.append(form);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();input.focus()
}

let checkingActivity=false
setInterval(async()=>{
  const current=client
  if(!current?.token || checkingActivity)return
  checkingActivity=true
  try{
    const next=await api('inventory')
    if(client!==current)return
    observeSessions(next)
    updateDashboard?.(next)
    const id=selected
    if(id){
      const currentDetail=await api('sessions/'+id)
      if(current===client && selected===id)updateDetail?.(currentDetail)
    }
  }catch{}finally{checkingActivity=false}
},8000)
