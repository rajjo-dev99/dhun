// The Play panel: instruments you can play with fingers, a mouse or the computer keyboard.
// Every layout is a set of cells. Touch (any number of fingers) and typing both end in press() and lift().
import { S, saveSettings, selTrack } from '../model.js';
import * as EN from '../engine.js';
import { E } from '../engine.js';
import { el, on, isBlack, noteName, clamp, emit } from '../util.js';
import { btn, menu, toast } from './widgets.js';
import { keySelect } from './chords.js';
import { NOTES, pcs, diatonic, chordName, ROMAN, voice } from '../theory.js';
import { INSTRUMENTS, padNames, drumNotes } from '../instruments.js';
import { REAL, rangeOf } from '../real.js';
import { useInst } from './library.js';
import { addTrack } from './timeline.js';

const cfg = (S.settings.play ||= {}); cfg.by ||= {}; cfg.size ||= 1; cfg.vel ||= 0.8; cfg.keys ??= true;
let box, area, sus = false, shift = 0, pos = 0, rep = 0, inst = '', sig = '', cells = [], byCode = new Map(), lit = new Map(), again = false, status;
export const typing = { on: S.settings.typing };
export function setTyping(v) { typing.on = S.settings.typing = v; saveSettings(); emit('tool'); draw(true); }
const visible = () => !!box?.offsetParent;

// ---- which layouts suit which instrument ----
const NAMES = { keys: 'Keys', scale: 'In key', chords: 'Chords', strum: 'Strum', frets: 'Strings', pads: 'Pads' };
const LAY = { drum: ['pads', 'keys'], guitar: ['strum', 'frets', 'scale', 'keys'], bass: ['frets', 'scale', 'keys'], bowed: ['scale', 'frets', 'keys', 'chords'], lead: ['scale', 'keys'], keys: ['keys', 'scale', 'chords'] };
const GTR = [40, 45, 50, 55, 59, 64], TUNE = { Violin: [55, 62, 69, 76], 'Violin Section': [55, 62, 69, 76], 'Viola Section': [48, 55, 62, 69], 'Cello Section': [36, 43, 50, 57], Contrabass: [28, 33, 38, 43], 'String Orchestra': [36, 43, 50, 57, 62, 69, 76], Sitar: [48, 53, 60], Strumstick: [55, 62, 67], Tungna: [57, 62, 62, 69] };
function kind(i) {
  if (!i) return 'keys'; if (drumNotes(i)) return 'drum'; const n = i.preset || '', c = i.type === 'real' ? REAL[n]?.cat : '';
  if (c === 'Bass' || (i.type === 'synth' && /bass/i.test(n))) return 'bass'; if (c === 'Guitars' || (i.type === 'modelled' && /Guitar|Tungna/.test(n))) return 'guitar'; if (TUNE[n]) return 'bowed';
  return ['Brass', 'Woodwind', 'South Asia'].includes(c) || n === 'Bowed Psaltery' || /Bansuri|Lead/.test(n) ? 'lead' : 'keys';
}
const tuning = (i, k) => TUNE[i?.preset] || (k === 'bass' ? [28, 33, 38, 43] : GTR);
const target = () => { const t = selTrack(); return t?.type === 'inst' ? t : S.P.tracks.find((x) => x.type === 'inst' && x.arm) || null; };
const layoutOf = (k) => (LAY[k].includes(cfg.by[k]) ? cfg.by[k] : LAY[k][0]);
function range(i, k) { if (i?.type === 'real' && REAL[i.preset] && k !== 'drum') return rangeOf(i); return k === 'bass' ? [28, 55] : [36, 91]; }

// ---- sound ----
const hold = new Map(); // pitch -> how many fingers or keys hold it
function press(p, v) {
  if (p < 0 || p > 127) return; hold.set(p, (hold.get(p) || 0) + 1); v = clamp(v, 0.05, 1);
  if (!target()) { const a = S.P.tracks.find((t) => t.type === 'inst'); if (a) { S.selTrack = a.id; emit('select'); } else addTrack('inst'); }
  if (E.graph) return EN.noteOn(p, v); EN.start().then(() => E.graph.chain).then(() => E.graph.ready(20000)).then(() => { if (hold.get(p)) EN.noteOn(p, v); }).catch((e) => toast(e.message));
}
function lift(p) { const n = (hold.get(p) || 0) - 1; if (n > 0) hold.set(p, n); else { hold.delete(p); EN.noteOff(p); } }
const human = (v) => v * (0.95 + Math.random() * 0.1);
let bent = 0; const bend = (v) => { v = Math.abs(v) < 0.02 ? 0 : clamp(v, -1, 1); if (Math.abs(v - bent) > 0.012 || (!v && bent)) { bent = v; EN.control('pb', v); } };
const setSus = (v) => { sus = v; EN.sustain(v); area?.parentNode?.querySelector('.p-sus')?.setAttribute('aria-pressed', v); };

// Strings that ring: one note per string, the way a guitar works.
const ring = new Map(); let chord = null;
function pluck(s, p, v) { const o = ring.get(s); if (o) { clearTimeout(o.t); lift(o.p); } press(p, v); ring.set(s, { p, t: setTimeout(() => { if (ring.get(s)?.p === p) { ring.delete(s); lift(p); } }, 7000) }); const w = area?.querySelector(`[data-s="${s}"]`); if (w) { w.classList.remove('hit'); void w.offsetWidth; w.classList.add('hit'); } }
function damp(keep) { for (const [s, o] of [...ring]) if (!keep || keep[s] !== o.p) { clearTimeout(o.t); ring.delete(s); lift(o.p); } }
const seq = new Set(); function strum(c, up, v) { for (const t of seq) clearTimeout(t); seq.clear(); if (chord !== c) damp(c.frets); chord = c; let L = c.frets.map((p, s) => [s, p]).filter((x) => x[1] != null); if (up) L = L.reverse().slice(0, 4); L.forEach(([s, p], i) => { const go = () => pluck(s, p, human(v * (up ? 0.82 : 1) * (1 - i * 0.02))); if (!i) go(); else { const t = setTimeout(() => { seq.delete(t); go(); }, i * (up ? 11 : 14)); seq.add(t); } }); }
/** Lowest comfortable hand position that contains the whole chord, with its root in the bass. */
export function shape(notes, open) {
  const root = notes[0] % 12, set = new Set(notes.map((n) => n % 12)); let best = null, bs = 1e9;
  for (let at = 0; at < 9; at++) {
    const f = open.map((o) => { if (at < 3 && set.has(o % 12)) return 0; for (let x = Math.max(1, at); x <= at + 3; x++) if (set.has((o + x) % 12)) return x; return null; }); let bass = -1;
    for (let s = 0; s < Math.min(3, open.length); s++) { let x = null; if (at < 3 && open[s] % 12 === root) x = 0; else for (let y = Math.max(1, at); y <= at + 3; y++) if ((open[s] + y) % 12 === root) { x = y; break; } if (x != null) { bass = s; f[s] = x; break; } }
    const r = f.map((x, s) => (s < bass || x == null ? null : open[s] + x)), have = new Set(r.filter((x) => x != null).map((x) => x % 12)), miss = [...set].filter((x) => !have.has(x)).length, score = at * 1.1 + miss * 8 + (bass < 0 ? 12 : bass * 1.5) + r.filter((x) => x == null).length; if (score < bs) { bs = score; best = r; }
  } return best;
}

// ---- computer keyboard ---- by position on the keyboard, so every language layout works
const ROW = ['Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal', 'KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight', 'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote', 'KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash'].map((s) => s.split(' '));
const PIANO = 'KeyZ KeyS KeyX KeyD KeyC KeyV KeyG KeyB KeyH KeyN KeyJ KeyM KeyQ Digit2 KeyW Digit3 KeyE KeyR Digit5 KeyT Digit6 KeyY Digit7 KeyU KeyI Digit9 KeyO Digit0 KeyP BracketLeft'.split(' ');
const CAP = { Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=' }; let caps = null;
navigator.keyboard?.getLayoutMap?.().then((m) => { caps = m; draw(true); }).catch(() => {});
const cap = (c) => { const k = caps?.get(c); return k && /^[a-z0-9;'[\],./=-]$/i.test(k) ? k.toUpperCase() : CAP[c] || c.replace(/^Key|^Digit/, ''); };
const hasKeys = matchMedia('(hover:hover) and (pointer:fine)'); let typed = false; const labels = () => cfg.keys && (hasKeys.matches || typed);
const down = new Map();
export function keydown(e) {
  if (!(typing.on || (visible() && cfg.keys)) || e.ctrlKey || e.metaKey || e.altKey) return false; const c = e.code, k = kind(target()?.inst);
  if (c === 'ArrowLeft' || c === 'ArrowRight') { if (k === 'drum') return false; move(c === 'ArrowLeft' ? -1 : 1); return true; } if (c === 'ArrowDown') { if (!e.repeat && !down.has(c)) { down.set(c, () => setSus(false)); setSus(true); } return true; } if (c === 'ArrowUp') { if (!e.repeat && !down.has(c)) { down.set(c, () => EN.control('mod', 0)); EN.control('mod', 0.6); } return true; }
  if (!byCode.size) draw(true); const x = byCode.get(c); if (!x) return false; if (!typed) { typed = true; if (!hasKeys.matches) again = true; } if (!e.repeat && !down.has(c)) down.set(c, hit(x, human(e.shiftKey ? 1 : cfg.vel), true)); return true;
}
export function keyup(e) { const f = down.get(e.code); if (f) { down.delete(e.code); f(); flush(); } }
export function allOff() { for (const f of down.values()) f(); down.clear(); for (const f of ptr.values()) f.up(); ptr.clear(); damp(); for (const p of [...hold.keys()]) { hold.delete(p); EN.noteOff(p); } bend(0); }
addEventListener('blur', allOff); document.addEventListener('visibilitychange', () => { if (document.hidden) allOff(); });

/** Play one cell. Returns the function that ends it. */
function hit(x, v, key) {
  x.el?.classList.add('on'); let stop; const c = x.c;
  if (c.strum) { strum(c.strum, x.up, v); stop = () => { if (key && chord === c.strum && !sus) setTimeout(() => { if (chord === c.strum) damp(); }, 60); }; }
  else if (c.chord) { prevV = voice(c.chord, prevV); const L = prevV.slice(); for (const p of L) press(p, v * 0.9); stop = () => L.forEach(lift); }
  else if (c.s != null) { pluck(c.s, c.p, v); const p = c.p; stop = () => { const o = ring.get(c.s); if (o?.p === p) { clearTimeout(o.t); ring.delete(c.s); lift(p); } }; }
  else { const p = c.p; press(p, v); let t = 0; if (rep) { const step = () => { const d = (60 / S.P.tempo) * rep, now = E.ctx ? (E.playing ? EN.position() * (60 / S.P.tempo) : E.ctx.currentTime) : performance.now() / 1000; if (E.playing) t = setTimeout(tick, (d - (((now % d) + d) % d)) * 1000 || d * 1000); else { next = (next || now) + d; t = setTimeout(tick, Math.max(5, (next - now) * 1000)); } }; let next = 0; const tick = () => { lift(p); press(p, human(v)); step(); }; step(); } stop = () => { clearTimeout(t); lift(p); }; }
  return () => { x.el?.classList.remove('on'); stop(); };
}
let prevV = null;

// ---- fingers and mouse ----
const ptr = new Map(); const cellAt = (e) => { const x = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-c]'); return x && area.contains(x) ? cells[+x.dataset.c] : null; };
function force(e, x, how) { const r = x.el.getBoundingClientRect(); let v = how === 'pad' ? 1 - 0.45 * Math.min(1, Math.hypot((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5) * 1.7) : 0.4 + 0.62 * clamp((e.clientY - r.top) / r.height, 0, 1); if (e.pointerType === 'pen' && e.pressure > 0) v = 0.25 + 0.75 * e.pressure; return clamp(v * (cfg.vel / 0.8), 0.12, 1); }
function wire(lay, wob) {
  area.onpointerdown = (e) => {
    if (e.button > 0) return; e.preventDefault(); try { area.setPointerCapture(e.pointerId); } catch { /* finger already gone */ } ptr.get(e.pointerId)?.up(); let x = cellAt(e), f = null, x0 = e.clientX, y0 = e.clientY; const how = lay === 'pads' ? 'pad' : 'key';
    if (lay === 'strum' && !x?.head) return strings(e);
    const go = (n, ev) => { x = n; f = n ? hit({ c: n, el: n.el }, force(ev, n, how)) : null; x0 = ev.clientX; y0 = ev.clientY; bend(0); }; go(x, e);
    ptr.set(e.pointerId, { up: () => { f?.(); f = null; if (wob || lay === 'frets') bend(0); }, move: (m) => {
      if (lay === 'pads' || lay === 'chords' || lay === 'strum') return; const n = cellAt(m);
      if (lay === 'frets') { if (x) { const same = cells.find((q) => q.s === x.s && q.el.getBoundingClientRect().left <= m.clientX && q.el.getBoundingClientRect().right > m.clientX); if (same && same !== x) { f?.(); go(same, m); return; } bend(Math.max(0, Math.abs(m.clientY - y0) - 8) / 55); } else if (n) go(n, m); return; }
      if (n && n !== x) { const o = f; if (wob) { f = null; go(n, m); o?.(); } else { o?.(); go(n, m); } } else if (n && wob) { const d = m.clientX - x0; bend(Math.sign(d) * Math.max(0, Math.abs(d) - 5) / Math.max(40, n.el.clientWidth) * 0.7); }
    } });
  };
  area.onpointermove = (e) => { const p = ptr.get(e.pointerId); if (!p) return; const L = lay === 'strum' && e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]; for (const m of L) p.move(m); };
  area.onpointerup = area.onpointercancel = area.onlostpointercapture = (e) => { const p = ptr.get(e.pointerId); if (p) { ptr.delete(e.pointerId); p.up(); flush(); } }; area.oncontextmenu = (e) => e.preventDefault();
}
/** Swipe across the strings: each string sounds as the finger crosses it, faster is louder. */
function strings(e) {
  const g = area.querySelector('.strum-s'), r = g.getBoundingClientRect(), n = cells[0].strum.frets.length, H = cells.filter((c) => c.head), row = (y) => ((y - r.top) / r.height) * n - 0.5, col = (x) => H[clamp(Math.floor(((x - r.left) / r.width) * H.length), 0, H.length - 1)]; let y = row(e.clientY), at = e.timeStamp, c = col(e.clientX);
  const use = (k) => { if (chord !== k.strum) { damp(k.strum.frets); chord = k.strum; } H.forEach((h) => h.el.classList.toggle('cur', h === k)); c = k; }; use(c); const s0 = clamp(Math.round(y), 0, n - 1); const one = (s, v) => { const p = c.strum.frets[s]; if (p != null) pluck(s, p, human(v)); }; one(s0, cfg.vel * 0.85);
  let last = s0; ptr.set(e.pointerId, { up() {}, move: (m) => { const k = col(m.clientX); if (k !== c) use(k); const z = row(m.clientY), dt = Math.max(1, m.timeStamp - at), sp = Math.abs(z - y) / dt, v = clamp(0.5 + sp * 14, 0.5, 1) * (cfg.vel / 0.8), d = Math.sign(z - y); if (d) for (let s = d > 0 ? Math.ceil(y) : Math.floor(y); d > 0 ? s <= z : s >= z; s += d) if (s >= 0 && s < n && s !== last) { one(s, v); last = s; } if (last != null && Math.abs(z - last) > 0.6) last = null; y = z; at = m.timeStamp; } });
}

// ---- layouts ----
const add = (c) => { cells.push(c); c.el.dataset.c = cells.length - 1; for (const p of c.p != null ? [c.p] : []) { if (!lit.has(p)) lit.set(p, []); lit.get(p).push(c.el); } return c; };
const code = (k, c, up) => { if (k && !byCode.has(k)) { byCode.set(k, { c, el: c.el, up }); return labels() ? el('kbd', { text: cap(k) }) : null; } return null; };
const SA = ['Sa', 're', 'Re', 'ga', 'Ga', 'Ma', 'Ma♯', 'Pa', 'dha', 'Dha', 'ni', 'Ni'];
function keysCount(w) { return clamp(Math.floor(w / ((w < 760 ? 44 : 38) * cfg.size)), 5, 45); }
function drawKeys(w, h, i, k) {
  const W = keysCount(w), two = h > 400 && w < 620, [lo, hi] = range(i, k), span = (W * 12) / 7, mid = k === 'drum' ? 48 : clamp((lo + hi) / 2, lo + 6, hi - 6), wide = !two && span > 40, tb = clamp(Math.round((mid - 16) / 12) * 12 + shift * 12, 0, 96), inK = pcs(S.P.key), mark = inK.size < 12, names = k === 'drum' ? padNames(i) : null, tk = target()?.inst, sw = /South Asia/.test(REAL[tk?.preset]?.cat);
  // On a wide screen the piano stays still and only the part under the computer keys moves.
  let b0 = clamp(Math.round((mid - (two ? span : span / 2)) / 12) * 12 + (wide ? 0 : shift * 12), 0, 108); if (wide) { while (tb < b0) b0 -= 12; while (tb + 29 > b0 + span) b0 += 12; }
  const board = (base, first) => {
    const kb = el('div.kb', { 'aria-label': 'Piano keys' }), wh = []; for (let p = base; wh.length < W && p < 128; p++) if (!isBlack(p % 12)) wh.push(p); const u = 100 / wh.length;
    const mk = (p, cls, l, wd) => { const e = el('div.' + cls + (mark && inK.has(p % 12) ? '.in' : ''), { style: { left: l + '%', width: wd + '%' } }), c = add({ p, el: e }); e.append(...[first && code(PIANO[p - (wide ? tb : base)], c), el('span', { text: names ? names[p] || '' : sw && inK.has(p % 12) ? SA[(p - S.P.key.root + 120) % 12] : p % 12 === 0 ? noteName(p) : '' })].filter(Boolean)); kb.append(e); };
    wh.forEach((p, n) => mk(p, 'wk', n * u, u)); wh.forEach((p, n) => { if (isBlack((p + 1) % 12) && n < wh.length - 1) mk(p + 1, 'bk', (n + 1) * u - u * 0.31, u * 0.62); }); return kb;
  }; const step = Math.max(12, Math.floor(W / 7) * 12); return two ? el('div.kb2', {}, board(Math.min(108, b0 + step), false), board(b0, true)) : board(b0, true);
}
function drawScale(w, h, i, k) {
  const key = S.P.key, st = [...pcs(key)].map((x) => (x - key.root + 12) % 12).sort((a, b) => a - b), n = st.length, [lo, hi] = range(i, k), rows = h < 190 ? 2 : 3, mid = clamp((lo + hi) / 2, lo + 6, hi - 6), r0 = clamp(Math.round((mid - rows * 6 - key.root) / 12) * 12 + shift * 12, 0, 108) + key.root, g = el('div.sg', { style: { gridTemplateColumns: `repeat(${n + 1},minmax(0,1fr))` } }), sw = /South Asia|Nepal/.test(REAL[i?.preset]?.cat) || /Bansuri|Harmonium/.test(i?.preset || '');
  for (let r = rows - 1; r >= 0; r--) for (let c = 0; c <= n; c++) { const p = r0 + r * 12 + (c === n ? 12 : st[c]); if (p > 127) continue; const e = el('div.sc' + (c % n === 0 ? '.root' : ''), {}), x = add({ p, el: e }); e.append(...[code(ROW[(rows === 2 ? 2 : 3) - r][c], x), el('b', { text: sw ? SA[(p - key.root + 120) % 12] : NOTES[p % 12] }), el('small', { text: sw ? NOTES[p % 12] : String(Math.floor(p / 12) - 1) })].filter(Boolean)); g.append(e); } return g;
}
const chordList = () => { const D = diatonic(S.P.key); return [...D.map((c, n) => ({ ...c, r: ROMAN(c, n) })), { ...D[4], q: '7', r: ROMAN(D[4], 4) + '7' }]; };
function drawChords(w) {
  const D = diatonic(S.P.key), L = [...chordList(), { ...D[0], q: 'sus4', r: 'sus' }, { ...D[0], q: /^m/.test(D[0].q) ? 'm7' : 'maj7', r: '7th' }, { ...D[3], q: /^m/.test(D[3].q) ? '' : 'm', r: 'colour' }, { ...D[0], q: 'add9', r: 'add 9' }], n = w > 620 ? 4 : 3, g = el('div.sg.big', { style: { gridTemplateColumns: `repeat(${n},minmax(0,1fr))` } });
  L.forEach((c, x) => { const e = el('div.sc' + (x === 0 ? '.root' : '')), q = add({ chord: c, el: e }); e.append(...[code(ROW[1 + Math.floor(x / n)]?.[x % n], q), el('b', { text: chordName(c) }), el('small', { text: c.r })].filter(Boolean)); g.append(e); }); return g;
}
const CH = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], dim: [0, 3, 6], aug: [0, 4, 8] };
function drawStrum(w, h, i, k) {
  const T = tuning(i, k), g = el('div.strum'), hd = el('div.strum-h'), st = el('div.strum-s', { 'aria-label': 'Strings: swipe to strum' });
  chordList().forEach((c, n) => { const q = { root: c.root, q: c.q, frets: shape((CH[c.q] || CH['']).map((x) => x + c.root), T) }, e = el('div.sc'), x = add({ strum: q, head: true, el: e }); const a = code(ROW[2][n], x); code(ROW[1][n], x, true); e.append(...[a, el('b', { text: chordName(c) }), el('small', { text: c.r })].filter(Boolean)); hd.append(e); st.append(el('i.col', { style: { left: (n * 100) / 8 + '%', width: '12.5%' } })); });
  T.forEach((p, s) => st.append(el('div.str', { 'data-s': s, style: { top: ((s + 0.5) * 100) / T.length + '%' } }, el('i', { style: { height: (T.length - s) * 0.45 + 1 + 'px' } })))); g.append(hd, st); return g;
}
function drawFrets(w, h, i, k) {
  const T = tuning(i, k).slice(), N = clamp(Math.floor((w - 50) / (54 * cfg.size)), 5, 16), inK = pcs(S.P.key), g = el('div.frets', { style: { gridTemplateColumns: `44px repeat(${N},minmax(0,1fr))`, gridTemplateRows: `repeat(${T.length},minmax(0,1fr)) 18px` } }), R = Math.min(4, T.length); pos = clamp(pos, 0, 14);
  for (let s = T.length - 1; s >= 0; s--) for (let f = 0; f <= N; f++) { const p = T[s] + (f ? f + pos : 0), e = el('div.fr' + (f ? '' : '.open') + (p % 12 === S.P.key.root ? '.root' : inK.has(p % 12) && inK.size < 12 ? '.in' : ''), { 'data-s': f ? null : s }), x = add({ p, s, el: e }), line = T.length - 1 - s, kr = R === 4 ? line : line + 1; e.append(...[line < R ? code(ROW[kr]?.[f], x) : null, el('b', { text: NOTES[p % 12] })].filter(Boolean)); e.style.setProperty('--t', (T.length - s) * 0.4 + 1 + 'px'); g.append(e); }
  g.append(el('span')); for (let f = 1; f <= N; f++) { const n = f + pos; g.append(el('span.fn', { text: [3, 5, 7, 9, 12, 15, 17, 19].includes(n) || f === 1 ? n : '' })); } return g;
}
function drawPads(w, h, i) {
  const N = padNames(i) || {}, L = [48, 49, 50, 51, 44, 45, 46, 47, 40, 41, 42, 43, 36, 37, 38, 39], g = el('div.sg.pads4');
  L.forEach((p, n) => { const e = el('div.sc'), x = add({ p, el: e }); e.append(...[code(ROW[Math.floor(n / 4)][n % 4], x), el('b', { text: i?.pads?.[p]?.name || N[p] || noteName(p) })].filter(Boolean)); g.append(e); }); return g;
}
const DRAW = { keys: drawKeys, scale: drawScale, chords: drawChords, strum: drawStrum, frets: drawFrets, pads: drawPads };

// ---- the panel ----
function move(d) { const l = layoutOf(kind(target()?.inst)); if (l === 'chords' || l === 'strum') return; if (l === 'frets') pos = clamp(pos + d * 2, 0, 14); else shift = clamp(shift + d, -4, 4); draw(true); }
function picker(t) {
  const G = INSTRUMENTS(), cur = t?.inst?.presetName || t?.inst?.preset || t?.inst?.name || '', all = new Map(); let found = false; const s = el('select', { 'aria-label': 'Instrument', onchange: (e) => { const x = all.get(e.target.value); e.target.blur(); if (x) useInst(x).catch((q) => toast(q.message)); } });
  for (const [c, L] of Object.entries(G)) s.append(el('optgroup', { label: c }, L.map((x) => { const v = c + '|' + x.name, me = !found && x.name === cur && x.inst.type === t.inst.type; found ||= me; all.set(v, x.inst); return el('option', { value: v, text: x.name, selected: me }); }))); if (!found) s.prepend(el('option', { value: '', text: cur || 'Choose an instrument', selected: true })); return s;
}
function more(at, lay) {
  menu([['keys', 'frets'].includes(lay) && { text: 'Bigger keys', fn: () => size(1.18) }, ['keys', 'frets'].includes(lay) && { text: 'Smaller keys', fn: () => size(0.85) }, { text: 'Capture what I just played', ic: 'capture', fn: () => EN.captureMidi() }, { text: 'Computer keys also play with this panel closed', on: typing.on, fn: () => { setTyping(!typing.on); toast(typing.on ? 'Computer keys now always play notes. Press the same menu item to stop.' : 'Computer keys play only while this panel is open.'); } }, document.documentElement.requestFullscreen && { text: document.fullscreenElement ? 'Leave full screen' : 'Full screen', fn: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().then(() => screen.orientation?.lock?.('landscape')).catch(() => {})) }, { text: 'Stop all notes', fn: () => { allOff(); EN.panic(); } }].filter(Boolean), at);
}
const size = (k) => { cfg.size = clamp(cfg.size * k, 0.6, 2.4); saveSettings(); draw(true); };
const HELP = { keys: 'Z to M and Q to P play notes', scale: 'Every key is in tune with the song', chords: 'One key plays a whole chord', strum: 'A to K strum down, Q to I strum up', frets: 'Rows of keys are strings', pads: 'The 4 by 4 block of keys from 1 to V' };
const TOUCH = { keys: 'Touch lower on a key to play louder. Slide to glide.', scale: 'No wrong notes. Slide between notes, wiggle for vibrato.', chords: 'Hold a chord with one finger.', strum: 'Swipe across the strings, or tap a chord name.', frets: 'Slide along a string, or push it up or down to bend.', pads: 'Tap the middle of a pad to play louder.' };
function draw(must) {
  if (!box) return; if (ptr.size || down.size) { again = true; return; } const t = target(), i = t?.inst, k = kind(i), lay = layoutOf(k), id = (t?.id || '') + (i?.preset || i?.asset || ''); if (id !== inst) { inst = id; shift = 0; pos = 0; prevV = null; damp(); }
  const w = box.clientWidth || 900, h = (box.clientHeight || 260) - 46, z = JSON.stringify([id, i?.type, lay, S.P.key, Math.round(w / 12), Math.round(h / 24), shift, pos, labels(), sus, rep, i?.pads && Object.keys(i.pads).length]); if (!must && z === sig) return stat(); sig = z; again = false; cells = []; byCode = new Map(); lit = new Map();
  const wob = lay === 'scale' && (k === 'bowed' || k === 'lead'), body = DRAW[lay](w - 20, h, i, k), kb = labels(), noOct = k === 'drum' && lay === 'pads';
  area = el('div.play-a', { 'data-lay': lay }, body); wire(lay, wob); status = el('span.muted.p-st', { role: 'status' });
  box.replaceChildren(el('div.kb-bar', {}, LAY[k].length > 1 && el('div.seg', { role: 'group', 'aria-label': 'Layout' }, LAY[k].map((l) => el('button.txt', { type: 'button', 'aria-pressed': l === lay, text: NAMES[l], onclick: () => { cfg.by[k] = l; shift = 0; saveSettings(); allOff(); draw(true); } }))), picker(t),
    !noOct && lay !== 'chords' && lay !== 'strum' && el('div.seg', { role: 'group', 'aria-label': lay === 'frets' ? 'Hand position' : 'Octave' }, el('button.txt', { type: 'button', text: lay === 'frets' ? '◂' : '−', 'aria-label': lay === 'frets' ? 'Lower position' : 'Octave down', title: 'Left arrow key', onclick: () => move(-1) }), el('span.p-oc', { text: lay === 'frets' ? 'Fret ' + (pos + 1) : 'Octave' }), el('button.txt', { type: 'button', text: lay === 'frets' ? '▸' : '+', 'aria-label': lay === 'frets' ? 'Higher position' : 'Octave up', title: 'Right arrow key', onclick: () => move(1) })),
    k !== 'drum' && el('button.btn.sm.p-sus', { type: 'button', text: 'Sustain', title: 'Hold notes (down arrow)', 'aria-pressed': sus, onclick: () => setSus(!sus) }), lay === 'strum' && el('button.btn.sm', { type: 'button', text: 'Mute strings', onclick: () => damp() }),
    ['pads', 'keys', 'scale'].includes(lay) && el('label.inl', { title: 'Hold a pad or key to repeat it in time' }, 'Repeat', el('select', { 'aria-label': 'Repeat', onchange: (e) => { rep = +e.target.value; e.target.blur(); } }, [['Off', 0], ['1/8', 0.5], ['1/8T', 1 / 3], ['1/16', 0.25], ['1/16T', 1 / 6], ['1/32', 0.125]].map(([a, b]) => el('option', { value: b, text: a, selected: rep === b })))),
    k !== 'drum' && keySelect('inl'), el('label.inl', { title: 'How hard the notes are played' }, 'Strength', el('input.p-vel', { type: 'range', min: 0.3, max: 1, step: 0.05, value: cfg.vel, 'aria-label': 'Strength', oninput: (e) => { cfg.vel = +e.target.value; saveSettings(); }, onchange: (e) => e.target.blur() })),
    hasKeys.matches && el('button.btn.sm.wide-only', { type: 'button', text: 'Computer keys', title: 'Play with the computer keyboard while this panel is open', 'aria-pressed': cfg.keys, onclick: () => { cfg.keys = !cfg.keys; saveSettings(); draw(true); } }), btn('icon', 'more', 'More', (e) => more(e.currentTarget, lay))), area, el('div.p-ft', {}, status, el('span', { text: kb && hasKeys.matches ? `${HELP[lay]}.${k === 'drum' ? '' : (['chords', 'strum'].includes(lay) ? ' ' : ' ← → ' + (lay === 'frets' ? 'move the hand' : 'octave') + ', ') + '↓ sustain, ↑ vibrato.'} Shift plays louder.` : TOUCH[lay] })));
  for (const p of hold.keys()) lit.get(p)?.forEach((e) => e.classList.add('dn')); stat();
}
function flush() { if (again && !ptr.size && !down.size) draw(true); }
function stat() { if (!status) return; const t = target(), r = t && E.graph?.strips.get(t.id)?.inst, m = !r?.state || r.state === 'ok' ? '' : r.state === 'loading' ? `Loading sounds… ${Math.round(r.progress * 100)}%` : r.error || ''; if (status.textContent !== m) status.textContent = m; }
export function mount(b) {
  box = b; draw(true); on('change', () => { if (visible()) draw(); }); on('ui', () => { if (visible()) draw(); else if (ptr.size) allOff(); }); on('strip', stat); on('key', ({ p, on: o }) => lit.get(p)?.forEach((e) => e.classList.toggle('dn', o))); on('keys-clear', () => { hold.clear(); for (const L of lit.values()) L.forEach((e) => e.classList.remove('dn')); });
  if (window.ResizeObserver) new ResizeObserver(() => { if (visible()) draw(); }).observe(b);
}
