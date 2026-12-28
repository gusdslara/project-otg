// Casca offline e notificações. Respostas da API (/v1 e /pc) nunca passam por aqui nem ficam guardadas.
const SHELL = 'otg-shell-v2'
const isShell = url => url.origin === self.location.origin
  && (url.pathname === '/' || url.pathname.startsWith('/assets/') || /^\/(favicon\.(svg|ico)|apple-touch-icon\.png|icon-\d+\.png|manifest\.webmanifest)$/.test(url.pathname))

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(['/', '/favicon.svg', '/icon-192.png'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== SHELL).map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || !isShell(url)) return
  event.respondWith((async () => {
    const cache = await caches.open(SHELL)
    // Arquivos com hash não mudam; a página inicial sempre tenta a rede primeiro.
    if (url.pathname.startsWith('/assets/')) {
      const saved = await cache.match(request)
      if (saved) return saved
    }
    try {
      const response = await fetch(request)
      if (response.ok) await cache.put(request, response.clone())
      return response
    } catch (error) {
      const saved = await cache.match(url.pathname === '/' ? '/' : request)
      if (saved) return saved
      throw error
    }
  })())
})
/**
 * Alguma janela à vista já contou esta novidade? Quem responde é a página (usePush): a tela de senha, uma página travada,
 * uma janela sem o foco ou um aviso que ela não mostrou não contam, e aí o aviso do sistema sai como sempre.
 */
async function announced(tag, title) {
  if (!tag) return false
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const answers = windows.filter(client => client.visibilityState === 'visible').map(client => new Promise(resolve => {
    const { port1, port2 } = new MessageChannel()
    const done = value => { port1.close(); resolve(value) }
    port1.onmessage = event => done(event.data === true)
    setTimeout(() => done(false), 1000)
    client.postMessage({ type: 'notice', tag, title }, [port2])
  }))
  return (await Promise.all(answers)).some(Boolean)
}
const hashOf = value => typeof value === 'string' && value.startsWith('#/') ? value : '#/'
const looks = { icon: '/icon-192.png', badge: '/icon-192.png' }
self.addEventListener('push', event => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* Aviso sem conteúdo legível. */ }
  const tag = data.tag ? String(data.tag) : undefined
  // Os botões do aviso de parada. Onde o sistema não os mostra, o toque abre a faixa, que tem os mesmos.
  const actions = (Array.isArray(data.actions) ? data.actions : []).filter(item => item && item.id && item.title).map(item => ({ action: String(item.id), title: String(item.title) }))
  // "silent": o aviso aparece sem som nem vibração.
  const show = silent => self.registration.showNotification(String(data.title || 'Project OTG'), {
    body: String(data.body || ''), tag, ...looks, silent, ...(actions.length ? { actions } : {}),
    data: { hash: hashOf(data.hash), ...(actions.length && data.machine ? { machine: String(data.machine), until: Number(data.until) || 0 } : {}) },
  })
  // Com o console em primeiro plano, quem avisa é a própria tela: o aviso do sistema seria o segundo.
  if (data.clear !== true || !tag) { event.waitUntil(announced(tag, data.title).then(seen => seen ? undefined : show(data.silent === true))); return }
  // "clear": o motivo do aviso passou (o PC voltou) e o aviso daquele tag sai da tela.
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // Sem o console à vista o navegador exige um aviso a cada push (senão mostra um genérico por conta própria):
    // o texto novo entra calado no lugar do antigo, que tem o mesmo tag.
    if (!windows.some(client => client.visibilityState === 'visible')) return show(true)
    for (const notice of await self.registration.getNotifications({ tag })) notice.close()
  })())
})
/**
 * Pede a uma janela do painel que adie a parada. O service worker não tem credencial: quem decide se a pessoa ainda pode é a conta dela, na janela.
 * Uma de cada vez, e a primeira que se apresenta responde pelo pedido: duas janelas não o fariam duas vezes. Sem nenhuma, undefined.
 */
async function postpone(windows, machine, action) {
  for (const client of windows) {
    const answer = await new Promise(resolve => {
      const { port1, port2 } = new MessageChannel()
      const done = value => { clearTimeout(timer); port1.close(); resolve(value) }
      let timer = setTimeout(done, 700)
      port1.onmessage = ({ data }) => { if (data?.taken) { clearTimeout(timer); timer = setTimeout(done, 6000, {}) } else done(data) }
      client.postMessage({ type: 'power', machine, action, at: Date.now() }, [port2])
    })
    if (answer) return answer.done ? answer : undefined
  }
}
self.addEventListener('notificationclick', event => {
  const { notification, action } = event, { hash = '#/', machine, until } = notification.data || {}
  notification.close()
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const also = extra => hash + (hash.includes('?') ? '&' : '?') + extra
    let target = hash
    if (machine && action === 'stop') target = also('parar=' + encodeURIComponent(machine))
    else if (machine && (action === 'delay' || action === 'today')) {
      const late = until > 0 && Date.now() >= until, done = late ? undefined : await postpone(windows, machine, action)
      if (done) return self.registration.showNotification(String(done.title), { body: String(done.body || ''), tag: notification.tag, ...looks, silent: true, data: { hash } })
      // Nada foi adiado, e o painel abre dizendo por quê, com os mesmos botões.
      target = also('aviso=' + (late ? 'passou' : 'nao-adiou'))
    }
    const open = windows[0]
    if (open) { open.postMessage({ type: 'open', hash: target }); return open.focus() }
    return self.clients.openWindow('/' + target)
  })())
})
