// SoundFont 2 / SF3 reader and SFZ reader. Both produce "zones" for the shared sampler.
const cents = (c) => 2 ** (c / 1200);
export class SoundFont {
  constructor(ab) {
    this.ab = ab; const d = (this.d = new DataView(ab)); const id = (p) => String.fromCharCode(d.getUint8(p), d.getUint8(p + 1), d.getUint8(p + 2), d.getUint8(p + 3));
    if (ab.byteLength < 12 || id(0) !== 'RIFF' || id(8) !== 'sfbk') throw new Error('Not a SoundFont (SF2/SF3) file');
    const c = {}; const walk = (p, end) => { while (p + 8 <= end) { const k = id(p), n = d.getUint32(p + 4, true); if (k === 'LIST') walk(p + 12, Math.min(end, p + 8 + n)); else c[k] = [p + 8, Math.min(n, end - p - 8)]; p += 8 + n + (n & 1); } };
    walk(12, ab.byteLength); this.c = c;
    for (const k of ['smpl', 'phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr']) if (!c[k]) throw new Error('SoundFont is damaged (missing ' + k + ')');
    const str = (p, n) => { let s = ''; for (let i = 0; i < n; i++) { const x = d.getUint8(p + i); if (!x) break; s += String.fromCharCode(x); } return s.trim(); };
    const u = (p) => d.getUint16(p, true), rec = (k, sz, f) => Array.from({ length: Math.floor(c[k][1] / sz) }, (_, i) => f(c[k][0] + i * sz));
    this.ph = rec('phdr', 38, (p) => ({ name: str(p, 20), prog: u(p + 20), bank: u(p + 22), bag: u(p + 24) }));
    this.pb = rec('pbag', 4, u); this.ih = rec('inst', 22, (p) => ({ name: str(p, 20), bag: u(p + 20) })); this.ib = rec('ibag', 4, u);
    this.sh = rec('shdr', 46, (p) => ({ name: str(p, 20), s: d.getUint32(p + 20, true), e: d.getUint32(p + 24, true), ls: d.getUint32(p + 28, true), le: d.getUint32(p + 32, true), sr: d.getUint32(p + 36, true), key: d.getUint8(p + 40), corr: d.getInt8(p + 41), type: u(p + 44) }));
    this.presets = this.ph.slice(0, -1).map((p, i) => ({ i, name: p.name, bank: p.bank, prog: p.prog })).sort((a, b) => a.bank - b.bank || a.prog - b.prog);
    this.buf = new Map();
  }
  gens(k, a, b) { const o = {}, base = this.c[k][0]; for (let i = a; i < b; i++) { const p = base + i * 4, g = this.d.getUint16(p, true); o[g] = g === 43 || g === 44 ? [this.d.getUint8(p + 2), this.d.getUint8(p + 3)] : this.d.getInt16(p + 2, true); } return o; }
  bags(k, bag, a, b, term) { // resolves the optional global zone
    let glob = {}; const out = [];
    for (let i = a; i < b; i++) { const g = this.gens(k, bag[i], bag[i + 1]); if (g[term] == null) { if (i === a) glob = g; } else out.push({ ...glob, ...g }); }
    return out;
  }
  async zones(bank, prog, decode) {
    let pi = this.ph.findIndex((p, i) => i < this.ph.length - 1 && p.bank === bank && p.prog === prog); if (pi < 0) pi = this.presets[0]?.i ?? -1; if (pi < 0) throw new Error('SoundFont has no presets');
    const out = [], X = (a, b) => [Math.max(a?.[0] ?? 0, b?.[0] ?? 0), Math.min(a?.[1] ?? 127, b?.[1] ?? 127)];
    for (const pz of this.bags('pgen', this.pb, this.ph[pi].bag, this.ph[pi + 1].bag, 41)) {
      const ii = pz[41]; if (!this.ih[ii + 1]) continue;
      for (const g of this.bags('igen', this.ib, this.ih[ii].bag, this.ih[ii + 1].bag, 53)) {
        const s = this.sh[g[53]]; if (!s || s.type & 0x8000) continue;
        const [lo, hi] = X(pz[43], g[43]), [vlo, vhi] = X(pz[44], g[44]); if (lo > hi || vlo > vhi) continue;
        const G = (n, def) => (g[n] ?? def) + (pz[n] ?? 0), T = (n) => cents(Math.max(-12000, Math.min(8000, G(n, -12000)))), z3 = s.type & 16;
        const so = (g[0] || 0) + 32768 * (g[4] || 0), eo = (g[1] || 0) + 32768 * (g[12] || 0), lso = (g[2] || 0) + 32768 * (g[45] || 0), leo = (g[3] || 0) + 32768 * (g[50] || 0);
        const mode = (g[54] || 0) & 3, b0 = z3 ? 0 : s.s, sr = s.sr || 44100, off = so / sr;
        out.push({ sid: g[53], lo, hi, vlo, vhi, root: g[58] >= 0 ? g[58] : s.key < 128 ? s.key : 60, tune: s.corr + G(52, 0) + 100 * G(51, 0), scale: G(56, 100) / 100, off,
          end: eo ? ((z3 ? 0 : s.e - s.s) + eo) / sr : 0, loop: mode === 1 || mode === 3, ls: (s.ls - b0 + lso) / sr, le: (s.le - b0 + leo) / sr,
          gain: 10 ** (-(Math.max(0, G(48, 0)) * 0.4) / 200), pan: Math.max(-1, Math.min(1, G(17, 0) / 500)), excl: g[57] || 0,
          env: { dl: G(33, -12000) <= -11900 ? 0 : T(33), a: T(34), h: G(35, -12000) <= -11900 ? 0 : T(35), d: T(36), s: 10 ** (-Math.min(1000, Math.max(0, G(37, 0))) / 200), r: Math.max(0.01, T(38)) },
          fc: G(8, 13500), q: Math.max(0, G(9, 0)) / 10, fenv: G(11, 0), fa: T(26), fd: T(28), fs: 1 - Math.min(1000, Math.max(0, G(29, 0))) / 1000 });
      }
    }
    await Promise.all(out.map(async (z) => { z.buf = await this.sample(z.sid, decode); }));
    return out.filter((z) => z.buf);
  }
  sample(i, decode) {
    if (!this.buf.has(i)) this.buf.set(i, (async () => {
      const s = this.sh[i], [base, len] = this.c.smpl;
      if (s.type & 16) return decode(this.ab.slice(base + s.s, base + Math.min(len, s.e))).catch(() => { throw new Error('This browser cannot decode compressed SF3 samples. Use the SF2 version.'); });
      const n = Math.min(s.e, len >> 1) - s.s; if (n < 2) return null;
      const x = new Float32Array(n), p = base + s.s * 2; for (let k = 0; k < n; k++) x[k] = this.d.getInt16(p + k * 2, true) / 32768;
      const b = new AudioBuffer({ length: n, sampleRate: Math.max(8000, Math.min(96000, s.sr || 44100)), numberOfChannels: 1 }); b.copyToChannel(x, 0); return b;
    })());
    return this.buf.get(i);
  }
}

const KEY = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const key = (v) => { if (/^-?\d+$/.test(v)) return +v; const m = /^([a-g])([#b♯♭]?)(-?\d+)$/i.exec(v); return m ? KEY[m[1].toLowerCase()] + (m[2] === '#' || m[2] === '♯' ? 1 : m[2] ? -1 : 0) + (+m[3] + 1) * 12 : 60; };
/** files: Map(lowercase path -> Uint8Array). Returns zones. */
export async function readSfz(files, decode) {
  const main = [...files.keys()].filter((k) => k.endsWith('.sfz')).sort((a, b) => a.split('/').length - b.split('/').length || files.get(b).length - files.get(a).length)[0];
  if (!main) throw new Error('No .sfz file found');
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/') + 1) : '', td = new TextDecoder();
  const norm = (p) => { const o = []; for (const s of p.replace(/\\/g, '/').toLowerCase().split('/')) if (s === '..') o.pop(); else if (s && s !== '.') o.push(s); return o.join('/'); };
  const load = (p, depth = 0) => td.decode(files.get(p) || new Uint8Array()).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/#include\s+"([^"]+)"/g, (_, f) => (depth < 6 ? load(norm(dir + f), depth + 1) : ''));
  let txt = load(main); const defs = [];
  txt = txt.replace(/#define\s+(\$\w+)\s+(\S+)/g, (_, a, b) => (defs.push([a, b]), '')); for (const [a, b] of defs.sort((x, y) => y[0].length - x[0].length)) txt = txt.split(a).join(b);
  const lv = { global: {}, master: {}, group: {}, region: null, control: {} }, regs = []; let cur = lv.control;
  for (const m of txt.matchAll(/<(\w+)>|([\w]+)=([^\r\n]*?)(?=\s+\w+=|\s*<|\s*[\r\n]|\s*$)/g)) {
    if (m[1]) { const h = m[1]; if (h === 'global') { cur = lv.global = {}; lv.master = {}; lv.group = {}; } else if (h === 'master') { cur = lv.master = {}; lv.group = {}; } else if (h === 'group') cur = lv.group = {}; else if (h === 'region') { cur = {}; regs.push({ g: { ...lv.global, ...lv.master, ...lv.group }, r: cur }); } else if (h === 'control') cur = lv.control; else cur = {}; } else cur[m[2]] = m[3].trim();
  }
  const cache = new Map(), out = [], miss = new Set();
  for (const { g, r } of regs) {
    const o = { ...g, ...r }; if (!o.sample || o.sample.startsWith('*') || (o.trigger && o.trigger !== 'attack') || +(o.seq_position || 1) > 1 || +(o.lorand || 0) > 0) continue;
    const p = norm(dir + (lv.control.default_path || '') + o.sample), n = (k, d) => (o[k] != null && isFinite(+o[k]) ? +o[k] : d);
    let f = files.get(p); if (!f) { const base = p.split('/').pop(); const alt = [...files.keys()].find((k) => k.split('/').pop() === base); f = alt && files.get(alt); }
    if (!f) { miss.add(o.sample); continue; }
    if (!cache.has(p)) cache.set(p, decode(f.slice().buffer).catch(() => null)); const buf = await cache.get(p); if (!buf) { miss.add(o.sample); continue; }
    const k = o.key != null ? key(o.key) : null, sus = n('ampeg_sustain', 100) / 100, L = o.loop_mode || o.loopmode;
    const sr = buf.sampleRate, srcRate = wavRate(f) || sr;
    out.push({ buf, lo: k ?? (o.lokey != null ? key(o.lokey) : 0), hi: k ?? (o.hikey != null ? key(o.hikey) : 127), vlo: n('lovel', 0), vhi: n('hivel', 127), root: o.pitch_keycenter != null && o.pitch_keycenter !== 'sample' ? key(o.pitch_keycenter) : k ?? 60,
      tune: n('tune', n('pitch', 0)) + 100 * n('transpose', 0), scale: n('pitch_keytrack', 100) / 100, off: n('offset', 0) / srcRate, loop: (L === 'loop_continuous' || L === 'loop_sustain') && o.loop_end != null, ls: n('loop_start', 0) / srcRate, le: n('loop_end', 0) / srcRate,
      oneshot: L === 'one_shot', gain: 10 ** (n('volume', 0) / 20), pan: n('pan', 0) / 100, excl: n('off_by', 0) || n('group', 0) * (o.off_by != null ? 1 : 0), env: { dl: n('ampeg_delay', 0), a: Math.max(0.001, n('ampeg_attack', 0.001)), h: n('ampeg_hold', 0), d: Math.max(0.005, n('ampeg_decay', 0.1)), s: sus, r: Math.max(0.01, n('ampeg_release', 0.05)) },
      fc: o.cutoff != null ? 6900 + 1200 * Math.log2(n('cutoff', 20000) / 440) : 13500, q: n('resonance', 0), fenv: 0 });
  }
  if (!out.length) throw new Error(miss.size ? `SFZ samples not found (for example ${[...miss][0]}). Zip the .sfz together with its sample folder.` : 'The SFZ file has no playable regions');
  out.missing = miss.size; return out;
}
export function wavRate(u8) { return u8.length > 44 && u8[0] === 82 && u8[8] === 87 ? new DataView(u8.buffer, u8.byteOffset).getUint32(24, true) : 0; }
