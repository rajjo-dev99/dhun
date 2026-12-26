// Dhun effect plugin template: a stereo tape-style wobble.
// Upload this file in Dhun (Library > My files > Upload files), or copy it and change it.
export default {
  name: 'Tape Wobble',
  type: 'effect',
  // k: key, name: label, min, max, def: default. Optional: unit, curve: 'log' | 'int', or opts: ['A', 'B'] for a menu.
  params: [
    { k: 'rate', name: 'Speed', min: 0.1, max: 8, def: 0.9, unit: 'Hz', curve: 'log' },
    { k: 'depth', name: 'Wobble', min: 0, max: 100, def: 35, unit: '%' },
    { k: 'tone', name: 'Tone', min: 800, max: 18000, def: 7000, unit: 'Hz', curve: 'log' },
  ],
  // ctx is a normal Web Audio context. In fast export it is an OfflineAudioContext, so do not use timers.
  create(ctx) {
    const input = new GainNode(ctx), delay = new DelayNode(ctx, { delayTime: 0.012 }), output = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0 });
    const lfo = new OscillatorNode(ctx), depth = new GainNode(ctx, { gain: 0 });
    lfo.connect(depth); depth.connect(delay.delayTime); lfo.start();
    input.connect(delay); delay.connect(output);
    return {
      input, output,
      set(p) { // called at start and whenever a knob moves
        const t = ctx.currentTime;
        lfo.frequency.setTargetAtTime(p.rate, t, 0.02);
        depth.gain.setTargetAtTime((p.depth / 100) * 0.006, t, 0.02);
        output.frequency.setTargetAtTime(p.tone, t, 0.02);
      },
      dispose() { lfo.stop(); lfo.disconnect(); depth.disconnect(); },
    };
  },
};
