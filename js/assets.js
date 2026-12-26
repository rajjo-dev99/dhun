// Imported files and recordings. Raw bytes in IndexedDB, decoded audio in memory.
import * as DB from './storage.js';
import { S } from './model.js';
import { uid, emit } from './util.js';
import { makePeaks } from './codec.js';

const buffers = new Map(), pending = new Map(), peaks = new Map(), metas = new Map();
let decodeCtx = null;
const dctx = () => (decodeCtx ||= new OfflineAudioContext(1, 1, 48000));

/** meta: {name, kind:'audio'|'sf2'|'sfz'|'wam'|'js', size, ...} */
export async function addAsset(data, meta) {
  const id = meta.id || uid(), rec = { ...meta, id, size: data.byteLength, added: Date.now(), data };
  await DB.put('assets', rec);
  const { data: _, ...m } = rec; metas.set(id, m); emit('assets');
  return id;
}
export const meta = (id) => metas.get(id) || S.P?.assets?.[id] || null;
export const listAssets = () => [...metas.values()].sort((a, b) => b.added - a.added);
export async function loadIndex() { for (const a of await DB.all('assets')) { const { data, ...m } = a; metas.set(a.id, m); } emit('assets'); }
export async function raw(id) { const a = await DB.get('assets', id); if (!a) throw new Error(`Missing file: ${meta(id)?.name || id}`); return a.data; }
export async function removeAsset(id) { await DB.del('assets', id); metas.delete(id); buffers.delete(id); peaks.delete(id); emit('assets'); }

/** WAV is read here rather than by the browser, so recordings open identically everywhere. Returns null for unusual variants. */
function readWav(ab) {
  const d = new DataView(ab); if (ab.byteLength < 44 || d.getUint32(0) !== 0x52494646 || d.getUint32(8) !== 0x57415645) return null;
  let p = 12, f = null; while (p + 8 <= ab.byteLength) {
    const id = d.getUint32(p), n = d.getUint32(p + 4, true), q = p + 8;
    if (id === 0x666d7420) { f = { fmt: d.getUint16(q, true), ch: d.getUint16(q + 2, true), sr: d.getUint32(q + 4, true), bits: d.getUint16(q + 14, true) }; if (f.fmt === 0xfffe && n >= 26) f.fmt = d.getUint16(q + 24, true); }
    if (id === 0x64617461 && f) {
      const B = f.bits / 8, fr = Math.floor(Math.min(n, ab.byteLength - q) / (B * f.ch)); if (![1, 3].includes(f.fmt) || ![16, 24, 32].includes(f.bits) || (f.fmt === 3 && f.bits !== 32) || !fr || !f.ch || f.ch > 8 || f.sr < 8000 || f.sr > 96000) return null;
      const o = new AudioBuffer({ length: fr, sampleRate: f.sr, numberOfChannels: Math.min(2, f.ch) }), st = B * f.ch;
      for (let c = 0; c < o.numberOfChannels; c++) { const x = o.getChannelData(c); let k = q + c * B; if (f.fmt === 3) for (let i = 0; i < fr; i++, k += st) x[i] = d.getFloat32(k, true); else if (B === 2) for (let i = 0; i < fr; i++, k += st) x[i] = d.getInt16(k, true) / 32768; else if (B === 3) for (let i = 0; i < fr; i++, k += st) x[i] = ((d.getUint8(k) | (d.getInt16(k + 1, true) << 8)) / 8388608); else for (let i = 0; i < fr; i++, k += st) x[i] = d.getInt32(k, true) / 2147483648; }
      return o;
    }
    p = q + n + (n & 1);
  }
  return null;
}
export function decode(ab) {
  const w = readWav(ab); if (w) return Promise.resolve(w);
  return new Promise((res, rej) => {
    const bad = () => rej(new Error('This browser cannot decode that audio file. WAV works everywhere.')), t = setTimeout(bad, 30000), ok = (b) => { clearTimeout(t); res(b); };
    const p = dctx().decodeAudioData(ab, ok, bad); // callback form also covers older Safari
    p?.catch?.(bad);
  });
}
export function buffer(id) {
  if (buffers.has(id)) return Promise.resolve(buffers.get(id));
  if (!pending.has(id)) {
    pending.set(id, raw(id).then((d) => decode(d.slice(0))).then((b) => { setBuffer(id, b); return b; }).finally(() => pending.delete(id)));
  }
  return pending.get(id);
}
/** Forget decoded audio that this project does not use, to keep memory low. */
export function trim(keep) { for (const id of [...buffers.keys()]) if (!keep.has(id)) { buffers.delete(id); peaks.delete(id); } }
export const bufferNow = (id) => buffers.get(id) || null;
export function setBuffer(id, b) { buffers.set(id, b); peaks.set(id, makePeaks(b)); emit('peaks', id); }
export const peaksOf = (id) => peaks.get(id) || null;
