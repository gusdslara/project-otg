import capture from '@/features/voice/capture.worklet.js?url&no-inline'

export interface Ear { stop(): void }

/**
 * Entrega o som de um microfone já aberto, em pedaços, para medir. Vem por mensagem da linha de áudio, e por isso não atrasa com a aba em
 * segundo plano, onde o navegador segura os relógios. Um microfone que o sistema emudeceu não entrega nada: zeros não são silêncio.
 */
export async function openEar(stream: MediaStream, onSound: (samples: Float32Array, rate: number) => void): Promise<Ear> {
  const context = new AudioContext()
  let open = true
  const stop = () => { open = false; void context.close().catch(() => {}) }
  // Uma ligação ou outro app suspende o som do navegador, e ele não volta sozinho.
  context.onstatechange = () => { if (open && context.state !== 'running' && context.state !== 'closed') void context.resume().catch(() => {}) }
  try {
    await context.audioWorklet.addModule(capture)
    const node = new AudioWorkletNode(context, 'otg-capture', { numberOfOutputs: 0 }), [track] = stream.getAudioTracks()
    node.port.onmessage = event => { if (open && !track?.muted) onSound(event.data as Float32Array, context.sampleRate) }
    context.createMediaStreamSource(stream).connect(node)
    await context.resume()
  } catch (error) { stop(); throw error }
  return { stop }
}

/**
 * Um ouvido ao lado do reconhecedor do navegador, só para medir o silêncio. Apenas no Chromium de computador: no celular dois donos do
 * microfone ao mesmo tempo calam um deles. Sem ele, o silêncio é medido pelo que o reconhecedor diz ouvir.
 */
export async function besideRecognizer(onSound: (samples: Float32Array, rate: number) => void): Promise<Ear | undefined> {
  const { userAgentData } = navigator as { userAgentData?: { mobile?: boolean } }
  if (userAgentData?.mobile !== false || !navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') return undefined
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const release = () => { for (const track of stream.getTracks()) track.stop() }
  try {
    const ear = await openEar(stream, onSound)
    return { stop() { ear.stop(); release() } }
  } catch (error) { release(); throw error }
}
