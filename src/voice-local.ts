import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

// Turns speech into text on this machine, in a process of its own: node voice-local.ts <folder> <16 kHz mono WAV>, answers {text} as JSON.
// With --conversa in the place of the WAV it stays open and also turns text into speech.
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
    // Half of the machine at most stays with the voice, so the conversations go on.
    numThreads: Math.max(1, Math.min(4, availableParallelism() >> 1)),
  },
  decodingMethod: 'modified_beam_search', maxActivePaths: 4, hotwordsScore: 2,
})

/** Spellings that are no Portuguese word, only the English name written by ear. */
const spelled = (text: string) => text.replace(/\bbranche(s?)(?!\p{L})/giu, (word, plural) => word.slice(0, 6) + (plural ? 'es' : '')).replace(/\bcomit(?!\p{L})/giu, 'commit').replace(/\bpool request/gi, 'pull request')

/** The model stays open from one call to the next while the process lives. */
let recognizer: ReturnType<typeof load> | undefined
function hear(track: string): string {
  const { samples } = engine.readWave(track, false) as { samples: Float32Array }, list = windows(speech(samples)), said: string[] = []
  for (const [index, window] of list.entries()) {
    recognizer ??= load()
    const stream = recognizer.createStream(NAMES)
    stream.acceptWaveform({ samples: cut(samples, window, list[index - 1]?.end ?? 0, list[index + 1]?.start ?? samples.length), sampleRate: RATE })
    recognizer.decode(stream)
    said.push(String(recognizer.getResult(stream).text).trim())
  }
  return spelled(said.filter(Boolean).join(' '))
}

const voice = (name: string) => join(folder, 'voz', name)
const loadVoice = () => new engine.OfflineTts({
  model: { supertonic: {
    durationPredictor: voice('duration_predictor.int8.onnx'), textEncoder: voice('text_encoder.int8.onnx'), vectorEstimator: voice('vector_estimator.int8.onnx'),
    vocoder: voice('vocoder.int8.onnx'), ttsJson: voice('tts.json'), unicodeIndexer: voice('unicode_indexer.bin'), voiceStyle: voice('voice.bin'),
  }, numThreads: Math.max(1, Math.min(4, availableParallelism() >> 1)), provider: 'cpu', debug: 0 }, maxNumSentences: 1,
})
let speaker: ReturnType<typeof loadVoice> | undefined
function say(text: string, lang: string, sid: number, file: string) {
  speaker ??= loadVoice()
  const { samples, sampleRate } = speaker.generate({ text, generationConfig: new engine.GenerationConfig({ sid, speed: 1.05, numSteps: 5, extra: { lang } }) })
  engine.writeWave(file, { samples, sampleRate })
}

if (track === '--conversa') {
  // Stays open for a spoken conversation, where opening the model for each sentence would take longer than the sentence. One request per line, one answer per line, in order.
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, hear: sound, say: text, lang, sid, file } = JSON.parse(line)
    let answer: object
    try { answer = sound ? { text: hear(sound) } : text ? (say(text, lang, sid, file), {}) : (recognizer ??= load(), existsSync(voice('voice.bin')) && (speaker ??= loadVoice()), {}) } catch (error) { answer = { error: error instanceof Error ? error.message : 'falha' } }
    process.stdout.write(JSON.stringify({ id, ...answer }) + '\n')
  }
} else if (track) process.stdout.write(JSON.stringify({ text: hear(track) }))
else { load(); speech(new Float32Array(RATE)); if (existsSync(voice('voice.bin'))) loadVoice() }
