// Dhun instrument plugin template: a simple two-oscillator string drone.
export default {
  name: 'Himal Drone',
  type: 'instrument',
  params: [
    { k: 'spread', name: 'Spread', min: 0, max: 30, def: 9, unit: 'ct' },
    { k: 'bright', name: 'Brightness', min: 200, max: 9000, def: 1800, unit: 'Hz', curve: 'log' },
    { k: 'attack', name: 'Attack', min: 0.005, max: 3, def: 0.25, unit: 's', curve: 'log' },
  ],
  create(ctx, params) {
    let p = params;
    const output = new GainNode(ctx, { gain: 0.35 });
    return {
      output,
      set(q) { p = q; },
      // pitch: MIDI note, velocity: 0..1, time: when to start (audio clock, seconds)
      start(pitch, velocity, time) {
        const f = 440 * 2 ** ((pitch - 69) / 12), filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: p.bright, Q: 2 }), amp = new GainNode(ctx, { gain: 0 }), end = new GainNode(ctx);
        const osc = [-p.spread, p.spread].map((detune) => { const o = new OscillatorNode(ctx, { type: 'sawtooth', frequency: f, detune }); o.connect(filter); o.start(time); return o; });
        filter.connect(amp); amp.connect(end); end.connect(output);
        amp.gain.setValueAtTime(0, time); amp.gain.linearRampToValueAtTime(velocity, time + p.attack);
        osc[0].onended = () => end.disconnect();
        const finish = (t, k) => { end.gain.cancelScheduledValues(t); end.gain.setTargetAtTime(0, t, k); osc.forEach((o) => o.stop(t + k * 7)); };
        return { release: (t) => finish(t, 0.12), kill: (t) => finish(t, 0.005) };
      },
    };
  },
};
