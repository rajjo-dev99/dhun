// Auto drummer: writes a beat from a style and three sliders. The result is ordinary notes that can be edited.
import { rand } from './midifx.js';
// lanes on a 16-step bar. Digits are velocity 1-9; lower-case letters are notes that appear as "busy" rises (a early, i late).
const ST = {
  Rock: { 36: '9.a...e.8.c.....', 38: '....9..g....9..h', 42: '8.6.8.6.8.6.8.6.', 46: '..............f.', sw: 0 },
  Pop: { 36: '9.....b.8..c....', 38: '....9.......9..f', 39: '....d.......d...', 42: '7c6c7c6c7c6c7c6c', 46: '......g.......e.', sw: 0 },
  House: { 36: '9...9...9...9..g', 39: '....8.......8...', 38: '.......f........', 46: '..8...8...8...8.', 42: 'c.d.c.d.c.d.c.d.', 47: 'b4b4b4b4b4b4b4b4', sw: 0 },
  Trap: { 36: '9......b..8...d.', 39: '........9.......', 38: '........6.....g.', 42: '7.6.7.6a7.6.7b6c', 46: '..............e.', 50: '.....h.....h....', sw: 0 },
  'Hip hop': { 36: '9..c....a.8....f', 38: '....9..g....9.h.', 42: '8.5.8.5.8.5.8.5b', 46: '.......d........', sw: 28 },
  'Lo-fi': { 36: '8......b.7......', 38: '....7.......7..g', 37: '..........d.....', 42: '6.4.6.4.6.4.6.4.', 47: '..c...c...c...c.', sw: 34 },
  Reggaeton: { 36: '9...8...9...8...', 38: '...8..8....8..8.', 42: '6.a.6.a.6.a.6.a.', 47: 'c.c.c.c.c.c.c.c.', sw: 0 },
  'Drum & bass': { 36: '9.........9..c..', 38: '....9..b.a..9..d', 42: '7.6.7.6.7.6.7.6.', 51: 'c...c...c...c...', sw: 0 },
  'Madal folk': { 36: '9.....7...8.....', 40: '...7..a.7..b7.c.', 38: '....6.......8...', 42: '..5a..5...5a..5.', 41: '........d.......', 49: '4...........e...', sw: 14 },
  'Madal lilt': { 36: '9.....7.....8...', 40: '..7a...b7.....7.', 38: '....8.....8...c.', 42: '...5.....5.....5', 47: 'd.d.d.d.d.d.d.d.', sw: 0 },
};
export const STYLES = Object.keys(ST);
export const drummerDefaults = { style: 'Pop', busy: 45, loud: 70, fill: 40, swing: null, seed: 1 };
export function writeDrums(d, len) {
  const st = ST[d.style] || ST.Pop, out = [], bars = Math.max(1, Math.ceil(len / 4)), lv = d.loud / 100, bz = d.busy / 100;
  for (let b = 0; b < bars; b++) {
    const fillBar = b % 4 === 3 || b === bars - 1, fs = fillBar && rand('f' + d.seed, b) < d.fill / 100 + 0.02 ? 16 - Math.round(2 + (d.fill / 100) * 6) : 99;
    for (const [n, row] of Object.entries(st)) { if (n === 'sw') continue; for (let s = 0; s < 16; s++) { if (s >= fs && n !== '36') continue; const c = row[s]; let v = 0; if (c >= '1' && c <= '9') v = +c / 9; else if (c >= 'a' && c <= 'i') { const need = (c.charCodeAt(0) - 96) / 10; if (bz > need - 0.12 + 0.24 * rand(n + d.seed + c, b * 16 + s)) v = 0.35 + 0.25 * bz; } if (!v || (bz < 0.12 && s % 4 && +n >= 42)) continue; v = Math.min(1, v * (0.35 + 0.75 * lv) * (0.93 + 0.12 * rand(n + 'v' + d.seed, b * 16 + s))); out.push({ p: +n, v, t: b * 4 + s / 4, d: 0.2 }); } }
    if (fs < 16) for (let s = fs; s < 16; s++) { const r = rand('k' + d.seed, b * 16 + s); if (r < 0.35 + d.fill / 160) { const T = [38, 45, 43, 41], p = T[Math.min(3, Math.floor(((s - fs) / (16 - fs)) * 4))]; out.push({ p, v: Math.min(1, (0.5 + 0.4 * ((s - fs) / (16 - fs))) * (0.5 + 0.6 * lv)), t: b * 4 + s / 4, d: 0.2 }); } }
    if (b && b % 4 === 0 && lv > 0.35 && d.style !== 'Lo-fi') out.push({ p: 49, v: 0.45 + 0.4 * lv, t: b * 4, d: 0.5 });
  }
  return out.filter((n) => n.t < len - 1e-6).map((n, i) => ({ i: 'd' + i, ...n }));
}
export const styleSwing = (s) => ST[s]?.sw || 0;
