// Scales, chords and chord suggestions.
export const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], 'harmonic minor': [0, 2, 3, 5, 7, 8, 11], 'melodic minor': [0, 2, 3, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], 'major pentatonic': [0, 2, 4, 7, 9], 'minor pentatonic': [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
export const CHORDS = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7], dim: [0, 3, 6], aug: [0, 4, 8], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], add9: [0, 4, 7, 14], 9: [0, 4, 7, 10, 14], m9: [0, 3, 7, 10, 14], m7b5: [0, 3, 6, 10], dim7: [0, 3, 6, 9], 5: [0, 7] };
export const QNAMES = { '': 'Major', m: 'Minor', 7: 'Dominant 7', maj7: 'Major 7', m7: 'Minor 7', sus2: 'Sus 2', sus4: 'Sus 4', dim: 'Diminished', aug: 'Augmented', 6: 'Sixth', m6: 'Minor 6', add9: 'Add 9', 9: 'Ninth', m9: 'Minor 9', m7b5: 'Half-diminished', dim7: 'Diminished 7', 5: 'Power' };
export const chordName = (c) => NOTES[c.root] + c.q;
export const pcs = (key) => new Set((SCALES[key.scale] || SCALES.chromatic).map((x) => (x + key.root) % 12));
export function toScale(p, key, dir = 'Nearest') { const s = pcs(key); if (s.has(((p % 12) + 12) % 12)) return p; for (let d = 1; d < 7; d++) { if (dir !== 'Up' && s.has((((p - d) % 12) + 12) % 12)) return p - d; if (dir !== 'Down' && s.has((p + d) % 12)) return p + d; } return p; }
/** Seven-note scale used for harmony (pentatonics borrow their parent scale). */
const parent = (key) => { const s = SCALES[key.scale] || SCALES.major; return s.length === 7 ? s : /minor|blues/.test(key.scale) ? SCALES.minor : SCALES.major; };
export function diatonic(key, seventh = false) {
  const s = parent(key); return s.map((_, i) => { const at = (k) => s[(i + k) % 7] + 12 * Math.floor((i + k) / 7), r = at(0), iv = [0, at(2) - r, at(4) - r].concat(seventh ? [at(6) - r] : []); const q = Object.keys(CHORDS).find((k) => CHORDS[k].join() === iv.join()) ?? (iv[1] === 3 ? 'm' : ''); return { root: (key.root + r) % 12, q, deg: i }; });
}
export const ROMAN = (c, i) => { const n = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][i]; return /^m(?!aj)|dim/.test(c.q) ? n.toLowerCase() : n; };
/** Steps up/down the scale from a pitch, for in-key chords. */
export function degree(p, key, steps) { const s = parent(key).map((x) => (x + key.root) % 12).sort((a, b) => a - b), q = toScale(p, { root: key.root, scale: parent(key) === SCALES.minor ? 'minor' : key.scale }); let i = s.indexOf(q % 12); if (i < 0) return p + [0, 0, 4, 0, 7, 0, 11][steps]; let o = Math.floor(q / 12); i += steps; o += Math.floor(i / s.length); return o * 12 + s[((i % s.length) + s.length) % s.length]; }
/** Voice a chord close to the previous voicing. */
export function voice(c, prev = null, base = 60) {
  const iv = CHORDS[c.q] || CHORDS['']; let best = null, bs = 1e9; const mid = prev ? prev.reduce((a, b) => a + b, 0) / prev.length : base + 5;
  for (let inv = 0; inv < Math.min(4, iv.length); inv++) for (const o of [-12, 0, 12]) { const v = iv.map((x, i) => base - (base % 12) + c.root + o + (x % 12) + (i < inv ? 12 : 0)).sort((a, b) => a - b), m = v.reduce((a, b) => a + b, 0) / v.length; let s = Math.abs(m - mid) * 1.2; if (prev) for (const p of v) s += Math.min(...prev.map((q) => Math.abs(q - p))); if (v[0] < 48 || v[v.length - 1] > 84) s += 30; if (s < bs) { bs = s; best = v; } } return best;
}
/** Likely next chords, by common movement between scale degrees. */
export function suggest(key, last) {
  const d = diatonic(key); if (!last) return [0, 3, 5, 4].map((i) => ({ ...d[i], why: 'in key' })); const i = d.findIndex((c) => c.root === last.root); const T = { 0: [3, 4, 5, 1], 1: [4, 6, 0, 3], 2: [5, 3, 0, 1], 3: [4, 0, 1, 5], 4: [0, 5, 3, 2], 5: [3, 1, 4, 0], 6: [0, 2, 5, 4] };
  if (i < 0) return [0, 4, 3, 5].map((k) => ({ ...d[k], why: 'back to the key' })); return [...T[i].map((k) => ({ ...d[k], why: 'in key' })), { root: (last.root + 5) % 12, q: '7', why: 'pulls forward' }, /^m/.test(d[3].q) ? { ...d[3], q: '', why: 'borrowed, brighter' } : { ...d[3], q: 'm', why: 'borrowed, darker' }];
}
export const PROGS = { 'Pop (I V vi IV)': [0, 4, 5, 3], 'Ballad (vi IV I V)': [5, 3, 0, 4], 'Fifties (I vi IV V)': [0, 5, 3, 4], 'Jazz turn (ii V I vi)': [1, 4, 0, 5], 'Minor drive (i VI III VII)': [0, 5, 2, 6], 'Folk (I IV I V)': [0, 3, 0, 4] };
/** Guess the key from notes [{p,d}]. */
export function findKey(notes) { const h = new Array(12).fill(0); for (const n of notes) h[n.p % 12] += Math.min(2, n.d); const M = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], m = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]; let b = null, bs = -9; const cor = (a, c) => { const x = a.reduce((s, v) => s + v, 0) / 12, y = c.reduce((s, v) => s + v, 0) / 12; let n = 0, u = 0, w = 0; for (let i = 0; i < 12; i++) { n += (a[i] - x) * (c[i] - y); u += (a[i] - x) ** 2; w += (c[i] - y) ** 2; } return n / Math.sqrt(u * w || 1); }; for (let r = 0; r < 12; r++) { const g = h.map((_, i) => h[(i + r) % 12]); for (const [s, pr] of [['major', M], ['minor', m]]) { const v = cor(g, pr); if (v > bs) { bs = v; b = { root: r, scale: s }; } } } return b; }
