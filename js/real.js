// Recorded instruments: real players and real rooms, packed as Opus in sounds/ and decoded by Dhun itself,
// so they sound the same in every browser. Files load when first used and then work offline.
import { PACKS, REAL } from './sounds.js';
import { Base, NONE } from './instruments.js';
import { impulse } from './dsp.js';
import { eco, lowMemory } from './perf.js';
import { emit } from './util.js';

const RATE = 48000, live = new Set(), packs = new Map(), files = new Map();
const urlOf = (id) => new URL(`../sounds/${id}.snd?v=${PACKS[id][1]}`, import.meta.url).href;
export const partsOf = (i) => { const R = REAL[i.preset], a = R && (R.arts[i.art] || Object.values(R.arts)[0]); return !a ? [] : typeof a === 'string' ? [{ id: a, lo: 0, hi: 127 }] : a.map(([id, lo, hi]) => ({ id, lo, hi })); };
export const sizeOf = (i) => partsOf(i).reduce((s, p) => s + PACKS[p.id][0], 0);
export const haveSounds = (i) => partsOf(i).every((p) => packs.get(p.id)?.ok);
export const realInst = (name, art) => ({ type: 'real', preset: name, art: art || Object.keys(REAL[name].arts)[0], params: {} });
export const roomOf = (i) => PACKS[partsOf(i)[0]?.id]?.[2] ?? 15;
export const legOf = (i) => !!PACKS[partsOf(i)[0]?.id]?.[5];
export const rangeOf = (i) => { const p = partsOf(i); return p.length ? [PACKS[p[0].id][3], PACKS[p[p.length - 1].id][4]] : [0, 127]; };

/** The service worker keeps downloads for offline use, but it is not in charge yet on the very first visit. */
async function keep(id, ab) { try { await (await caches.open('dhun-sounds')).put(urlOf(id), new Response(ab.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } })); } catch { /* no storage here */ } }
const kept = async (id) => { try { return !!(await (await caches.open('dhun-sounds')).match(urlOf(id))); } catch { return false; } };
/** Download with progress. Two extra tries, because mobile connections drop. */
async function get(id, onP) {
  let err; for (let n = 0; n < 3; n++) {
    try {
      if (n) await new Promise((r) => setTimeout(r, 700 * n * n)); const r = await fetch(urlOf(id)); if (!r.ok) { err = new Error(r.status === 404 ? 'missing' : 'HTTP ' + r.status); if (r.status === 404) break; continue; }
      const size = PACKS[id][0]; let ab; if (r.body?.getReader) { const rd = r.body.getReader(), B = []; let got = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; B.push(value); got += value.length; onP?.(Math.min(1, got / size)); } const u = new Uint8Array(got); let p = 0; for (const b of B) { u.set(b, p); p += b.length; } ab = u.buffer; } else ab = await r.arrayBuffer();
      if (ab.byteLength !== size) throw new Error('incomplete'); if (!document.documentElement.dataset.native && !navigator.serviceWorker?.controller) keep(id, ab); return ab;
    } catch (e) { err = e; }
  }
  throw new Error(err?.message === 'missing' ? `The sound file sounds/${id}.snd is missing from this copy of Dhun. Upload the whole sounds folder.` : 'The sounds could not be downloaded. Check your internet connection, then try again.');
}

class Pack {
  constructor(id, ab) {
    const v = new DataView(ab); if (v.getUint32(0) !== 0x44534e44) throw new Error(`sounds/${id}.snd is damaged. Upload it again.`);
    const n = v.getUint32(4, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, n))); this.h = h; this.ab = ab; this.at = 8 + n; this.id = id; this.ok = true;
    const Z = ([note, vi, rr, off, len, dur, g, tune, ls, le, xc, att]) => ({ n: note, vi, rr, off, len, dur, g, tune, ls, le, xc, att, pack: this, buf: null, used: 0 });
    this.z = h.z.map(Z); this.rel = (h.rel || []).map(Z); this.notes = new Map();
    for (const z of this.z) { if (!this.notes.has(z.n)) this.notes.set(z.n, new Map()); const L = this.notes.get(z.n); if (!L.has(z.vi)) L.set(z.vi, []); L.get(z.vi).push(z); }
    this.roots = [...this.notes.keys()].sort((a, b) => a - b);
  }
  near(p) { let b = this.roots[0]; for (const r of this.roots) if (Math.abs(r - p) < Math.abs(b - p) - 1e-6) b = r; return b; }
  /** All takes that suit this note and touch. */
  takes(root, v) { const L = [...this.notes.get(root).entries()].sort((a, b) => a[0] - b[0]), x = v * (0.62 + 0.38 * v); return L[Math.min(L.length - 1, Math.floor(x * L.length))][1]; }
}
function load(id) {
  let e = packs.get(id); if (e && !e.failed) return e; e = { id, ok: null, prog: 0, wait: null }; packs.set(id, e);
  e.wait = get(id, (p) => { e.prog = p; for (const r of live) if (r.uses(id)) r.tell(); }).then((ab) => (e.ok = new Pack(id, ab)), (x) => { e.failed = true; throw x; }); e.wait.catch(() => {}); return e;
}

// ---- decoding: a small pool of workers, most urgent first ----
let workers = null, jobs = [], jid = 0, bytes = 0; const running = new Map();
const LIMIT = () => (lowMemory() ? 72 : eco() ? 240 : 420) * 1048576, WARM = () => (lowMemory() ? 14 : eco() ? 50 : 90) * 1048576;
function pool() { if (!workers) workers = Array.from({ length: eco() ? 1 : 2 }, () => { const w = new Worker(new URL('./worklets/opus-worker.js', import.meta.url)); w.busy = 0; w.onmessage = ({ data }) => { const j = running.get(data.id); running.delete(data.id); w.busy--; if (j) finish(j, data); pump(); }; w.onerror = (e) => { e.preventDefault?.(); for (const [k, j] of running) if (j.w === w) { running.delete(k); finish(j, { error: 'The sound decoder could not start in this browser.' }); } w.busy = 0; }; return w; }); return workers; }
function finish({ z, res }, d) {
  z.p = null; if (d.error) { console.warn('decode', z.pack.id, d.error); z.bad = d.error; return res(null); }
  const b = new AudioBuffer({ length: Math.max(1, d.out[0].length), sampleRate: RATE, numberOfChannels: d.out.length }); d.out.forEach((c, i) => b.copyToChannel(c, i)); z.buf = b; z.used = performance.now(); z.size = b.length * 4 * d.out.length; bytes += z.size; if (bytes > LIMIT()) evict(); res(b);
}
function pump() { for (const w of pool()) while (w.busy < 2 && jobs.length) { let k = 0; for (let i = 1; i < jobs.length; i++) if (jobs[i].pr < jobs[k].pr) k = i; const j = jobs.splice(k, 1)[0], z = j.z, H = z.pack.h, s = z.pack.at + z.off; j.w = w; w.busy++; const id = ++jid, data = z.pack.ab.slice(s, s + z.len); running.set(id, j); w.postMessage({ id, data, ch: H.ch, pre: H.pre, dur: z.dur, ls: z.ls, le: z.le, xc: z.xc, mono: lowMemory() && !H.drum }, [data]); } }
/** pr: 0 now, 1 soon, 2 when idle */
function want(z, pr = 1) { z.used = performance.now(); if (z.buf || z.bad) return Promise.resolve(z.buf); if (z.p) { if (z.job.pr > pr) z.job.pr = pr; return z.p; } z.p = new Promise((res) => { z.job = { z, res, pr }; jobs.push(z.job); }); pump(); return z.p; }
function evict() {
  const pin = new Set(); for (const r of live) for (const z of r.need) pin.add(z); const L = []; for (const e of packs.values()) if (e.ok) for (const z of [...e.ok.z, ...e.ok.rel]) if (z.buf) L.push(z);
  L.sort((a, b) => (pin.has(a) - pin.has(b)) || a.used - b.used); const goal = LIMIT() * 0.85, now = performance.now(); for (const z of L) { if (bytes <= goal) break; if (now - z.used < 4000) continue; z.buf = null; bytes -= z.size; }
}
export const decodedBytes = () => bytes;

const rooms = new Map(); function roomBuf(sr) { const k = sr + ':' + eco(); if (!rooms.has(k)) rooms.set(k, impulse(sr, eco() ? 0.55 : 1.25, 0.6, 0.011)); return rooms.get(k); }
const lerp = (a, b, t) => a + (b - a) * t;

export class Real extends Base {
  constructor(ctx, inst, params, env = {}) {
    super(ctx, params); this.inst = inst; this.offline = !!env.offline; this.parts = partsOf(inst); if (!this.parts.length) throw new Error(`This copy of Dhun has no instrument called ${inst.preset}. Choose another.`);
    this.need = new Set(); this.notes = env.notes || []; this.count = new Map(); this.seed = 7; this.state = 'loading'; this.changed = env.changed; this.dry = new GainNode(ctx); this.dry.connect(this.out); this.setRoom(); this.last = null;
    if (!this.offline) live.add(this); this.ready = this.offline && !this.notes.length ? Promise.resolve() : this.open(); this.ready.catch(() => {});
  }
  uses(id) { return this.parts.some((p) => p.id === id); }
  get progress() { let a = 0, s = 0; for (const p of this.parts) { const e = packs.get(p.id), n = PACKS[p.id][0]; s += n; a += n * (e?.ok ? 1 : e?.prog || 0); } return a / s; }
  tell() { const k = Math.round(this.progress * 20); if (k !== this.told) { this.told = k; this.changed?.(); } }
  async open() {
    try { const E = this.parts.map((p) => load(p.id)); await Promise.all(E.map((e) => e.wait)); this.parts.forEach((p, i) => { p.pk = E[i].ok; }); if (this.dead) return; await this.prepare(this.notes); if (!this.offline) await Promise.all(this.around()); const bad = [...this.need].find((z) => z.bad); if (bad) throw new Error(bad.bad); this.state = 'ok'; this.changed?.(); if (!this.offline) this.warm(); }
    catch (e) { this.state = 'error'; this.error = e.message; this.changed?.(); throw e; }
  }
  part(p) { return this.parts.find((x) => p >= x.lo && p <= x.hi); }
  /** Notes in the song are decoded before anything else, and stay in memory. */
  prepare(notes) {
    this.notes = notes; if (!this.parts[0].pk) return Promise.resolve(); const N = new Set();
    for (const { p, v } of notes) { const q = this.part(p); if (!q) continue; if (q.pk.h.drum && !q.pk.notes.has(p)) continue; const r = q.pk.near(p); if (this.offline && !lowMemory()) for (const L of q.pk.notes.get(r).values()) L.forEach((z) => N.add(z)); else q.pk.takes(r, v).slice(0, lowMemory() ? 1 : 3).forEach((z) => N.add(z)); if (q.pk.rel.length) N.add(this.relZone(q.pk, p)); }
    this.need = N; return Promise.all([...N].map((z) => want(z, this.offline ? 0 : 1)));
  }
  around() { const o = []; for (const { pk, lo, hi } of this.parts) for (const r of pk.roots) if (pk.h.drum || (r >= Math.max(lo - 2, 45) && r <= Math.min(hi + 2, 79))) o.push(want(pk.takes(r, 0.78)[0], 1)); return o; }
  async warm() { let left = WARM(); const L = this.parts.flatMap(({ pk, lo, hi }) => pk.z.filter((z) => z.n >= lo - 4 && z.n <= hi + 4 && (!lowMemory() || z.rr <= 1))), top = Math.max(...L.map((z) => z.vi)); L.sort((a, b) => Math.abs(a.vi - top * 0.7) * 9 + Math.abs(a.n - 62) / 6 + a.rr * 5 - (Math.abs(b.vi - top * 0.7) * 9 + Math.abs(b.n - 62) / 6 + b.rr * 5)); for (const z of L) { if (this.dead || left <= 0 || bytes > LIMIT() * 0.75) return; left -= z.dur * 4 * (lowMemory() ? 1 : z.pack.h.ch); if (!z.buf) await want(z, 2); } for (const { pk } of this.parts) for (const z of pk.rel) if (!this.dead) await want(z, 2); }
  relZone(pk, p) { let b = pk.rel[0]; for (const z of pk.rel) if (Math.abs(z.n - p) < Math.abs(b.n - p)) b = z; return b; }
  rnd() { this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff; return this.seed / 0x7fffffff; }
  choose(pk, p, v, t) {
    if (pk.h.drum && !pk.notes.has(p)) return null; const root = pk.near(p), T = pk.takes(root, v), c = this.count.get(p) || { n: -1, t: -9 }; c.n++; const again = t - c.t < 1.6; c.t = t; this.count.set(p, c); let z = T[c.n % T.length];
    // Only one take of this note: borrow the neighbouring string or bar for every other quick repeat.
    if (T.length === 1 && again && c.n % 2 && !pk.h.drum && pk.h.kind !== 's') { const o = pk.roots.filter((r) => r !== root && Math.abs(r - p) <= 3).sort((a, b) => Math.abs(a - p) - Math.abs(b - p))[0]; if (o != null) { const x = pk.takes(o, v)[0]; if (x.buf) z = x; else if (!this.offline) want(x, 2); } }
    if (z.buf) { z.used = performance.now(); return z; } if (!this.offline) want(z, 0); let b = null, bs = 99; for (const q of pk.z) if (q.buf && (!pk.h.drum || q.n === p)) { const s = Math.abs(q.n - p) + Math.abs(q.vi - z.vi) * 2.5; if (s < bs) { bs = s; b = q; } } return b && Math.abs(b.n - p) <= 14 ? b : null;
  }
  setRoom() { const r = eco() && this.p.room == null ? roomOf(this.inst) * 0.8 : this.p.room ?? roomOf(this.inst), g = Math.pow(r / 100, 1.15) * 1.5; if (g > 0.001 && !this.wet) { this.wet = new GainNode(this.ctx, { gain: g }); this.cv = new ConvolverNode(this.ctx, { disableNormalization: true }); this.cv.buffer = roomBuf(this.ctx.sampleRate); this.dry.connect(this.cv); this.cv.connect(this.wet); this.wet.connect(this.out); } else if (g <= 0.001 && this.wet) { this.dry.disconnect(this.cv); this.cv.disconnect(); this.wet.disconnect(); this.wet = this.cv = null; } else if (this.wet) this.wet.gain.setTargetAtTime(g, this.ctx.currentTime, 0.02); }
  set(p) { super.set(p); this.setRoom(); }
  start(p, v, t) {
    const q = this.part(p); if (!q?.pk) return NONE; const pk = q.pk, H = pk.h, z = this.choose(pk, p, v, t); if (!z) return NONE; const ctx = this.ctx, P = this.p, drum = H.drum, now = ctx.currentTime; t = Math.max(t, now);
    if (drum && H.excl.includes(p)) for (const o of this.voices) if (o.excl === 1 && o.t0 < t) o.kill(t, 0.012);
    // Legato: a note that joins the one before it skips the attack and slides in, as a player would.
    const L = this.last, leg = (P.leg ?? H.leg) && L && !L.chord && t - L.t0 > 0.03 && L.off > t - 0.03 && (L.off < t + 0.14 || L.off === Infinity) && Math.abs(L.p - p) <= 12 && L.p !== p; const chord = L && Math.abs(t - L.t0) <= 0.03; if (chord) L.chord = true;
    const s = new AudioBufferSourceNode(ctx, { buffer: z.buf, playbackRate: 2 ** ((p - z.n + (P.tune || 0) + (z.tune + (drum ? 0 : (this.rnd() - 0.5) * 4)) / 100) / 12) }); this.tune(s.detune);
    if (leg && s.detune) { const d = Math.max(-140, Math.min(140, (L.p - p) * 28)); s.detune.setValueAtTime(d, t); s.detune.linearRampToValueAtTime(0, t + 0.055); }
    if (z.le > z.ls) { s.loop = true; s.loopStart = z.ls / RATE; s.loopEnd = Math.min(z.le / RATE, z.buf.duration); }
    const amp = new GainNode(ctx, { gain: 0 }), rel = new GainNode(ctx), nodes = [amp]; let n = s, fc = 13500 - (1 - v) * (H.velcut || 0); if (P.cut) fc = Math.min(fc, 6900 + 1200 * Math.log2(P.cut / 440));
    if (fc < 13400) { const f = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: Math.min(ctx.sampleRate * 0.45, 440 * 2 ** ((fc - 6900) / 1200)), Q: 0 }); n.connect(f); n = f; nodes.push(f); }
    const dyn = H.vel * ((P.dyn ?? 100) / 100), peak = z.g * Math.pow(v, 1.7 * dyn) * (1 + (this.rnd() - 0.5) * 0.06), off = leg ? Math.min(0.16, (z.att || 0) * 0.85) : 0, at = leg ? 0.045 : Math.max(0.0008, P.att || 0);
    amp.gain.setValueAtTime(0, t); amp.gain.linearRampToValueAtTime(peak, t + at); const dk = H.dk?.[z.n]; if (dk) amp.gain.setTargetAtTime(0, t + dk[0], 8.686 / dk[1]);
    n.connect(amp); amp.connect(rel); rel.connect(this.dry); s.start(t, off); const free = H.undamp && p >= H.undamp, r = (free ? 2.6 : H.r * (p < 40 && H.kind === 'd' ? 1.6 : 1)) * ((P.rel ?? 100) / 100) * 1.6;
    const vo = this.voice([s], rel, nodes, Math.max(0.02, r), t, drum && H.excl.includes(p) ? 1 : 0), me = (this.last = { p, t0: t, off: Infinity, vo, chord }); if (leg && L.off !== Infinity) L.vo.kill(t + 0.02, 0.03);
    if (drum) return { release() {}, kill: vo.kill };
    let done = false; return { kill: vo.kill, release: (x) => { if (done) return; done = true; me.off = x; vo.release(x); if (pk.rel.length && x - t > 0.04 && !free) this.lift(pk, p, v, x, t); } };
  }
  /** The small sound of a damper or key coming back up. */
  lift(pk, p, v, x, t0) { const z = this.relZone(pk, p); if (!z.buf) { if (!this.offline) want(z, 2); return; } const ctx = this.ctx, s = new AudioBufferSourceNode(ctx, { buffer: z.buf, playbackRate: 2 ** ((p - z.n) / 12) }), g = new GainNode(ctx, { gain: z.g * lerp(0.35, 1, v) * Math.exp(-(x - t0) / 6) }), rel = new GainNode(ctx); s.connect(g); g.connect(rel); rel.connect(this.dry); x = Math.max(x, ctx.currentTime); s.start(x); this.voice([s], rel, [g], 0.3, x); }
  dispose() { this.dead = true; live.delete(this); this.need.clear(); super.dispose(); const a = [this.dry, this.cv, this.wet]; setTimeout(() => a.forEach((n) => n?.disconnect()), 150); }
}
/** Start fetching without waiting, so several tracks load side by side. */
export function prefetch(inst) { if (inst?.type === 'real') for (const p of partsOf(inst)) load(p.id); }
export async function loadAll(onProgress) { const ids = Object.keys(PACKS), T = ids.reduce((s, k) => s + PACKS[k][0], 0); let d = 0; for (const id of ids) { if (!files.get(id) && !(await kept(id))) { await get(id, (p) => onProgress((d + p * PACKS[id][0]) / T)); files.set(id, true); } d += PACKS[id][0]; onProgress(d / T); } emit('sounds'); }
export const totalBytes = () => Object.values(PACKS).reduce((s, p) => s + p[0], 0);
export { REAL, PACKS };
