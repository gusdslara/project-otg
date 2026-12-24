// Ponte com o app Android. Roda antes da página, só na origem configurada e só no quadro principal.
(() => {
  const port = window.OtgPort
  if (!port || window !== window.top || window.OtgNative) return
  let session = __SESSION__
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
    const go = await when('otgOpen', 8000)
    if (go) go(hash)
    else location.hash = hash
  }
  const share = async ({ files, text }) => {
    const list = []
    for (const item of files) {
      const response = await fetch(item.url)
      if (!response.ok) throw new Error('O outro app não liberou o arquivo.')
      list.push(new File([await response.blob()], item.name, { type: item.mime }))
    }
    const take = await when('otgShare', 15000)
    if (!take) throw new Error('O console não aceitou o que foi compartilhado.')
    await take(list, text)
  }
  port.onmessage = event => {
    const data = JSON.parse(event.data)
    if (data.t === 'session') {
      session = data.value
      if (typeof window.otgSession === 'function') window.otgSession(session)
      else if (data.reload) location.reload()
    } else if (data.t === 'open') void open(data.hash)
    else if (data.t === 'dictation') window.otgDictation?.(data.value)
    else if (data.t === 'share') share(data).then(() => send('shared', data.id), error => send('share-failed', String(error.message || error)))
    else if (data.t === 'ack') { acks.get(data.id)?.(data.ok); acks.delete(data.id) }
  }

  window.OtgNative = Object.freeze({
    session: () => session,
    expired: pc => send('expired', String(pc)),
    back: () => send('back'),
    openExternal: url => send('external', String(url)),
    haptic: kind => send('haptic', String(kind)),
    setBadge: text => send('badge', String(text ?? '')),
    settings: () => send('settings'),
    dictate: id => send('dictate', String(id)),
    stopDictation: id => send('dictate-stop', String(id)),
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
    acks.set(a.id, ok => ok ? resolve() : reject(new Error('Não foi possível salvar.')))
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
    void save(blob, link.download || 'arquivo')
    return true
  }
  addEventListener('click', event => {
    const link = event.target instanceof Element && event.target.closest('a[href]')
    if (link && take(link)) event.preventDefault()
  }, true)
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { if (this.isConnected || !take(this)) click.call(this) }

  const route = () => send('route', location.hash)
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name]
    history[name] = function (...args) { const result = original.apply(this, args); route(); return result }
  }
  addEventListener('hashchange', route)
  addEventListener('popstate', route)
  send('hello', location.hash)
})()
