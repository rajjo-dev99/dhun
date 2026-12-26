// MIDI effects: change notes before they reach the instrument. They work on recorded regions and on live playing.
import { toScale, degree, CHORDS } from './theory.js';
const p = (k, name, min, max, def, unit = '', curve) => ({ k, name, min, max, def, unit, curve }), o = (k, name, opts, def) => ({ k, name, opts, def });
export const RATES = { '1/4': 1, '1/8': 0.5, '1/8T': 1 / 3, '1/16': 0.25, '1/16T': 1 / 6, '1/32': 0.125 };
export const MFX = {
  arp: { name: 'Arpeggiator', params: [o('rate', 'Rate', Object.keys(RATES), '1/16'), o('mode', 'Order', ['Up', 'Down', 'Up & down', 'Random', 'As played', 'Chord'], 'Up'), p('oct', 'Octaves', 1, 4, 1, '', 'int'), p('gate', 'Length', 5, 150, 70, '%'), p('swing', 'Swing', 0, 75, 0, '%')] },
  chord: { name: 'Chord Trigger', params: [o('type', 'Chord', ['Triad in key', 'Seventh in key', 'Major', 'Minor', 'Sus 4', 'Power', 'Octave'], 'Triad in key'), p('soft', 'Added level', 10, 100, 80, '%'), p('strum', 'Strum', 0, 80, 0, 'ms')] },
  scale: { name: 'Scale Lock', params: [o('dir', 'Move wrong notes', ['Nearest', 'Up', 'Down'], 'Nearest')] },
  echo: { name: 'Note Echo', params: [o('rate', 'Time', Object.keys(RATES), '1/8'), p('n', 'Repeats', 1, 8, 3, '', 'int'), p('fade', 'Fade', 10, 95, 60, '%'), p('step', 'Pitch step', -12, 12, 0, 'st', 'int')] },
  vel: { name: 'Velocity & Pitch', params: [p('lo', 'Lowest', 0, 100, 0, '%'), p('hi', 'Highest', 0, 100, 100, '%'), p('rnd', 'Random', 0, 60, 0, '%'), p('tr', 'Transpose', -36, 36, 0, 'st', 'int')] },
};
export const mfxDefaults = (t) => Object.fromEntries(MFX[t].params.map((x) => [x.k, x.def]));
/** Small repeatable random number from any string and position, so exports match playback. */
export function rand(s, n = 0) { let h = 2166136261 ^ Math.round(n * 1000); const x = String(s); for (let i = 0; i < x.length; i++) h = Math.imul(h ^ x.charCodeAt(i), 16777619); h ^= h >>> 13; h = Math.imul(h, 1540483477); h ^= h >>> 15; return (h >>> 0) / 4294967296; }
const ok = (n) => n.p >= 0 && n.p < 128;
/** One effect on a list of notes [{p,v,t,d,i}]. len: region length in beats. */
function run(fx, notes, P, len) {
  const q = { ...mfxDefaults(fx.type), ...fx.params };
  switch (fx.type) {
    case 'scale': return notes.map((n) => ({ ...n, p: toScale(n.p, P.key, q.dir) }));
    case 'vel': return notes.map((n) => ({ ...n, p: n.p + q.tr, v: Math.max(0.01, Math.min(1, (q.lo + (q.hi - q.lo) * n.v) / 100 + ((rand(n.i, n.t) - 0.5) * q.rnd) / 50)) })).filter(ok);
    case 'chord': return notes.flatMap((n) => { const iv = { 'Triad in key': [2, 4], 'Seventh in key': [2, 4, 6] }[q.type], add = iv ? iv.map((s) => degree(n.p, P.key, s)) : ({ Major: CHORDS[''], Minor: CHORDS.m, 'Sus 4': CHORDS.sus4, Power: [0, 7, 12], Octave: [0, 12] }[q.type] || [0]).slice(1).map((x) => n.p + x); const st = (q.strum / 1000) * (P.tempo / 60); return [n, ...add.map((x, k) => ({ ...n, i: n.i + k, p: x, v: (n.v * q.soft) / 100, t: n.t + st * (k + 1), d: Math.max(0.05, n.d - st * (k + 1)) }))].filter(ok); });
    case 'echo': { const s = RATES[q.rate]; return notes.flatMap((n) => Array.from({ length: q.n + 1 }, (_, k) => ({ ...n, i: n.i + 'e' + k, p: n.p + q.step * k, v: n.v * (q.fade / 100) ** k, t: n.t + s * k, d: k ? Math.min(n.d, s * 0.9) : n.d })).filter((x) => ok(x) && x.v > 0.02)); }
    case 'arp': {
      const s = RATES[q.rate], out = [], N = [...notes].sort((a, b) => a.t - b.t); let k = 0, was = 0; for (let j = 0; j * s < len - 1e-6; j++) { const t = j * s, held = N.filter((n) => n.t < t + s * 0.4 && n.t + n.d > t + 0.01); if (!held.length) { k = 0; was = 0; continue; } if (!was) k = 0; was = 1; const seq = order(held, q), st = q.mode === 'Chord' ? held : [q.mode === 'Random' ? seq[Math.floor(rand(fx.id, t) * seq.length)] : seq[k % seq.length]]; for (const n of st) out.push({ p: n.p, v: n.v, i: 'a' + j + '.' + n.p, t: t + (j % 2 ? (q.swing / 100) * s * 0.5 : 0), d: Math.max(0.03, (s * q.gate) / 100) }); k++; } return out.filter(ok);
    }
    default: return notes;
  }
}
function order(held, q) { const b = q.mode === 'As played' ? held : [...held].sort((a, c) => a.p - c.p); let L = []; for (let i = 0; i < q.oct; i++) L = L.concat(b.map((n) => ({ ...n, p: n.p + 12 * i }))); if (q.mode === 'Down') L.reverse(); if (q.mode === 'Up & down' && L.length > 2) L = L.concat(L.slice(1, -1).reverse()); return L; }
export const active = (t) => (t.midifx || []).filter((f) => f.on);
export function process(t, notes, P, len) { let N = notes; for (const f of active(t)) N = run(f, N, P, len); return N; }

/** Live playing. emit(p, v, t) starts a note and returns a voice. */
export class LiveFx {
  constructor() { this.held = new Map(); this.arp = []; this.k = 0; this.next = 0; }
  /** Returns [{p,v,dt}] to play now, or null when an arpeggiator has taken over. */
  down(t, p0, v, P) {
    const fx = active(t), a = fx.findIndex((f) => f.type === 'arp'), pre = a < 0 ? fx : fx.slice(0, a); let N = [{ p: p0, v, t: 0, d: 1, i: 'l' }]; for (const f of pre) N = run(f, N, P, 4); if (a < 0) return N.map((n) => ({ p: n.p, v: n.v, dt: (n.t * 60) / P.tempo }));
    if (!this.arp.length) { this.k = 0; this.next = 0; } this.arp.push(...N.map((n) => ({ ...n, src: p0 }))); return null;
  }
  up(p0) { this.arp = this.arp.filter((n) => n.src !== p0); }
  /** Called often. play(p, v, time, seconds) */
  tick(t, P, now, ahead, play, gridTime) {
    const f = active(t).find((x) => x.type === 'arp'); if (!f || !this.arp.length) return; const q = { ...mfxDefaults('arp'), ...f.params }, s = (RATES[q.rate] * 60) / P.tempo; if (this.next < now) this.next = gridTime ? gridTime(RATES[q.rate]) : now + 0.005;
    while (this.next < now + ahead) { const seq = order(this.arp, q), L = q.mode === 'Chord' ? this.arp : [q.mode === 'Random' ? seq[Math.floor(Math.random() * seq.length)] : seq[this.k % seq.length]]; let N = L; for (const g of active(t).slice(active(t).indexOf(f) + 1)) N = run(g, N, P, 4); for (const n of N) if (ok(n)) play(n.p, n.v, this.next + (this.k % 2 ? (q.swing / 100) * s * 0.5 : 0), (s * q.gate) / 100); this.k++; this.next += s; }
  }
}
