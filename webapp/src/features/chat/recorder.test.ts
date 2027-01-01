import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startRecording } from './recorder'

class Track extends EventTarget { stop = vi.fn() }
class FakeRecorder extends EventTarget {
  static all: FakeRecorder[] = []
  static isTypeSupported = () => true
  state = 'inactive'; mimeType = 'audio/webm;codecs=opus'
  constructor() { super(); FakeRecorder.all.push(this) }
  start() { this.state = 'recording' }
  data(text: string) { this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob([text]) })) }
  stop() { this.state = 'inactive'; queueMicrotask(() => { this.data('fim'); this.dispatchEvent(new Event('stop')) }) }
}
let track: Track
beforeEach(() => { track = new Track(); FakeRecorder.all = []; vi.stubGlobal('MediaRecorder', FakeRecorder); Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [track] }) } }) })
afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'mediaDevices') })

it('partir a gravação não solta o microfone, e cada pedaço é um arquivo inteiro', async () => {
  const lost = vi.fn(), recording = await startRecording({ onLost: lost })
  FakeRecorder.all[0]!.data('um ')
  const first = recording.cut!()
  expect(FakeRecorder.all[1]!.state).toBe('recording')
  FakeRecorder.all[1]!.data('dois ')
  expect(await (await first).text()).toBe('um fim')
  expect(track.stop).not.toHaveBeenCalled()
  expect(await (await recording.stop()).text()).toBe('dois fim')
  expect(track.stop).toHaveBeenCalled()
  expect(lost).not.toHaveBeenCalled()
})
it('microfone cortado pelo aparelho avisa uma vez, e o que foi gravado não se perde', async () => {
  const lost = vi.fn(), recording = await startRecording({ onLost: lost })
  FakeRecorder.all[0]!.data('antes ')
  track.dispatchEvent(new Event('ended'))
  FakeRecorder.all[0]!.stop()
  await new Promise(resolve => setTimeout(resolve, 5))
  expect(lost).toHaveBeenCalledOnce()
  expect(await (await recording.stop()).text()).toBe('antes fim')
})
