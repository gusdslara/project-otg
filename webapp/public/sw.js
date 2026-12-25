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
self.addEventListener('push', event => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* Aviso sem conteúdo legível. */ }
  const tag = data.tag ? String(data.tag) : undefined
  // "silent": o aviso aparece sem som nem vibração.
  const show = silent => self.registration.showNotification(String(data.title || 'Project OTG'), {
    body: String(data.body || ''), tag, icon: '/icon-192.png', badge: '/icon-192.png', silent,
    data: { hash: typeof data.hash === 'string' && data.hash.startsWith('#/') ? data.hash : '#/' },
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
self.addEventListener('notificationclick', event => {
  event.notification.close()
  const hash = event.notification.data?.hash || '#/'
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const open = windows[0]
    if (open) { open.postMessage({ type: 'open', hash }); return open.focus() }
    return self.clients.openWindow('/' + hash)
  })())
})
