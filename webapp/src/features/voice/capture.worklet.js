/* global AudioWorkletProcessor, registerProcessor */
// Entrega o som do microfone à página em pedaços, sem guardar nada. Roda na linha de áudio do navegador.
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.kept = new Float32Array(1024); this.at = 0 }
  process([input]) {
    const samples = input[0]
    if (!samples) return true
    for (const value of samples) {
      this.kept[this.at++] = value
      if (this.at === this.kept.length) { this.port.postMessage(this.kept); this.kept = new Float32Array(1024); this.at = 0 }
    }
    return true
  }
}
registerProcessor('otg-capture', Capture)
