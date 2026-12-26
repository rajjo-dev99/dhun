// Mixer: channel strips with inserts, sends, pan, fader and meters.
import { S, commit } from '../model.js';
import { E } from '../engine.js';
import { el, on, emit } from '../util.js';
import { FX, fxName } from '../effects.js';
import { knob, fader, meter, rerender, fmtVal, icon, btn } from './widgets.js';
import { toggleBtns, selectTrack, trackMenu, addMenu } from './timeline.js';
import { fxMenu, removeFx } from './devices.js';
import { font } from '../instruments.js';

let box, live = new Map();
export function mount(b) { box = b; on('change', draw); on('ui', draw); on('select', mark); on('strip', draw); on('mixlive', (id) => { const q = live.get(id), t = S.P.tracks.find((x) => x.id === id); if (q && t) { q.f.setValue(t.vol); q.p.setValue(t.pan); q.v.textContent = fmtVal(t.vol, 'dB'); } }); }
const mark = () => box.querySelectorAll('.strip').forEach((s) => s.classList.toggle('sel', s.dataset.t === S.selTrack));
const inserts = (owner, o) => el('div.ins', {}, o.inserts.map((i) => { const err = E.graph?.strip(owner)?.errors.get(i.id); return el(`div.in-slot${i.on ? '' : '.off'}${err ? '.err' : ''}`, {}, el('button.in-pw', { type: 'button', 'aria-label': (i.on ? 'Bypass ' : 'Enable ') + fxName(i), 'aria-pressed': i.on, onclick: (e) => { e.stopPropagation(); i.on = !i.on; commit('Bypass'); } }), el('button.in-nm', { type: 'button', text: fxName(i), title: err || 'Open ' + fxName(i), onclick: (e) => { e.stopPropagation(); if (owner !== 'master') selectTrack(owner); emit('devices', { owner, id: i.id }); }, oncontextmenu: (e) => { e.preventDefault(); removeFx(owner, i.id); } })); }), el('button.in-add', { type: 'button', 'aria-label': 'Add effect', title: 'Add effect', onclick: (e) => { e.stopPropagation(); fxMenu(owner, e.currentTarget); } }, icon('plus', 13)));
const name = (i) => (!i ? '' : i.presetName || i.preset || i.name || i.type);
function strip(t, buses) {
  const v = el('output.db', { text: fmtVal(t.vol, 'dB') }), upd = () => E.graph?.mix(S.P), p = knob({ label: '', min: -100, max: 100, def: 0, val: t.pan, unit: 'pan', size: 32, fk: t.id + 'mp', addr: { owner: t.id, key: 'pan' }, on: (x) => { t.pan = x; upd(); }, done: () => commit('Pan') }), f = fader({ val: t.vol, label: t.name + ' volume', fk: t.id + 'mv', addr: { owner: t.id, key: 'vol' }, on: (x) => { t.vol = x; v.textContent = fmtVal(x, 'dB'); upd(); }, done: () => commit('Volume') }); live.set(t.id, { f, p, v }); const lv = (i) => () => E.graph?.strips.get(t.id)?.level(i) || 0;
  const s = el(`div.strip${t.type === 'bus' ? '.bus' : ''}${t.id === S.selTrack ? '.sel' : ''}`, { 'data-t': t.id, style: { '--c': t.color } }, el('button.s-inst', { type: 'button', text: t.type === 'inst' ? name(t.inst) : t.type === 'bus' ? 'Bus' : t.input.ch === 'st' ? 'Input 1–2' : 'Input ' + t.input.ch, onclick: () => { selectTrack(t.id); emit('devices', { owner: t.id }); } }), inserts(t.id, t),
    el('div.sends', {}, t.type !== 'bus' && buses.map((b) => knob({ label: b.name, min: -60, max: 6, def: -60, val: t.sends[b.id] ?? -60, unit: 'dB', size: 28, fk: t.id + b.id, on: (x) => { if (x <= -60) delete t.sends[b.id]; else t.sends[b.id] = x; upd(); }, done: () => commit('Send') }))), el('div.s-pan', {}, p), el('div.s-tg', {}, toggleBtns(t)), el('div.s-f', {}, f, el('div.mt2', {}, meter(lv(0)), meter(lv(1)))), v, el('div.s-name', { text: t.name, title: t.name }));
  s.addEventListener('pointerdown', () => selectTrack(t.id)); s.oncontextmenu = (e) => { if (e.defaultPrevented) return; e.preventDefault(); trackMenu(t, e); }; return s;
}
function master() {
  const m = S.P.master, v = el('output.db', { text: fmtVal(m.vol, 'dB') }), lv = (i) => () => E.graph?.master.level(i) || 0;
  return el('div.strip.master', {}, el('div.s-inst.flat', { text: 'Stereo out' }), inserts('master', m), el('div.sends'), el('button.btn.sm', { type: 'button', text: 'Auto master', title: 'Listen to the song and set EQ, compression and loudness', onclick: () => emit('master') }), el('div.lu', { id: 'lufs', title: 'Loudness of the last half second. Streaming services aim for about −14.' }, 'loudness'), el('div.s-f', {}, fader({ val: m.vol, label: 'Master volume', fk: 'mastv', addr: { owner: 'master', key: 'vol' }, on: (x) => { m.vol = x; v.textContent = fmtVal(x, 'dB'); E.graph?.mix(S.P); emit('masterlive'); }, done: () => commit('Master volume') }), el('div.mt2', {}, meter(lv(0)), meter(lv(1)))), v, el('div.s-name', { text: 'Master' }));
}
function draw() { if (!box || !S.P) return; live.clear(); const b = S.P.tracks.filter((t) => t.type === 'bus'); rerender(box, () => el('div.mx', {}, el('div.mx-s', { 'data-scroll': '' }, S.P.tracks.map((t) => strip(t, b)), btn('mx-add', 'plus', 'Add track', (e) => addMenu(e.currentTarget))), master())); }

/** Short-term loudness on the master, from two K-weighting filters and an analyser. */
let K = null, avg = 0, n = 0; export function tick() { const o = document.getElementById('lufs'); if (!o || !o.offsetParent || !E.graph || ++n % 4) return; if (!K || K.g !== E.graph) { const c = E.ctx, a = new BiquadFilterNode(c, { type: 'highshelf', frequency: 1500, gain: 4 }), b = new BiquadFilterNode(c, { type: 'highpass', frequency: 38, Q: -6 }), an = new AnalyserNode(c, { fftSize: 4096 }); E.graph.master.out.connect(a); a.connect(b); b.connect(an); K = { g: E.graph, an, b: new Float32Array(4096) }; } K.an.getFloatTimeDomainData(K.b); let e = 0; for (const v of K.b) e += v * v; e = (e / 4096) * 2; avg += (e - avg) * 0.18; const L = -0.69 + 10 * Math.log10(avg + 1e-9); o.textContent = L < -60 ? '−∞ LUFS' : `${L.toFixed(1).replace('-', '−')} LUFS`; }
