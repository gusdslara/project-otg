import type { Device } from '@/lib/types'
import { request } from '@/lib/api'
import { language, tr } from '@/lib/i18n'
import capture from './capture.worklet.js?url&no-inline'
import { createResampler, encode } from './detect'
import type { Playable, SpokenIo } from './spoken'

/** O tempo que a máquina tem para entender ou dizer uma frase, com o motor ainda abrindo. */
const PATIENCE = 60_000
export const browserSpeaks = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'

/** Chamado no toque que abre a conversa: o navegador só deixa tocar som depois de um gesto. */
export function openSound(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null
  const context = new AudioContext()
  void context.resume()
  return context
}

async function listen(onSound: (samples: Float32Array) => void) {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') throw new Error(tr('Este navegador não grava áudio.'))
  let stream: MediaStream
  // Sem o cancelamento de eco o microfone ouviria a própria IA falando.
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }) }
  catch { throw new Error(tr('Microfone bloqueado. Libere o acesso nas permissões do navegador.')) }
  const context = new AudioContext()
  const stop = () => { for (const track of stream.getTracks()) track.stop(); void context.close().catch(() => {}) }
  try {
    await context.audioWorklet.addModule(capture)
    const node = new AudioWorkletNode(context, 'otg-capture', { numberOfOutputs: 0 }), resample = createResampler(context.sampleRate)
    node.port.onmessage = event => onSound(resample(event.data as Float32Array))
    context.createMediaStreamSource(stream).connect(node)
    await context.resume()
  } catch (error) { stop(); throw error }
  return { stop }
}

/** A voz da máquina. Pausar e seguir é do som inteiro: só uma fala toca por vez. */
async function fromMachine(sound: AudioContext, device: Device, text: string, voice: number): Promise<Playable> {
  const { audio } = await request<{ audio: string }>(device, 'voice', { action: 'say', text, lang: language().slice(0, 2), voice }, { timeout: PATIENCE })
  const buffer = await sound.decodeAudioData(Uint8Array.from(atob(audio), letter => letter.charCodeAt(0)).buffer)
  const source = sound.createBufferSource()
  source.buffer = buffer
  source.connect(sound.destination)
  let started = false, finish = () => {}
  const ended = new Promise<void>(resolve => { finish = resolve })
  source.onended = () => finish()
  return {
    play() { started = true; void sound.resume(); source.start(); return ended },
    pause: () => void sound.suspend(), resume: () => void sound.resume(),
    stop() { if (started) try { source.stop() } catch { /* já tinha acabado */ } void sound.resume(); finish() },
  }
}
/** A voz do próprio navegador, para uma máquina que ainda não tem a dela. */
function fromBrowser(text: string): Playable {
  const said = new SpeechSynthesisUtterance(text)
  said.lang = language()
  let finish = () => {}
  const ended = new Promise<void>(resolve => { finish = resolve })
  said.onend = said.onerror = () => finish()
  return { play() { speechSynthesis.cancel(); speechSynthesis.speak(said); return ended }, pause: () => speechSynthesis.pause(), resume: () => speechSynthesis.resume(), stop() { speechSynthesis.cancel(); speechSynthesis.resume(); finish() } }
}

/** ears entende o que foi dito; mouth fala, e sem ela fala o navegador. voice é lida a cada frase: trocar vale na próxima. */
export function deviceIo({ ears, mouth, sound, voice }: { ears: Device; mouth?: Device; sound: AudioContext | null; voice(): number }): Pick<SpokenIo, 'listen' | 'understand' | 'speak'> {
  return {
    listen,
    understand: async samples => (await request<{ text: string }>(ears, 'voice', { action: 'hear', audio: encode(samples) }, { timeout: PATIENCE })).text,
    async speak(text) {
      if (mouth && sound) return fromMachine(sound, mouth, text, voice())
      if (browserSpeaks()) return fromBrowser(text)
      throw new Error(tr('Nenhuma máquina ligada tem voz. A resposta fica só na tela.'))
    },
  }
}
