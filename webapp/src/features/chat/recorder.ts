import { tr } from '@/lib/i18n'

export interface Recording { stop(): Promise<File>; cancel(): void; startedAt: number }

const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error(tr('Este navegador não grava áudio.'))
  let stream: MediaStream
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) }
  catch { throw new Error(tr('Microfone bloqueado. Libere o acesso nas permissões do navegador.')) }
  const mimeType = types.find(type => MediaRecorder.isTypeSupported(type))
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {})
  const chunks: Blob[] = []
  recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data) })
  const release = () => { for (const track of stream.getTracks()) track.stop() }
  recorder.start(1000)
  return {
    startedAt: Date.now(),
    cancel() { if (recorder.state !== 'inactive') recorder.stop(); release() },
    stop: () => new Promise((resolve, reject) => {
      recorder.addEventListener('stop', () => {
        release()
        const type = (recorder.mimeType || 'audio/webm').split(';')[0]!
        if (!chunks.length) { reject(new Error(tr('Nada foi gravado.'))); return }
        const stamp = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h')
        resolve(new File(chunks, 'gravacao-' + stamp + (type.includes('mp4') ? '.m4a' : type.includes('ogg') ? '.ogg' : '.webm'), { type }))
      }, { once: true })
      recorder.stop()
    }),
  }
}
