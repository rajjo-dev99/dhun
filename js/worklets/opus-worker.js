/* Decodes the recorded instruments. The decoder travels with Dhun, so every browser hears exactly the same samples. */
importScripts('../../vendor/opus-decoder.min.js');
const decs = {};
async function dec(ch, pre) { const k = ch + ':' + pre; if (!decs[k]) { const d = new self['opus-decoder'].OpusDecoder({ channels: ch, streamCount: 1, coupledStreamCount: ch - 1, channelMappingTable: ch > 1 ? [0, 1] : [0], preSkip: pre }); await d.ready; decs[k] = d; } return decs[k]; }
async function one({ id, data, ch, pre, dur, ls, le, xc, mono }) {
  const d = await dec(ch, pre), u = new Uint8Array(data), v = new DataView(data), n = v.getUint16(0, true), F = []; let p = 2 + n * 2;
  for (let i = 0; i < n; i++) { const L = v.getUint16(2 + i * 2, true); F.push(u.subarray(p, p + L)); p += L; }
  await d.reset(); const r = d.decodeFrames(F); let out = r.channelData.map((c) => c.slice(0, Math.min(dur, r.samplesDecoded)));
  if (!r.samplesDecoded) throw new Error('empty');
  if (mono && out.length > 1) { // adding two spaced microphones would thin the sound, so keep the louder one at the same overall level
    const e = out.map((c) => { let s = 1e-12; for (let i = 0; i < Math.min(c.length, 72000); i++) s += c[i] * c[i]; return s; }), k = e[1] > e[0] ? 1 : 0, g = Math.sqrt((e[0] + e[1]) / 2 / e[k]), a = out[k]; for (let i = 0; i < a.length; i++) a[i] *= g; out = [a];
  }
  // Blend the end of the loop into the audio just before its start, so the repeat has no seam.
  if (le > ls) { const x = Math.min(ls, 9600, (le - ls) >> 1); for (const c of out) for (let i = 0; i < x; i++) { const t = (i + 1) / x, q = Math.sqrt(t * t + (1 - t) * (1 - t) + 2 * xc * t * (1 - t)) || 1; c[le - x + i] = (c[le - x + i] * (1 - t) + c[ls - x + i] * t) / q; } }
  return out;
}
let q = Promise.resolve();
onmessage = (e) => { q = q.then(async () => { try { const out = await one(e.data); postMessage({ id: e.data.id, out }, out.map((c) => c.buffer)); } catch (x) { postMessage({ id: e.data.id, error: String((x && x.message) || x) }); } }); };
