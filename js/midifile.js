// Standard MIDI File reader and writer.
export function parseMidi(ab) {
  const d = new DataView(ab); let p = 0;
  const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
  if (d.byteLength < 14 || str(4) !== 'MThd') throw new Error('Not a MIDI file');
  const hl = d.getUint32(p); p += 4; const ntr = d.getUint16(p + 2), div = d.getUint16(p + 4); p += hl;
  if (div & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported');
  const out = { tempo: null, sig: null, tracks: [] };
  for (let k = 0; k < ntr && p + 8 <= d.byteLength; k++) {
    const id = str(4), len = d.getUint32(p); p += 4; const end = Math.min(d.byteLength, p + len);
    if (id !== 'MTrk') { p = end; continue; }
    const vl = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 127); } while (b & 128); return v; };
    let t = 0, st = 0, name = ''; const ch = {};
    const C = (c) => (ch[c] ||= { notes: [], ctl: [], on: {}, ped: false, held: [], prog: 0 });
    while (p < end) {
      t += vl(); let b = d.getUint8(p); if (b & 128) { p++; if (b < 0xf0) st = b; } else b = st;
      const T = t / div;
      if (b === 0xff) {
        const ty = d.getUint8(p++), l = vl();
        if (ty === 0x51 && out.tempo == null) out.tempo = 6e7 / ((d.getUint8(p) << 16) | d.getUint16(p + 1));
        if (ty === 0x58 && !out.sig) out.sig = [d.getUint8(p), 1 << d.getUint8(p + 1)];
        if (ty === 3 && !name) { name = str(l); continue; }
        p += l; if (ty === 0x2f) break;
      } else if (b === 0xf0 || b === 0xf7) p += vl();
      else {
        const c = b & 15, ty = b >> 4, o = C(c), a = d.getUint8(p++), v = ty === 12 || ty === 13 ? 0 : d.getUint8(p++);
        const off = (n) => { n.d = Math.max(0.01, T - n.t); };
        if (ty === 9 && v) { if (o.on[a]) off(o.on[a]); const n = { p: a, v: v / 127, t: T, d: 0.25 }; o.on[a] = n; o.notes.push(n); }
        else if (ty === 8 || ty === 9) { const n = o.on[a]; if (n) { if (o.ped) o.held.push(n); else off(n); delete o.on[a]; } }
        else if (ty === 11 && a === 64) { o.ped = v >= 64; if (!o.ped) { o.held.forEach(off); o.held = []; } }
        else if (ty === 11 && a === 1) o.ctl.push({ t: T, k: 'mod', v: v / 127 });
        else if (ty === 14) o.ctl.push({ t: T, k: 'pb', v: ((v << 7) + a - 8192) / 8192 });
        else if (ty === 12) o.prog = a;
      }
    }
    p = end;
    for (const [c, o] of Object.entries(ch)) if (o.notes.length) out.tracks.push({ name: name || `Channel ${+c + 1}`, ch: +c, prog: o.prog, notes: o.notes, ctl: o.ctl });
  }
  return out;
}
export function writeMidi({ tempo, sig, tracks }) {
  const D = 480, vl = (n) => { const a = [n & 127]; while ((n >>= 7)) a.unshift((n & 127) | 128); return a; };
  const s = (t) => [...new TextEncoder().encode(t)], u32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  const chunk = (b) => [...s('MTrk'), ...u32(b.length), ...b];
  const us = Math.round(6e7 / tempo);
  let out = [...s('MThd'), 0, 0, 0, 6, 0, 1, 0, tracks.length + 1, D >> 8, D & 255,
    ...chunk([0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x58, 4, sig[0], Math.log2(sig[1]), 24, 8, 0, 0xff, 0x2f, 0])];
  tracks.forEach((t, i) => {
    const c = t.drum ? 9 : (i % 15) + (i % 15 >= 9 ? 1 : 0), ev = [];
    for (const n of t.notes) { ev.push([n.t, 1, [0x90 | c, n.p, Math.max(1, Math.round(n.v * 127))]], [n.t + n.d, 0, [0x80 | c, n.p, 0]]); }
    for (const e of t.ctl || []) { if (e.k === 'mod') ev.push([e.t, 0, [0xb0 | c, 1, Math.round(e.v * 127)]]); else { const v = Math.min(16383, Math.round((e.v + 1) * 8192)); ev.push([e.t, 0, [0xe0 | c, v & 127, v >> 7]]); } }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const nm = s(t.name || ''), b = [0, 0xff, 3, ...vl(nm.length), ...nm]; let last = 0;
    for (const [T, , m] of ev) { const k = Math.max(last, Math.round(T * D)); b.push(...vl(k - last), ...m); last = k; }
    b.push(0, 0xff, 0x2f, 0); out = out.concat(chunk(b));
  });
  return new Uint8Array(out);
}
