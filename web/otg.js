// Project OTG web console. Plain DOM, no innerHTML: every node is built from text.
const $ = selector => document.querySelector(selector)

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null) continue
    if (key === 'class') element.className = value
    else if (key === 'text') element.textContent = value
    else if (key === 'data') Object.assign(element.dataset, value)
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value)
    else if (key in element && !key.includes('-')) element[key] = value
    else element.setAttribute(key, value)
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) element.append(child)
  return element
}

const icons = {
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  send: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  down: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  tool: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  fork: '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  settings: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  home: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  kanban: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 7v7"/><path d="M12 7v4"/><path d="M16 7v9"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  issue: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/>',
  command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  server: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  smartphone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
}
function icon(name, css = '') {
  const svg = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>', 'image/svg+xml').documentElement
  const copy = document.importNode(svg, true)
  copy.setAttribute('class', 'icon ' + css)
  return copy
}
const button = (label, onclick, css = '', glyph) => h('button', { type: 'button', class: css, onclick }, glyph ? icon(glyph) : null, label ? h('span', { text: label }) : null)
function iconButton(name, label, onclick, css = '') {
  return h('button', { type: 'button', class: 'icon-button ' + css, onclick, title: label, 'aria-label': label }, icon(name))
}

// ---------- time ----------
let skew = 0
const now = () => Date.now() + skew
const pad = value => String(value).padStart(2, '0')
const clock = at => { const d = new Date(at); return pad(d.getHours()) + ':' + pad(d.getMinutes()) }
const dayKey = at => { const d = new Date(at); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
function dayName(at) {
  const key = dayKey(at)
  if (key === dayKey(Date.now())) return 'hoje'
  if (key === dayKey(Date.now() - 86_400_000)) return 'ontem'
  const d = new Date(at)
  return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + (d.getFullYear() === new Date().getFullYear() ? '' : '/' + d.getFullYear())
}
const when = at => dayName(at) + ' às ' + clock(at)
function ago(at) {
  const seconds = Math.max(0, Math.round((now() - at) / 1000))
  if (seconds < 45) return 'agora'
  if (seconds < 3600) return 'há ' + Math.round(seconds / 60) + ' min'
  if (seconds < 6 * 3600) return 'há ' + Math.round(seconds / 3600) + ' h'
  return when(at)
}
function elapsed(since) {
  const seconds = Math.max(0, Math.floor((now() - since) / 1000))
  return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + pad(seconds % 60) + ' s'
}
function remaining(until) {
  const seconds = Math.max(0, Math.floor((until - now()) / 1000))
  return Math.floor(seconds / 60) + ':' + pad(seconds % 60)
}
setInterval(() => {
  for (const element of document.querySelectorAll('[data-since]')) element.textContent = elapsed(Number(element.dataset.since))
  for (const element of document.querySelectorAll('[data-until]')) element.textContent = 'expira em ' + remaining(Number(element.dataset.until))
  updateSync()
}, 1000)

// ---------- state ----------
const ideNames = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
const agentFullNames = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }
const DEFAULT_AGENTS = [
  {
    id: 'claude',
    name: 'Claude Code',
    available: true,
    version: '',
    models: [
      { id: 'default', label: 'Padrão' },
      { id: 'opus', label: 'Opus (mais recente)' },
      { id: 'sonnet', label: 'Sonnet (mais recente)' },
      { id: 'haiku', label: 'Haiku (mais recente)' },
    ],
    defaultModel: 'default',
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
      { id: 'max', label: 'Max' },
    ],
    defaultEffort: 'high',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    available: true,
    version: '',
    models: [
      { id: 'neon', label: 'Neon' },
      { id: 'carbon', label: 'Carbon' },
      { id: 'helium', label: 'Helium' },
      { id: 'hydrogen', label: 'Hydrogen' },
    ],
    defaultModel: 'neon',
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
      { id: 'xhigh', label: 'XHigh' },
    ],
    defaultEffort: 'high',
  },
  {
    id: 'codex',
    name: 'Codex',
    available: true,
    version: '',
    models: [
      { id: 'gpt-5.4', label: 'GPT-5.4' },
      { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
      { id: 'o3', label: 'o3' },
    ],
    defaultModel: 'gpt-5.4',
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
    ],
    defaultEffort: 'medium',
  },
]

function formatModelLabel(id) {
  const raw = String(id || '').trim()
  if (!raw) return ''
  const known = {
    default: 'Padrão',
    'claude-opus-5-6': 'Opus 5.6',
    'claude-opus-5-5': 'Opus 5.5',
    'claude-sonnet-5-6': 'Sonnet 5.6',
    'claude-haiku-5-5': 'Haiku 5.5',
    'claude-fable-5-2': 'Fable 5.2',
    'gpt-5.4': 'GPT-5.4',
    'gpt-5.3-codex': 'GPT-5.3 Codex',
    codex: 'Codex',
    o3: 'o3',
    neon: 'Neon',
    carbon: 'Carbon',
    helium: 'Helium',
    hydrogen: 'Hydrogen',
  }
  if (known[raw.toLowerCase()]) return known[raw.toLowerCase()]
  if (/[A-Z\s]/.test(raw)) return raw
  return raw.replace(/^claude-/, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

function formatEffortLabel(id) {
  const raw = String(id || '').trim()
  if (!raw) return ''
  const known = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' }
  return known[raw.toLowerCase()] || raw
}

function normalizeChoiceList(items, formatter) {
  if (!Array.isArray(items) || !items.length) return []
  return items.map(item => {
    if (typeof item === 'string') return { id: item, label: formatter(item) }
    const id = String(item?.id ?? item?.value ?? item?.name ?? '').trim()
    const label = String(item?.label ?? item?.name ?? formatter(id)).trim() || id
    return { id, label, default: Boolean(item?.default) }
  }).filter(item => item.id)
}

function resolveAgents(inv = data) {
  const defaults = new Map(DEFAULT_AGENTS.map(item => [item.id, item]))
  const incoming = new Map()
  if (Array.isArray(inv?.agents)) {
    for (const item of inv.agents) {
      const id = String(item?.id ?? item?.agent ?? '').trim()
      if (id) incoming.set(id, item)
    }
  } else if (inv?.agents && typeof inv.agents === 'object') {
    for (const [id, item] of Object.entries(inv.agents)) {
      if (item && typeof item === 'object') incoming.set(id, item)
    }
  }
  const order = [...new Set([...DEFAULT_AGENTS.map(item => item.id), ...incoming.keys()])]
  return order.map(id => {
    const def = defaults.get(id)
    const raw = incoming.get(id) || {}
    const models = normalizeChoiceList(raw.models, formatModelLabel)
    const finalModels = models.length ? models : (def?.models || [])
    const efforts = normalizeChoiceList(raw.efforts, formatEffortLabel)
    const finalEfforts = efforts.length ? efforts : (def?.efforts || [])
    const version = typeof raw.version === 'string' ? raw.version.trim() : ''
    const available = raw.available !== undefined ? Boolean(raw.available) : (def?.available ?? true)
    const defaultModel = String(raw.defaultModel || finalModels.find(m => m.default)?.id || finalModels.find(m => m.id === 'default')?.id || def?.defaultModel || finalModels[0]?.id || '')
    const defaultEffort = String(raw.defaultEffort || finalEfforts.find(e => e.default)?.id || def?.defaultEffort || finalEfforts[0]?.id || '')
    return {
      id,
      name: String(raw.name || def?.name || agentFullNames[id] || ideNames[id] || id),
      available,
      version,
      models: finalModels,
      defaultModel,
      efforts: finalEfforts,
      defaultEffort,
    }
  })
}

function agentTooltip(agentInfo) {
  if (!agentInfo) return ''
  if (!agentInfo.available) return agentInfo.name + ' — não instalado neste PC'
  return agentInfo.version ? agentInfo.name + ' · v' + agentInfo.version.replace(/^v/i, '') : agentInfo.name
}

function pickInitialAgent(agents, preferredId) {
  const preferred = agents.find(a => a.id === preferredId)
  if (preferred?.available) return preferred.id
  return agents.find(a => a.available)?.id || agents[0]?.id || 'claude'
}

const vaultName = 'otg-vault'
let client
let passwordLogin = false
let devices = []
let unlockedKey, unlockedSalt
let data = null
let view = { name: 'home' }
let agentFilter = 'all'
let searchTerm = ''
let showAllProjects = false
const groupOpen = new Map()
const groupLimit = new Map()
const badges = new Map()
const previousStates = new Map()
sessionStorage.removeItem('otg-device')

const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0))
async function vaultKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
async function saveDevice(password) {
  const salt = unlockedSalt || crypto.getRandomValues(new Uint8Array(16))
  const key = unlockedKey || await vaultKey(password, salt)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(devices)))
  unlockedKey = key; unlockedSalt = salt
  localStorage.setItem(vaultName, JSON.stringify({ salt: encode(salt), iv: encode(iv), data: encode(bytes) }))
}

async function request(device, path, body) {
  const headers = { Accept: 'application/json' }
  if (device?.token) headers.Authorization = 'Bearer ' + device.token
  if (body) {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = crypto.randomUUID()
  }
  // The same operation ID goes out again when the answer was lost, so the PC never runs an action twice.
  const send = () => fetch((device?.prefix || '') + '/v1/' + path, {
    method: body ? 'POST' : 'GET', headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(26_000),
  }).catch(() => undefined)
  let result = await send()
  if (body && (!result || result.status === 504)) {
    await new Promise(resolve => setTimeout(resolve, 800))
    result = await send() || result
  }
  if (!result) throw Object.assign(new Error('Sem conexão com o OTG.'), { status: 0 })
  const json = await result.json().catch(() => ({}))
  if (!result.ok) throw Object.assign(new Error(json.error || 'PC indisponível.'), { status: result.status })
  return json
}
const api = (path, body) => request(client, path, body)

// ---------- toasts and dialogs ----------
function toast(message, tone = 'info', action) {
  const item = h('div', { class: 'toast ' + tone, role: tone === 'error' ? 'alert' : 'status' },
    icon(tone === 'error' ? 'alert' : tone === 'warn' ? 'help' : 'check'), h('span', { text: message }))
  if (action) item.append(button(action.label, () => { item.remove(); action.run() }, 'link'))
  item.append(iconButton('close', 'Fechar aviso', () => item.remove(), 'small'))
  $('#toasts').append(item)
  while ($('#toasts').children.length > 4) $('#toasts').firstElementChild.remove()
  setTimeout(() => item.remove(), tone === 'error' ? 9000 : 6000)
}
async function run(action) {
  try { return await action() }
  catch (error) { toast(error.message || 'Falha inesperada.', 'error') }
}

function openDialog(title, css = '') {
  const dialog = h('dialog', { class: 'sheet ' + css })
  const body = h('div', { class: 'sheet-body' })
  dialog.append(h('header', { class: 'sheet-head' }, h('h2', { text: title }), iconButton('close', 'Fechar', () => dialog.close())), body)
  dialog.addEventListener('close', () => dialog.remove())
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close() })
  document.body.append(dialog)
  dialog.showModal()
  return { dialog, body }
}
function textDialog({ title, label, value = '', multiline = false, confirm = 'Confirmar', hint }) {
  return new Promise(resolve => {
    const { dialog, body } = openDialog(title)
    const input = multiline ? h('textarea', { rows: 5, value }) : h('input', { value })
    let answer = null
    const form = h('form', { onsubmit: event => { event.preventDefault(); if (input.value.trim()) { answer = input.value.trim(); dialog.close() } } },
      h('label', {}, label, input), hint ? h('p', { class: 'hint', text: hint }) : null,
      h('div', { class: 'row end' }, button('Cancelar', () => dialog.close(), 'ghost'), h('button', { class: 'primary', text: confirm })))
    body.append(form)
    dialog.addEventListener('close', () => resolve(answer))
    input.focus(); input.select?.()
  })
}
function confirmDialog(title, message, confirm = 'Confirmar', danger = false) {
  return new Promise(resolve => {
    const { dialog, body } = openDialog(title)
    let answer = false
    body.append(h('p', { text: message }), h('div', { class: 'row end' },
      button('Cancelar', () => dialog.close(), 'ghost'), button(confirm, () => { answer = true; dialog.close() }, danger ? 'danger solid' : 'primary')))
    dialog.addEventListener('close', () => resolve(answer))
  })
}
function chooseDialog(title, values, label) {
  return new Promise(resolve => {
    const { dialog, body } = openDialog(title)
    let answer = null
    const list = h('div', { class: 'choice-list' })
    for (const value of values) list.append(button(label(value), () => { answer = value; dialog.close() }, 'choice'))
    body.append(list)
    dialog.addEventListener('close', () => resolve(answer))
  })
}

// ---------- access ----------
$('#unlock-form').onsubmit = event => {
  event.preventDefault()
  void run(async () => {
    const vault = JSON.parse(localStorage.getItem(vaultName))
    const field = $('#unlock-password')
    try {
      const key = await vaultKey(field.value, decode(vault.salt))
      const saved = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(vault.iv) }, key, decode(vault.data))))
      devices = Array.isArray(saved) ? saved : [saved]
      client = devices[0]
      unlockedKey = key; unlockedSalt = decode(vault.salt)
    } catch { throw Error('Senha incorreta ou pareamento local indisponível.') }
    finally { field.value = '' }
    await enter()
  })
}
$('#direct').addEventListener('change', event => {
  $('#machine-field').hidden = event.target.checked
  $('#machine').required = !event.target.checked
})
$('#pair-cancel').onclick = () => { addingPc = false; void enter() }
$('#pair-form').addEventListener('submit', event => {
  event.preventDefault()
  void run(async () => {
    const prefix = $('#direct').checked ? '' : '/pc/' + encodeURIComponent($('#machine').value)
    if (devices.some(d => d.prefix === prefix)) throw Error('Este PC já está pareado.')
    const device = { prefix }
    const result = await request(device, 'pair', { code: $('#code').value, name: 'Navegador' })
    device.token = result.token
    device.name = result.machine.name
    devices.push(device)
    client = device
    await saveDevice($('#password').value)
    $('#password').value = ''
    $('#code').value = ''
    addingPc = false
    await enter()
  })
})
$('#login-form').onsubmit = event => {
  event.preventDefault()
  void run(async () => {
    const field = $('#site-password')
    const password = field.value
    field.value = ''
    const response = await fetch('/v1/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })
    const result = await response.json()
    if (!response.ok) throw Error(result.error || 'Falha ao entrar')
    devices = result.machines.map(m => ({ id: m.id, name: m.id, prefix: '/pc/' + encodeURIComponent(m.id), token: result.token, online: m.online }))
    client = devices.find(m => m.online) || devices[0]
    if (!client) throw Error('Nenhum PC cadastrado na VPS.')
    await enter()
  })
}

let addingPc = false
async function enter() {
  const signedIn = Boolean(client?.token) && !addingPc
  $('#auth').hidden = signedIn
  $('#app').hidden = !signedIn
  $('#login').hidden = !passwordLogin || signedIn
  $('#unlock').hidden = passwordLogin || Boolean(client?.token) || !localStorage.getItem(vaultName)
  $('#pair').hidden = passwordLogin || (Boolean(client?.token) && !addingPc) || !$('#unlock').hidden
  $('#password-field').hidden = addingPc
  $('#password').required = !addingPc
  $('#pair-cancel').hidden = !addingPc
  if (!signedIn) { clearTimeout(pollTimer); return }
  data = null
  buildShell()
  await tick()
  route()
}
function switchDevice(device) {
  if (device === client) return
  closeChat(); closeBoard(); closeRuntime()
  client = device
  data = null
  offlineSig = ''
  offlineTab = 'fresh'
  offlineEnv = isTermuxHost(device) ? 'termux' : 'linux'
  if (location.hash) history.replaceState(null, '', location.pathname)
  view = { name: 'home' }
  void enter()
}
function sessionExpired() {
  toast('Sessão expirada. Entre novamente.', 'error')
  setTimeout(() => location.reload(), 1200)
}

// ---------- polling ----------
let pollTimer
let lastSync = 0
let syncError = ''
async function tick() {
  clearTimeout(pollTimer)
  const current = client
  if (!current?.token) return
  try {
    const next = await api('inventory')
    if (client !== current) return
    lastSync = Date.now(); syncError = ''
    apply(next)
  } catch (error) {
    if (client !== current) return
    syncError = error.status === 503 ? 'PC offline' : error.message
    if (error.status === 401) return passwordLogin ? sessionExpired() : toast('Este navegador não está mais pareado com o PC.', 'error')
    if (!data) renderOffline()
  }
  updateSync()
  const active = data && (data.pending.length || data.sessions.some(s => s.activity || s.status === 'em execução' || s.live === 'busy'))
  pollTimer = setTimeout(tick, document.hidden ? 15000 : active ? 2500 : 5000)
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && client?.token && !$('#app').hidden) void tick() })

// Other PCs are checked rarely, only to show what needs attention there.
setInterval(async () => {
  for (const device of devices) {
    if (device === client || !device.token) continue
    try {
      const other = await request(device, 'inventory')
      badges.set(device, { pending: other.pending.length, running: other.sessions.filter(s => s.activity || s.status === 'em execução').length, online: true })
    } catch { badges.set(device, { pending: 0, running: 0, online: false }) }
  }
  if (devices.length > 1) renderHead()
}, 20000)

function apply(next) {
  skew = typeof next.now === 'number' ? next.now - Date.now() : 0
  observe(next)
  data = next
  client.name = next.machine.name
  renderHead()
  renderSide()
  renderOverview()
}

function observe(next) {
  const pc = next.machine.id
  const previous = previousStates.get(pc)
  const states = new Map()
  const pendingBy = new Set(next.pending.map(p => p.session))
  for (const row of next.sessions) {
    const state = pendingBy.has(row.id) ? 'aguardando' : row.status
    states.set(row.id, state)
    if (!previous || previous.get(row.id) === state || row.external && !row.hook) continue
    const open = view.name === 'chat' && view.id === row.id && !document.hidden
    const text = state === 'aguardando' ? 'Precisa de você' : state === 'pronta' ? 'Terminou' : state === 'erro' ? 'Falhou' : state === 'interrompida' ? 'Interrompida' : null
    if (!text || previous.get(row.id) === undefined && state !== 'aguardando') continue
    if (!open) toast(text + ' · ' + row.title, state === 'erro' ? 'error' : state === 'aguardando' ? 'warn' : 'info', { label: 'Abrir', run: () => go('#/s/' + row.id) })
    if (localStorage.getItem('otg-notify') === 'on' && window.Notification?.permission === 'granted' && (document.hidden || !open)) {
      try { new Notification('Project OTG · ' + next.machine.name, { body: text + ' · ' + row.title, tag: pc + row.id }) } catch {}
    }
  }
  previousStates.set(pc, states)
}

// ---------- session description ----------
const phaseText = { starting: 'Iniciando', thinking: 'Pensando', tool: 'Executando', writing: 'Escrevendo' }
const phaseIcon = { starting: 'clock', thinking: 'sparkles', tool: 'tool', writing: 'pencil' }
function describe(session, activity = session.activity, pending = data?.pending.some(p => p.session === session.id)) {
  if (pending || session.status === 'aguardando') return { tone: 'warn', icon: 'help', label: 'Aguardando você', badge: 'Precisa de você' }
  if (activity) {
    return { tone: 'busy', icon: phaseIcon[activity.phase] || 'sparkles', since: activity.since,
      label: (phaseText[activity.phase] || 'Trabalhando') + (activity.phase === 'tool' && activity.label ? ' · ' + activity.label : '…') }
  }
  if (session.status === 'em execução') return { tone: 'busy', icon: 'sparkles', since: session.started || session.updated, label: 'Trabalhando…' }
  if (session.status === 'ativa fora do OTG') {
    return session.live === 'busy' ? { tone: 'busy', icon: 'tool', label: 'Trabalhando no terminal do PC' } : { tone: 'live', icon: 'monitor', label: 'Aberta no terminal do PC' }
  }
  const at = session.finished || session.answered || session.updated
  if (session.status === 'erro') return { tone: 'error', icon: 'alert', label: 'Falhou' + (at ? ' ' + when(at) : ''), at }
  if (session.status === 'interrompida') return { tone: 'idle', icon: 'stop', label: 'Interrompida' + (at ? ' ' + when(at) : ''), at }
  if (session.status === 'pronta') {
    const recent = session.finished && now() - session.finished < 120_000
    const answered = session.finished || session.answered
    const timeText = answered ? (dayKey(answered) === dayKey(Date.now()) ? clock(answered) : when(answered)) : ''
    return { tone: 'done', icon: 'check', badge: 'Concluída', label: recent ? 'agora · ' + timeText : timeText, at: answered }
  }
  return { tone: 'idle', icon: 'clock', label: session.updated ? 'Última atividade ' + when(session.updated) : 'Histórico do PC', at: session.updated }
}
function statusLine(info, css = 'status') {
  const line = h('span', { class: css + ' ' + info.tone })
  if (info.badge && info.tone === 'done') {
    line.append(h('span', { class: 'badge done', text: info.badge }))
    if (info.label) line.append(h('span', { class: 'status-text', text: info.label }))
  } else {
    line.append(h('span', { class: 'dot ' + info.tone }), h('span', { class: 'status-text', text: info.label }))
  }
  if (info.since) line.append(h('span', { class: 'timer', data: { since: info.since }, text: elapsed(info.since) }))
  return line
}
const projectName = id => data?.projects.find(p => p.id === id)?.name || id
const sessionCaption = session => [projectName(session.project), ideNames[session.agent]].filter(Boolean).join(' · ')
const busy = session => Boolean(session.activity) || session.status === 'em execução' || session.live === 'busy'

// ---------- routing ----------
function go(hash) {
  if (location.hash === hash || (!hash && !location.hash)) return route()
  if (hash) location.hash = hash
  else { history.pushState(null, '', location.pathname); route() }
}
window.addEventListener('hashchange', route)
window.addEventListener('popstate', route)
function runtimePane() {
  let pane = $('#runtime')
  if (!pane) {
    pane = h('section', { id: 'runtime', class: 'pane runtime', 'aria-label': 'Servidores', hidden: true })
    $('#main').append(pane)
  }
  return pane
}
function route() {
  if (!client?.token || $('#app').hidden) return
  const [, kind, id] = /^#\/(s|issues|quadro|servidores)(?:\/(.+))?$/.exec(location.hash) || []
  if (kind === 's' && id) {
    if (view.name === 'chat' && view.id === id) return
    view = { name: 'chat', id }
    closeBoard(); closeRuntime()
    void openChat(id)
  } else if (kind === 'quadro') {
    view = { name: 'board' }
    closeChat(); closeRuntime()
    void openBoard()
  } else if (kind === 'issues' && id) {
    view = { name: 'issues', id }
    closeChat(); closeRuntime()
    void openIssues(decodeURIComponent(id))
  } else if (kind === 'servidores') {
    view = { name: 'runtime' }
    closeChat(); closeBoard()
    void openRuntime()
  } else {
    view = { name: 'home' }
    closeChat(); closeBoard(); closeRuntime()
    renderOverview(true)
  }
  runtimePane()
  const activePane = view.name === 'home' ? 'overview' : view.name === 'chat' ? 'chat' : view.name === 'runtime' ? 'runtime' : 'board'
  $('#app').dataset.view = view.name === 'home' ? 'home' : 'detail'
  for (const pane of ['overview', 'chat', 'board', 'runtime']) $('#' + pane).hidden = pane !== activePane
  renderSide(true)
}

// ---------- shell ----------
let headSig = ''
let sideSig = ''
let overviewSig = ''
let offlineSig = ''
let offlineTab = 'fresh'
let offlineEnv = 'termux'
const hostEnrollments = new Map()
let enrollBusy = false
let searchInput
function buildShell() {
  headSig = sideSig = overviewSig = offlineSig = ''
  offlineEnv = isTermuxHost(client) ? 'termux' : 'linux'
  searchInput = h('input', { type: 'search', placeholder: 'Buscar sessão ou projeto', 'aria-label': 'Buscar sessão ou projeto', value: searchTerm,
    oninput: () => { searchTerm = searchInput.value.trim(); renderSide(); renderOverview() } })
  $('#side-head').replaceChildren(
    h('div', { class: 'head-row' },
      h('button', { type: 'button', class: 'brand', onclick: () => go(''), title: 'Visão geral' }, h('img', { class: 'brand-mark', src: '/favicon.svg', alt: '', width: 30, height: 30 }), h('strong', { text: 'Project OTG' })),
      h('div', { id: 'pc-slot', class: 'pc-slot' }),
      iconButton('settings', 'Ajustes', () => run(settingsDialog), 'head-settings')),
    h('div', { class: 'head-row' },
      h('label', { class: 'search' }, icon('search'), searchInput),
      button('Nova', () => newSession(), 'primary compact', 'plus')),
    h('div', { class: 'tabs', id: 'agent-tabs', role: 'tablist', 'aria-label': 'Agente' }))
  $('#side-foot').replaceChildren(
    h('span', { class: 'sync', id: 'sync' }, h('span', { class: 'dot' }), h('span', { id: 'sync-text', text: 'Conectando…' })),
    iconButton('command', 'Comando rápido', () => run(command)),
    iconButton('settings', 'Ajustes', () => run(settingsDialog)))
  $('#side-body').replaceChildren()
  $('#overview').replaceChildren(h('div', { class: 'skeleton-list' }, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' })))
}

function updateSync() {
  const text = $('#sync-text')
  if (!text) return
  const stale = Date.now() - lastSync
  const state = syncError ? 'error' : stale > 20000 ? 'warn' : 'ok'
  $('#sync').className = 'sync ' + state
  text.textContent = syncError ? syncError + ' · tentando de novo' : stale < 8000 ? 'Atualizado agora' : 'Atualizado há ' + Math.round(stale / 1000) + ' s'
}

const OTG_REPO_URL = 'https://github.com/gusdslara/project-otg.git'

function deviceHostId(device = client) {
  if (!device) return ''
  if (device.id) return device.id
  const match = /^\/pc\/([^/]+)/.exec(device.prefix || '')
  return match ? decodeURIComponent(match[1]) : ''
}

function isTermuxHost(device = client) {
  const probe = (deviceHostId(device) + ' ' + (device?.name || '')).toLowerCase()
  return /termux|celular|android/.test(probe)
}

function shellQuote(value) {
  return "'" + String(value ?? '').replace(/'/g, "'\\''") + "'"
}

function activeEnrollmentFor(hostId) {
  if (!hostId) return null
  const entry = hostEnrollments.get(hostId)
  if (!entry) return null
  if (Date.now() >= entry.expiresAt) {
    hostEnrollments.delete(hostId)
    return null
  }
  return entry
}

async function issueHostEnrollment(hostId) {
  if (!hostId || !client?.token || enrollBusy) return
  enrollBusy = true
  renderOffline(true)
  try {
    const response = await fetch('/v1/hosts/' + encodeURIComponent(hostId) + '/enrollment', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + client.token, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    const json = await response.json().catch(() => ({}))
    if (!response.ok || typeof json.code !== 'string') {
      throw Object.assign(new Error(json.error || 'Não foi possível gerar o código temporário.'), { status: response.status })
    }
    hostEnrollments.set(hostId, { code: json.code, expiresAt: Number(json.expiresAt) || Date.now() + 600_000 })
    toast('Código temporário gerado (uso único · 10 min).')
  } finally {
    enrollBusy = false
    renderOffline(true)
  }
}

async function revokeHostEnrollment(hostId) {
  if (!hostId || !client?.token || enrollBusy) return
  enrollBusy = true
  renderOffline(true)
  try {
    const response = await fetch('/v1/hosts/' + encodeURIComponent(hostId) + '/enrollment', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + client.token, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      const json = await response.json().catch(() => ({}))
      throw Object.assign(new Error(json.error || 'Não foi possível revogar o código.'), { status: response.status })
    }
    hostEnrollments.delete(hostId)
    toast('Código temporário revogado.')
  } finally {
    enrollBusy = false
    renderOffline(true)
  }
}

function buildOnboardingCommands(hostId, displayName, env, enrollment) {
  const origin = location.origin
  const safeId = hostId || (env === 'termux' ? 'termux' : 'host')
  const safeName = displayName || (env === 'termux' ? 'Celular (Termux)' : safeId)
  const isTermux = env === 'termux'
  const envAuth = enrollment
    ? 'OTG_ENROLL_CODE=' + shellQuote(enrollment.code)
    : 'OTG_HOST_TOKEN=' + shellQuote('SEU_TOKEN_AQUI')
  const setupArgs = `--id ${shellQuote(safeId)} --name ${shellQuote(safeName)} --relay ${shellQuote(origin)}`

  const oneLiner = isTermux
    ? `pkg update -y && pkg install -y curl && \\\ncurl -fsSL ${shellQuote(origin + '/install.sh')} | \\\n  ${envAuth} bash -s -- \\\n    ${setupArgs}`
    : `curl -fsSL ${shellQuote(origin + '/install.sh')} | \\\n  ${envAuth} bash -s -- \\\n    ${setupArgs}`

  const installDeps = isTermux
    ? 'pkg update -y && pkg install -y git nodejs curl'
    : '# Requer git e Node.js >= 24\ngit --version && node -v'

  const cloneRepo = `git clone --depth 1 ${OTG_REPO_URL} ~/project-otg\ncd ~/project-otg`

  const manualSetup = `${envAuth} node src/main.ts setup \\\n  ${setupArgs}`

  const existingStart = isTermux
    ? 'otg-host start\notg-host status\notg-host logs'
    : 'systemctl --user restart otg-host\nsystemctl --user status otg-host\njournalctl --user -u otg-host -n 40 --no-pager'

  const existingUpdate = `cd ~/project-otg && git pull --ff-only && \\\n${envAuth} node src/main.ts setup \\\n  ${setupArgs}`

  const existingDirectRun = 'cd ~/project-otg && node src/main.ts host ~/.config/project-otg/host.json'

  const privateReposTip = isTermux
    ? '# Opcional: para clonar seus repositórios privados no Termux sem copiar chaves do PC\npkg install -y openssh gh\nssh-keygen -t ed25519 -C "termux"\ncat ~/.ssh/id_ed25519.pub\n# ou: gh auth login'
    : '# Opcional: para repositórios privados nesta máquina\nssh-keygen -t ed25519 -C "otg-host"\n# ou: gh auth login'

  return { oneLiner, installDeps, cloneRepo, manualSetup, existingStart, existingUpdate, existingDirectRun, privateReposTip }
}

function renderOffline(force = false) {
  renderHead()
  $('#side-body').replaceChildren()
  const hostId = deviceHostId(client)
  const enrollment = activeEnrollmentFor(hostId)
  const isTermux = offlineEnv === 'termux'
  const displayName = isTermux && hostId === 'termux' && client.name === 'termux'
    ? 'Celular (Termux)'
    : (client.name || hostId || 'PC')
  const sig = JSON.stringify([hostId, displayName, offlineTab, offlineEnv, enrollment?.code || '', enrollment?.expiresAt || 0, enrollBusy, passwordLogin, devices.length])
  if (!force && sig === offlineSig) return
  offlineSig = sig

  const cmds = buildOnboardingCommands(hostId, displayName, offlineEnv, enrollment)
  const canIssueCode = passwordLogin && Boolean(hostId)

  const header = h('div', { class: 'setup-head' },
    h('div', { class: 'setup-title-row' },
      h('span', { class: 'setup-icon' }, icon(isTermux ? 'smartphone' : 'monitor')),
      h('div', { class: 'grow' },
        h('div', { class: 'row' },
          h('h1', { text: displayName + ' não conectado' }),
          h('span', { class: 'badge warn', text: 'Offline' })),
        h('p', { class: 'hint', text: 'O Project OTG verifica a conexão a cada 5 s e abre o painel sozinho assim que o host conectar.' })),
      button('Verificar agora', () => void tick(), 'tonal compact', 'refresh')),
    h('div', { class: 'setup-env-row' },
      h('span', { class: 'hint', text: 'Ambiente do dispositivo:' }),
      h('div', { class: 'tabs setup-env-tabs', role: 'tablist', 'aria-label': 'Ambiente' },
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(isTermux), class: isTermux ? 'active' : '',
          onclick: () => { offlineEnv = 'termux'; renderOffline(true) } }, icon('smartphone'), h('span', { text: 'Termux (Android)' })),
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(!isTermux), class: !isTermux ? 'active' : '',
          onclick: () => { offlineEnv = 'linux'; renderOffline(true) } }, icon('monitor'), h('span', { text: 'Linux / PC' })))))

  const needsCodeBanner = () => (canIssueCode && !enrollment)
    ? h('div', { class: 'setup-code-notice', role: 'note' },
      icon('alert'),
      h('span', { class: 'grow', text: 'Clique em “Gerar código seguro” no Passo 1 primeiro para preencher este comando automaticamente antes de copiar.' }),
      button(enrollBusy ? 'Gerando…' : 'Gerar agora', () => void run(() => issueHostEnrollment(hostId)), 'tonal compact', 'key'))
    : null

  const securityCard = h('section', { class: 'setup-card setup-security' + (enrollment ? ' is-ready' : '') },
    h('div', { class: 'setup-card-head' },
      icon('shield'),
      h('div', { class: 'grow' },
        h('div', { class: 'row' },
          h('span', { class: 'badge ' + (enrollment ? 'done' : 'warn'), text: enrollment ? 'Passo 1 concluído' : 'Passo 1 · Clique aqui primeiro' }),
          h('h2', { text: 'Gerar código descartável de conexão' })),
        h('p', { class: 'hint', text: 'Funciona como um convite de 1 único uso (10 min): ao rodar o comando, o dispositivo troca o código por uma chave definitiva salva em ~/.config/project-otg/host.json (chmod 600) e o código é invalidado na hora.' }))),
    canIssueCode
      ? (enrollment
        ? h('div', { class: 'setup-key-active' },
          h('div', { class: 'row' },
            h('span', { class: 'badge done', text: 'Pronto para copiar · uso único' }),
            h('span', { class: 'timer', data: { until: enrollment.expiresAt }, text: 'expira em ' + remaining(enrollment.expiresAt) })),
          h('p', { class: 'hint', text: 'Passo 2: agora é só copiar e colar o comando abaixo no ' + (isTermux ? 'Termux' : 'terminal') + '. O código já está preenchido nele.' }),
          h('div', { class: 'row' },
            button(enrollBusy ? 'Gerando…' : 'Gerar novo código', () => void run(() => issueHostEnrollment(hostId)), 'tonal compact', 'refresh'),
            button('Revogar código', () => void run(() => revokeHostEnrollment(hostId)), 'danger compact', 'lock')))
        : h('div', { class: 'setup-key-idle' },
          h('p', { class: 'hint', text: 'Clique no botão abaixo antes de copiar os comandos — ele preenche o código automaticamente para você só copiar e colar.' }),
          h('div', { class: 'row' },
            button(enrollBusy ? 'Gerando código…' : 'Gerar código seguro (10 min · uso único)', () => void run(() => issueHostEnrollment(hostId)), 'primary', 'key'))))
      : h('p', { class: 'hint', text: 'Entre com a senha do console para gerar códigos temporários automaticamente, ou substitua SEU_TOKEN_AQUI pela chave do host.' }))

  const modeTabs = h('div', { class: 'tabs setup-mode-tabs', role: 'tablist', 'aria-label': 'Situação atual' },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(offlineTab === 'fresh'), class: offlineTab === 'fresh' ? 'active' : '',
      onclick: () => { offlineTab = 'fresh'; renderOffline(true) } }, icon('sparkles'), h('span', { text: 'Não tenho nada (do zero)' })),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(offlineTab === 'existing'), class: offlineTab === 'existing' ? 'active' : '',
      onclick: () => { offlineTab = 'existing'; renderOffline(true) } }, icon('terminal'), h('span', { text: 'Já tenho instalado / clonado' })))

  const content = h('div', { class: 'setup-content' })
  if (offlineTab === 'fresh') {
    content.append(
      h('section', { class: 'setup-card' },
        h('div', { class: 'setup-card-head' },
          icon('zap'),
          h('div', { class: 'grow' },
            h('div', { class: 'row' },
              h('span', { class: 'badge ' + (enrollment ? 'done' : 'idle'), text: 'Passo 2 · Copiar e colar' }),
              h('h2', { text: '1 comando completo (instala, clona e conecta)' })),
            h('p', { class: 'hint', text: isTermux
              ? 'No Termux limpo: instala curl, git e nodejs, clona o Project OTG em ~/project-otg, cria host.json (chmod 600), pula o SDK do Claude (usa Antigravity/AGY direto) e inicia otg-host.'
              : 'Clona o Project OTG em ~/project-otg, configura ~/.config/project-otg/host.json (chmod 600) e ativa o serviço systemd do usuário.' }))),
        needsCodeBanner(),
        makeCodeBlock('bash', cmds.oneLiner)),
      h('details', { class: 'setup-details' },
        h('summary', {}, icon('folder'), h('span', { class: 'grow', text: 'Passo a passo manual (clonar o repositório e configurar)' }), icon('chevron', 'turn')),
        h('div', { class: 'setup-steps' },
          h('div', { class: 'setup-step' },
            h('strong', { text: '1. Instalar dependências' }),
            makeCodeBlock('bash', cmds.installDeps)),
          h('div', { class: 'setup-step' },
            h('strong', { text: '2. Clonar o repositório (público via HTTPS — não precisa de chave SSH)' }),
            makeCodeBlock('bash', cmds.cloneRepo)),
          h('div', { class: 'setup-step' },
            h('strong', { text: '3. Configurar com chave segura e iniciar o serviço' }),
            h('p', { class: 'hint', text: 'Opcional: adicione --dir ~/sua-pasta (pode repetir) para escolher exatamente quais pastas expor.' }),
            needsCodeBanner(),
            makeCodeBlock('bash', cmds.manualSetup)))),
      h('details', { class: 'setup-details' },
        h('summary', {}, icon('lock'), h('span', { class: 'grow', text: 'Chaves de segurança e seus repositórios privados' }), icon('chevron', 'turn')),
        h('div', { class: 'setup-steps' },
          h('ul', { class: 'setup-checklist' },
            h('li', { text: 'O repositório Project OTG é público e clonado por HTTPS, sem exigir chave SSH ou token do GitHub.' }),
            h('li', { text: 'A chave de conexão do host fica só em ~/.config/project-otg/host.json com permissão 600 (somente seu usuário lê).' }),
            h('li', { text: 'O código temporário expira em 10 minutos, vale para 1 único uso e nunca passa na URL.' }),
            h('li', { text: 'Para seus projetos privados no Termux, crie uma chave SSH própria no aparelho ou autentique com gh auth login (evite copiar chaves privadas do PC).' })),
          makeCodeBlock('bash', cmds.privateReposTip))))
  } else {
    content.append(
      h('section', { class: 'setup-card' },
        h('div', { class: 'setup-card-head' },
          icon('play'),
          h('div', { class: 'grow' },
            h('div', { class: 'row' },
              h('h2', { text: 'Já está configurado — só iniciar ou checar logs' }),
              h('span', { class: 'badge done', text: 'Não precisa de código' })),
            h('p', { class: 'hint', text: isTermux
              ? 'Se o Termux foi fechado ou o celular reiniciou, rode para subir o host novamente:'
              : 'Verifique ou reinicie o serviço de usuário nesta máquina:' }))),
        makeCodeBlock('bash', cmds.existingStart)),
      h('section', { class: 'setup-card' },
        h('div', { class: 'setup-card-head' },
          icon('refresh'),
          h('div', { class: 'grow' },
            h('h2', { text: 'Já tenho o repositório clonado — atualizar e reconectar' }),
            h('p', { class: 'hint', text: 'Atualiza ~/project-otg para a versão mais recente, aplica a chave com segurança (chmod 600) e reinicia o serviço.' }))),
        needsCodeBanner(),
        makeCodeBlock('bash', cmds.existingUpdate)),
      h('details', { class: 'setup-details' },
        h('summary', {}, icon('terminal'), h('span', { class: 'grow', text: 'Rodar em primeiro plano usando o host.json já salvo' }), icon('chevron', 'turn')),
        h('div', { class: 'setup-steps' },
          h('p', { class: 'hint', text: 'Útil para testar ou ver a saída direto no terminal sem alterar a chave atual.' }),
          makeCodeBlock('bash', cmds.existingDirectRun))))
  }

  $('#overview').replaceChildren(h('div', { class: 'setup-shell' }, header, securityCard, modeTabs, content))
}

function renderHead() {
  const tabs = [['all', 'Todas'], ...Object.entries(ideNames)]
  const sig = JSON.stringify([devices.map(d => [d.name, d.prefix, d === client, d.online, badges.get(d)]), agentFilter,
    data && tabs.map(([id]) => data.sessions.filter(s => (id === 'all' || s.agent === id) && busy(s)).length)])
  if (sig === headSig) return
  headSig = sig
  const slot = $('#pc-slot')
  const label = [h('span', { class: 'dot ' + (syncError ? 'error' : 'live') }), h('span', { class: 'pc-name', text: client.name || client.prefix || 'PC local' })]
  if (devices.length < 2) slot.replaceChildren(h('span', { class: 'pc-current' }, label))
  else {
    const menu = h('details', { class: 'menu' })
    const attention = devices.filter(d => d !== client).reduce((sum, d) => sum + (badges.get(d)?.pending || 0), 0)
    menu.append(h('summary', { class: 'pc-current', 'aria-label': 'Trocar de PC' }, label, attention ? h('span', { class: 'badge warn', text: String(attention) }) : null, icon('chevron', 'turn')))
    const list = h('div', { class: 'menu-list', role: 'menu' })
    for (const device of devices) {
      const badge = badges.get(device)
      const offline = device !== client && (badge ? !badge.online : device.online === false)
      list.append(h('button', { type: 'button', role: 'menuitem', class: device === client ? 'current' : '', onclick: () => { menu.open = false; switchDevice(device) } },
        h('span', { class: 'dot ' + (offline ? 'idle' : 'live') }), h('span', { class: 'grow', text: device.name || device.prefix || 'PC local' }),
        offline ? h('small', { text: 'offline' }) : null,
        badge?.pending ? h('span', { class: 'badge warn', text: String(badge.pending) }) : null,
        badge?.running ? h('span', { class: 'badge busy', text: String(badge.running) }) : null))
    }
    menu.append(list)
    slot.replaceChildren(menu)
  }
  const bar = $('#agent-tabs')
  bar.replaceChildren()
  for (const [id, name] of tabs) {
    const working = data ? data.sessions.filter(s => (id === 'all' || s.agent === id) && busy(s)).length : 0
    bar.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(agentFilter === id), class: agentFilter === id ? 'active' : '',
      onclick: () => { agentFilter = id; renderHead(); renderSide(); renderOverview() } }, h('span', { text: name }), working ? h('span', { class: 'dot busy' }) : null))
  }
}
document.addEventListener('click', event => {
  for (const menu of document.querySelectorAll('details.menu[open]')) if (!menu.contains(event.target)) menu.open = false
})

const matches = (session, term) => !term || (session.title + ' ' + projectName(session.project) + ' ' + ideNames[session.agent]).toLocaleLowerCase().includes(term)
function visibleSessions() {
  const term = searchTerm.toLocaleLowerCase()
  return data.sessions.filter(s => (agentFilter === 'all' || s.agent === agentFilter) && matches(s, term))
}

function sessionRow(session, withProject = false) {
  const info = describe(session)
  const current = view.name === 'chat' && view.id === session.id
  const toneClass = info.tone === 'warn' ? ' is-warn' : info.tone === 'busy' ? ' is-busy' : info.tone === 'done' ? ' is-done' : ''
  const agentName = agentFullNames[session.agent] || ideNames[session.agent] || session.agent
  return h('a', { class: 'session-row' + (current ? ' current' : '') + toneClass, href: '#/s/' + session.id, 'aria-current': current ? 'page' : null },
    h('span', { class: 'agent-tag ' + session.agent, title: agentName, text: (ideNames[session.agent] || session.agent || '?').slice(0, 2) }),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-top' },
        h('span', { class: 'row-title', text: session.title }),
        info.tone === 'warn' ? h('span', { class: 'badge warn row-badge', text: withProject ? 'Precisa de você' : 'Aguardando' }) : null),
      h('span', { class: 'row-sub' }, statusLine(info), withProject ? h('span', { class: 'row-project', text: projectName(session.project) }) : null)))
}

function renderSide(force = false) {
  if (!data) return
  const rows = visibleSessions()
  const pc = data.machine.id
  const sig = JSON.stringify([rows.map(s => [s.id, s.title, s.status, s.activity, s.live, s.finished, s.answered, s.started]), data.pending.map(p => [p.id, p.session]),
    view, searchTerm, agentFilter, [...groupOpen], [...groupLimit], Math.floor(now() / 30000)])
  if (!force && sig === sideSig) return
  sideSig = sig
  const body = $('#side-body')
  const items = [
    h('a', { class: 'nav-item' + (view.name === 'home' ? ' current' : ''), href: '#' , onclick: event => { event.preventDefault(); go('') } },
      icon('home'), h('span', { class: 'grow', text: 'Visão geral' }), data.pending.length ? h('span', { class: 'badge warn', text: String(data.pending.length) }) : null),
    h('a', { class: 'nav-item' + (view.name === 'runtime' ? ' current' : ''), href: '#/servidores' }, icon('server'), h('span', { class: 'grow', text: 'Servidores' })),
    h('a', { class: 'nav-item' + (view.name === 'board' ? ' current' : ''), href: '#/quadro' }, icon('kanban'), h('span', { class: 'grow', text: 'Quadro GitHub' })),
  ]
  const pendingSessions = new Set(data.pending.map(p => p.session))
  const isWaiting = s => pendingSessions.has(s.id) || s.status === 'aguardando'
  const groups = new Map()
  for (const session of rows) {
    if (!groups.has(session.project)) groups.set(session.project, [])
    groups.get(session.project).push(session)
  }
  const recent = list => Math.max(...list.map(s => Number(s.updated || 0)))
  const ordered = [...groups].sort((a, b) => recent(b[1]) - recent(a[1]))
  items.push(h('div', { class: 'side-label', text: searchTerm ? 'Resultados' : 'Projetos com sessões' }))
  ordered.forEach(([project, list], index) => {
    const key = pc + '/' + project
    list.sort((a, b) => Number(isWaiting(b)) - Number(isWaiting(a)) || Number(busy(b)) - Number(busy(a)) || Number(b.updated || 0) - Number(a.updated || 0))
    const attention = list.some(s => busy(s) || isWaiting(s) || (view.name === 'chat' && view.id === s.id))
    const open = Boolean(searchTerm) || (groupOpen.has(key) ? groupOpen.get(key) : attention || index < 2)
    const limit = groupLimit.get(key) || 5
    const group = h('details', { class: 'group', open })
    group.addEventListener('toggle', () => { if (group.isConnected && !searchTerm) { groupOpen.set(key, group.open); sideSig = '' } })
    const waiting = list.filter(isWaiting).length
    const working = list.filter(s => busy(s) && !isWaiting(s)).length
    group.append(h('summary', {}, icon('chevron', 'turn'), h('span', { class: 'grow group-name', text: projectName(project) }),
      waiting ? h('span', { class: 'badge warn', text: String(waiting) }) : null,
      working ? h('span', { class: 'badge busy', text: String(working) }) : null, h('span', { class: 'count', text: String(list.length) })))
    const box = h('div', { class: 'group-rows' })
    for (const session of list.slice(0, limit)) box.append(sessionRow(session))
    if (list.length > limit) box.append(button('Mostrar mais ' + Math.min(10, list.length - limit), () => { groupLimit.set(key, limit + 10); renderSide() }, 'link more'))
    group.append(box)
    items.push(group)
  })
  if (!ordered.length) items.push(h('p', { class: 'hint pad', text: searchTerm ? 'Nada encontrado para “' + searchTerm + '”.' : 'Nenhuma sessão ainda. Use “Nova” para começar.' }))
  const top = body.scrollTop
  body.replaceChildren(...items)
  body.scrollTop = top
}

function emptyState(glyph, title, text, action) {
  return h('div', { class: 'empty' }, icon(glyph), h('strong', { text: title }), text ? h('p', { text }) : null, action || null)
}

// Reuses nodes by key so open cards, typed answers and scroll position survive every refresh.
function syncList(parent, items, keyOf, create, update) {
  const existing = new Map()
  for (const child of [...parent.children]) existing.set(child.dataset.key, child)
  const seen = new Set()
  let cursor = parent.firstElementChild
  for (const item of items) {
    const key = String(keyOf(item))
    seen.add(key)
    let element = existing.get(key)
    if (!element) { element = create(item); element.dataset.key = key }
    update?.(element, item)
    if (element === cursor) cursor = cursor.nextElementSibling
    else parent.insertBefore(element, cursor)
  }
  for (const [key, element] of existing) if (!seen.has(key)) element.remove()
}

// ---------- overview ----------
function createQuickComposer() {
  const isMac = /mac/i.test(navigator.platform || '')
  const draftKey = 'otg-quick-draft'
  const projectSelect = h('select', { 'aria-label': 'Projeto' })
  const agentDot = h('span', { class: 'agent-dot' })
  const agentSelect = h('select', { 'aria-label': 'Agente' })
  const modelSelect = h('select', { 'aria-label': 'Modelo' })
  const effortSelect = h('select', { 'aria-label': 'Esforço' })

  const projectPill = h('label', { class: 'pill-picker', title: 'Projeto' }, icon('folder'), projectSelect)
  const agentPill = h('label', { class: 'pill-picker', title: 'Agente' }, agentDot, agentSelect)
  const modelPill = h('label', { class: 'pill-picker', title: 'Modelo' }, icon('cpu'), modelSelect)
  const effortPill = h('label', { class: 'pill-picker', title: 'Esforço' }, icon('zap'), effortSelect)

  const input = h('textarea', {
    class: 'quick-composer-input',
    rows: 2,
    placeholder: 'O que vamos construir agora? Descreva a tarefa, bug ou feature…',
    'aria-label': 'O que vamos construir agora?',
  })
  try { input.value = sessionStorage.getItem(draftKey) || '' } catch {}
  const error = h('p', { class: 'composer-error', hidden: true })
  const sendBtn = h('button', { type: 'submit', class: 'primary quick-send', title: 'Iniciar conversa', 'aria-label': 'Iniciar conversa' },
    icon('send'), h('span', { text: 'Iniciar' }))

  let agents = []
  let lastSig = ''
  let sending = false

  const selectedAgent = () => agents.find(a => a.id === agentSelect.value) || agents[0]

  function updateButton() {
    const ag = selectedAgent()
    const hasProject = Boolean(projectSelect.value)
    const hasAgent = Boolean(ag && ag.available)
    sendBtn.disabled = sending || !input.value.trim() || !hasProject || !hasAgent
  }

  function grow() {
    input.style.height = 'auto'
    input.style.height = Math.min(Math.max(input.scrollHeight, 62), 220) + 'px'
    updateButton()
  }

  function syncModelsAndEfforts(preferredModel, preferredEffort) {
    const ag = selectedAgent()
    agentDot.className = 'agent-dot ' + (ag?.id || '')
    agentPill.title = agentTooltip(ag)
    const savedModel = preferredModel || localStorage.getItem('otg-model/' + ag?.id) || ag?.defaultModel
    const models = ag?.models || []
    modelSelect.replaceChildren(...(models.length
      ? models.map(m => h('option', { value: m.id, text: m.label }))
      : [h('option', { value: '', text: 'Padrão' })]))
    if (models.some(m => m.id === savedModel)) modelSelect.value = savedModel
    else if (ag?.defaultModel && models.some(m => m.id === ag.defaultModel)) modelSelect.value = ag.defaultModel
    modelPill.hidden = !models.length

    const savedEffort = preferredEffort || localStorage.getItem('otg-effort/' + ag?.id) || ag?.defaultEffort
    const efforts = ag?.efforts || []
    effortSelect.replaceChildren(...(efforts.length
      ? efforts.map(e => h('option', { value: e.id, text: e.label }))
      : [h('option', { value: '', text: 'Padrão' })]))
    if (efforts.some(e => e.id === savedEffort)) effortSelect.value = savedEffort
    else if (ag?.defaultEffort && efforts.some(e => e.id === ag.defaultEffort)) effortSelect.value = ag.defaultEffort
    effortPill.hidden = !efforts.length
    updateButton()
  }

  projectSelect.addEventListener('change', () => {
    if (projectSelect.value) localStorage.setItem('otg-last-project', projectSelect.value)
    updateButton()
  })
  agentSelect.addEventListener('change', () => {
    localStorage.setItem('otg-agent', agentSelect.value)
    syncModelsAndEfforts()
  })
  modelSelect.addEventListener('change', () => {
    if (agentSelect.value && modelSelect.value) localStorage.setItem('otg-model/' + agentSelect.value, modelSelect.value)
  })
  effortSelect.addEventListener('change', () => {
    if (agentSelect.value && effortSelect.value) localStorage.setItem('otg-effort/' + agentSelect.value, effortSelect.value)
  })
  input.addEventListener('input', () => {
    try { sessionStorage.setItem(draftKey, input.value) } catch {}
    grow()
  })

  const form = h('form', {
    class: 'quick-composer-form',
    onsubmit: event => {
      event.preventDefault()
      const text = input.value.trim()
      const ag = selectedAgent()
      if (!text || !projectSelect.value || !ag?.available || sending) return
      sending = true
      error.hidden = true
      updateButton()
      void (async () => {
        try {
          const payload = { project: projectSelect.value, agent: ag.id, text }
          if (modelSelect.value) payload.model = modelSelect.value
          if (effortSelect.value) payload.effort = effortSelect.value
          const result = await api('start', payload)
          localStorage.setItem('otg-last-project', projectSelect.value)
          localStorage.setItem('otg-agent', ag.id)
          if (modelSelect.value) localStorage.setItem('otg-model/' + ag.id, modelSelect.value)
          if (effortSelect.value) localStorage.setItem('otg-effort/' + ag.id, effortSelect.value)
          input.value = ''
          try { sessionStorage.removeItem(draftKey) } catch {}
          grow()
          void tick()
          go('#/s/' + result.session.id)
        } catch (err) {
          error.textContent = err.message || 'Falha ao iniciar sessão.'
          error.hidden = false
        } finally {
          sending = false
          updateButton()
        }
      })()
    },
  },
    h('div', { class: 'quick-composer-head' },
      h('span', { class: 'quick-composer-title' }, icon('sparkles'), h('span', { text: 'O que vamos construir agora?' })),
      h('span', { class: 'quick-composer-kbd', text: (isMac ? '⌘' : 'Ctrl') + '+Enter para enviar' })),
    input,
    error,
    h('div', { class: 'quick-composer-bar' },
      h('div', { class: 'pill-controls' }, projectPill, agentPill, modelPill, effortPill),
      sendBtn))

  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault()
      form.requestSubmit()
    }
  })

  const root = h('section', { class: 'quick-composer card-section', 'aria-label': 'Iniciar nova conversa' }, form)

  function sync(inv) {
    if (!inv) return
    const nextAgents = resolveAgents(inv)
    const projects = [...(inv.projects || [])].sort((a, b) => a.name.localeCompare(b.name))
    const sig = JSON.stringify([inv.machine?.id, projects.map(p => [p.id, p.name]), nextAgents])
    if (sig === lastSig) return
    lastSig = sig

    const prevProject = projectSelect.value || localStorage.getItem('otg-last-project') || ''
    projectSelect.replaceChildren(...(projects.length
      ? projects.map(p => h('option', { value: p.id, text: p.name }))
      : [h('option', { value: '', text: 'Nenhum projeto cadastrado' })]))
    if (projects.some(p => p.id === prevProject)) projectSelect.value = prevProject
    else if (projects[0]) projectSelect.value = projects[0].id

    const prevAgent = agentSelect.value || (agentFilter !== 'all' ? agentFilter : localStorage.getItem('otg-agent')) || 'claude'
    const prevModel = modelSelect.value
    const prevEffort = effortSelect.value
    agents = nextAgents
    agentSelect.replaceChildren(...agents.map(ag => h('option', {
      value: ag.id,
      disabled: !ag.available,
      title: agentTooltip(ag),
      text: !ag.available
        ? ag.name + ' (não instalado neste PC)'
        : ag.version ? ag.name + ' · v' + ag.version.replace(/^v/i, '') : ag.name,
    })))
    const chosenAgent = pickInitialAgent(agents, prevAgent)
    agentSelect.value = chosenAgent
    if (!agents.some(a => a.available)) {
      error.textContent = 'Nenhum agente instalado neste PC.'
      error.hidden = false
    } else if (error.textContent === 'Nenhum agente instalado neste PC.') {
      error.hidden = true
    }
    if (chosenAgent === prevAgent) syncModelsAndEfforts(prevModel, prevEffort)
    else syncModelsAndEfforts()
    grow()
  }

  return { root, sync }
}

let overviewParts
function renderOverview(force = false) {
  if (!data || view.name !== 'home') return
  const pane = $('#overview')
  if (!overviewParts || !overviewParts.root.isConnected) {
    overviewParts = {
      root: h('div', { class: 'overview-inner' }),
      header: h('header', { class: 'page-head' }),
      composer: createQuickComposer(),
      stats: h('div', { class: 'stats' }),
      pendingTitle: h('h2', { class: 'section-title' }, icon('help'), h('span', { text: 'Precisa de você' })),
      pending: h('div', { class: 'ask-grid' }),
      rest: h('div', { class: 'overview-rest' }),
    }
    overviewParts.root.append(overviewParts.header, overviewParts.composer.root, overviewParts.stats, overviewParts.pendingTitle, overviewParts.pending, overviewParts.rest)
    pane.replaceChildren(overviewParts.root)
    force = true
  }
  const parts = overviewParts
  parts.composer.sync(data)
  const sessions = visibleSessions()
  const ids = new Set(sessions.map(s => s.id))
  const pending = data.pending.filter(p => ids.has(p.session) || !data.sessions.some(s => s.id === p.session))
  parts.pendingTitle.hidden = parts.pending.hidden = !pending.length
  syncList(parts.pending, pending, p => p.id, p => {
    const session = data.sessions.find(s => s.id === p.session)
    return pendingCard(p, { after: tick, session })
  })

  const running = sessions.filter(s => busy(s) && !data.pending.some(p => p.session === s.id))
  const today = dayKey(Date.now())
  const finished = sessions.filter(s => !busy(s) && s.status !== 'aguardando' && !data.pending.some(p => p.session === s.id) && (s.finished || s.answered)).sort((a, b) => Number(b.finished || b.answered) - Number(a.finished || a.answered))
  const doneToday = finished.filter(s => dayKey(s.finished || s.answered) === today).length
  const term = searchTerm.toLocaleLowerCase()
  const sig = JSON.stringify([running.map(s => [s.id, s.title, s.activity, s.live, s.started]), finished.slice(0, 8).map(s => [s.id, s.title, s.status, s.finished, s.answered]),
    pending.length, doneToday, data.projects, data.agents, term, agentFilter, showAllProjects, data.machine, Math.floor(now() / 30000), sessions.length])
  if (!force && sig === overviewSig) return
  overviewSig = sig

  parts.header.replaceChildren(
    h('div', {}, h('h1', { text: data.machine.name }), h('p', { class: 'hint', text: data.projects.length + ' projetos · ' + data.sessions.length + ' sessões neste PC' })),
    h('div', { class: 'row' }, button('Servidores', () => go('#/servidores'), '', 'server'), button('Quadro GitHub', () => go('#/quadro'), '', 'kanban'), button('Nova sessão', () => newSession(), 'primary', 'plus')))
  const stat = (tone, glyph, value, label) => h('div', { class: 'stat ' + tone }, icon(glyph), h('strong', { text: String(value) }), h('span', { text: label }))
  parts.stats.replaceChildren(stat(pending.length ? 'warn' : 'idle', 'help', pending.length, 'precisam de você'),
    stat(running.length ? 'busy' : 'idle', 'sparkles', running.length, 'em andamento'), stat('idle', 'check', doneToday, 'concluídas hoje'))

  const blocks = []
  const runningBox = h('section', { class: 'card-section' }, h('h2', { class: 'section-title' }, icon('sparkles'), h('span', { text: 'Em andamento' })))
  if (running.length) runningBox.append(h('div', { class: 'row-list' }, running.map(s => sessionRow(s, true))))
  else runningBox.append(h('p', { class: 'hint', text: 'Nenhum agente trabalhando agora.' }))
  const recentBox = h('section', { class: 'card-section' }, h('h2', { class: 'section-title' }, icon('clock'), h('span', { text: 'Últimas respostas' })))
  if (finished.length) recentBox.append(h('div', { class: 'row-list' }, finished.slice(0, 8).map(s => sessionRow(s, true))))
  else recentBox.append(h('p', { class: 'hint', text: 'As conversas concluídas pelo OTG aparecem aqui com a hora da resposta.' }))
  blocks.push(h('div', { class: 'two-col' }, runningBox, recentBox))

  const stamp = new Map()
  for (const session of data.sessions) stamp.set(session.project, Math.max(stamp.get(session.project) || 0, Number(session.updated || 0)))
  const projects = data.projects.filter(p => !term || p.name.toLocaleLowerCase().includes(term) || (p.repos || []).some(r => r.toLocaleLowerCase().includes(term)))
    .sort((a, b) => (stamp.get(b.id) || 0) - (stamp.get(a.id) || 0) || a.name.localeCompare(b.name))
  const shown = showAllProjects || term ? projects : projects.slice(0, 8)
  const grid = h('div', { class: 'project-grid' })
  for (const project of shown) {
    const mine = data.sessions.filter(s => s.project === project.id)
    const working = mine.filter(busy).length
    const repos = project.repos || []
    grid.append(h('article', { class: 'project-card' },
      h('div', { class: 'project-top' }, icon('folder'), h('strong', { text: project.name }), working ? h('span', { class: 'badge busy', text: working + ' ativa' + (working > 1 ? 's' : '') }) : null),
      h('p', { class: 'hint', text: (repos.length === 1 ? repos[0] : repos.length ? repos.length + ' repositórios' : 'Sem repositório GitHub') + ' · ' + mine.length + (mine.length === 1 ? ' sessão' : ' sessões') + (stamp.get(project.id) ? ' · ' + ago(stamp.get(project.id)) : '') }),
      h('div', { class: 'row' }, button('Nova sessão', () => newSession({ project: project.id }), 'tonal compact', 'plus'),
        repos.length ? button('Issues', () => go('#/issues/' + encodeURIComponent(project.id)), 'ghost compact', 'issue') : null)))
  }
  const projectBox = h('section', {}, h('h2', { class: 'section-title' }, icon('folder'), h('span', { text: 'Projetos' }), h('span', { class: 'count', text: String(projects.length) })), grid)
  if (!shown.length) projectBox.append(h('p', { class: 'hint', text: 'Nenhum projeto encontrado.' }))
  if (projects.length > shown.length) projectBox.append(button('Ver todos os ' + projects.length + ' projetos', () => { showAllProjects = true; renderOverview() }, 'link'))
  blocks.push(projectBox)
  parts.rest.replaceChildren(...blocks)
}

// ---------- questions and permissions ----------
function pendingCard(request, { after, session } = {}) {
  const permission = request.kind === 'permission'
  const card = h('article', { class: 'ask ' + (permission ? 'permission' : 'question') })
  const controls = []
  const track = element => { controls.push(element); return element }
  const decide = async values => {
    for (const control of controls) control.disabled = true
    card.classList.add('sending')
    try {
      await api('decision', { pending: request.id, ...values })
      card.classList.add('answered')
      await after?.()
    } catch (error) {
      card.classList.remove('sending')
      for (const control of controls) control.disabled = false
      toast(error.message, 'error')
    }
  }
  card.append(h('header', { class: 'ask-head' }, icon(permission ? 'shield' : 'help'),
    h('h3', { text: permission ? request.title || 'Permissão' : request.title && request.title !== request.questions?.[0]?.question ? request.title : 'Pergunta' }),
    request.expiry ? h('span', { class: 'ask-expiry', data: { until: request.expiry }, text: 'expira em ' + remaining(request.expiry) }) : null))
  if (session) card.append(h('a', { class: 'ask-caption', href: '#/s/' + session.id, text: session.title + ' · ' + sessionCaption(session) }))

  if (!request.options && !request.questions && !request.schema) {
    // A PC running an older OTG lists the request without its choices; the conversation still has them.
    card.append(h('div', { class: 'ask-actions' }, button('Responder na conversa', () => go('#/s/' + request.session), 'primary')))
    return card
  }
  if (permission) {
    if (request.summary) card.append(h('pre', { class: 'ask-summary', text: request.summary }))
    if (request.detail && request.detail !== request.summary) {
      card.append(h('details', { class: 'ask-detail' }, h('summary', { text: 'Ver detalhes' }), h('pre', { text: request.detail })))
    }
    const options = request.options || []
    if (!options.length) card.append(h('p', { class: 'hint', text: 'Sem opções de aprovação por aqui. Você pode negar o pedido ou revisar no PC.' }))
    const actions = h('div', { class: 'ask-actions' })
    const style = { once: 'primary', session: 'tonal', always: 'tonal', deny: 'danger' }
    for (const option of options) actions.append(track(button(option.label, () => decide({ option: option.id }), style[option.kind] || (/allow|accept|aprov|permit/i.test(option.id + option.label) ? 'primary' : ''))))
    if (!options.some(option => option.kind === 'deny' || /deny|decline|reject|negar/i.test(option.id))) actions.append(track(button('Negar', () => decide({ cancelled: true }), 'danger')))
    card.append(actions)
    return card
  }

  if (request.kind === 'question') {
    const questions = request.questions || []
    const instant = questions.length === 1 && !questions[0].multiSelect
    const readers = []
    for (const question of questions) {
      const block = h('div', { class: 'ask-question' })
      if (question.header) block.append(h('span', { class: 'chip-label', text: question.header }))
      block.append(h('p', { class: 'ask-text', text: question.question }))
      const picked = new Set()
      const options = h('div', { class: 'ask-options' })
      const other = track(h('input', { placeholder: (question.options || []).length ? 'Outra resposta…' : 'Sua resposta', 'aria-label': 'Outra resposta' }))
      for (const option of question.options || []) {
        const choice = track(h('button', { type: 'button', class: 'option', 'aria-pressed': 'false' },
          h('strong', { text: option.label }), option.description ? h('small', { text: option.description }) : null))
        choice.onclick = () => {
          if (instant) return decide({ answers: { [question.question]: option.label } })
          if (!question.multiSelect) { picked.clear(); for (const sibling of options.children) sibling.setAttribute('aria-pressed', 'false') }
          if (picked.has(option.label)) picked.delete(option.label); else picked.add(option.label)
          choice.setAttribute('aria-pressed', String(picked.has(option.label)))
          other.value = ''
        }
        options.append(choice)
      }
      block.append(options)
      const read = () => {
        if (other.value.trim()) return other.value.trim()
        if (!picked.size) throw Error('Responda a todas as perguntas.')
        return question.multiSelect ? [...picked] : [...picked][0]
      }
      if (instant) {
        block.append(h('form', { class: 'ask-other', onsubmit: event => { event.preventDefault(); if (other.value.trim()) void decide({ answers: { [question.question]: other.value.trim() } }) } },
          other, track(h('button', { class: 'icon-button send', title: 'Enviar resposta', 'aria-label': 'Enviar resposta' }, icon('send')))))
      } else block.append(other)
      readers.push([question.question, read])
      card.append(block)
    }
    const actions = h('div', { class: 'ask-actions' })
    if (!instant) actions.append(track(button('Enviar resposta', () => run(async () => decide({ answers: Object.fromEntries(readers.map(([name, read]) => [name, read()])) })), 'primary')))
    actions.append(track(button('Dispensar', () => decide({ cancelled: true }), 'ghost')))
    card.append(actions)
    return card
  }

  const schema = request.schema || {}
  const fields = []
  const form = h('form', { class: 'ask-form' })
  for (const [key, prop] of Object.entries(schema.properties || {})) {
    const choices = prop.enum || (prop.type === 'boolean' ? [true, false] : [])
    const input = track(choices.length ? h('select', {}, h('option', { text: '' }), choices.map(choice => h('option', { text: String(choice) }))) : h('input', {}))
    if (!choices.length && ['integer', 'number'].includes(prop.type)) { input.type = 'number'; input.step = prop.type === 'number' ? 'any' : '1' }
    input.required = schema.required?.includes(key) || false
    form.append(h('label', {}, prop.title || key, input))
    fields.push(() => input.value === '' ? null : [key, prop.type === 'boolean' ? input.value === 'true' : ['integer', 'number'].includes(prop.type) ? Number(input.value) : input.value])
  }
  form.append(h('div', { class: 'ask-actions' }, track(h('button', { class: 'primary', text: 'Enviar resposta' })), track(button('Dispensar', () => decide({ cancelled: true }), 'ghost'))))
  form.addEventListener('submit', event => { event.preventDefault(); void decide({ answers: Object.fromEntries(fields.map(f => f()).filter(Boolean)) }) })
  card.append(form)
  return card
}

// ---------- rich text ----------
function inline(target, text) {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*?\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>)\]]+)/
  for (const token of text.split(pattern)) {
    if (!token) continue
    const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token)
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) target.append(h('code', { text: token.slice(1, -1) }))
    else if (token.startsWith('**') && token.endsWith('**') && token.length > 4) target.append(h('strong', { text: token.slice(2, -2) }))
    else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) target.append(h('em', { text: token.slice(1, -1) }))
    else if (link) target.append(h('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer', text: link[1] }))
    else if (/^https?:\/\//.test(token)) target.append(h('a', { href: token, target: '_blank', rel: 'noopener noreferrer', text: token }))
    else target.append(document.createTextNode(token))
  }
}

function makeCodeBlock(language, code) {
  const copyLabel = h('span', { text: 'Copiar' })
  let resetTimer = 0
  const copyBtn = h('button', {
    type: 'button',
    class: 'code-copy',
    title: 'Copiar código',
    'aria-label': 'Copiar código',
    onclick: () => {
      const confirm = () => {
        copyLabel.textContent = 'Copiado!'
        copyBtn.classList.add('copied')
        clearTimeout(resetTimer)
        resetTimer = setTimeout(() => {
          copyLabel.textContent = 'Copiar'
          copyBtn.classList.remove('copied')
        }, 1800)
      }
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(code).then(confirm).catch(() => toast('Não foi possível copiar.', 'error'))
      else toast('Área de transferência indisponível.', 'warn')
    },
  }, icon('copy'), copyLabel)
  return h('div', { class: 'code-block' },
    h('div', { class: 'code-block-head' },
      h('span', { class: 'code-lang', text: language || 'código' }),
      copyBtn),
    h('pre', {}, h('code', { text: code })))
}

function richText(text) {
  const box = h('div', { class: 'rich' })
  const lines = String(text ?? '').split('\n')
  let inCode = false
  let codeLang = ''
  let codeLines = []
  let textLines = []

  const flushText = () => {
    if (!textLines.length) return
    let list = null
    let paragraph = null
    let quote = null
    for (const line of textLines) {
      const heading = /^(#{1,4})\s+(.*)$/.exec(line)
      const quoted = /^>\s?(.*)$/.exec(line)
      const hr = /^(?:---|\*\*\*|___)\s*$/.test(line.trim())
      const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line)
      if (!line.trim()) { list = paragraph = quote = null; continue }
      if (hr) { box.append(h('hr')); list = paragraph = quote = null; continue }
      if (heading) { const title = h('h4'); inline(title, heading[2]); box.append(title); list = paragraph = quote = null; continue }
      if (quoted) {
        if (!quote) { quote = h('blockquote', { class: 'rich-quote' }); box.append(quote); list = paragraph = null }
        else quote.append(document.createTextNode('\n'))
        inline(quote, quoted[1])
        continue
      }
      if (item) {
        if (!list) { list = h(/^\s*\d/.test(line) ? 'ol' : 'ul'); box.append(list) }
        const entry = h('li'); inline(entry, item[1]); list.append(entry); paragraph = quote = null; continue
      }
      if (!paragraph) { paragraph = h('p'); box.append(paragraph); list = quote = null }
      else paragraph.append(document.createTextNode('\n'))
      inline(paragraph, line)
    }
    textLines = []
  }

  for (const line of lines) {
    const fence = /^\s*```([\w+#.-]*)\s*$/.exec(line)
    if (fence && !inCode) {
      flushText()
      inCode = true
      codeLang = fence[1] || ''
      codeLines = []
      continue
    }
    if (inCode && /^\s*```\s*$/.test(line)) {
      box.append(makeCodeBlock(codeLang, codeLines.join('\n')))
      inCode = false
      codeLang = ''
      codeLines = []
      continue
    }
    if (inCode) codeLines.push(line)
    else textLines.push(line)
  }
  if (inCode) box.append(makeCodeBlock(codeLang, codeLines.join('\n')))
  else flushText()
  return box
}

// ---------- chat ----------
let chat = null
function closeChat() {
  if (!chat) return
  chat.dead = true
  clearTimeout(chat.timer)
  chat = null
}

async function openChat(id, before = null) {
  closeChat()
  const ctl = chat = { id, before, dead: false, timer: 0 }
  const pane = $('#chat')
  const home = () => go('')
  pane.replaceChildren(h('header', { class: 'chat-header' }, iconButton('back', 'Voltar', home, 'back')), h('div', { class: 'skeleton-list pad' }, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton short' }), h('div', { class: 'skeleton' })))
  const path = () => 'sessions/' + id + (ctl.before === null ? '' : '/before/' + ctl.before)
  let state
  try { state = await api(path()) }
  catch (error) {
    if (ctl.dead) return
    pane.replaceChildren(h('header', { class: 'chat-header' }, iconButton('back', 'Voltar', home, 'back')),
      emptyState('alert', 'Não foi possível abrir a conversa', error.message, button('Tentar de novo', () => openChat(id, before), 'primary')))
    return
  }
  if (ctl.dead) return
  let session = state.session
  const live = () => session.status === 'ativa fora do OTG' || session.hook
  const forkMode = () => session.external && live() && session.agent === 'claude' && !session.hook

  const title = h('h2')
  const statusSlot = h('span', { class: 'chat-status' })
  const pillsSlot = h('span', { class: 'chat-pills' })
  const meta = h('span', { class: 'chat-where' })
  const answered = h('span', { class: 'chat-answered' })
  const stop = button('Interromper', () => run(async () => {
    if (!await confirmDialog('Interromper esta sessão?', 'O agente para o que está fazendo agora. A conversa continua disponível.', 'Interromper', true)) return
    await api('interrupt', { session: id }); await poll()
  }), 'danger compact', 'stop')
  const header = h('header', { class: 'chat-header' }, iconButton('back', 'Voltar', home, 'back'),
    h('div', { class: 'chat-title' }, title, h('div', { class: 'chat-meta' }, statusSlot, pillsSlot, meta)), answered, stop)

  const subagentsSlot = h('div', { class: 'subagents-slot', hidden: true })
  const list = h('div', { class: 'chat-list' })
  const feed = h('div', { class: 'chat-feed', role: 'log', 'aria-live': 'polite' }, list)
  const jump = iconButton('down', 'Ir para o fim', () => { feed.scrollTo({ top: feed.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, 'jump')
  jump.hidden = true
  const dock = h('div', { class: 'ask-dock' })
  const note = h('p', { class: 'composer-note' })
  const error = h('p', { class: 'composer-error', hidden: true })
  const input = h('textarea', { rows: 1, 'aria-label': 'Mensagem', enterKeyHint: 'send' })
  const send = h('button', { class: 'icon-button send', title: 'Enviar', 'aria-label': 'Enviar' }, icon('send'))
  const composer = h('form', { class: 'composer' }, error, note, h('div', { class: 'composer-row' }, input, send))
  const column = h('div', { class: 'chat-body' }, subagentsSlot, feed, jump)
  pane.replaceChildren(header, column, h('div', { class: 'chat-bottom' }, dock, composer))

  let subagentsOpen = false
  let subagentsSig = ''
  function renderSubagents(next) {
    const subagents = Array.isArray(next.subagents) ? next.subagents : Array.isArray(next.session?.subagents) ? next.session.subagents : []
    const rawCount = Number(next.subagentsCount ?? next.session?.subagentsCount ?? subagents.length ?? 0)
    const total = Math.max(rawCount, subagents.length)
    if (!total) {
      subagentsSlot.hidden = true
      subagentsSig = ''
      return
    }
    subagentsSlot.hidden = false
    const sig = JSON.stringify([total, subagents])
    if (sig === subagentsSig) return
    subagentsSig = sig

    const isWorking = sa => ['running', 'busy', 'working', 'em execução', 'active', 'pending'].includes(String(sa?.status || sa?.state || '').toLowerCase())
    const isFailed = sa => ['error', 'erro', 'failed'].includes(String(sa?.status || sa?.state || '').toLowerCase())
    const workingCount = subagents.filter(isWorking).length

    const details = h('details', { class: 'subagents-panel', open: subagentsOpen })
    details.addEventListener('toggle', () => { subagentsOpen = details.open })
    const summary = h('summary', { class: 'subagents-summary' },
      icon('layers'),
      h('span', { class: 'subagents-title', text: `Subagentes (${total})` }),
      workingCount
        ? h('span', { class: 'badge busy', text: workingCount + ' trabalhando' })
        : subagents.length ? h('span', { class: 'badge done', text: 'Concluídos' }) : null,
      icon('chevron', 'turn'))
    details.append(summary)

    const body = h('div', { class: 'subagents-list' })
    if (subagents.length) {
      for (const sa of subagents) {
        const working = isWorking(sa)
        const failed = isFailed(sa)
        const badgeClass = working ? 'busy' : failed ? 'error' : 'done'
        const badgeText = working ? 'Trabalhando' : failed ? 'Falhou' : 'Concluído'
        const role = sa.role || sa.name || sa.type || 'Subagente'
        const text = sa.summary || sa.prompt || sa.task || sa.description || sa.result || ''
        const since = working ? Number(sa.startedAt || sa.since || 0) : 0
        body.append(h('article', { class: 'subagent-item' },
          h('div', { class: 'subagent-item-head' },
            h('span', { class: 'dot ' + (working ? 'busy' : failed ? 'error' : 'done') }),
            h('strong', { class: 'subagent-role', text: role }),
            sa.model ? h('span', { class: 'session-pill model', text: formatModelLabel(sa.model) }) : null,
            h('span', { class: 'badge ' + badgeClass, text: badgeText }),
            since ? h('span', { class: 'timer', data: { since }, text: elapsed(since) }) : null),
          text ? h('p', { class: 'subagent-text', text }) : null))
      }
    } else {
      body.append(h('p', { class: 'hint', text: `${total} subagente${total > 1 ? 's' : ''} vinculado${total > 1 ? 's' : ''} a esta sessão.` }))
    }
    details.append(body)
    subagentsSlot.replaceChildren(details)
  }

  const draftKey = 'otg-draft/' + id
  try { input.value = sessionStorage.getItem(draftKey) || '' } catch {}
  let sending = false
  let optimistic = null
  const blocked = () => Boolean(state.running) || Boolean(session.hook)
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 180) + 'px'; send.disabled = sending || !input.value.trim() || blocked() }
  const desktop = matchMedia('(hover:hover) and (pointer:fine)')
  input.addEventListener('input', () => { try { sessionStorage.setItem(draftKey, input.value) } catch {}; grow() })
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && desktop.matches) { event.preventDefault(); composer.requestSubmit() }
  })
  const nearBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 160
  const toBottom = () => { feed.scrollTop = feed.scrollHeight; jump.hidden = true; jump.classList.remove('fresh') }
  feed.addEventListener('scroll', () => { jump.hidden = nearBottom(); if (jump.hidden) jump.classList.remove('fresh') }, { passive: true })

  function create(item) {
    if (item.kind === 'older') return button('Mensagens anteriores', () => run(() => openChat(id, item.before)), 'link load-older', 'up')
    if (item.kind === 'latest') return button('Voltar às mais recentes', () => run(() => openChat(id)), 'link load-older', 'down')
    if (item.kind === 'day') return h('div', { class: 'day', text: dayName(item.at) })
    if (item.kind === 'empty') return h('div', {}, emptyState('sparkles', 'Conversa vazia', 'Envie a primeira mensagem para começar.'))
    if (item.kind === 'tools') return h('details', { class: 'tools' })
    if (item.kind === 'act') return h('div', { class: 'activity-line' })
    if (item.kind === 'fin') return h('div', { class: 'finish-line' })
    return h('div', { class: 'msg ' + item.role })
  }
  function update(element, item) {
    const sig = JSON.stringify(item)
    if (element.itemSig === sig) return
    element.itemSig = sig
    if (item.kind === 'tools') {
      const last = item.lines.at(-1)
      element.replaceChildren(h('summary', {}, icon('tool'),
        h('span', { class: 'tool-count', text: item.lines.length > 1 ? item.lines.length + ' ações' : '1 ação' }),
        h('span', { class: 'tool-last', text: last }),
        item.lines.length > 1 ? icon('chevron', 'turn') : null))
      if (item.lines.length > 1) element.append(h('ol', { class: 'tool-list' }, item.lines.map(line => h('li', { text: line }))))
      element.classList.toggle('single', item.lines.length < 2)
    } else if (item.kind === 'act') {
      element.replaceChildren(h('span', { class: 'spinner', 'aria-hidden': 'true' }), icon(phaseIcon[item.phase] || 'sparkles'),
        h('span', { class: 'activity-text', text: (phaseText[item.phase] || 'Trabalhando') + (item.phase === 'tool' && item.label ? ' · ' + item.label : '…') }),
        h('span', { class: 'timer', data: { since: item.since }, text: elapsed(item.since) }))
    } else if (item.kind === 'fin') {
      const failed = item.status === 'erro'
      element.className = 'finish-line ' + (failed ? 'error' : item.status === 'interrompida' ? 'idle' : 'done')
      element.replaceChildren(icon(failed ? 'alert' : item.status === 'interrompida' ? 'stop' : 'check'),
        h('span', { text: (failed ? 'Falhou ' : item.status === 'interrompida' ? 'Interrompida ' : 'Concluída ') + when(item.at) }))
    } else if (item.kind === 'msg') {
      element.className = 'msg ' + item.role + (item.sending ? ' sending' : '') + (item.streaming ? ' streaming' : '')
      const body = item.role === 'system' ? h('div', { class: 'bubble' }, icon('alert'), h('span', { text: item.text }))
        : h('div', { class: 'bubble' }, item.role === 'user' ? h('p', { class: 'plain', text: item.text }) : richText(item.text))
      const foot = h('div', { class: 'msg-foot' })
      if (item.at) foot.append(h('time', { class: 'msg-time', text: clock(item.at), title: when(item.at) }))
      if (item.role === 'assistant' && !item.streaming && item.text) {
        foot.append(iconButton('copy', 'Copiar resposta', () => {
          navigator.clipboard?.writeText(item.text).then(() => toast('Resposta copiada.')).catch(() => {})
        }, 'small msg-copy'))
      }
      element.replaceChildren(...[body, foot.childNodes.length ? foot : null].filter(Boolean))
    }
  }

  function renderFeed(next) {
    const stick = nearBottom()
    const height = feed.scrollHeight
    const items = []
    if (next.before) items.push({ key: 'older', kind: 'older', before: next.before })
    if (ctl.before !== null) items.push({ key: 'latest', kind: 'latest' })
    const merged = []
    next.messages.forEach((message, index) => {
      const last = merged.at(-1)
      if (message.part && last && last.role === message.role) last.text += message.text
      else merged.push({ ...message, index: (next.before || 0) + index })
    })
    let day = null
    for (const message of merged) {
      if (message.at && dayKey(message.at) !== day) { day = dayKey(message.at); items.push({ key: 'day' + day, kind: 'day', at: message.at }) }
      const last = items.at(-1)
      if (message.role === 'tool') {
        if (last?.kind === 'tools') last.lines.push(message.text)
        else items.push({ key: 't' + message.index, kind: 'tools', lines: [message.text] })
      } else items.push({ key: 'm' + message.index, kind: 'msg', role: ['user', 'system'].includes(message.role) ? message.role : 'assistant', text: message.text, at: message.at })
    }
    if (!merged.length && !optimistic) items.push({ key: 'empty', kind: 'empty' })
    if (optimistic) items.push({ key: 'optimistic', kind: 'msg', role: 'user', text: optimistic, sending: true })
    if (next.draft) items.push({ key: 'draft', kind: 'msg', role: 'assistant', text: next.draft, streaming: true })
    const working = next.running || optimistic
    if (working && !next.pending?.length) {
      const activity = next.activity || { phase: 'starting', label: '', since: ctl.startedAt || (ctl.startedAt = now()) }
      items.push({ key: 'activity', kind: 'act', phase: activity.phase, label: activity.label, since: activity.since })
    } else if (!working && ctl.before === null && session.finished && !session.external) {
      items.push({ key: 'finish', kind: 'fin', at: session.finished, status: session.status })
    }
    if (!working) ctl.startedAt = 0
    syncList(list, items, item => item.key, create, update)
    syncList(dock, ctl.before === null ? next.pending || [] : [], request => request.id, request => pendingCard(request, { after: poll }))
    if (stick) toBottom()
    else if (feed.scrollHeight > height) { jump.hidden = false; jump.classList.add('fresh') }
  }

  function renderChrome(next) {
    session = next.session
    title.textContent = session.title
    document.title = session.title + ' · Project OTG'
    const info = describe(session, next.activity || session.activity, Boolean(next.pending?.length))
    const sig = JSON.stringify([info.tone, info.label, info.since])
    if (statusSlot.dataset.sig !== sig) { statusSlot.dataset.sig = sig; statusSlot.replaceChildren(statusLine(info)) }
    const pillsSig = JSON.stringify([session.agent, session.model, session.effort])
    if (pillsSlot.dataset.sig !== pillsSig) {
      pillsSlot.dataset.sig = pillsSig
      const pills = []
      if (session.agent) pills.push(h('span', { class: 'session-pill agent ' + session.agent, text: agentFullNames[session.agent] || ideNames[session.agent] || session.agent }))
      if (session.model) pills.push(h('span', { class: 'session-pill model', title: session.model, text: formatModelLabel(session.model) }))
      if (session.effort) pills.push(h('span', { class: 'session-pill effort', text: 'Esforço ' + formatEffortLabel(session.effort) }))
      pillsSlot.replaceChildren(...pills)
    }
    meta.textContent = [client?.name, projectName(session.project)].filter(Boolean).join(' · ')
    renderSubagents(next)
    const last = session.answered || session.finished
    answered.textContent = last ? 'Última resposta ' + when(last) : ''
    answered.hidden = !last || Boolean(next.running)
    stop.hidden = !next.running
    composer.hidden = Boolean(session.hook)
    note.textContent = session.hook ? '' : next.running ? 'O agente está trabalhando. Aguarde a resposta ou interrompa.'
      : forkMode() ? 'Aberta no terminal do PC. Enviar cria uma cópia desta conversa.'
      : session.external ? 'Histórico do PC. Enviar continua esta conversa pelo OTG.' : ''
    note.hidden = !note.textContent
    input.placeholder = forkMode() ? 'Continuar em uma cópia…' : 'Mensagem para ' + (ideNames[session.agent] || 'o agente')
    send.replaceChildren(icon(forkMode() ? 'fork' : 'send'))
    grow()
  }

  async function poll() {
    clearTimeout(ctl.timer)
    if (ctl.dead) return
    try {
      const next = await api(path())
      if (ctl.dead) return
      if (typeof next.now === 'number') skew = next.now - Date.now()
      state = next
      ctl.failures = 0
      renderChrome(next)
      renderFeed(next)
    } catch (failure) {
      if (ctl.dead) return
      ctl.failures = (ctl.failures || 0) + 1
      if (failure.status === 401 && passwordLogin) return sessionExpired()
      if (ctl.failures >= 2) {
        note.textContent = (failure.status === 503 ? 'PC offline.' : 'Sem conexão com o PC.') + ' Tentando de novo…'
        note.hidden = false
      }
    }
    if (!ctl.dead) ctl.timer = setTimeout(poll, state.running || state.pending?.length ? 1200 : session.live === 'busy' ? 3000 : 5000)
  }

  composer.addEventListener('submit', event => {
    event.preventDefault()
    const text = input.value.trim()
    if (!text || sending || blocked()) return
    void (async () => {
      if (session.external && !forkMode() && session.status === 'atividade desconhecida'
        && !await confirmDialog('Continuar pelo OTG?', 'Confirme que nenhum turno desta conversa está em execução na IDE ou no terminal do PC.', 'Continuar')) return
      sending = true; optimistic = text; error.hidden = true
      input.value = ''; try { sessionStorage.removeItem(draftKey) } catch {}; grow()
      renderFeed({ ...state, running: true }); toBottom()
      try {
        if (session.external) {
          const result = await api('resume', { session: id, text, closedOnPc: true, fork: forkMode() })
          optimistic = null; sending = false
          history.replaceState(null, '', '#/s/' + result.session.id)
          view = { name: 'chat', id: result.session.id }
          void tick()
          await openChat(result.session.id)
          return
        }
        await api('message', { session: id, text })
        optimistic = null
        await poll()
      } catch (failure) {
        optimistic = null
        input.value = text; try { sessionStorage.setItem(draftKey, text) } catch {}
        error.textContent = failure.message || 'Falha ao enviar.'; error.hidden = false
        renderFeed(state)
      } finally { sending = false; grow() }
    })()
  })

  renderChrome(state)
  renderFeed(state)
  toBottom()
  ctl.poll = poll
  if (before === null) ctl.timer = setTimeout(poll, state.running ? 1200 : 4000)
  if (desktop.matches) input.focus()
}

// ---------- new session ----------
function newSession({ project, agent, text = '' } = {}) {
  if (!data) return
  const { dialog, body } = openDialog('Nova sessão', 'wide')
  const agentsList = resolveAgents(data)
  let chosen = pickInitialAgent(agentsList, agent || (agentFilter === 'all' ? localStorage.getItem('otg-agent') || 'claude' : agentFilter))
  const sortedProjects = [...data.projects].sort((a, b) => a.name.localeCompare(b.name))
  const preferredProject = project || localStorage.getItem('otg-last-project')
  const select = h('select', {}, sortedProjects.length
    ? sortedProjects.map(p => h('option', { value: p.id, text: p.name, selected: p.id === preferredProject }))
    : [h('option', { value: '', text: 'Nenhum projeto cadastrado' })])
  const agentsGroup = h('div', { class: 'tabs agent-tabs-dialog', role: 'radiogroup', 'aria-label': 'Agente' })
  const modelSelect = h('select', { 'aria-label': 'Modelo' })
  const effortSelect = h('select', { 'aria-label': 'Esforço' })
  const modelField = h('label', {}, 'Modelo', modelSelect)
  const effortField = h('label', {}, 'Esforço', effortSelect)

  const syncModelEffort = () => {
    const ag = agentsList.find(a => a.id === chosen) || agentsList[0]
    const models = ag?.models || []
    const savedModel = localStorage.getItem('otg-model/' + ag?.id) || ag?.defaultModel
    modelSelect.replaceChildren(...(models.length
      ? models.map(m => h('option', { value: m.id, text: m.label }))
      : [h('option', { value: '', text: 'Padrão' })]))
    if (models.some(m => m.id === savedModel)) modelSelect.value = savedModel
    else if (ag?.defaultModel && models.some(m => m.id === ag.defaultModel)) modelSelect.value = ag.defaultModel
    modelField.hidden = !models.length

    const efforts = ag?.efforts || []
    const savedEffort = localStorage.getItem('otg-effort/' + ag?.id) || ag?.defaultEffort
    effortSelect.replaceChildren(...(efforts.length
      ? efforts.map(e => h('option', { value: e.id, text: e.label }))
      : [h('option', { value: '', text: 'Padrão' })]))
    if (efforts.some(e => e.id === savedEffort)) effortSelect.value = savedEffort
    else if (ag?.defaultEffort && efforts.some(e => e.id === ag.defaultEffort)) effortSelect.value = ag.defaultEffort
    effortField.hidden = !efforts.length
  }

  const paint = () => {
    agentsGroup.replaceChildren(...agentsList.map(ag => h('button', {
      type: 'button',
      role: 'radio',
      disabled: !ag.available,
      title: agentTooltip(ag),
      'aria-checked': String(chosen === ag.id),
      class: (chosen === ag.id ? 'active' : '') + (!ag.available ? ' unavailable' : ''),
      onclick: () => {
        if (!ag.available) return
        chosen = ag.id
        paint()
        syncModelEffort()
      },
    },
    h('span', { text: ag.name }),
    !ag.available ? h('small', { class: 'agent-ver', text: 'não instalado' })
      : ag.version ? h('small', { class: 'agent-ver', text: 'v' + ag.version.replace(/^v/i, '') }) : null)))
  }
  paint()
  syncModelEffort()

  const input = h('textarea', { rows: 6, value: text, placeholder: 'O que você quer fazer neste projeto?', required: true, 'aria-label': 'Prompt' })
  const output = h('p', { class: 'composer-error', hidden: true })
  const hasAnyAvailable = agentsList.some(a => a.available)
  if (!hasAnyAvailable) {
    output.textContent = 'Nenhum agente instalado neste PC.'
    output.hidden = false
  }
  const send = h('button', { class: 'primary', disabled: !hasAnyAvailable || !sortedProjects.length }, icon('send'), h('span', { text: 'Iniciar sessão' }))
  const form = h('form', { onsubmit: event => {
    event.preventDefault()
    if (!input.value.trim() || !select.value || !hasAnyAvailable) return
    send.disabled = true; output.hidden = true
    void (async () => {
      try {
        const payload = { project: select.value, agent: chosen, text: input.value.trim() }
        if (modelSelect.value) payload.model = modelSelect.value
        if (effortSelect.value) payload.effort = effortSelect.value
        const result = await api('start', payload)
        localStorage.setItem('otg-last-project', select.value)
        localStorage.setItem('otg-agent', chosen)
        if (modelSelect.value) localStorage.setItem('otg-model/' + chosen, modelSelect.value)
        if (effortSelect.value) localStorage.setItem('otg-effort/' + chosen, effortSelect.value)
        dialog.close()
        void tick()
        go('#/s/' + result.session.id)
      } catch (error) { output.textContent = error.message; output.hidden = false }
      finally { send.disabled = !hasAnyAvailable || !sortedProjects.length }
    })()
  } }, h('label', {}, 'Projeto', select), h('div', { class: 'field' }, h('span', { text: 'Agente' }), agentsGroup),
    h('div', { class: 'two-field-row' }, modelField, effortField),
    h('label', {}, 'Prompt', input), output,
    h('div', { class: 'row end' }, button('Cancelar', () => dialog.close(), 'ghost'), send))
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) form.requestSubmit() })
  body.append(form)
  input.focus()
}

// ---------- settings ----------
async function settingsDialog() {
  const { dialog, body } = openDialog('Ajustes', 'wide')
  const settings = data?.settings || {}
  const save = (key, value) => run(async () => { await api('settings', { key, value }); toast('Salvo no PC.'); await tick() })

  const secrets = { githubToken: 'Token GitHub (escopos repo e project)', claudeKey: 'Chave Claude', geminiKey: 'Chave Gemini', openaiKey: 'Chave OpenAI' }
  const keys = h('section', { class: 'settings-section' }, h('h3', { text: 'Integrações deste PC' }),
    h('p', { class: 'hint', text: 'As chaves ficam guardadas no PC ' + (data?.machine.name || '') + ' e nunca voltam para o navegador.' }))
  for (const [key, label] of Object.entries(secrets)) {
    const input = h('input', { type: 'password', autocomplete: 'off', placeholder: settings.configured?.includes(key) ? 'Configurada · digite para trocar' : 'Não configurada' })
    keys.append(h('form', { class: 'setting-row', onsubmit: event => { event.preventDefault(); void save(key, input.value).then(() => { input.value = '' }) } },
      h('label', {}, label, input), h('button', { class: 'tonal compact', text: 'Salvar' })))
  }
  const choice = (key, label, options, current) => {
    const select = h('select', { onchange: () => save(key, select.value) }, options.map(([value, text]) => h('option', { value, text, selected: value === current })))
    return h('label', {}, label, select)
  }
  const model = h('input', { value: settings.voiceModel || '', placeholder: 'ex.: gemini-flash-latest' })
  const behaviour = h('section', { class: 'settings-section' }, h('h3', { text: 'Comportamento' }),
    choice('codexPolicy', 'Aprovação do Codex', [['default', 'Pedir quando necessário'], ['review', 'Revisar cada comando']], settings.codexPolicy || 'default'),
    choice('voiceKind', 'IA do comando rápido', [['gemini', 'Gemini'], ['openai', 'OpenAI']], settings.voiceKind || 'gemini'),
    h('form', { class: 'setting-row', onsubmit: event => { event.preventDefault(); void save('voiceModel', model.value) } }, h('label', {}, 'Modelo do comando rápido', model), h('button', { class: 'tonal compact', text: 'Salvar' })))

  const notify = h('section', { class: 'settings-section' }, h('h3', { text: 'Notificações' }))
  const paintNotify = () => {
    const on = localStorage.getItem('otg-notify') === 'on' && window.Notification?.permission === 'granted'
    notify.replaceChildren(h('h3', { text: 'Notificações' }), h('p', { class: 'hint', text: 'Avisa neste navegador quando uma sessão termina ou precisa de você.' }),
      window.Notification ? button(on ? 'Desativar notificações' : 'Ativar notificações', () => run(async () => {
        if (on) localStorage.removeItem('otg-notify')
        else if (await Notification.requestPermission() === 'granted') localStorage.setItem('otg-notify', 'on')
        else throw Error('As notificações estão bloqueadas neste navegador.')
        paintNotify()
      }), on ? '' : 'tonal') : h('p', { class: 'hint', text: 'Este navegador não oferece notificações.' }))
  }
  paintNotify()

  const account = h('section', { class: 'settings-section' }, h('h3', { text: 'Acesso' }))
  if (passwordLogin) {
    account.append(h('p', { class: 'hint', text: 'Você entrou com a senha do site. Sair encerra o acesso neste navegador.' }),
      button('Sair', () => run(async () => {
        if (!await confirmDialog('Sair do OTG?', 'Você precisará da senha para entrar de novo neste navegador.', 'Sair')) return
        await fetch('/v1/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + client.token } }).catch(() => {})
        location.reload()
      }), 'danger', 'logout'))
  } else {
    account.append(h('div', { class: 'row' },
      button('Adicionar PC', () => { dialog.close(); addingPc = true; void enter() }, '', 'plus'),
      button('Bloquear navegador', () => location.reload(), '', 'lock'),
      button('Desparear este PC', () => run(async () => {
        if (!await confirmDialog('Desparear ' + (data?.machine.name || 'este PC') + '?', 'Este navegador perde o acesso a esse PC até um novo pareamento.', 'Desparear', true)) return
        await api('revoke', {})
        devices = devices.filter(d => d !== client)
        client = devices[0]
        if (devices.length) await saveDevice()
        else { localStorage.removeItem(vaultName); location.reload(); return }
        dialog.close()
        await enter()
      }), 'danger')))
  }
  body.append(keys, behaviour, notify, account)
}

// ---------- GitHub ----------
let boardCtl = null
function closeBoard() {
  if (!boardCtl) return
  boardCtl.dead = true
  clearTimeout(boardCtl.timer)
  boardCtl = null
}
// A host that predates account boards demands a project: lend it one whose repository lives on GitHub.
// Boards belong to the GitHub account, not to one PC: when the selected PC cannot serve them
// (offline, outdated host, GitHub CLI without access), any other paired PC answers instead.
let boardDevice
async function github(action, args = {}) {
  const body = { action, ...args }
  if (args.project) return api('github', body)
  const order = [...new Set([boardDevice, client, ...devices].filter(device => device?.token))]
  let first
  for (const device of order) {
    try {
      const result = await request(device, 'github', body)
      boardDevice = device
      return result
    } catch (error) { first ??= error }
  }
  // Last resort for a host that predates account boards and demands a project.
  const project = data.projects.find(p => p.repos?.length) || data.projects[0]
  if (first.status !== 400 || !/^Projeto inv/.test(first.message) || !project) throw first
  return api('github', { ...body, project: project.id })
}
const projectForRepo = repo => data?.projects.find(p => (p.repos || []).includes(repo))
function cardRepo(item) {
  const repo = item.content?.repository || item.repository || ''
  return String(repo).replace(/^https:\/\/github\.com\//, '')
}
function paneHead(title, subtitle, ...actions) {
  return h('header', { class: 'page-head' }, h('div', { class: 'row' }, iconButton('back', 'Voltar', () => go(''), 'back'),
    h('div', {}, h('h1', { text: title }), subtitle ? h('p', { class: 'hint', text: subtitle }) : null)), h('div', { class: 'row' }, actions))
}

async function openBoard() {
  closeBoard()
  const ctl = boardCtl = { dead: false, timer: 0 }
  const pane = $('#board')
  const content = h('div', { class: 'board-content' }, h('div', { class: 'skeleton-list' }, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' })))
  const headSlot = h('div')
  pane.replaceChildren(h('div', { class: 'board-inner' }, headSlot, content))
  headSlot.replaceChildren(paneHead('Quadro GitHub', 'GitHub Projects da sua conta'))
  let boards
  try { boards = (await github('boards')).items }
  catch (error) {
    if (ctl.dead) return
    content.replaceChildren(emptyState('kanban', 'Não foi possível abrir os quadros', error.message, button('Tentar de novo', () => openBoard(), 'primary')))
    return
  }
  if (ctl.dead) return
  if (!boards.length) { content.replaceChildren(emptyState('kanban', 'Nenhum quadro nesta conta', 'Crie um GitHub Project na sua conta para acompanhar os projetos por aqui.')); return }
  const storeKey = 'otg-board/' + data.machine.id
  let board = boards.find(b => b.owner + '/' + b.number === localStorage.getItem(storeKey)) || boards[0]
  let repoFilter = ''
  let signature = ''
  const columns = h('div', { class: 'columns' })
  content.replaceChildren(columns)
  const args = () => ({ board: board.number, owner: board.owner })

  function head(repos = []) {
    const picker = boards.length > 1 ? h('select', { 'aria-label': 'Quadro', onchange: event => {
      board = boards[event.target.selectedIndex]; localStorage.setItem(storeKey, board.owner + '/' + board.number); signature = ''; repoFilter = ''
      columns.replaceChildren(h('div', { class: 'skeleton' })); void load()
    } }, boards.map(b => h('option', { text: b.title + ' · ' + b.owner, selected: b === board }))) : null
    const filter = repos.length > 1 ? h('select', { 'aria-label': 'Repositório', onchange: event => { repoFilter = event.target.value; signature = ''; void load() } },
      h('option', { value: '', text: 'Todos os repositórios' }), repos.map(repo => h('option', { value: repo, text: repo, selected: repo === repoFilter }))) : null
    headSlot.replaceChildren(paneHead(board.title, 'GitHub Projects · ' + board.owner, filter, picker,
      button('Novo card', () => run(async () => {
        const title = await textDialog({ title: 'Novo card em ' + board.title, label: 'Título', confirm: 'Criar card' })
        if (title) { await github('draft', { ...args(), title }); signature = ''; await load() }
      }), 'primary', 'plus')))
  }

  async function load() {
    clearTimeout(ctl.timer)
    if (ctl.dead) return
    try {
      const { items, statuses } = await github('cards', args())
      if (ctl.dead) return
      const repos = [...new Set(items.map(cardRepo).filter(Boolean))].sort()
      const next = JSON.stringify([items, statuses, repoFilter, board.id])
      if (next !== signature) {
        signature = next
        head(repos)
        const groups = new Map(statuses.map(status => [status.name, []]))
        for (const item of items) {
          if (repoFilter && cardRepo(item) !== repoFilter) continue
          const key = item.status || 'Sem status'
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(item)
        }
        const scroll = columns.scrollLeft
        columns.replaceChildren()
        for (const [name, cards] of groups) {
          const column = h('section', { class: 'column' }, h('h2', {}, h('span', { text: name }), h('span', { class: 'count', text: String(cards.length) })))
          const stack = h('div', { class: 'column-cards' })
          for (const item of cards) {
            const repo = cardRepo(item)
            const move = h('select', { 'aria-label': 'Mover ' + item.title }, h('option', { text: 'Mover para…' }), statuses.map(status => h('option', { value: status.id, text: status.name })))
            move.onchange = () => run(async () => { if (move.selectedIndex > 0) { await github('move', { ...args(), item: item.id, status: move.value }); signature = ''; await load() } })
            const url = item.content?.url || ''
            stack.append(h('article', { class: 'kanban-card' },
              h('strong', { text: item.title }),
              h('p', { class: 'hint', text: repo ? repo + (item.content?.number ? ' #' + item.content.number : '') : 'Rascunho' }),
              h('div', { class: 'row' }, move, button('Iniciar sessão', () => newSession({ project: projectForRepo(repo)?.id, text: (item.title + ' ' + url).trim() }), 'tonal compact', 'sparkles'))))
          }
          if (!cards.length) stack.append(h('p', { class: 'hint', text: 'Vazio' }))
          column.append(stack)
          columns.append(column)
        }
        columns.scrollLeft = scroll
      }
    } catch (error) {
      if (ctl.dead) return
      if (!signature) columns.replaceChildren(emptyState('kanban', 'Não foi possível carregar o quadro', error.message, button('Tentar de novo', () => load(), 'primary')))
    }
    if (!ctl.dead) ctl.timer = setTimeout(load, 15000)
  }
  head()
  await load()
}

async function openIssues(projectId) {
  closeBoard()
  const ctl = boardCtl = { dead: false, timer: 0 }
  const pane = $('#board')
  const project = data?.projects.find(p => p.id === projectId)
  const content = h('div', { class: 'board-content' }, h('div', { class: 'skeleton-list' }, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' })))
  const headSlot = h('div', {}, paneHead('Issues · ' + (project?.name || projectId), ''))
  pane.replaceChildren(h('div', { class: 'board-inner narrow' }, headSlot, content))
  const call = (action, args = {}) => github(action, { project: projectId, ...args })
  async function load() {
    let issues
    try { issues = await call('issues') }
    catch (error) {
      if (!ctl.dead) content.replaceChildren(emptyState('issue', 'Não foi possível carregar as issues', error.message, button('Abrir quadro da conta', () => go('#/quadro'), 'tonal', 'kanban')))
      return
    }
    if (ctl.dead) return
    const repos = issues.repos || [issues.repo]
    const pickRepo = async () => repos.length > 1 ? chooseDialog('Em qual repositório?', repos, repo => repo) : repos[0]
    headSlot.replaceChildren(paneHead('Issues · ' + (project?.name || projectId), repos.join(' · '),
      button('Quadro', () => go('#/quadro'), '', 'kanban'),
      button('Nova issue', () => run(async () => {
        const repo = await pickRepo()
        if (!repo) return
        const title = await textDialog({ title: 'Nova issue em ' + repo, label: 'Título', confirm: 'Criar issue' })
        if (title) { await call('create', { repo, title }); await load() }
      }), 'primary', 'plus')))
    const rows = h('div', { class: 'issue-list' })
    for (const issue of issues.items) {
      rows.append(h('article', { class: 'issue-row' },
        h('div', { class: 'grow' },
          h('strong', { text: issue.title }),
          h('p', { class: 'hint', text: [(repos.length > 1 ? issue.repo : '') + ' #' + issue.number, ...(issue.labels || []).map(label => label.name)].join(' · ').trim() })),
        h('div', { class: 'row' },
          button('Renomear', () => run(async () => {
            const title = await textDialog({ title: 'Renomear issue #' + issue.number, label: 'Título', value: issue.title, confirm: 'Salvar' })
            if (title) { await call('update', { repo: issue.repo, number: issue.number, title }); await load() }
          }), 'ghost compact', 'pencil'),
          button('Iniciar sessão', () => newSession({ project: projectId, text: issue.title + ' ' + issue.url }), 'tonal compact', 'sparkles'))))
    }
    if (!issues.items.length) rows.append(emptyState('issue', 'Nenhuma issue aberta', 'Crie uma issue para começar uma sessão a partir dela.'))
    content.replaceChildren(rows)
  }
  await load()
}

// ---------- runtime (servers, containers, tunnels) ----------
let runtimeCtl = null
function closeRuntime() {
  if (!runtimeCtl) return
  runtimeCtl.dead = true
  clearTimeout(runtimeCtl.timer)
  runtimeCtl = null
}

function openLogsDialog({ title, kind, id }) {
  const { dialog, body } = openDialog('Logs · ' + title, 'wide')
  const pre = h('pre', { class: 'runtime-logs', text: 'Carregando logs…' })
  const refresh = async () => {
    try {
      const result = await api('runtime', { action: 'logs', kind, id })
      pre.textContent = result.logs || '(sem saída até o momento)'
      pre.scrollTop = pre.scrollHeight
    } catch (error) {
      pre.textContent = 'Erro ao carregar logs: ' + (error.message || 'falha inesperada')
    }
  }
  body.append(pre, h('div', { class: 'row end' },
    button('Copiar', () => navigator.clipboard?.writeText(pre.textContent).then(() => toast('Logs copiados.')), 'ghost', 'copy'),
    button('Atualizar', () => void refresh(), 'tonal', 'refresh'),
    button('Fechar', () => dialog.close(), 'primary')))
  void refresh()
}

async function openRuntime() {
  closeRuntime()
  const ctl = runtimeCtl = { dead: false, timer: 0 }
  const pane = runtimePane()

  const headSlot = h('div')
  const tunnelsBody = h('div', { class: 'runtime-section-body' })
  const localRoutesBody = h('div', { class: 'runtime-section-body' })
  const dnsResultBody = h('div', { class: 'runtime-section-body' })
  const serversBody = h('div', { class: 'runtime-section-body' })
  const managedBody = h('div', { class: 'runtime-section-body' })
  const containersBody = h('div', { class: 'runtime-section-body' })

  const localInput = h('input', { type: 'number', min: 1, max: 65535, placeholder: '5173', required: true, 'aria-label': 'Porta local' })
  const remoteInput = h('input', { type: 'number', min: 1024, max: 65535, placeholder: 'Opcional (ex.: 18080)', 'aria-label': 'Porta remota' })
  const targetInput = h('input', { type: 'text', placeholder: 'usuario@servidor', 'aria-label': 'Destino SSH' })
  const openBtn = h('button', { class: 'primary compact' }, icon('globe'), h('span', { text: 'Abrir túnel' }))
  const devProxyBtn = button('Expor via dev-proxy', () => void submitTunnel('dev-proxy'), 'tonal compact', 'link')
  devProxyBtn.hidden = true

  const projectOptions = [...(data?.projects || [])].sort((a, b) => a.name.localeCompare(b.name))
  const projectSelect = h('select', { 'aria-label': 'Projeto para subir dev' },
    projectOptions.map(p => h('option', { value: p.id, text: p.name })))
  const startDevBtn = button('Subir dev', () => run(async () => {
    if (!projectSelect.value) throw Error('Nenhum projeto cadastrado.')
    startDevBtn.disabled = true
    try {
      await api('runtime', { action: 'start-dev', project: projectSelect.value })
      toast('Servidor de dev iniciado.')
      await load(true)
    } finally { startDevBtn.disabled = false }
  }), 'primary compact', 'play')
  if (!projectOptions.length) startDevBtn.disabled = true

  let latestState = null
  let latestDns = null
  const devProxyItems = []

  const suggestSlug = (name, port) =>
    String(name || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 41) || ('app-' + port)

  // Local domain (no port) controls
  const localSlugInput = h('input', { type: 'text', placeholder: 'ex.: meu-app', maxlength: 41, required: true, 'aria-label': 'Slug do domínio local' })
  const localPortInput = h('input', { type: 'number', min: 1, max: 65535, placeholder: '5173', required: true, 'aria-label': 'Porta local do domínio' })
  const localModeSelect = h('select', { 'aria-label': 'Modo do domínio local' },
    h('option', { value: 'auto', text: 'Auto (dev-proxy / mDNS)' }),
    h('option', { value: 'dev-proxy', text: 'dev-proxy' }),
    h('option', { value: 'mdns', text: 'mDNS (.local)' }))
  const localExposeBtn = h('button', { type: 'submit', class: 'primary compact' }, icon('link'), h('span', { text: 'Expor domínio local' }))
  const localBadges = h('div', { class: 'dns-badges' })

  async function refreshDns() {
    latestDns = await api('dns')
    renderDns(latestDns)
  }

  const localForm = h('form', {
    class: 'tunnel-form',
    onsubmit: event => {
      event.preventDefault()
      void run(async () => {
        const slug = localSlugInput.value.trim().toLowerCase()
        const port = Number(localPortInput.value)
        if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(slug)) {
          localSlugInput.focus()
          throw Error('Slug inválido (letras minúsculas, números e hífen).')
        }
        if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
          localPortInput.focus()
          throw Error('Informe uma porta válida (1 a 65535).')
        }
        localExposeBtn.disabled = true
        try {
          const res = await api('dns', { action: 'local-expose', slug, port, mode: localModeSelect.value })
          toast(res.url ? 'Domínio local ativo: ' + res.url : 'Domínio local exposto.')
          await refreshDns()
        } finally {
          localExposeBtn.disabled = false
        }
      })
    },
  },
    h('div', { class: 'tunnel-fields' },
      h('label', {}, 'Slug', localSlugInput),
      h('label', {}, 'Porta', localPortInput),
      h('label', {}, 'Modo', localModeSelect)),
    h('div', { class: 'row' }, localExposeBtn))

  // Public DNS (Hostinger / Cloudflare / Webhook / Manual) controls
  const dnsCredBadges = h('div', { class: 'dns-badges' })
  const credHostingerInput = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Token Bearer da Hostinger', 'aria-label': 'Token Hostinger' })
  const credCloudflareInput = h('input', { type: 'password', autocomplete: 'off', placeholder: 'API Token da Cloudflare', 'aria-label': 'Token Cloudflare' })
  const credWebhookUrlInput = h('input', { type: 'url', autocomplete: 'off', placeholder: 'https://ddns.exemplo.com/hook?host={fqdn}&ip={value}', 'aria-label': 'URL do Webhook DNS' })
  const credWebhookSecretInput = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Opcional (Authorization Bearer)', 'aria-label': 'Segredo do Webhook DNS' })
  const credDefaultIpInput = h('input', { type: 'text', placeholder: 'ex.: 203.0.113.10', 'aria-label': 'IP padrão da VPS' })
  const saveCredsBtn = h('button', { type: 'submit', class: 'primary compact' }, icon('shield'), h('span', { text: 'Salvar credenciais' }))
  const clearCredsBtn = button('Limpar tokens', () => run(async () => {
    if (!await confirmDialog('Limpar credenciais DNS?', 'Remover tokens da Hostinger, Cloudflare e Webhook salvos neste PC?', 'Limpar', true)) return
    latestDns = await api('dns', { action: 'configure', hostingerToken: '', cloudflareToken: '', webhookUrl: '', webhookSecret: '' })
    renderDns(latestDns)
    toast('Credenciais DNS removidas.')
  }), 'danger compact', 'close')

  const credsForm = h('form', {
    onsubmit: event => {
      event.preventDefault()
      void run(async () => {
        const payload = { action: 'configure' }
        if (credHostingerInput.value.trim()) payload.hostingerToken = credHostingerInput.value.trim()
        if (credCloudflareInput.value.trim()) payload.cloudflareToken = credCloudflareInput.value.trim()
        if (credWebhookUrlInput.value.trim()) payload.webhookUrl = credWebhookUrlInput.value.trim()
        if (credWebhookSecretInput.value.trim()) payload.webhookSecret = credWebhookSecretInput.value.trim()
        payload.defaultTargetIp = credDefaultIpInput.value.trim()
        saveCredsBtn.disabled = true
        try {
          latestDns = await api('dns', payload)
          credHostingerInput.value = ''
          credCloudflareInput.value = ''
          credWebhookUrlInput.value = ''
          credWebhookSecretInput.value = ''
          renderDns(latestDns)
          toast('Credenciais DNS salvas no PC.')
        } finally {
          saveCredsBtn.disabled = false
        }
      })
    },
  },
    h('div', { class: 'tunnel-fields' },
      h('label', {}, 'Hostinger API Token', credHostingerInput),
      h('label', {}, 'Cloudflare API Token', credCloudflareInput),
      h('label', {}, 'Webhook / DDNS URL', credWebhookUrlInput),
      h('label', {}, 'Webhook Secret', credWebhookSecretInput),
      h('label', {}, 'IP padrão da VPS', credDefaultIpInput)),
    h('div', { class: 'row' }, saveCredsBtn, clearCredsBtn))

  const credsDetails = h('details', { class: 'dns-creds' },
    h('summary', {}, h('span', { text: 'Configurar credenciais DNS' }), dnsCredBadges),
    credsForm)

  const providerSelect = h('select', { 'aria-label': 'Provedor DNS' },
    h('option', { value: 'hostinger', text: 'Hostinger API' }),
    h('option', { value: 'cloudflare', text: 'Cloudflare API' }),
    h('option', { value: 'webhook', text: 'Webhook / DDNS' }),
    h('option', { value: 'manual', text: 'Manual (qualquer DNS)' }))
  const domainInput = h('input', { type: 'text', placeholder: 'meusite.com.br', required: true, 'aria-label': 'Domínio' })
  const subdomainInput = h('input', { type: 'text', placeholder: 'app ou @', value: 'app', 'aria-label': 'Subdomínio' })
  const recordTypeSelect = h('select', { 'aria-label': 'Tipo de registro DNS' },
    h('option', { value: 'A', text: 'A (IPv4)' }),
    h('option', { value: 'AAAA', text: 'AAAA (IPv6)' }),
    h('option', { value: 'CNAME', text: 'CNAME (Hostname)' }))
  const targetValueInput = h('input', { type: 'text', placeholder: 'IP da VPS ou hostname', required: true, 'aria-label': 'Destino DNS' })
  const ttlInput = h('input', { type: 'number', min: 60, max: 86400, value: '300', 'aria-label': 'TTL em segundos' })
  const proxiedCheckbox = h('input', { type: 'checkbox' })
  const proxiedLabel = h('label', { class: 'check', hidden: true }, proxiedCheckbox, h('span', { text: 'Proxy Cloudflare (laranja)' }))

  const domainsDropdown = h('select', { hidden: true, 'aria-label': 'Domínios carregados da conta' })
  domainsDropdown.addEventListener('change', () => {
    if (domainsDropdown.value) domainInput.value = domainsDropdown.value
  })

  const loadDomainsBtn = button('Carregar domínios', () => run(async () => {
    const provider = providerSelect.value
    loadDomainsBtn.disabled = true
    try {
      const res = await api('dns', { action: 'list-domains', provider })
      const list = res.domains || []
      domainsDropdown.replaceChildren(
        h('option', { value: '', text: list.length ? `Selecione (${list.length} domínios)` : 'Nenhum domínio encontrado' }),
        ...list.map(d => h('option', { value: d.domain, text: d.status ? `${d.domain} (${d.status})` : d.domain })),
      )
      domainsDropdown.hidden = false
      if (list.length === 1) {
        domainsDropdown.value = list[0].domain
        domainInput.value = list[0].domain
      }
      toast(list.length ? `${list.length} domínio(s) carregado(s).` : 'Nenhum domínio encontrado nessa conta.')
    } finally {
      loadDomainsBtn.disabled = false
    }
  }), 'tonal compact', 'refresh')

  function syncProviderUi() {
    const provider = providerSelect.value
    const supportsList = provider === 'hostinger' || provider === 'cloudflare'
    loadDomainsBtn.hidden = !supportsList
    if (!supportsList) domainsDropdown.hidden = true
    proxiedLabel.hidden = provider !== 'cloudflare'
  }
  providerSelect.addEventListener('change', syncProviderUi)
  syncProviderUi()

  function renderDnsResult(res) {
    if (!res) {
      dnsResultBody.replaceChildren()
      return
    }
    if (res.kind === 'manual') {
      const r = res.data
      dnsResultBody.replaceChildren(h('article', { class: 'dns-result' },
        h('div', { class: 'runtime-card-top' },
          h('span', { class: 'badge warn', text: 'Manual' }),
          h('strong', { class: 'mono', text: r.fqdn })),
        h('pre', { class: 'runtime-logs', text: r.instructions }),
        h('div', { class: 'row' },
          button('Copiar instruções', () => navigator.clipboard?.writeText(r.instructions).then(() => toast('Instruções copiadas.')), 'tonal compact', 'copy'))))
      return
    }
    if (res.kind === 'upsert') {
      const r = res.data
      dnsResultBody.replaceChildren(h('article', { class: 'dns-result' },
        h('div', { class: 'runtime-card-top' },
          h('span', { class: 'badge ok', text: 'Publicado' }),
          h('strong', { class: 'mono', text: r.fqdn }),
          h('span', { class: 'kind-badge kind-backend', text: `${r.type} → ${r.value}` }),
          h('span', { class: 'count', text: `${r.provider} · TTL ${r.ttl}s` }))))
      return
    }
    if (res.kind === 'verify') {
      const r = res.data
      dnsResultBody.replaceChildren(h('article', { class: 'dns-result' },
        h('div', { class: 'runtime-card-top' },
          h('span', { class: 'badge ' + (r.matched ? 'ok' : 'warn'), text: r.matched ? 'Propagado' : 'Aguardando propagação' }),
          h('strong', { class: 'mono', text: r.fqdn }),
          h('span', { class: 'kind-badge kind-service', text: r.type })),
        h('p', { class: 'hint mono', text: `Esperado: ${r.expected}` }),
        h('p', { class: 'hint mono', text: r.actual?.length ? `Atual no DNS: ${r.actual.join(', ')}` : (r.error ? `Status DNS: ${r.error}` : 'Atual no DNS: (vazio)') })))
    }
  }

  const publishDnsBtn = h('button', { type: 'submit', class: 'primary compact' }, icon('globe'), h('span', { text: 'Publicar DNS' }))
  const verifyDnsBtn = button('Verificar propagação', () => run(async () => {
    const domain = domainInput.value.trim().toLowerCase()
    const name = subdomainInput.value.trim().toLowerCase() || '@'
    const type = recordTypeSelect.value
    const value = targetValueInput.value.trim()
    if (!domain || !value) throw Error('Informe domínio e destino para verificar.')
    verifyDnsBtn.disabled = true
    try {
      const res = await api('dns', { action: 'verify', domain, name, type, value })
      renderDnsResult({ kind: 'verify', data: res })
      toast(res.matched ? 'DNS propagado!' : 'Ainda aguardando propagação.', res.matched ? 'info' : 'warn')
    } finally {
      verifyDnsBtn.disabled = false
    }
  }), 'tonal compact', 'check')

  const publicDnsForm = h('form', {
    onsubmit: event => {
      event.preventDefault()
      void run(async () => {
        const provider = providerSelect.value
        const domain = domainInput.value.trim().toLowerCase()
        const name = subdomainInput.value.trim().toLowerCase() || '@'
        const type = recordTypeSelect.value
        const value = targetValueInput.value.trim()
        const ttl = Number(ttlInput.value || 300)
        publishDnsBtn.disabled = true
        try {
          const res = await api('dns', {
            action: 'upsert-record',
            provider,
            domain,
            name,
            type,
            value,
            ttl,
            proxied: provider === 'cloudflare' ? proxiedCheckbox.checked : undefined,
          })
          renderDnsResult({ kind: res.manual ? 'manual' : 'upsert', data: res })
          toast(res.manual ? 'Instruções geradas para copiar no seu DNS.' : `Registro publicado: ${res.fqdn}`)
        } finally {
          publishDnsBtn.disabled = false
        }
      })
    },
  },
    h('div', { class: 'row' },
      h('label', { class: 'grow' }, 'Provedor', providerSelect),
      loadDomainsBtn,
      domainsDropdown),
    h('div', { class: 'tunnel-fields' },
      h('label', {}, 'Domínio', domainInput),
      h('label', {}, 'Subdomínio (@ = raiz)', subdomainInput),
      h('label', {}, 'Tipo', recordTypeSelect),
      h('label', {}, 'Destino (IP ou host)', targetValueInput),
      h('label', {}, 'TTL (seg)', ttlInput)),
    proxiedLabel,
    h('div', { class: 'row' }, publishDnsBtn, verifyDnsBtn))

  function renderDns(dnsState) {
    if (!dnsState) return
    const configured = new Set(dnsState.configured || [])
    localBadges.replaceChildren(...[
      dnsState.lanIp ? h('span', { class: 'count mono', text: 'LAN ' + dnsState.lanIp }) : null,
      h('span', { class: 'badge ' + (dnsState.devProxyAvailable ? 'ok' : 'warn'), text: dnsState.devProxyAvailable ? 'dev-proxy' : 'sem dev-proxy' }),
      h('span', { class: 'badge ' + (dnsState.avahiAvailable ? 'ok' : 'warn'), text: dnsState.avahiAvailable ? 'Avahi mDNS' : 'sem Avahi' }),
    ].filter(Boolean))
    dnsCredBadges.replaceChildren(...[
      configured.has('hostingerToken') ? h('span', { class: 'badge ok', text: 'Hostinger' }) : null,
      configured.has('cloudflareToken') ? h('span', { class: 'badge ok', text: 'Cloudflare' }) : null,
      configured.has('webhookUrl') ? h('span', { class: 'badge ok', text: 'Webhook' }) : null,
      !configured.size ? h('span', { class: 'count', text: 'nenhum provedor salvo' }) : null,
    ].filter(Boolean))
    credHostingerInput.placeholder = configured.has('hostingerToken') ? 'Configurada · digite para trocar' : 'Token Bearer da Hostinger'
    credCloudflareInput.placeholder = configured.has('cloudflareToken') ? 'Configurada · digite para trocar' : 'API Token da Cloudflare'
    credWebhookUrlInput.placeholder = configured.has('webhookUrl') ? 'Configurada · digite para trocar' : 'https://ddns.exemplo.com/hook?host={fqdn}&ip={value}'
    credWebhookSecretInput.placeholder = configured.has('webhookSecret') ? 'Configurado · digite para trocar' : 'Opcional (Authorization Bearer)'
    if (!credDefaultIpInput.value && dnsState.defaultTargetIp) credDefaultIpInput.value = dnsState.defaultTargetIp
    if (!targetValueInput.value && dnsState.defaultTargetIp && recordTypeSelect.value === 'A') {
      targetValueInput.value = dnsState.defaultTargetIp
    }

    const cards = []
    for (const r of dnsState.localRoutes || []) {
      cards.push(h('article', { class: 'runtime-card compact-card' },
        h('div', { class: 'runtime-card-top' },
          h('span', { class: 'dot live' }),
          h('strong', { class: 'mono', text: r.slug }),
          h('span', { class: 'port-pill mono', text: ':' + r.port }),
          h('span', { class: 'kind-badge kind-frontend', text: 'dev-proxy' })),
        h('div', { class: 'row' },
          r.url ? h('a', { class: 'runtime-url-btn', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, icon('globe'), h('span', { text: 'Abrir' })) : null,
          r.url ? button('Copiar', () => navigator.clipboard?.writeText(r.url).then(() => toast('URL copiada.')), 'ghost compact', 'copy') : null,
          button('Remover', () => run(async () => {
            await api('dns', { action: 'local-unexpose', slug: r.slug, mode: 'dev-proxy' })
            toast('Rota local removida.')
            await refreshDns()
          }), 'danger compact', 'close'))))
    }
    for (const m of dnsState.mdnsRoutes || []) {
      cards.push(h('article', { class: 'runtime-card compact-card' },
        h('div', { class: 'runtime-card-top' },
          h('span', { class: 'dot ' + (m.avahiActive ? 'live' : 'warn') }),
          h('strong', { class: 'mono', text: m.hostname }),
          h('span', { class: 'port-pill mono', text: ':' + m.port }),
          h('span', { class: 'kind-badge kind-backend', text: m.avahiActive ? 'mDNS ativo' : 'mDNS / Caddy' })),
        m.caddySnippet ? h('p', { class: 'hint mono runtime-cmd', title: m.caddySnippet, text: 'Caddy (:80): ' + m.caddySnippet }) : null,
        h('div', { class: 'row' },
          h('a', { class: 'runtime-url-btn', href: m.url, target: '_blank', rel: 'noopener noreferrer' }, icon('globe'), h('span', { text: 'Abrir' })),
          button('Copiar', () => navigator.clipboard?.writeText(m.url).then(() => toast('URL copiada.')), 'ghost compact', 'copy'),
          m.caddySnippet ? button('Copiar Caddy', () => navigator.clipboard?.writeText(m.caddySnippet).then(() => toast('Snippet Caddy copiado.')), 'ghost compact', 'copy') : null,
          button('Remover', () => run(async () => {
            await api('dns', { action: 'local-unexpose', slug: m.slug, mode: 'mdns' })
            toast('Domínio mDNS removido.')
            await refreshDns()
          }), 'danger compact', 'close'))))
    }
    localRoutesBody.replaceChildren(cards.length
      ? h('div', { class: 'runtime-list' }, cards)
      : h('p', { class: 'hint', text: 'Nenhum domínio local exposto no momento. Escolha um slug e uma porta acima.' }))
  }

  async function submitTunnel(mode) {
    const localPort = Number(localInput.value)
    if (!Number.isSafeInteger(localPort) || localPort < 1 || localPort > 65535) {
      toast('Informe uma porta local válida (1 a 65535).', 'error')
      localInput.focus()
      return
    }
    const payload = { action: 'tunnel-open', mode, localPort }
    if (mode === 'ssh') {
      if (remoteInput.value.trim()) payload.remotePort = Number(remoteInput.value)
      if (targetInput.value.trim()) payload.target = targetInput.value.trim()
      else if (!latestState?.tunnelConfigured) {
        toast('Informe o destino SSH (ex.: usuario@servidor).', 'warn')
        targetInput.focus()
        return
      }
    }
    openBtn.disabled = true
    devProxyBtn.disabled = true
    try {
      const result = await api('runtime', payload)
      if (mode === 'dev-proxy') {
        devProxyItems.unshift({ localPort, url: result.url, output: result.output, startedAt: Date.now() })
        toast(result.url ? 'Exposto via dev-proxy: ' + result.url : 'Porta exposta via dev-proxy.')
      } else {
        toast('Túnel aberto: ' + (result.url || `porta ${result.remotePort}`))
      }
      await load(true)
    } catch (error) {
      toast(error.message || 'Falha ao abrir túnel.', 'error')
    } finally {
      openBtn.disabled = false
      devProxyBtn.disabled = false
    }
  }

  const tunnelForm = h('form', { class: 'tunnel-form', onsubmit: event => { event.preventDefault(); void submitTunnel('ssh') } },
    h('div', { class: 'tunnel-fields' },
      h('label', {}, 'Porta local', localInput),
      h('label', {}, 'Porta remota', remoteInput),
      h('label', {}, 'Destino SSH', targetInput)),
    h('div', { class: 'row' }, openBtn, devProxyBtn))

  const headerTitle = (glyph, title, count) => h('h2', { class: 'section-title' }, icon(glyph), h('span', { text: title }),
    count !== undefined ? h('span', { class: 'count', text: String(count) }) : null)

  const tunnelsSection = h('section', { class: 'card-section' }, headerTitle('globe', 'Túneis SSH / Preview'), tunnelForm, tunnelsBody)
  const domainsSection = h('section', { class: 'card-section' },
    headerTitle('link', 'Domínios & DNS'),
    h('div', { class: 'dns-subsection' },
      h('div', { class: 'dns-subhead' }, h('h3', { text: 'Domínio Local (sem porta)' }), localBadges),
      localForm,
      localRoutesBody),
    h('div', { class: 'dns-subsection' },
      h('div', { class: 'dns-subhead' }, h('h3', { text: 'Conectar Domínio Público (Hostinger / Cloudflare / Outro DNS)' })),
      credsDetails,
      publicDnsForm,
      dnsResultBody))
  const serversSection = h('section', { class: 'card-section' },
    h('div', { class: 'runtime-section-head' },
      headerTitle('server', 'Frontends & Backends rodando (Portas)'),
      h('div', { class: 'row runtime-launcher' }, projectSelect, startDevBtn)),
    managedBody, serversBody)
  const containersSection = h('section', { class: 'card-section' }, headerTitle('box', 'Containers Docker'), containersBody)

  pane.replaceChildren(h('div', { class: 'board-inner runtime-inner' }, headSlot, tunnelsSection, domainsSection, serversSection, containersSection))

  const kindLabel = { frontend: 'Frontend', backend: 'Backend', database: 'Database', service: 'Serviço' }

  function render(state) {
    latestState = state
    targetInput.placeholder = state.tunnelConfigured ? 'Usar padrão configurado no PC' : 'usuario@servidor'
    devProxyBtn.hidden = !state.devProxy?.available

    const servers = state.servers || []
    const containers = state.containers || []
    const tunnels = state.tunnels || []
    const managed = state.managed || []

    headSlot.replaceChildren(paneHead('Servidores & Túneis',
      `${data?.machine?.name || 'PC'} · ${servers.length} portas · ${containers.length} containers · ${tunnels.length} túneis`,
      button('Atualizar', () => void load(true), 'tonal compact', 'refresh')))

    // Tunnels list
    const tunnelCards = []
    for (const t of tunnels) {
      const tone = t.status === 'active' ? 'live' : t.status === 'error' ? 'error' : 'idle'
      tunnelCards.push(h('article', { class: 'runtime-card' },
        h('div', { class: 'runtime-card-top' },
          h('span', { class: 'dot ' + tone }),
          h('strong', { class: 'mono', text: `127.0.0.1:${t.localPort} → ${t.target}:${t.remotePort}` }),
          h('span', { class: 'badge ' + (t.status === 'active' ? 'busy' : 'warn'), text: t.status === 'active' ? 'ativo' : t.status })),
        t.lastError ? h('p', { class: 'hint runtime-error', text: t.lastError }) : null,
        h('div', { class: 'row' },
          t.url ? h('a', { class: 'runtime-url-btn', href: t.url, target: '_blank', rel: 'noopener noreferrer' }, icon('globe'), h('span', { text: 'Testar URL' })) : null,
          t.url ? button('Copiar', () => navigator.clipboard?.writeText(t.url).then(() => toast('URL copiada.')), 'ghost compact', 'copy') : null,
          button('Fechar', () => run(async () => {
            await api('runtime', { action: 'tunnel-close', id: t.id })
            toast('Túnel fechado.')
            await load(true)
          }), 'danger compact', 'close'))))
    }
    for (const d of devProxyItems) {
      tunnelCards.push(h('article', { class: 'runtime-card' },
        h('div', { class: 'runtime-card-top' },
          h('span', { class: 'dot live' }),
          h('strong', { class: 'mono', text: `dev-proxy · :${d.localPort}` }),
          h('span', { class: 'badge busy', text: 'exposto' })),
        d.output && !d.url ? h('p', { class: 'hint mono', text: d.output }) : null,
        h('div', { class: 'row' },
          d.url ? h('a', { class: 'runtime-url-btn', href: d.url, target: '_blank', rel: 'noopener noreferrer' }, icon('globe'), h('span', { text: 'Testar URL' })) : null,
          d.url ? button('Copiar', () => navigator.clipboard?.writeText(d.url).then(() => toast('URL copiada.')), 'ghost compact', 'copy') : null)))
    }
    tunnelsBody.replaceChildren(tunnelCards.length ? h('div', { class: 'runtime-list' }, tunnelCards) : h('p', { class: 'hint', text: 'Nenhum túnel ativo. Informe a porta local acima para expor um servidor.' }))

    // Managed dev processes
    if (managed.length) {
      managedBody.replaceChildren(
        h('p', { class: 'hint runtime-sublabel', text: 'Processos iniciados pelo OTG' }),
        h('div', { class: 'runtime-list' }, managed.map(m => h('article', { class: 'runtime-card compact-card' },
          h('div', { class: 'runtime-card-top' },
            h('span', { class: 'dot ' + (m.running ? 'live' : 'idle') }),
            h('strong', { text: m.projectName }),
            h('span', { class: 'kind-badge ' + (m.running ? 'kind-frontend' : 'kind-service'), text: m.running ? 'rodando' : `saiu (${m.exitCode ?? '?'})` }),
            m.pid ? h('span', { class: 'count mono', text: 'PID ' + m.pid }) : null),
          h('p', { class: 'hint mono runtime-cmd', title: m.command, text: m.command }),
          h('div', { class: 'row' },
            button('Logs', () => openLogsDialog({ title: m.projectName, kind: 'managed', id: m.id }), 'tonal compact', 'terminal'),
            m.running ? button('Parar', () => run(async () => {
              if (!await confirmDialog('Parar servidor de dev?', `Encerrar ${m.projectName} (PID ${m.pid ?? '?'})?`, 'Parar', true)) return
              await api('runtime', { action: 'stop-process', id: m.id })
              toast('Processo encerrado.')
              await load(true)
            }), 'danger compact', 'stop') : null)))))
    } else {
      managedBody.replaceChildren()
    }

    // Listening servers
    if (servers.length) {
      serversBody.replaceChildren(h('div', { class: 'runtime-grid' }, servers.map(s => {
        const managedMatch = managed.find(m => m.pid === s.pid) || (s.managed ? managed.find(m => m.running && m.project === s.projectId) : null)
        return h('article', { class: 'runtime-card' },
          h('div', { class: 'runtime-card-top' },
            h('span', { class: 'port-pill mono', text: ':' + s.port }),
            h('span', { class: 'kind-badge kind-' + s.kind, text: kindLabel[s.kind] || s.kind }),
            s.managed ? h('span', { class: 'badge busy', text: 'OTG' }) : null,
            h('span', { class: 'count mono', text: s.address })),
          h('strong', { text: s.projectName || s.process }),
          h('p', { class: 'hint mono runtime-cmd', title: s.command, text: s.command }),
          h('div', { class: 'row' },
            button('Túnel', () => {
              localInput.value = String(s.port)
              if (state.tunnelConfigured || targetInput.value.trim()) void submitTunnel('ssh')
              else {
                toast('Informe o destino SSH e clique em Abrir túnel.', 'warn')
                targetInput.focus()
              }
            }, 'tonal compact', 'globe'),
            button('Domínio local', () => {
              localPortInput.value = String(s.port)
              localSlugInput.value = suggestSlug(s.projectName || s.process, s.port)
              localSlugInput.focus()
              localSlugInput.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }, 'ghost compact', 'link'),
            managedMatch ? button('Logs', () => openLogsDialog({ title: s.projectName || s.process, kind: 'managed', id: managedMatch.id }), 'ghost compact', 'terminal') : null,
            (s.managed || s.projectId) ? button('Parar', () => run(async () => {
              if (!await confirmDialog('Parar processo na porta :' + s.port + '?', `${s.projectName || s.process} (PID ${s.pid})`, 'Parar', true)) return
              await api('runtime', managedMatch ? { action: 'stop-process', id: managedMatch.id } : { action: 'stop-process', pid: s.pid })
              toast('Sinal de parada enviado.')
              await load(true)
            }), 'danger compact', 'stop') : null))
      })))
    } else {
      serversBody.replaceChildren(h('p', { class: 'hint', text: 'Nenhuma porta TCP em escuta acessível encontrada.' }))
    }

    // Docker containers
    if (containers.length) {
      containersBody.replaceChildren(h('div', { class: 'runtime-grid' }, containers.map(c => {
        const up = c.state === 'running'
        const op = verb => run(async () => {
          await api('runtime', { action: 'container', id: c.id, op: verb })
          toast(`Container ${c.name}: ${verb}.`)
          await load(true)
        })
        return h('article', { class: 'runtime-card' },
          h('div', { class: 'runtime-card-top' },
            h('span', { class: 'dot ' + (up ? 'live' : 'idle') }),
            h('strong', { class: 'grow', text: c.name || c.id }),
            h('span', { class: 'kind-badge ' + (up ? 'kind-frontend' : 'kind-service'), text: c.state || 'desconhecido' })),
          h('p', { class: 'hint mono runtime-cmd', title: c.image, text: c.image }),
          h('p', { class: 'hint', text: [c.status, c.ports].filter(Boolean).join(' · ') }),
          h('div', { class: 'row' },
            !up ? button('Start', () => op('start'), 'tonal compact', 'play') : null,
            up ? button('Stop', () => op('stop'), 'danger compact', 'stop') : null,
            up ? button('Restart', () => op('restart'), 'ghost compact', 'refresh') : null,
            button('Logs', () => openLogsDialog({ title: c.name || c.id, kind: 'container', id: c.id }), 'ghost compact', 'terminal')))
      })))
    } else {
      containersBody.replaceChildren(h('p', { class: 'hint', text: 'Nenhum container Docker encontrado (ou Docker indisponível).' }))
    }
  }

  async function load(manual = false) {
    clearTimeout(ctl.timer)
    if (ctl.dead) return
    try {
      const [state, dnsState] = await Promise.all([
        api('runtime'),
        (!latestDns || manual) ? api('dns').catch(() => latestDns) : Promise.resolve(latestDns),
      ])
      if (ctl.dead) return
      render(state)
      if (dnsState) {
        latestDns = dnsState
        renderDns(dnsState)
      }
    } catch (error) {
      if (ctl.dead) return
      if (manual || !latestState) toast(error.message || 'Não foi possível consultar servidores.', 'error')
    }
    if (!ctl.dead) ctl.timer = setTimeout(() => void load(false), 6000)
  }

  tunnelsBody.replaceChildren(h('div', { class: 'skeleton' }))
  localRoutesBody.replaceChildren(h('div', { class: 'skeleton' }))
  serversBody.replaceChildren(h('div', { class: 'skeleton' }))
  containersBody.replaceChildren(h('div', { class: 'skeleton' }))
  await load(true)
}

// ---------- quick command ----------
async function command() {
  if (!data) return
  const text = await textDialog({ title: 'Comando rápido', label: 'O que você quer fazer?', multiline: true, confirm: 'Interpretar',
    hint: 'Ex.: “abrir o Project OTG”, “iniciar Codex no site com: corrigir o menu”. Você pode usar o ditado do teclado.' })
  if (!text) return
  const intent = await api('command', { text })
  async function select(values, term, key, title = 'Escolha') {
    const found = values.filter(item => !term || [item.id, item[key]].some(v => String(v).toLowerCase().includes(String(term).toLowerCase())))
    if (found.length === 1) return found[0]
    if (!found.length) throw Error('Nenhum resultado para o comando.')
    const picked = await chooseDialog(title, found.slice(0, 30), item => item[key])
    if (!picked) throw Error('Seleção cancelada.')
    return picked
  }
  if (intent.machine && ![data.machine.id, data.machine.name].some(n => n.toLowerCase().includes(intent.machine.toLowerCase()))) throw Error('O PC selecionado é ' + data.machine.name + '.')
  if (intent.action === 'unknown') throw Error('Comando não identificado.')
  if (intent.action === 'list_pending') return go('')
  if (['open_project', 'start', 'issue_create', 'issue_update', 'card_create', 'issue_start', 'card_start', 'card_move'].includes(intent.action)) {
    const project = await select(data.projects, intent.project, 'name', 'Qual projeto?')
    if (intent.action === 'open_project') { searchInput.value = searchTerm = project.name; go(''); renderSide(); renderOverview(); return }
    const call = (action, options = {}) => github(action, { project: project.id, ...options })
    if (['issue_start', 'card_start', 'card_move', 'card_create'].includes(intent.action)) {
      if (intent.action === 'issue_start') {
        const issues = await call('issues')
        const number = String(intent.session || '').replace(/^#/, '')
        const item = issues.items.find(i => String(i.number) === number) || await select(issues.items, intent.session, 'title', 'Qual issue?')
        return newSession({ project: project.id, agent: intent.agent, text: item.title + ' ' + item.url })
      }
      const board = await select((await github('boards')).items, null, 'title', 'Qual quadro?')
      const where = { board: board.number, owner: board.owner }
      if (intent.action === 'card_create') {
        const title = await textDialog({ title: 'Novo card em ' + board.title, label: 'Título', value: intent.text || '', confirm: 'Criar card' })
        if (title) await github('draft', { ...where, title })
        return go('#/quadro')
      }
      const cards = await github('cards', where)
      const item = await select(cards.items, intent.session, 'title', 'Qual card?')
      if (intent.action === 'card_move') {
        const status = await select(cards.statuses, intent.text, 'name', 'Mover para')
        if (await confirmDialog('Mover card?', item.title + ' → ' + status.name, 'Mover')) await github('move', { ...where, item: item.id, status: status.id })
        return go('#/quadro')
      }
      return newSession({ project: project.id, agent: intent.agent, text: (item.title + ' ' + (item.content?.url || '')).trim() })
    }
    if (intent.action === 'start') return newSession({ project: project.id, agent: intent.agent, text: intent.text || '' })
    const title = await textDialog({ title: (intent.action === 'issue_update' ? 'Renomear issue em ' : 'Nova issue em ') + project.name, label: 'Título', value: intent.text || '', confirm: 'Salvar no GitHub' })
    if (!title) return
    if (intent.action === 'issue_update') {
      const number = Number(String(intent.session || '').replace(/^#/, ''))
      if (!Number.isSafeInteger(number) || number < 1) throw Error('Informe o número da issue.')
      await call('update', { number, title })
    } else await call('create', { title })
    return go('#/issues/' + encodeURIComponent(project.id))
  }
  const session = await select(data.sessions.filter(s => !intent.agent || s.agent === intent.agent), intent.session, 'title', 'Qual sessão?')
  if (intent.action === 'message' && intent.text) { try { sessionStorage.setItem('otg-draft/' + session.id, intent.text) } catch {} }
  go('#/s/' + session.id)
  if (intent.action === 'interrupt' && await confirmDialog('Interromper?', session.title, 'Interromper', true)) await api('interrupt', { session: session.id })
}
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && client?.token && !$('#app').hidden) { event.preventDefault(); searchInput?.focus() }
})

// ---------- start ----------
void run(async () => {
  const response = await fetch('/v1/access').catch(() => null)
  if (response?.ok) passwordLogin = (await response.json()).passwordLogin === true
  await enter()
})
