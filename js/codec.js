// WAV writing (16/24/32f), MP3 encoding (worker) and waveform peaks.
export function encodeWav(chs, rate, bits = 24) {
  const n = chs[0].length, nc = chs.length, Bp = bits / 8, size = n * nc * Bp;
  const buf = new ArrayBuffer(44 + size), d = new DataView(buf);
  const s = (o, t) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); d.setUint32(4, 36 + size, true); s(8, 'WAVEfmt '); d.setUint32(16, 16, true);
  d.setUint16(20, bits === 32 ? 3 : 1, true); d.setUint16(22, nc, true); d.setUint32(24, rate, true);
  d.setUint32(28, rate * nc * Bp, true); d.setUint16(32, nc * Bp, true); d.setUint16(34, bits, true);
  s(36, 'data'); d.setUint32(40, size, true);
  if (bits === 32) {
    const f = new Float32Array(buf, 44);
    for (let c = 0; c < nc; c++) { const x = chs[c]; for (let i = 0, j = c; i < n; i++, j += nc) f[j] = x[i]; }
  } else if (bits === 16) {
    const f = new Int16Array(buf, 44);
    for (let c = 0; c < nc; c++) { const x = chs[c]; for (let i = 0, j = c; i < n; i++, j += nc) { // TPDF dither
      const v = Math.round(x[i] * 32767 + Math.random() - Math.random()); f[j] = v < -32768 ? -32768 : v > 32767 ? 32767 : v; } }
  } else {
    const f = new Uint8Array(buf, 44);
    for (let c = 0; c < nc; c++) { const x = chs[c]; for (let i = 0, j = c * 3; i < n; i++, j += nc * 3) {
      let v = Math.round(x[i] * 8388607); v = v < -8388608 ? -8388608 : v > 8388607 ? 8388607 : v;
      f[j] = v & 255; f[j + 1] = (v >> 8) & 255; f[j + 2] = (v >> 16) & 255; } }
  }
  return buf;
}
export function encodeMp3(chs, rate, kbps, onProgress = () => {}) {
  return new Promise((res, rej) => {
    const w = new Worker(new URL('./worklets/mp3-worker.js', import.meta.url));
    w.onmessage = (e) => { if (e.data.progress != null) onProgress(e.data.progress); else { w.terminate(); e.data.error ? rej(new Error(e.data.error)) : res(e.data.out); } };
    w.onerror = (e) => { w.terminate(); rej(new Error(e.message || 'MP3 encoder failed to load')); };
    w.postMessage({ chs, rate, kbps });
  });
}
/** Peaks at 256 samples per bucket: Float32 pairs min,max. */
export function makePeaks(buf, step = 256) {
  const n = Math.ceil(buf.length / step), out = new Float32Array(n * 2), nc = Math.min(2, buf.numberOfChannels);
  for (let c = 0; c < nc; c++) {
    const x = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let lo = out[i * 2], hi = out[i * 2 + 1];
      for (let j = i * step, e = Math.min(x.length, j + step); j < e; j++) { const v = x[j]; if (v < lo) lo = v; if (v > hi) hi = v; }
      out[i * 2] = lo; out[i * 2 + 1] = hi;
    }
  }
  return { step, rate: buf.sampleRate, data: out };
}
/** Heavy DSP in a worker: stretch, tempo, lufs, bands (see worklets/dsp-worker.js). */
export function dsp(msg, onProgress = () => {}) {
  return new Promise((res, rej) => { const w = new Worker(new URL('./worklets/dsp-worker.js', import.meta.url)); w.onmessage = (e) => { if (e.data.progress != null) return onProgress(e.data.progress); w.terminate(); e.data.error ? rej(new Error(e.data.error)) : res(e.data.out); }; w.onerror = (e) => { w.terminate(); rej(new Error(e.message || 'Audio worker failed')); }; w.postMessage(msg); });
}
