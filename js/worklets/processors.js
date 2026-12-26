/* AudioWorklet processors: dynamics (compressor, limiter, gate), bit crusher and recording capture. */
class Dynamics extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = (name, defaultValue, minValue, maxValue) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' });
    return [k('thr', -18, -80, 0), k('ratio', 4, 1, 100), k('att', 0.01, 0.0001, 1), k('rel', 0.15, 0.005, 4), k('knee', 6, 0, 30), k('gain', 0, -24, 36), k('mix', 1, 0, 1), k('ext', 0, 0, 1)];
  }
  constructor(o) {
    super(); this.mode = o.processorOptions.mode; this.env = 0; this.gr = 1; this.n = 0; this.minG = 1; this.hold = 0; this.alive = true;
    this.L = this.mode === 'limiter' ? Math.round(sampleRate * 0.005) : 0; this.d = [new Float32Array(this.L + 1), new Float32Array(this.L + 1)]; this.w = 0; this.lo = 1; this.li = 0;
    this.win = new Float32Array(this.L + 1).fill(1); this.sum = this.L + 1; this.pk = new Float32Array(this.L + 1).fill(1);
    this.port.onmessage = () => { this.alive = false; };
  }
  process([inp, key], [out], P) {
    const kL = key && key[0], kR = key && (key[1] || key[0]), l = inp[0], r = inp[1] || l, oL = out[0], oR = out[1] || oL, N = oL.length;
    const thr = P.thr[0], ratio = P.ratio[0], ca = Math.exp(-1 / (P.att[0] * sampleRate)), cr = Math.exp(-1 / (P.rel[0] * sampleRate)), knee = P.knee[0], mk = 10 ** (P.gain[0] / 20), mix = P.mix[0], ext = P.ext[0] > 0.5, T = 10 ** (thr / 20), L = this.L, M = L + 1;
    for (let i = 0; i < N; i++) {
      const a = l ? l[i] : 0, b = r ? r[i] : 0, x = Math.max(Math.abs(a), Math.abs(b));
      if (this.mode === 'limiter') { // look-ahead: minimum over the window, then a moving average, so peaks never pass the ceiling
        const pre = Math.max(Math.abs(a * mk), Math.abs(b * mk)), want = pre > T ? T / pre : 1, w = this.w;
        this.pk[w] = want; let m = 1; if (want <= this.lo || w === this.li) { m = 2; for (let k = 0; k < M; k++) if (this.pk[k] < m) { m = this.pk[k]; this.li = k; } this.lo = m; } else m = this.lo;
        this.gr = m < this.gr ? m : cr * this.gr + (1 - cr) * m; this.sum += this.gr - this.win[w]; this.win[w] = this.gr; const g = Math.min(1, this.sum / M);
        this.d[0][w] = a * mk; this.d[1][w] = b * mk; const rd = (w + 1) % M; oL[i] = this.d[0][rd] * g; if (oR !== oL) oR[i] = this.d[1][rd] * g; this.w = rd; if (g < this.minG) this.minG = g; if ((i & 127) === 0 && this.sum > M) this.sum = Math.min(this.sum, M);
      } else if (this.mode === 'gate') {
        this.env = Math.max(x, this.env * 0.9995); if (this.env > T) this.hold = 0.03 * sampleRate; else if (this.hold > 0) this.hold--; const g = this.hold > 0 ? 1 : 0; this.gr = g > this.gr ? ca * this.gr + (1 - ca) * g : cr * this.gr + (1 - cr) * g; oL[i] = a * this.gr; if (oR !== oL) oR[i] = b * this.gr; if (this.gr < this.minG) this.minG = this.gr;
      } else {
        const db = 20 * Math.log10((ext ? (kL ? Math.max(Math.abs(kL[i]), Math.abs(kR[i])) : 0) : x) + 1e-7), ov = db - thr; let red = 0; if (2 * ov > knee) red = ov * (1 / ratio - 1); else if (2 * ov > -knee && knee > 0) red = ((1 / ratio - 1) * (ov + knee / 2) ** 2) / (2 * knee);
        this.env = red < this.env ? ca * this.env + (1 - ca) * red : cr * this.env + (1 - cr) * red; const g = 10 ** (this.env / 20); if (g < this.minG) this.minG = g; const k = g * mk * mix + 1 - mix; oL[i] = a * k; if (oR !== oL) oR[i] = b * k;
      }
    }
    if ((this.n += N) > sampleRate / 20) { this.port.postMessage(this.minG); this.minG = 1; this.n = 0; }
    return this.alive;
  }
}
class Crusher extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'bits', defaultValue: 8, minValue: 1, maxValue: 16, automationRate: 'k-rate' }, { name: 'down', defaultValue: 4, minValue: 1, maxValue: 64, automationRate: 'k-rate' }]; }
  constructor() { super(); this.c = 0; this.h = [0, 0]; this.alive = true; this.port.onmessage = () => { this.alive = false; }; }
  process([inp], [out], P) { const q = 2 ** (P.bits[0] - 1), dn = P.down[0]; for (let i = 0; i < out[0].length; i++) { this.c += 1; const s = this.c >= dn; if (s) this.c -= dn; for (let c = 0; c < out.length; c++) { if (s) this.h[c] = Math.round((inp[c] || inp[0] || [])[i] * q) / q || 0; out[c][i] = this.h[c]; } } return this.alive; }
}
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.B = 4096; this.reset(); this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.port.postMessage({ done: true }); this.on = false; } }; }
  reset() { this.b = [new Float32Array(this.B), new Float32Array(this.B)]; this.n = 0; }
  flush() { if (!this.n) return; const f = this.b.map((x) => x.slice(0, this.n)); this.port.postMessage({ frame: this.f0, data: f }, f.map((x) => x.buffer)); this.n = 0; }
  process([inp]) { if (!this.on) return false; if (!this.n) this.f0 = currentFrame; const N = 128; for (let c = 0; c < 2; c++) { const x = inp[c] || inp[0]; if (x) this.b[c].set(x, this.n); else this.b[c].fill(0, this.n, this.n + N); } this.n += inp[0] ? inp[0].length : N; if (this.n >= this.B) this.flush(); return true; }
}
/* Pitch correction for one voice or instrument: autocorrelation finds the pitch, then the sound is re-read at a new speed, jumping by whole periods so jumps are not heard. */
class Tune extends AudioWorkletProcessor {
  static get parameterDescriptors() { const k = (name, defaultValue, minValue, maxValue) => ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' }); return [k('speed', 0.06, 0, 1), k('amt', 1, 0, 1), k('mask', 4095, 0, 4095), k('shift', 0, -12, 12)]; }
  constructor() { super(); this.N = 8192; this.b = new Float32Array(this.N); this.w = 0; this.d = 1024; this.d2 = 0; this.x = 0; this.xl = 1; this.per = 200; this.voiced = false; this.ratio = 1; this.c = 0; this.D = new Float32Array(1024); this.alive = true; this.port.onmessage = () => { this.alive = false; }; }
  detect() {
    const M = 640, D = this.D, sr = sampleRate / 2; let e = 0; for (let i = 0; i < 1024; i++) { const j = this.w - 2048 + i * 2; D[i] = 0.5 * (this.b[j & 8191] + this.b[(j + 1) & 8191]); } for (let i = 0; i < M; i++) e += D[i] * D[i]; if (e / M < 2e-6) { this.voiced = false; return; }
    const L0 = Math.floor(sr / 900), L1 = Math.min(383, Math.ceil(sr / 65)); let run = e, best = 0, bl = 0; const ac = (this.ac ||= new Float32Array(400)); let en = 0; for (let i = 0; i < M; i++) en += D[i + L0] * D[i + L0]; for (let L = L0; L <= L1; L++) { let s = 0; for (let i = 0; i < M; i++) s += D[i] * D[i + L]; ac[L] = s / Math.sqrt(e * en + 1e-9); en += D[L + M] * D[L + M] - D[L] * D[L]; if (ac[L] > best) best = ac[L]; }
    if (best < 0.75) { this.voiced = false; return; } for (let L = L0 + 1; L < L1; L++) if (ac[L] > best * 0.9 && ac[L] >= ac[L - 1] && ac[L] >= ac[L + 1]) { bl = L; break; } if (!bl) { this.voiced = false; return; } const a = ac[bl - 1], q = ac[bl], z = ac[bl + 1], lag = bl + (a - z) / (2 * (a - 2 * q + z) || 1); this.per = lag * 2; this.f = sampleRate / this.per; this.voiced = true;
  }
  process([inp], [out], P) {
    const x = inp[0], n = out[0].length, m8 = this.N - 1; const sp = P.speed[0], k = sp > 0.001 ? Math.exp(-n / (sp * sampleRate)) : 0;
    for (let i = 0; i < n; i++) this.b[(this.w + i) & m8] = x ? x[i] : 0; this.w = (this.w + n) & m8; if ((this.c += n) >= 512) { this.c = 0; this.detect(); if ((this.pc = (this.pc || 0) + 1) % 6 === 0) this.port.postMessage(this.voiced ? this.f : 0); }
    let want = 1; if (this.voiced) { const m = 69 + 12 * Math.log2(this.f / 440); let t = Math.round(m), b = 99; for (let c = t - 6; c <= t + 6; c++) if ((P.mask[0] >> (((c % 12) + 12) % 12)) & 1 && Math.abs(c - m) < b) { b = Math.abs(c - m); t = c; } if (b === 99) t = m; want = 2 ** (((t - m) * P.amt[0] + P.shift[0]) / 12); } else want = 2 ** (P.shift[0] / 12);
    this.ratio = want + (this.ratio - want) * k; const r = this.ratio, rd = (d) => { const p = this.w - n - d, f = Math.floor(p), g = p - f; const a = this.b[f & m8], b = this.b[(f + 1) & m8]; return a + g * (b - a); };
    for (let i = 0; i < n; i++) {
      let y; const p0 = this.d - i; if (this.x > 0) { const f = this.x / this.xl; y = rd(p0) * (1 - f) + rd(this.d2 - i) * f; this.x--; this.d2 += 1 - r; } else y = rd(p0); this.d += 1 - r;
      if (this.x <= 0) { const per = this.voiced ? this.per : 256, lo = 1024 - per * 0.75 - 8, hi = 1024 + per * 0.75 + 8; if (this.d < lo) { this.d2 = this.d; this.d += per * Math.ceil((lo - this.d) / per + 0.01); this.xl = this.x = Math.min(256, per | 0); } else if (this.d > hi) { this.d2 = this.d; this.d -= per * Math.ceil((this.d - hi) / per + 0.01); this.xl = this.x = Math.min(256, per | 0); } }
      for (const o of out) o[i] = y;
    } return this.alive;
  }
}
registerProcessor('dhun-tune', Tune); registerProcessor('dhun-dynamics', Dynamics); registerProcessor('dhun-crusher', Crusher); registerProcessor('dhun-capture', Capture);
