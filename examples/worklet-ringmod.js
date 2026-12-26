// A bare AudioWorklet processor. Dhun loads files like this directly and builds knobs from the parameters.
class RingMod extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'frequency', defaultValue: 220, minValue: 1, maxValue: 4000 }, { name: 'mix', defaultValue: 0.5, minValue: 0, maxValue: 1 }];
  }
  constructor() { super(); this.phase = 0; }
  process([input], [output], { frequency, mix }) {
    const n = output[0].length;
    for (let i = 0; i < n; i++) {
      this.phase = (this.phase + frequency[i % frequency.length] / sampleRate) % 1;
      const m = Math.sin(this.phase * 2 * Math.PI), w = mix[i % mix.length];
      for (let c = 0; c < output.length; c++) { const x = (input[c] || input[0])?.[i] || 0; output[c][i] = x * (1 - w) + x * m * w; }
    }
    return true;
  }
}
registerProcessor('Ring Mod', RingMod);
