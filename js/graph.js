// Builds the audio graph from the project. The same class drives live playback and offline export,
// so an exported song goes through exactly the signal path you heard.
import { db2g, emit, clamp } from './util.js';
import { createInstrument, instKey } from './instruments.js';
import { createEffect } from './effects.js';
import * as A from './assets.js';
import { process, active, rand } from './midifx.js';
import { clipLen } from './model.js';
import { resolve } from './params.js';
import { prefetch } from './real.js';

const WORKLET = new URL('./worklets/processors.js', import.meta.url).href;
const sm = (param, v, t) => param.setTargetAtTime(v, t, 0.012);
export const autoAt = (pts, b, log) => { if (b <= pts[0].t) return pts[0].v; for (let i = 1; i < pts.length; i++) if (b < pts[i].t) { const a = pts[i - 1], c = pts[i]; const f = (b - a.t) / Math.max(1e-9, c.t - a.t); return log && a.v > 0 && c.v > 0 ? a.v * (c.v / a.v) ** f : a.v + (c.v - a.v) * f; } return pts[pts.length - 1].v; };
const autoVal = { vol: db2g, pan: (v) => v / 100 };

class Strip {
  constructor(g, id) {
    const c = (this.ctx = g.ctx); this.g = g; this.id = id; this.fx = new Map(); this.sends = new Map(); this.errors = new Map(); this.sched = new Set(); this.clips = new Set(); this.inst = null; this.key = ''; this.wired = '';
    this.in = new GainNode(c, { channelCount: 2, channelCountMode: 'explicit' }); this.pdc = new DelayNode(c, { maxDelayTime: 1 }); this.fader = new GainNode(c); this.pan = new StereoPannerNode(c); this.out = new GainNode(c);
    this.in.connect(this.pdc); this.pdc.connect(this.fader); this.fader.connect(this.pan); this.pan.connect(this.out);
    if (!g.offline) { const sp = new ChannelSplitterNode(c, { numberOfOutputs: 2 }); this.out.connect(sp); this.an = [0, 1].map((i) => { const a = new AnalyserNode(c, { fftSize: 1024 }); sp.connect(a, i); return a; }); this.mb = new Float32Array(1024); } this.ov = {}; this.keyed = new Map();
  }
  level(i) { const a = this.an[i], b = this.mb; a.getFloatTimeDomainData(b); let m = 0; for (let k = 0; k < 1024; k++) { const v = b[k] < 0 ? -b[k] : b[k]; if (v > m) m = v; } return m; }
  async sync(spec, tempo) {
    if (spec.frozen) spec = { ...spec, inserts: [], inst: null }; // a frozen track plays its rendered audio and uses no instrument or effects
    if (spec.type === 'inst' && !spec.inst) { if (this.inst) { this.stopSched(); this.inst.dispose(); this.inst = null; this.key = ''; } }
    else if (spec.type === 'inst') {
      const k = instKey(spec.inst); if (k !== this.key) {
        this.key = k; let n = null; this.errors.delete('inst'); this.loading = true; emit('strip', this.id);
        const real = spec.inst.type === 'real', notes = real ? this.g.noteSet(spec) : null, changed = () => { const r = this.inst; if (!real || !r || r !== n) return; if (r.state === 'error') this.errors.set('inst', r.error); else this.errors.delete('inst'); emit('strip', this.id); };
        try { n = await createInstrument(this.ctx, spec.inst, { tempo, notes, changed, offline: this.g.offline }); } catch (e) { console.error(e); this.errors.set('inst', e.message || String(e)); }
        this.loading = false; this.stopSched(); this.inst?.dispose(); this.inst = n; if (n) n.out.connect(this.in); if (n?.state) changed(); emit('strip', this.id);
      } else { this.inst?.set?.(spec.inst.params || {}); if (this.inst?.prepare && this.inst.state) this.inst.prepare(this.g.noteSet(spec)); }
    }
    const ids = new Set(spec.inserts.map((i) => i.id)); let dead = [];
    for (const [id, f] of this.fx) if (!ids.has(id)) { this.fx.delete(id); this.errors.delete(id); dead.push(f); }
    for (const s of spec.inserts) if (!this.fx.has(s.id) && !this.errors.has(s.id)) {
      try { const f = await createEffect(this.ctx, s, { tempo }); f.tap = new GainNode(this.ctx); f.out.connect(f.tap); this.fx.set(s.id, f); } catch (e) { console.error(e); this.errors.set(s.id, e.message || String(e)); emit('strip', this.id); }
    }
    for (const s of spec.inserts) this.fx.get(s.id)?.set({ ...s.params, ...this.ov[s.id] }, tempo);
    const act = spec.inserts.filter((s) => s.on && this.fx.has(s.id)), w = act.map((s) => s.id).join();
    if (w !== this.wired || dead.length) {
      this.in.disconnect(); for (const f of [...this.fx.values(), ...dead]) f.tap.disconnect();
      let n = this.in; for (const s of act) { const f = this.fx.get(s.id); n.connect(f.in); n = f.tap; } n.connect(this.pdc); this.wired = w;
      if (this.monitor) this.monitor();
    }
    dead.forEach((f) => f.dispose?.()); this.latency = act.reduce((a, s) => a + (this.fx.get(s.id).latency || 0), 0);
  }
  stopSched(t) { for (const s of this.sched) s.v.kill(t); this.sched.clear(); for (const c of this.clips) c.stop(t); this.clips.clear(); }
  dispose() { this.stopSched(); this.inst?.dispose(); for (const f of this.fx.values()) f.dispose?.(); for (const n of [this.in, this.pdc, this.fader, this.pan, this.out]) n.disconnect(); }
}

export class Graph {
  constructor(ctx, { offline = false } = {}) { this.ctx = ctx; this.offline = offline; this.strips = new Map(); this.chain = Promise.resolve(); this.latency = 0; this.pq = []; this.rev = 0; this.cache = new WeakMap(); this.skip = new Set(); this.extra = new Map(); this.sess = null; }
  async init() {
    await this.ctx.audioWorklet.addModule(WORKLET);
    this.master = new Strip(this, 'master'); this.master.out.connect(this.ctx.destination); return this;
  }
  strip(id) { return id === 'master' ? this.master : this.strips.get(id); }
  /** Reconcile with the project. Calls are queued; rapid calls collapse into one. */
  sync(P) { this.want = P; if (this.queued) return this.chain; this.queued = true; return (this.chain = this.chain.then(async () => { this.queued = false; try { await this.doSync(this.want); } catch (e) { console.error('sync', e); if (this.offline) throw e; } })); }
  async doSync(P) {
    this.rev++;
    const ids = new Set(P.tracks.map((t) => t.id)); for (const [id, s] of this.strips) if (!ids.has(id)) { s.dispose(); this.strips.delete(id); }
    for (const t of P.tracks) if (!this.strips.has(t.id)) { const s = new Strip(this, t.id); s.out.connect(this.master.in); this.strips.set(t.id, s); }
    this.mix(P); if (!this.offline) for (const t of P.tracks) if (!t.frozen) prefetch(t.inst);
    await this.master.sync({ inserts: P.master.inserts }, P.tempo);
    for (const t of P.tracks) { const s = this.strips.get(t.id); if (!s) continue; await s.sync(t, P.tempo); const need = t.frozen ? [t.frozen] : this.offline ? t.regions : [...t.regions, ...Object.values(t.clips || {})];
      for (const r of need) if (r.asset && (t.frozen || r.kind === 'audio') && !A.bufferNow(r.asset)) { const p = A.buffer(r.asset).catch((e) => { s.errors.set('r' + r.id, e.message); }); if (this.offline || t.frozen) await p; } }
    // side-chain inputs: an effect can listen to another track
    for (const t of [...P.tracks, { id: 'master', inserts: P.master.inserts }]) { const s = this.strip(t.id); if (!s) continue; for (const [id, k] of s.keyed) { const i = t.inserts.find((x) => x.id === id); if (!i || i.params?.key !== k.from || s.fx.get(id) !== k.fx || !this.strips.has(k.from)) { try { k.node.disconnect(k.fx.side, 0, 1); } catch { /* gone */ } s.keyed.delete(id); } } for (const i of t.inserts) { const f = s.fx.get(i.id), src = i.params?.key && this.strips.get(i.params.key); if (f?.side && src && src !== s && !s.keyed.has(i.id)) { src.out.connect(f.side, 0, 1); s.keyed.set(i.id, { from: i.params.key, node: src.out, fx: f }); } } }
    // delay compensation: line every track up with the one that has the most plugin latency
    let mx = 0; for (const t of P.tracks) if (t.type !== 'bus') mx = Math.max(mx, this.strips.get(t.id)?.latency || 0);
    for (const t of P.tracks) { const s = this.strips.get(t.id); if (s) s.pdc.delayTime.value = t.type === 'bus' ? 0 : clamp(mx - s.latency, 0, 1); }
    this.latency = mx + (this.master.latency || 0); this.mix(P);
    if (!this.offline) emit('synced');
  }
  /** Every pitch and touch this track plays, so the right recordings are ready before they are needed. */
  noteSet(t) { const P = this.want, M = new Map(); if (!P || (this.offline && (t.mute || (P.tracks.some((x) => x.solo && x.type !== 'bus') && !t.solo)))) return []; for (const r of this.offline ? t.regions : [...t.regions, ...Object.values(t.clips || {})]) if (r.kind === 'midi' && !r.mute) for (const n of this.notes(t, r, P)) if (!n.m) { const v = Math.max(0.03, Math.round(n.v * 16) / 16), k = n.p * 32 + v * 16; if (!M.has(k)) M.set(k, { p: n.p, v }); } return [...M.values()]; }
  /** Wait for recorded instruments that are still loading. */
  async ready(ms = 1e9) { const W = [...this.strips.values()].filter((s) => s.inst?.state === 'loading').map((s) => s.inst.ready.catch(() => {})); if (W.length) await Promise.race([Promise.all(W), new Promise((r) => setTimeout(r, ms))]); }
  mix(P) {
    const T = this.ctx.currentTime, solo = P.tracks.some((t) => t.solo && t.type !== 'bus'), set = (param, v) => (this.offline ? (param.value = v) : sm(param, v, T));
    for (const t of P.tracks) {
      const s = this.strips.get(t.id); if (!s) continue; const aud = !t.mute && (!solo || t.solo || t.type === 'bus');
      set(s.out.gain, aud ? 1 : 0); if (!t.auto.vol?.length || this.sess?.has(t.id)) set(s.fader.gain, db2g(t.vol)); if (!t.auto.pan?.length || this.sess?.has(t.id)) set(s.pan.pan, t.pan / 100);
      for (const [b, db] of Object.entries(t.sends || {})) { const bus = this.strips.get(b); if (!bus || bus === s || t.type === 'bus') continue; if (!s.sends.has(b)) { const n = new GainNode(this.ctx, { gain: 0 }); s.out.connect(n); n.connect(bus.in); s.sends.set(b, n); } set(s.sends.get(b).gain, db2g(db)); }
      for (const [b, n] of s.sends) if (!this.strips.has(b) || t.sends[b] == null) { n.disconnect(); s.sends.delete(b); }
    }
    if (!P.master.auto?.vol?.length) set(this.master.fader.gain, db2g(P.master.vol));
  }
  fxParam(owner, id, params, tempo) { const s = this.strip(owner); s?.fx.get(id)?.set({ ...params, ...s.ov[id] }, tempo); }
  /** Automated value for any knob that is not volume or pan. */
  setAuto(owner, key, v) {
    const s = this.strip(owner), t = this.want && (owner === 'master' ? this.want.master : this.want.tracks.find((x) => x.id === owner)); if (!s || !t) return; const [a, id, k] = key.split(':');
    if (a === 'inst') { (s.ov.inst ||= {})[id] = v; s.inst?.set?.({ ...t.inst?.params, ...s.ov.inst }); } else if (a === 'fx') { (s.ov[id] ||= {})[k] = v; const i = t.inserts.find((x) => x.id === id); if (i) s.fx.get(id)?.set({ ...i.params, ...s.ov[id] }, this.want.tempo); }
  }
  /** Run queued automation that is due. */
  flush(now) { while (this.pq.length && this.pq[0].t <= now) this.pq.shift().f(); }
  /** Notes after MIDI effects. Cached until the project changes. */
  notes(t, r, P) { if (!active(t).length) return r.notes; const c = this.cache.get(r); if (c && c.rev === this.rev && c.n === r.notes.length) return c.out; const out = process(t, r.notes.filter((n) => n.t < r.len).map((n) => ({ ...n, d: Math.min(n.d, r.len - n.t) })), P, r.len); this.cache.set(r, { rev: this.rev, n: r.notes.length, out }); return out; }
  /**
   * Schedule beats [b0,b1) with beat b0 at time t0. chase: also start things already sounding at b0.
   * cap: hard end (loop end) in beats.
   */
  schedule(P, b0, b1, t0, { chase = false, cap = Infinity } = {}) {
    const sp = 60 / P.tempo, now = this.ctx.currentTime, w = { P, b0, b1, t0, chase, cap, sp, now, at: (b) => t0 + (b - b0) * sp };
    for (const t of P.tracks) {
      const s = this.strips.get(t.id); if (!s) continue; const ses = this.sess?.get(t.id);
      if (!ses) this.automate(t, s, w);
      if (s.sched.size > 160) for (const x of s.sched) if (x.end < now) s.sched.delete(x);
      if (ses) { // session clips repeat from the beat they were launched on; until the first launch the arrangement keeps playing
        const ar = ses.find((q) => q.arr); if (ar && ar.e > b0) for (const r of t.regions) if (!r.mute) this.region(t, s, r, r.start, { ...w, b1: Math.min(b1, ar.e), cap: Math.min(cap, ar.e) });
        for (const q of ses) { const c = q.scene != null && t.clips[q.scene]; if (!c || q.e <= b0 || q.s >= b1) continue; const L = clipLen(c, P); for (let k = Math.max(0, Math.floor((b0 - q.s) / L + 1e-6)); q.s + k * L < Math.min(b1, q.e) - 1e-6; k++) { const rs = q.s + k * L; this.region(t, s, c, rs, { ...w, chase: chase || q.chase, cap: Math.min(cap, q.e, rs + L) }, k); } q.chase = false; } continue;
      }
      if (t.frozen) { this.clip(s, { asset: t.frozen.asset, off: t.frozen.off || 0, dur: t.frozen.dur, start: 0 }, 0, w); continue; }
      for (const r of t.regions) if (!r.mute && !(r.kind === 'audio' && this.skip.has(t.id))) this.region(t, s, r, r.start, w);
      const x = this.extra.get(t.id); if (x) this.region(t, s, x, x.start, w);
    }
    const m = this.master; if (P.master.auto) this.automate({ id: 'master', auto: P.master.auto }, m, w);
  }
  automate(t, s, { P, b0, b1, t0, sp, now, at }) {
    for (const [k, pts] of Object.entries(t.auto)) {
      if (!pts.length) continue;
      if (k === 'vol' || k === 'pan') { if (t.id === 'master' && k === 'pan') continue; const pr = k === 'vol' ? s.fader.gain : s.pan.pan, f = autoVal[k]; pr.setValueAtTime(f(autoAt(pts, b0)), Math.max(now, t0)); for (const q of pts) if (q.t > b0 && q.t < b1) pr.linearRampToValueAtTime(f(q.v), at(q.t)); pr.linearRampToValueAtTime(f(autoAt(pts, b1)), at(b1)); continue; }
      const st = this.offline ? 0.06 : 0.03; const lg = resolve(t.id, k)?.curve === 'log'; let last = null; for (let x = t0; x < at(b1) - 1e-6; x += st) { const v = autoAt(pts, b0 + (x - t0) / sp, lg); if (v === last) continue; last = v; this.pq.push({ t: x, f: () => this.setAuto(t.id, k, v) }); }
    }
    if (this.pq.length > 1) this.pq.sort((a, b) => a.t - b.t);
  }
  region(t, s, r, rs, w, pass = 0) {
    if (r.kind !== 'midi') return this.clip(s, r, rs, w);
    const { P, b0, b1, t0, chase, cap, at } = w, re = Math.min(cap, rs + r.len); if (rs >= b1 || re <= b0 || !s.inst) return;
    for (const c of r.ctl || []) { const b = rs + c.t; if (b >= b0 && b < b1 && b < re) c.k === 'pb' ? s.inst.bend?.(c.v * 2, at(b)) : s.inst.mod?.(c.v, at(b)); }
    if (chase && s.inst.bend) { let pb = 0, md = 0; for (const c of r.ctl || []) if (rs + c.t <= b0) c.k === 'pb' ? (pb = c.v) : (md = c.v); s.inst.bend(pb * 2, t0); s.inst.mod?.(md, t0); }
    const sw = (r.swing || 0) / 100;
    for (const n of this.notes(t, r, P)) {
      if (n.m) continue; let nt = n.t; if (sw) { const g = Math.round(nt * 4); if (g % 2 && Math.abs(nt - g / 4) < 0.06) nt += sw * 0.125; }
      const a = rs + nt, e = Math.min(re, a + n.d); if (a >= re || nt < -1e-6) continue; const inW = a >= b0 - 1e-9 && a < b1 - 1e-9; if (!inW && !(chase && a < b0 && e > b0 + 0.05 && n.d > 0.5)) continue;
      if (n.c != null && n.c < 100 && rand(n.i, a + pass * 7.3) * 100 >= n.c) continue; // chance
      const T = Math.max(at(Math.max(a, b0)), 0), v = s.inst.start(n.p, clamp(n.v, 0.01, 1), T); v.release(at(e)); s.sched.add({ v, end: at(e) + 8 });
    }
  }
  clip(s, r, a, { b0, b1, chase, cap, sp, at }) {
    const len = r.dur / sp, e = Math.min(cap, a + len); if (!((a >= b0 - 1e-9 && a < b1 - 1e-9) || (chase && a < b0 && e > b0))) return;
    const buf = A.bufferNow(r.asset); if (!buf) return; const from = Math.max(a, b0), skip = (from - a) * sp, T = at(from), dur = Math.min((e - from) * sp, buf.duration - r.off - skip); if (dur <= 0.001) return;
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf }), g = new GainNode(this.ctx, { gain: 0 }), G = db2g(r.gain || 0), fi = r.fi || 0, fo = r.fo || 0, gp = g.gain;
    if (fi > skip) { gp.setValueAtTime((G * skip) / fi, T); gp.linearRampToValueAtTime(G, T + fi - skip); } else if (skip > 0) { gp.setValueAtTime(0, T); gp.linearRampToValueAtTime(G, T + 0.003); } else gp.setValueAtTime(G, T);
    if (fo > 0) { const fs = r.dur - fo - skip; if (fs > 0) { gp.setValueAtTime(G, T + Math.max(fs, fi - skip)); gp.linearRampToValueAtTime(0, T + r.dur - skip); } else { gp.cancelScheduledValues(T); gp.setValueAtTime((G * (r.dur - skip)) / fo, T); gp.linearRampToValueAtTime(0, T + r.dur - skip); } }
    src.connect(g); g.connect(s.in); src.start(T, r.off + skip, dur);
    const clip = { stop: (x) => { const c = this.ctx.currentTime, q = Math.max(c, x || c); try { gp.cancelScheduledValues(q); gp.setTargetAtTime(0, q, 0.004); src.stop(Math.max(q + 0.03, T)); } catch { /* ended */ } } }; s.clips.add(clip); src.onended = () => { s.clips.delete(clip); src.disconnect(); g.disconnect(); };
  }
  stopAll() { this.pq.length = 0; for (const s of [this.master, ...this.strips.values()]) if (Object.keys(s.ov).length) { s.ov = {}; const t = s.id === 'master' ? this.want?.master : this.want?.tracks.find((x) => x.id === s.id); if (t) { s.inst?.set?.(t.inst?.params || {}); for (const i of t.inserts) s.fx.get(i.id)?.set(i.params || {}, this.want.tempo); } } for (const s of this.strips.values()) { s.stopSched(); s.inst?.panic?.(); s.inst?.bend?.(0, this.ctx.currentTime + 0.02); s.inst?.mod?.(0, this.ctx.currentTime + 0.02); const c = this.ctx.currentTime; s.fader.gain.cancelScheduledValues(c); s.pan.pan.cancelScheduledValues(c); } }
  autoStatic(P, b) { const T = this.ctx.currentTime; for (const t of P.tracks) { const s = this.strips.get(t.id); if (!s) continue; if (t.auto.vol?.length) sm(s.fader.gain, db2g(autoAt(t.auto.vol, b)), T); if (t.auto.pan?.length) sm(s.pan.pan, autoAt(t.auto.pan, b) / 100, T); } }
  /** Read internal state of WAM plugins back into the project, so it is saved and exported. */
  async captureStates(P) {
    for (const t of [...P.tracks, { id: 'master', inserts: P.master.inserts }]) { const s = this.strip(t.id); if (!s) continue;
      if (t.inst?.kind === 'wam' && s.inst?.getState) { const x = await s.inst.getState(); if (x !== undefined) t.inst.state = x; }
      for (const i of t.inserts) if (i.kind === 'wam') { const x = await s.fx.get(i.id)?.getState?.(); if (x !== undefined) i.state = x; } }
  }
  dispose() { for (const s of this.strips.values()) s.dispose(); this.strips.clear(); this.master?.dispose(); }
}
