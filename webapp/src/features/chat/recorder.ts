import { tr } from '@/lib/i18n'

export interface Recording {
  /** Solta o microfone e entrega o que foi gravado, também depois de ele ter sido cortado. */
  stop(): Promise<File>
  cancel(): void
  startedAt: number
  /** Fecha um pedaço e segue gravando no mesmo microfone. */
  cut?(): Promise<File>
  stream?: MediaStream
}
export interface RecordingEvents {
  /** O microfone foi cortado sem ninguém pedir: desligado da tomada, tomado por uma ligação, derrubado pelo sistema. O que foi gravado continua em stop(). */
  onLost?(): void
  /** Mais um segundo gravado. */
  onSecond?(): void
}

const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
export async function startRecording(events: RecordingEvents = {}): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error(tr('Este navegador não grava áudio.'))
  let stream: MediaStream
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) }
  catch { throw new Error(tr('Microfone bloqueado. Libere o acesso nas permissões do navegador.')) }
  const mimeType = types.find(type => MediaRecorder.isTypeSupported(type))
  const release = () => { for (const track of stream.getTracks()) track.stop() }
  let done = false
  const lost = () => { if (done) return; done = true; events.onLost?.() }

  /** Um arquivo: cada pedaço precisa do próprio gravador, porque só o começo de um arquivo diz como ler o resto. */
  const open = () => {
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {}), chunks: Blob[] = []
    let asked = false
    recorder.addEventListener('dataavailable', event => { if (event.data.size) { chunks.push(event.data); if (!asked && !done) events.onSecond?.() } })
    const ended = new Promise<void>(resolve => recorder.addEventListener('stop', () => { resolve(); if (!asked) lost() }, { once: true }))
    recorder.addEventListener('error', () => { if (!asked) lost() })
    recorder.start(1000)
    return {
      drop() { asked = true; if (recorder.state !== 'inactive') recorder.stop() },
      async close(): Promise<File> {
        asked = true
        if (recorder.state !== 'inactive') recorder.stop()
        await ended
        const type = (recorder.mimeType || 'audio/webm').split(';')[0]!
        if (!chunks.length) throw new Error(tr('Nada foi gravado.'))
        const stamp = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h')
        return new File(chunks, 'gravacao-' + stamp + (type.includes('mp4') ? '.m4a' : type.includes('ogg') ? '.ogg' : '.webm'), { type })
      },
    }
  }
  let now: ReturnType<typeof open> | undefined
  try { now = open() } catch (error) { release(); throw error }
  for (const track of stream.getTracks()) track.addEventListener('ended', lost)
  return {
    startedAt: Date.now(), stream,
    cancel() { done = true; now?.drop(); release() },
    async stop() { done = true; try { if (!now) throw new Error(tr('Nada foi gravado.')); return await now.close() } finally { release() } },
    // O gravador novo abre no mesmo instante em que o anterior fecha: nenhum som fica entre os dois.
    cut() {
      const before = now ? now.close() : Promise.reject(new Error(tr('Nada foi gravado.')))
      // Sem gravador novo, o pedaço que já saiu não pode sair de novo em stop().
      try { now = open() } catch { now = undefined; lost() }
      return before
    },
  }
}
