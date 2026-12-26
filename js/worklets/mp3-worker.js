/* Classic worker. Loads the LGPL lamejs build as a separate, replaceable file. */
importScripts('../../vendor/lamejs.iife.js');
onmessage = ({ data: { chs, rate, kbps } }) => {
  try {
    const n = chs[0].length, L = chs[0], R = chs[1] || chs[0];
    const enc = new lamejs.Mp3Encoder(2, rate, kbps), out = [], B = 1152 * 20;
    const cv = (x, a, e) => { const o = new Int16Array(e - a); for (let i = a; i < e; i++) { const v = x[i] * 32767; o[i - a] = v < -32768 ? -32768 : v > 32767 ? 32767 : v; } return o; };
    for (let i = 0; i < n; i += B) {
      const e = Math.min(n, i + B), m = enc.encodeBuffer(cv(L, i, e), cv(R, i, e));
      if (m.length) out.push(new Uint8Array(m));
      postMessage({ progress: e / n });
    }
    const f = enc.flush(); if (f.length) out.push(new Uint8Array(f));
    postMessage({ out: new Blob(out, { type: 'audio/mpeg' }) });
  } catch (e) { postMessage({ error: String(e.message || e) }); }
};
