// Instruments. Every instrument offers: out, start(p,v,t) -> {release(t), kill(t)}, bend(semitones,t), mod(0..1,t), set(params), dispose().
import { MODELS, modelBuffer, KITS, PADS, MADAL_NAMES, drumBuffer } from './dsp.js';
import { SoundFont, readSfz } from './soundfont.js';
import * as A from './assets.js';
import { mtof, db2g } from './util.js';
import { loadPluginInstrument } from './plugins.js';
import { eco } from './perf.js';
import { REAL } from './sounds.js';

const MAXV = () => (eco() ? 28 : 72);
/** Voice bookkeeping plus shared pitch-bend and vibrato, for all native instruments. */
export class Base {
  constructor(ctx, params = {}) {
    this.ctx = ctx; this.p = params; this.out = new GainNode(ctx, { gain: db2g(params.vol ?? 0) }); this.voices = new Set();
    this.bus = new ConstantSourceNode(ctx, { offset: 0 }); this.bus.start(); // cents
    this.lfo = new OscillatorNode(ctx, { frequency: params.lrate ?? 5.4 }); this.lg = new GainNode(ctx, { gain: params.vib ?? 0 }); this.lfo.connect(this.lg); this.lfo.start();
  }
  tune(param) { if (!param) return; this.bus.connect(param); this.lg.connect(param); }
  bend(semi, t) { this.bus.offset.setTargetAtTime(semi * 100, t, 0.004); }
  mod(v, t) { this.lg.gain.setTargetAtTime((this.p.vib ?? 0) + v * 45, t, 0.02); }
  set(p) { this.p = p; const t = this.ctx.currentTime; this.out.gain.setTargetAtTime(db2g(p.vol ?? 0), t, 0.01); this.lfo.frequency.value = p.lrate ?? 5.4; this.lg.gain.setTargetAtTime(p.vib ?? 0, t, 0.02); }
  /** Release is a second gain stage, so a note can end at any point of its envelope without clicks. */
  voice(srcs, rel, nodes, r, t0, excl) {
    const ctx = this.ctx, V = this.voices; let end = Infinity;
    const stop = (t) => { end = t; for (const s of srcs) try { s.stop(t); } catch { /* already ended */ } };
    const v = { t0, excl, release: (t) => { t = Math.max(t, t0 + 0.002, ctx.currentTime); if (t + r * 1.4 >= end) return; rel.gain.setValueAtTime(1, t); rel.gain.setTargetAtTime(0, t, r / 5); stop(t + r * 1.4 + 0.02); },
      kill: (t = ctx.currentTime, f = 0.008) => { t = Math.max(t, ctx.currentTime); try { rel.gain.cancelScheduledValues(t); rel.gain.setTargetAtTime(0, t, f); } catch { /* ignore */ } stop(Math.max(t + f * 6, t0)); } };
    let left = srcs.length; for (const s of srcs) s.onended = () => { if (--left <= 0) { V.delete(v); for (const n of [...nodes, rel, ...srcs]) n.disconnect(); } };
    V.add(v); if (!(ctx instanceof OfflineAudioContext) && V.size > MAXV()) { const old = V.values().next().value; V.delete(old); old.kill(); }
    return v;
  }
  dispose() { for (const v of [...this.voices]) v.kill(); const t = this.ctx.currentTime + 0.1; try { this.bus.stop(t); this.lfo.stop(t); } catch { /* ignore */ } setTimeout(() => this.out.disconnect(), 150); }
}
export const NONE = { release() {}, kill() {} };
function adsr(g, t, e, peak) {
  g.setValueAtTime(0, t); const a = t + (e.dl || 0); if (e.dl) g.setValueAtTime(0, a);
  g.linearRampToValueAtTime(peak, a + Math.max(0.001, e.a)); const h = a + Math.max(0.001, e.a) + (e.h || 0); g.setValueAtTime(peak, h);
  if (e.s < 0.999) g.setTargetAtTime(peak * e.s, h, Math.max(0.005, e.d) / 4);
}

export class Sampler extends Base {
  constructor(ctx, zones, params) { super(ctx, params); this.zones = zones; }
  pick(p, v) { const V = Math.max(1, Math.round(v * 127)); return this.zones.filter((z) => p >= z.lo && p <= z.hi && V >= (z.vlo ?? 0) && V <= (z.vhi ?? 127)); }
  start(p, v, t) {
    const vs = this.pick(p, v).map((z) => this.play(z, p, v, t)).filter(Boolean); if (!vs.length) return NONE;
    return vs.length === 1 ? vs[0] : { release: (x) => vs.forEach((q) => q.release(x)), kill: (x, f) => vs.forEach((q) => q.kill(x, f)) };
  }
  play(z, p, v, t) {
    const ctx = this.ctx, buf = typeof z.buf === 'function' ? z.buf() : z.buf; if (!buf) return null;
    if (z.excl) for (const o of this.voices) if (o.excl === z.excl && o.t0 < t) o.kill(t, 0.01);
    const P = this.p, e = P.env ? { a: P.a, d: P.d, s: P.s / 100, r: P.r } : z.env, rate = 2 ** (((p - z.root) * (z.scale ?? 1) + (z.tune || 0) / 100 + (P.tune || 0)) / 12);
    const s = new AudioBufferSourceNode(ctx, { buffer: buf, playbackRate: rate }); this.tune(s.detune);
    if (z.loop && z.le > z.ls) { s.loop = true; s.loopStart = z.ls; s.loopEnd = Math.min(z.le, buf.duration); }
    const amp = new GainNode(ctx, { gain: 0 }), rel = new GainNode(ctx), nodes = [amp]; let n = s;
    let fc = z.fc ?? 13500; const soft = P.velcut ? (1 - v) * P.velcut : 0; fc -= soft; if (P.cut) fc = Math.min(fc, 6900 + 1200 * Math.log2(P.cut / 440));
    if (fc < 13400 || z.fenv > 0) {
      const hz = Math.min(ctx.sampleRate * 0.45, 440 * 2 ** ((fc - 6900) / 1200)), f = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: hz, Q: Math.min(24, z.q || 0) });
      if (z.fenv) { f.detune.setValueAtTime(0, t); f.detune.linearRampToValueAtTime(z.fenv, t + z.fa); f.detune.setTargetAtTime(z.fenv * z.fs, t + z.fa, z.fd / 4); } n.connect(f); n = f; nodes.push(f);
    }
    adsr(amp.gain, t, e, (z.gain ?? 1) * Math.pow(v, 1.6)); n.connect(amp); amp.connect(rel);
    if (z.pan) { const pn = new StereoPannerNode(ctx, { pan: z.pan }); rel.connect(pn); pn.connect(this.out); nodes.push(pn); } else rel.connect(this.out);
    const len = z.end ? z.end - z.off : 0; if (len > 0 && !s.loop) s.start(t, z.off || 0, len); else s.start(t, z.off || 0);
    const vo = this.voice([s], rel, nodes, e.r, t, z.excl); return z.oneshot || P.oneshot ? { release() {}, kill: vo.kill } : vo;
  }
}

// ---- polyphonic synthesiser ----
const waves = new WeakMap();
function wave(ctx, k) {
  if (!waves.has(ctx)) waves.set(ctx, {}); const c = waves.get(ctx); if (c[k]) return c[k];
  const H = { organ: [1, 0.8, 0.5, 0.55, 0, 0.3, 0, 0.28, 0, 0.1], reed: [0.62, 1, 0.72, 0.6, 0.5, 0.42, 0.3, 0.28, 0.2, 0.18, 0.13, 0.12, 0.08, 0.08, 0.05, 0.05], flute: [1, 0.22, 0.1, 0.03, 0.015], pulse: Array.from({ length: 48 }, (_, i) => (2 / ((i + 1) * Math.PI)) * Math.sin((i + 1) * Math.PI * 0.22)) }[k];
  return (c[k] = ctx.createPeriodicWave(new Float32Array(H.length + 1), new Float32Array([0, ...H])));
}
export const WAVES = ['sine', 'triangle', 'sawtooth', 'square', 'pulse', 'organ', 'reed', 'flute'];
export const SYNTH_DEF = { w1: 'sawtooth', o1: 0, l1: 80, uni: 0, w2: 'sawtooth', o2: 0, t2: 6, l2: 60, fm: 0, noise: 0, cut: 4000, res: 1, fenv: 20, fa: 0.005, fd: 0.4, fs: 30, a: 0.005, d: 0.3, s: 70, r: 0.25, lrate: 5.4, vib: 0, vol: -6, mono: 0, glide: 0.06 };
export const SYNTH_UI = [
  ['Osc 1', [['w1', 'Wave', WAVES], ['o1', 'Octave', -2, 2, '', 'int'], ['l1', 'Level', 0, 100, '%'], ['uni', 'Unison', 0, 40, 'ct']]],
  ['Osc 2', [['w2', 'Wave', WAVES], ['o2', 'Semis', -24, 36, '', 'int'], ['t2', 'Fine', -50, 50, 'ct'], ['l2', 'Level', 0, 100, '%'], ['fm', 'FM', 0, 100, '%'], ['noise', 'Noise', 0, 100, '%']]],
  ['Filter', [['cut', 'Cutoff', 40, 18000, 'Hz', 'log'], ['res', 'Reso', 0, 20, 'dB'], ['fenv', 'Env', -100, 100, '%'], ['fa', 'Attack', 0.001, 4, 's', 'log'], ['fd', 'Decay', 0.01, 6, 's', 'log'], ['fs', 'Sustain', 0, 100, '%']]],
  ['Amp', [['a', 'Attack', 0.001, 4, 's', 'log'], ['d', 'Decay', 0.01, 6, 's', 'log'], ['s', 'Sustain', 0, 100, '%'], ['r', 'Release', 0.01, 6, 's', 'log'], ['vib', 'Vibrato', 0, 60, 'ct'], ['lrate', 'Rate', 0.1, 12, 'Hz', 'log'], ['mono', 'Mono', 0, 1, '', 'int'], ['glide', 'Glide', 0.001, 1, 's', 'log'], ['vol', 'Volume', -36, 12, 'dB']]],
];
export const SAMPLER_UI = [['Envelope', [['a', 'Attack', 0.001, 4, 's', 'log'], ['d', 'Decay', 0.01, 6, 's', 'log'], ['s', 'Sustain', 0, 100, '%'], ['r', 'Release', 0.01, 6, 's', 'log']]], ['Tone', [['cut', 'Cutoff', 100, 20000, 'Hz', 'log'], ['tune', 'Tune', -24, 24, 'st', 'int'], ['vib', 'Vibrato', 0, 60, 'ct'], ['vol', 'Volume', -36, 12, 'dB']]]];
const sy = (cat, o) => ({ cat, p: { ...SYNTH_DEF, ...o } });
export const SYNTH = {
  'Tine Piano': sy('Keys', { w1: 'sine', l1: 85, w2: 'sine', o2: 24, t2: 2, l2: 4, fm: 26, cut: 9000, fenv: 0, a: 0.002, d: 2.4, s: 0, r: 0.3, vol: -3 }),
  'Drawbar Organ': sy('Keys', { w1: 'organ', w2: 'sine', o2: 19, l2: 18, cut: 9000, fenv: 0, d: 0.1, s: 100, r: 0.06, vib: 5, lrate: 6.4, vol: -9 }),
  Harmonium: sy('Nepal', { w1: 'reed', l1: 70, w2: 'reed', o2: 12, t2: 5, l2: 26, cut: 3400, res: 1, fenv: 6, a: 0.05, d: 0.2, s: 92, r: 0.12, noise: 1, vol: -9 }),
  Bansuri: sy('Nepal', { w1: 'flute', l1: 90, w2: 'sine', o2: 12, t2: 0, l2: 6, noise: 7, cut: 2600, res: 1, fenv: 14, fa: 0.06, fd: 0.3, a: 0.07, d: 0.3, s: 85, r: 0.16, vib: 11, lrate: 5.1, vol: -5 }),
  'Warm Pad': sy('Pads & strings', { uni: 14, w2: 'sawtooth', o2: -12, t2: -7, l2: 45, cut: 1100, res: 2, fenv: 18, fa: 1.2, fd: 2, fs: 70, a: 0.7, d: 1, s: 85, r: 1.6, vol: -12 }),
  'String Section': sy('Pads & strings', { uni: 18, o2: 12, t2: 9, l2: 30, cut: 3200, res: 0, fenv: 8, a: 0.22, d: 0.5, s: 90, r: 0.45, vib: 7, vol: -12 }),
  'Glass Pad': sy('Pads & strings', { w1: 'triangle', uni: 9, w2: 'sine', o2: 24, t2: 4, l2: 18, fm: 5, cut: 6000, fenv: 0, a: 0.5, d: 1.5, s: 70, r: 2, vol: -9 }),
  'Brass Stab': sy('Leads', { uni: 7, o2: 0, t2: -8, l2: 70, cut: 900, res: 2, fenv: 48, fa: 0.045, fd: 0.35, fs: 45, a: 0.02, d: 0.3, s: 78, r: 0.14, vol: -10 }),
  'Solo Lead': sy('Leads', { w1: 'sawtooth', w2: 'square', o2: 0, t2: 8, l2: 50, cut: 2600, res: 5, fenv: 24, s: 85, r: 0.12, vib: 9, vol: -10 }),
  'Pulse Lead': sy('Leads', { w1: 'pulse', uni: 6, l2: 0, cut: 6500, res: 1, fenv: 0, s: 80, r: 0.08, vib: 6, vol: -9 }),
  'Super Saw': sy('Leads', { uni: 22, w2: 'sawtooth', o2: 12, t2: 11, l2: 45, cut: 7500, res: 1, fenv: 10, fd: 0.5, a: 0.01, d: 0.6, s: 80, r: 0.35, vol: -10 }),
  'Glide Lead': sy('Leads', { w1: 'square', w2: 'sawtooth', o2: 0, t2: 7, l2: 55, cut: 3000, res: 4, fenv: 20, s: 90, r: 0.1, vib: 8, mono: 1, glide: 0.09, vol: -10 }),
  'Deep 808': sy('Bass', { w1: 'sine', o1: -1, l1: 100, w2: 'sine', l2: 0, noise: 0, cut: 5000, fenv: 0, a: 0.002, d: 1.8, s: 35, r: 0.35, mono: 1, glide: 0.08, vol: 0 }),
  'Acid Bass': sy('Bass', { w1: 'sawtooth', o1: -1, l2: 0, cut: 320, res: 15, fenv: 58, fa: 0.002, fd: 0.19, fs: 0, d: 0.3, s: 70, r: 0.05, mono: 1, glide: 0.05, vol: -7 }),
  'Reese Bass': sy('Bass', { o1: -1, uni: 16, w2: 'sawtooth', o2: -12, t2: -13, l2: 80, cut: 700, res: 2, fenv: 8, s: 95, r: 0.12, mono: 1, vol: -6 }),
  'Round Bass': sy('Bass', { w1: 'triangle', o1: -1, w2: 'sine', o2: -12, t2: 0, l2: 70, cut: 900, fenv: 24, fd: 0.2, fs: 10, d: 0.7, s: 60, r: 0.1, vol: -2 }),
  'Growl Bass': sy('Bass', { o1: -1, uni: 5, w2: 'square', o2: -12, t2: 4, l2: 60, cut: 380, res: 9, fenv: 46, fd: 0.24, fs: 12, d: 0.4, s: 65, r: 0.08, vol: -6 }),
  'Soft Pluck': sy('Plucks & bells', { w1: 'triangle', uni: 5, w2: 'sawtooth', o2: 12, l2: 24, cut: 1200, res: 3, fenv: 44, fd: 0.18, fs: 0, d: 0.55, s: 0, r: 0.4, vol: -4 }),
  'Temple Bell': sy('Plucks & bells', { w1: 'sine', w2: 'sine', o2: 17, t2: -14, l2: 5, fm: 44, cut: 12000, fenv: 0, a: 0.001, d: 3.6, s: 0, r: 2.6, vol: -6 }),
};
class Synth extends Base {
  constructor(ctx, params) { super(ctx, { ...SYNTH_DEF, ...params }); }
  set(p) { super.set({ ...SYNTH_DEF, ...p }); }
  start(p, v, t) {
    const ctx = this.ctx, q = this.p, f = mtof(p), srcs = [], nodes = [], mixg = new GainNode(ctx); nodes.push(mixg);
    let ratio = 1; if (q.mono) { if (this.lastV && this.lastV.t0 < t) { if (t - this.lastV.t0 < 4) ratio = this.lastF / f; this.lastV.kill(t, 0.006); } this.lastF = f; }
    const osc = (w, fr, det, lvl, to = mixg) => { const o = new OscillatorNode(ctx, { frequency: Math.min(fr, ctx.sampleRate * 0.45), detune: det }); if (ratio !== 1) { o.frequency.setValueAtTime(Math.min(fr * ratio, ctx.sampleRate * 0.45), t); o.frequency.exponentialRampToValueAtTime(Math.min(fr, ctx.sampleRate * 0.45), t + q.glide); } if (['sine', 'triangle', 'sawtooth', 'square'].includes(w)) o.type = w; else o.setPeriodicWave(wave(ctx, w)); this.tune(o.detune); if (lvl > 0) { const g = new GainNode(ctx, { gain: lvl }); o.connect(g); g.connect(to); nodes.push(g); } o.start(t); srcs.push(o); return o; };
    const f1 = f * 2 ** q.o1, l1 = q.l1 / 100, car = [];
    if (q.uni > 0) { if (eco()) car.push(osc(q.w1, f1, -q.uni * 0.7, l1 * 0.6), osc(q.w1, f1, q.uni * 0.7, l1 * 0.6)); else car.push(osc(q.w1, f1, -q.uni, l1 * 0.45), osc(q.w1, f1, 0, l1 * 0.45), osc(q.w1, f1, q.uni, l1 * 0.45)); } else if (l1 > 0) car.push(osc(q.w1, f1, 0, l1));
    if (q.l2 > 0 || q.fm > 0) { const f2 = f * 2 ** (q.o2 / 12), o2 = osc(q.w2, f2, q.t2, q.l2 / 100); if (q.fm > 0) { const g = new GainNode(ctx); g.gain.setValueAtTime(f2 * (q.fm / 100) * 6 * (0.35 + 0.65 * v), t); g.gain.setTargetAtTime(f2 * (q.fm / 100) * 1.2, t, Math.max(0.08, q.d * 0.3)); o2.connect(g); nodes.push(g); for (const c of car) g.connect(c.frequency); } }
    if (q.noise > 0) { const s = new AudioBufferSourceNode(ctx, { buffer: noiseBuf(), loop: true }), g = new GainNode(ctx, { gain: (q.noise / 100) * 0.5 }); s.connect(g); g.connect(mixg); s.start(t, (p * 0.137) % 1); srcs.push(s); nodes.push(g); }
    if (!srcs.length) { nodes.forEach((n) => n.disconnect()); return NONE; }
    const nyq = ctx.sampleRate * 0.45, flt = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: Math.min(nyq, q.cut * 2 ** ((p - 60) / 36)), Q: q.res }); nodes.push(flt);
    if (q.fenv) { const D = q.fenv * 60 * (0.5 + 0.5 * v); flt.detune.setValueAtTime(0, t); flt.detune.linearRampToValueAtTime(D, t + q.fa); flt.detune.setTargetAtTime((D * q.fs) / 100, t + q.fa, q.fd / 4); }
    const amp = new GainNode(ctx, { gain: 0 }), rel = new GainNode(ctx); nodes.push(amp);
    adsr(amp.gain, t, { a: q.a, d: q.d, s: q.s / 100 }, 0.8 * Math.pow(v, 1.4)); mixg.connect(flt); flt.connect(amp); amp.connect(rel); rel.connect(this.out);
    const vo = this.voice(srcs, rel, nodes, q.r, t); if (q.mono) this.lastV = vo; return vo;
  }
}
let nb = null; function noiseBuf() { if (!nb) { nb = new AudioBuffer({ length: 88200, sampleRate: 44100 }); const d = nb.getChannelData(0); let s = 7; for (let i = 0; i < d.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = s / 2147483648 - 1; } } return nb; }

// ---- factory ----
const fonts = new Map();
export async function font(id) { if (!fonts.has(id)) { const p = A.raw(id).then((d) => new SoundFont(d)); fonts.set(id, p); p.catch(() => fonts.delete(id)); } return fonts.get(id); }
const sfzCache = new Map();
export function instKey(i) { const { params, ...r } = i || {}; return JSON.stringify(r, (k, v) => (k === 'state' ? undefined : v)); }
/** Pad names of any drum instrument. */
export const padNames = (i) => REAL[i?.type === 'real' && i.preset]?.names || (i?.preset === 'Madal & Taal' ? MADAL_NAMES : Object.fromEntries(PADS));
export const drumNotes = (i) => i && (i.type === 'drum' || (i.type === 'real' && !!REAL[i.preset]?.names) || (i.type === 'sf2' && i.bank === 128));

export async function createInstrument(ctx, inst, env) {
  const P = inst.params || {};
  switch (inst.type) {
    case 'synth': return new Synth(ctx, P);
    case 'modelled': {
      const name = MODELS[inst.preset] ? inst.preset : 'Grand Piano', M = MODELS[name], z = [];
      for (let r = 21; r < 109; r += M.step) z.push({ lo: r === 21 ? 0 : r - 1, hi: r + M.step - 2 >= 107 ? 127 : r + M.step - 2, root: r, buf: () => modelBuffer(name, r), env: { a: 0.001, d: 1, s: 1, r: M.r }, off: 0 });
      const s = new Sampler(ctx, z, { velcut: name === 'Grand Piano' ? 3600 : 1800, ...P }); s.midiBase = 21;
      for (const x of z.filter((q) => q.root >= 40 && q.root <= 84)) { x.buf(); await new Promise((r) => setTimeout(r, 0)); } // warm up the middle octaves
      return s;
    }
    case 'drum': {
      const z = []; for (const [n] of PADS) { const pad = inst.pads?.[n] || {}; const buf = pad.asset ? await A.buffer(pad.asset).catch(() => null) : drumBuffer(inst.preset, n); if (buf) z.push({ lo: n, hi: n, root: n - (pad.tune || 0), buf, gain: db2g(pad.vol || 0), pan: pad.pan || 0, oneshot: true, excl: [42, 44, 46].includes(n) && !pad.asset ? 1 : 0, env: { a: 0.0005, d: 1, s: 1, r: 0.05 }, off: 0 }); }
      return new Sampler(ctx, z, P);
    }
    case 'sampler': {
      const z = []; for (const q of inst.zones || []) { const buf = await A.buffer(q.asset); z.push({ ...q, buf, off: q.off || 0, env: { a: 0.002, d: 0.3, s: 1, r: 0.25 } }); }
      return new Sampler(ctx, z, P);
    }
    case 'sf2': { const f = await font(inst.asset); return new Sampler(ctx, await f.zones(inst.bank || 0, inst.program || 0, A.decode), P); }
    case 'sfz': {
      if (!sfzCache.has(inst.asset)) { const p = (async () => { const { unzip } = await import('./zip.js'); return readSfz(lower(await unzip(await A.raw(inst.asset))), A.decode); })(); sfzCache.set(inst.asset, p); p.catch(() => sfzCache.delete(inst.asset)); }
      return new Sampler(ctx, await sfzCache.get(inst.asset), P);
    }
    case 'real': { const { Real } = await import('./real.js'); const r = new Real(ctx, inst, P, env); if (env.offline) await r.ready; return r; }
    case 'plugin': return loadPluginInstrument(ctx, inst, env);
    default: throw new Error('Unknown instrument type ' + inst.type);
  }
}
const lower = (m) => new Map([...m].map(([k, v]) => [k.toLowerCase(), v]));
/** Library sections: recorded instruments first, then the ones Dhun generates. */
export const INSTRUMENTS = () => {
  const o = {}; const add = (c, n, i) => (o[c] ||= []).push({ name: n, inst: i });
  for (const [n, r] of Object.entries(REAL)) add(r.cat, n, { type: 'real', preset: n, art: Object.keys(r.arts)[0], params: {} });
  const mc = { 'Grand Piano': 'Synth keys', 'Nylon Guitar': 'Plucks & bells', 'Steel Guitar': 'Plucks & bells', Tungna: 'Nepal', 'Drone Lute': 'Plucks & bells', Marimba: 'Plucks & bells', 'Music Box': 'Plucks & bells', 'Singing Bowl': 'Nepal' }, sc = { Keys: 'Synth keys', Bass: 'Synth bass' };
  for (const c of SYNTHS) o[c] = [];
  for (const n of Object.keys(MODELS)) add(mc[n], n, { type: 'modelled', preset: n, params: {} });
  for (const n of Object.keys(SYNTH)) add(sc[SYNTH[n].cat] || SYNTH[n].cat, n, { type: 'synth', preset: n, params: { ...SYNTH[n].p } });
  for (const n of Object.keys(KITS)) add('Drum machines', n, { type: 'drum', preset: n, params: {}, pads: {} });
  return o;
};
export const SYNTHS = ['Nepal', 'Synth keys', 'Synth bass', 'Drum machines', 'Pads & strings', 'Leads', 'Plucks & bells'];
