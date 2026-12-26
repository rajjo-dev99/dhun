// One address for every knob, used by automation, MIDI learn and the right-click menus.
//   vol | pan | fx:<insert id>:<param> | mfx:<id>:<param> | inst:<param>
import { S, insertByOwner } from './model.js';
import { FX, fxName } from './effects.js';
import { MFX } from './midifx.js';
import { SYNTH_UI, SAMPLER_UI, SYNTH_DEF } from './instruments.js';
import { clamp } from './util.js';
import { roomOf } from './real.js';
let G = null; export const setGraph = (g) => { G = g; };
export const SIMPLE = [['cut', 'Tone', 200, 18000, 'Hz', 'log', 18000], ['tune', 'Tune', -24, 24, 'st', 'int', 0], ['vib', 'Vibrato', 0, 60, 'ct', undefined, 0], ['vol', 'Volume', -36, 12, 'dB', undefined, 0]];
export const realDefs = (i) => [['room', 'Room', 0, 100, '%', undefined, roomOf(i)], ['rel', 'Release', 25, 400, '%', 'log', 100], ['dyn', 'Dynamics', 0, 150, '%', undefined, 100], ...SIMPLE];
const instDefs = (t) => { const i = t.inst; if (!i) return []; if (i.type === 'plugin') return (G?.strip(t.id)?.inst?.defs || []).map((d) => ({ ...d })); const u = i.type === 'synth' ? SYNTH_UI : i.type === 'sampler' || i.type === 'sfz' ? SAMPLER_UI : [['', i.type === 'real' ? realDefs(i) : SIMPLE]]; return u.flatMap(([, l]) => l).filter((d) => !Array.isArray(d[2])).map((d) => ({ k: d[0], name: d[1], min: d[2], max: d[3], unit: d[4], curve: d[5], def: d[6] ?? SYNTH_DEF[d[0]] ?? 0 })); };
export function resolve(owner, key) {
  const t = insertByOwner(owner); if (!t) return null;
  if (key === 'vol') return { name: 'Volume', min: -60, max: 6, def: 0, unit: 'dB', get: () => t.vol, set: (v) => { t.vol = v; G?.mix(S.P); } };
  if (key === 'pan') return { name: 'Pan', min: -100, max: 100, def: 0, unit: 'pan', get: () => t.pan || 0, set: (v) => { t.pan = v; G?.mix(S.P); } };
  const [a, id, k] = key.split(':');
  if (a === 'inst') { const d = instDefs(t).find((x) => x.k === id); return d && { ...d, group: 'Instrument', get: () => t.inst.params?.[id] ?? d.def, set: (v) => { (t.inst.params ||= {})[id] = v; G?.strip(owner)?.inst?.set?.(t.inst.params); } }; }
  const L = a === 'mfx' ? t.midifx : t.inserts, s = (L || []).find((x) => x.id === id); if (!s) return null; const defs = a === 'mfx' ? MFX[s.type]?.params : s.type === 'plugin' ? G?.strip(owner)?.fx.get(id)?.defs : FX[s.type]?.params, d = (defs || []).find((x) => x.k === k); if (!d || d.opts) return null;
  return { ...d, group: a === 'mfx' ? MFX[s.type].name : fxName(s), get: () => s.params?.[k] ?? d.def, set: (v) => { (s.params ||= {})[k] = v; if (a === 'fx') G?.fxParam(owner, id, s.params, S.P.tempo); } };
}
export function list(owner) { const t = insertByOwner(owner); if (!t) return []; return ['vol', 'pan', ...instDefs(t).map((d) => 'inst:' + d.k), ...(t.inserts || []).flatMap((i) => ((i.type === 'plugin' ? G?.strip(owner)?.fx.get(i.id)?.defs : FX[i.type]?.params) || []).filter((d) => !d.opts).map((d) => `fx:${i.id}:${d.k}`))]; }
export const label = (owner, key) => { const r = resolve(owner, key); return r ? (r.group ? r.group + ': ' : '') + r.name : 'Removed control'; };
export const toNorm = (r, v) => clamp(r.curve === 'log' && r.min > 0 ? Math.log(v / r.min) / Math.log(r.max / r.min) : (v - r.min) / (r.max - r.min), 0, 1);
export const fromNorm = (r, n) => { const v = r.curve === 'log' && r.min > 0 ? r.min * (r.max / r.min) ** n : r.min + n * (r.max - r.min); return r.curve === 'int' ? Math.round(v) : v; };
