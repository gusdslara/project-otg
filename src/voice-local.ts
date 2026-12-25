import { createRequire } from 'node:module'
import { availableParallelism, setPriority } from 'node:os'
import { join } from 'node:path'

// Turns speech into text on this PC, in a process of its own: node voice-local.ts <folder> <16 kHz mono WAV>, answers {text} as JSON.
// The engine and the model come from scripts/install-voice.sh and stay outside of the repository. Without a WAV it only checks that they load.
const [, , folder, track] = process.argv
const engine = createRequire(join(folder, 'motor', 'carregar.js'))('sherpa-onnx-node')
const model = (name: string) => join(folder, 'modelo', name)
const RATE = 16_000
const WINDOW = 30 * RATE
const MARGIN = 0.4 * RATE
/** Names the owner says in the middle of a Portuguese sentence. The model leans to them when the sound allows it. */
const NAMES = 'branch/commit/deploy/merge/pull request/push/Kanban/card/build/lint/main/backend/frontend/status/login/Claude/Codex'

type Stretch = { start: number; end: number }

/** Where somebody speaks. Silence, noise and music have none, so no text can be made up from them. */
function speech(samples: Float32Array): Stretch[] {
  const detector = new engine.Vad({
    sileroVad: { model: model('silero_vad.onnx'), threshold: 0.35, minSpeechDuration: 0.1, minSilenceDuration: 0.3, maxSpeechDuration: 20, windowSize: 512 },
    sampleRate: RATE, numThreads: 1,
  }, 60)
  const found: Stretch[] = []
  const collect = () => {
    for (; !detector.isEmpty(); detector.pop()) { const { start, samples } = detector.front(false); found.push({ start, end: start + samples.length }) }
  }
  for (let at = 0; at + 512 <= samples.length; at += 512) { detector.acceptWaveform(samples.subarray(at, at + 512)); collect() }
  detector.flush()
  collect()
  return found
}

/** Neighbouring stretches together, up to half a minute, so the model hears whole sentences and the memory does not grow with the recording. */
function windows(found: Stretch[]): Stretch[] {
  const joined: Stretch[] = []
  for (const next of found) {
    const last = joined.at(-1)
    if (last && next.end - last.start <= WINDOW) last.end = next.end
    else joined.push({ ...next })
  }
  return joined
}

/** The sound of a window with a little of the pause around it, never reaching the words of its neighbours. */
function cut(samples: Float32Array, { start, end }: Stretch, before: number, after: number): Float32Array {
  const from = Math.max(start - MARGIN, before), to = Math.min(end + MARGIN, after)
  const sound = new Float32Array(end - start + 2 * MARGIN)
  sound.set(samples.subarray(from, to), MARGIN - (start - from))
  return sound
}

const load = () => new engine.OfflineRecognizer({
  featConfig: { sampleRate: RATE, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: model('encoder.int8.onnx'), decoder: model('decoder.int8.onnx'), joiner: model('joiner.int8.onnx') },
    tokens: model('tokens.txt'), modelType: 'nemo_transducer', modelingUnit: 'bpe', bpeVocab: model('bpe.vocab'),
    numThreads: Math.max(1, Math.min(4, availableParallelism() >> 1)),
  },
  decodingMethod: 'modified_beam_search', maxActivePaths: 4, hotwordsScore: 2,
})

/** Spellings that are no Portuguese word, only the English name written by ear. */
const spelled = (text: string) => text.replace(/\bbranche(s?)(?!\p{L})/giu, (word, plural) => word.slice(0, 6) + (plural ? 'es' : '')).replace(/\bcomit(?!\p{L})/giu, 'commit').replace(/\bpool request/gi, 'pull request')

// The conversations of the PC come first.
try { setPriority(10) } catch { /* Same priority as the others. */ }
const said: string[] = []
if (track) {
  const { samples } = engine.readWave(track, false) as { samples: Float32Array }
  const list = windows(speech(samples))
  const recognizer = list.length ? load() : undefined
  for (const [index, window] of list.entries()) {
    const stream = recognizer.createStream(NAMES)
    stream.acceptWaveform({ samples: cut(samples, window, list[index - 1]?.end ?? 0, list[index + 1]?.start ?? samples.length), sampleRate: RATE })
    recognizer.decode(stream)
    said.push(String(recognizer.getResult(stream).text).trim())
  }
} else { load(); speech(new Float32Array(RATE)) }
process.stdout.write(JSON.stringify({ text: spelled(said.filter(Boolean).join(' ')) }))
