// Ponte com o app Android. Roda antes da página, só na origem configurada e só no quadro principal.
(() => {
  const port = window.OtgPort
  if (!port || window !== window.top || window.OtgNative) return
  let session = __SESSION__
  const texts = __TEXTS__
  const send = (m, a) => { port.postMessage(JSON.stringify({ m, a })) ; return '' }
  const acks = new Map()

  const when = (name, ms) => new Promise(resolve => {
    const start = Date.now()
    const look = () => {
      if (typeof window[name] === 'function') resolve(window[name])
      else if (Date.now() - start > ms) resolve(undefined)
      else setTimeout(look, 120)
    }
    look()
  })
  const open = async hash => {
    // A tela pedida já é a que está aberta: navegar de novo a montaria outra vez, e o que estava anexado se perderia.
    if (location.hash === hash) return
    const go = await when('otgOpen', 8000)
    if (go) go(hash)
    else location.hash = hash
  }
  const share = async ({ files, text }) => {
    const list = []
    for (const item of files) {
      const response = await fetch(item.url)
      if (!response.ok) throw new Error(texts.refused)
      list.push(new File([await response.blob()], item.name, { type: item.mime }))
    }
    const take = await when('otgShare', 15000)
    if (!take) throw new Error(texts.notTaken)
    await take(list, text)
  }
  port.onmessage = event => {
    const data = JSON.parse(event.data)
    if (data.t === 'session') {
      session = data.value
      if (typeof window.otgSession === 'function') window.otgSession(session)
      else if (data.reload) location.reload()
    } else if (data.t === 'open') void open(data.hash)
    else if (data.t === 'returned') void when('otgReturned', 8000).then(take => take?.(data.value))
    else if (data.t === 'dictation') window.otgDictation?.(data.value)
    else if (data.t === 'share') share(data).then(() => send('shared', data.id), error => send('share-failed', String(error.message || error)))
    else if (data.t === 'ack') { acks.get(data.id)?.(data.ok); acks.delete(data.id) }
  }

  window.OtgNative = Object.freeze({
    session: () => session,
    expired: pc => send('expired', String(pc)),
    back: () => send('back'),
    openExternal: url => send('external', String(url)),
    signIn: url => send('signin', String(url)),
    haptic: kind => send('haptic', String(kind)),
    setBadge: text => send('badge', String(text ?? '')),
    settings: () => send('settings'),
    dictate: id => send('dictate', String(id)),
    stopDictation: id => send('dictate-stop', String(id)),
    awake: on => send('awake', Boolean(on)),
  })

  // Downloads: o console monta o arquivo na memória (blob:), que o Android não sabe baixar sozinho.
  const blobs = new Map()
  const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
  URL.createObjectURL = value => { const url = create(value); if (value instanceof Blob) blobs.set(url, value); return url }
  URL.revokeObjectURL = url => { revoke(url); setTimeout(() => blobs.delete(url), 30000) }
  const base64 = blob => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
  let count = 0
  const step = (m, a) => new Promise((resolve, reject) => {
    acks.set(a.id, ok => ok ? resolve() : reject(new Error(texts.notSaved)))
    send(m, a)
  })
  const save = async (blob, name) => {
    const id = 'd' + ++count, size = 393216
    try {
      await step('save', { id, name, mime: blob.type, size: blob.size })
      for (let at = 0; at < blob.size; at += size) await step('save-part', { id, data: await base64(blob.slice(at, at + size)) })
      await step('save-end', { id })
    } catch { send('save-cancel', { id }) }
  }
  const take = link => {
    const blob = link && link.href.startsWith('blob:') && blobs.get(link.href)
    if (!blob) return false
    void save(blob, link.download || texts.file)
    return true
  }
  addEventListener('click', event => {
    const link = event.target instanceof Element && event.target.closest('a[href]')
    if (link && take(link)) event.preventDefault()
  }, true)
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { if (this.isConnected || !take(this)) click.call(this) }

  // O rascunho mora na sessão da página, que acaba quando o Android encerra o app em segundo plano. O app guarda uma cópia.
  const MARK = 'otg.kept'
  const drafts = () => { const all = { ...sessionStorage }; delete all[MARK]; return JSON.stringify(all) }
  let kept = ''
  try {
    if (!sessionStorage.getItem(MARK)) {
      sessionStorage.setItem(MARK, '1')
      for (const [key, value] of Object.entries(JSON.parse(__KEPT__ || '{}'))) sessionStorage.setItem(key, value)
    }
    kept = drafts()
  } catch { /* sem armazenamento */ }
  // Maior que o app aceita guardar: fica sem cópia. Deixar a anterior traria de volta, depois, o que já foi enviado.
  const ROOM = 200000
  const keep = () => {
    try {
      const now = drafts()
      if (now !== kept) send('keep', (kept = now).length > ROOM ? '{}' : now)
    } catch { /* sem armazenamento */ }
  }
  let typing = 0
  const soon = ms => { clearTimeout(typing); typing = setTimeout(keep, ms) }
  addEventListener('input', () => soon(700), true)
  // Enviar, anexar e sair da conta mexem no rascunho sem ninguém digitar. Sem acompanhar isso, a cópia do app ficava com o
  // pedido já enviado e o devolvia como rascunho na próxima vez que o Android encerrasse o app. O que sai, sai da cópia na hora.
  try {
    const session = sessionStorage
    for (const name of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[name]
      Storage.prototype[name] = function (...args) {
        const result = original.apply(this, args)
        if (this === session) soon(name === 'setItem' ? 700 : 0)
        return result
      }
    }
  } catch { /* sem armazenamento */ }
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep() })
  addEventListener('pagehide', keep)

  // O tema escolhido no console vale também para as barras do Android e as telas do app.
  const theme = () => send('theme', document.documentElement.dataset.theme || 'system')
  addEventListener('DOMContentLoaded', () => {
    theme()
    new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  })

  const route = () => send('route', location.hash)
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name]
    history[name] = function (...args) { const result = original.apply(this, args); route(); return result }
  }
  addEventListener('hashchange', route)
  addEventListener('popstate', route)
  send('hello', location.hash)
})()
