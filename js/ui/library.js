// Library: built-in instruments and effects, and everything the user imported.
import { S, selTrack, usedAssets } from '../model.js';
import * as EN from '../engine.js';
import { E } from '../engine.js';
import * as A from '../assets.js';
import { el, on, emit, fmtBytes } from '../util.js';
import { INSTRUMENTS, SYNTHS, font, drumNotes } from '../instruments.js';
import { sizeOf, haveSounds, loadAll, totalBytes } from '../real.js';
import { CREDITS } from '../credits.js';
import * as FD from '../folder.js';
import { FX } from '../effects.js';
import { icon, btn, menu, toast, confirmBox, rerender, dialog, busy } from './widgets.js';
import { addTrack } from './timeline.js';
import { setInst, addFx, addMfx } from './devices.js';
import { MFX } from '../midifx.js';
import { STYLES } from '../drummer.js';

let box, tab = 'inst', q = '', open = new Set(['Keys', 'Strings', 'South Asia', 'Drums', 'Nepal', 'MIDI effects']), prev = null;
export function mount(b) { box = b; on('assets', draw); on('sounds', draw); on('select', draw); on('change', () => mark()); draw(); }
export async function useInst(inst, fresh) { let t = selTrack(); if (fresh || t?.type !== 'inst') t = addTrack('inst', { name: inst.presetName || inst.preset || inst.name, inst: structuredClone(inst) }); else setInst(t, inst); await EN.ensure(); await E.graph.chain; const st = E.graph.strips.get(t.id), rt = st?.inst; if (rt?.ready) { await rt.ready.catch(() => {}); draw(); } if (!E.playing && rt && st.inst === rt && t.inst.preset === inst.preset) EN.audition(t.id, drumNotes(inst) ? 36 : 60, 0.75, 0.6); mark(); return t; }
const match = (n) => !q || n.toLowerCase().includes(q); const drag = (d) => ({ draggable: 'true', ondragstart: (e) => { e.dataTransfer.setData('application/x-dhun', JSON.stringify(d)); e.dataTransfer.effectAllowed = 'copy'; } });
const item = (name, ic, fn, o = {}) => el('div.li', {}, el('button.li-b', { type: 'button', 'data-n': name, onclick: fn, title: o.title || name, ...(o.drag ? drag(o.drag) : {}) }, icon(ic, 15), el('span', { text: name }), o.note && el('small', { text: o.note })), o.more);
const group = (name, items) => { if (!items.length) return null; const op = q || open.has(name); return el('div.lg', {}, el('button.lg-h', { type: 'button', 'aria-expanded': !!op, onclick: () => { open.has(name) ? open.delete(name) : open.add(name); draw(); } }, icon('chev', 14), name), op && el('div', {}, items)); };
function mark() { const t = selTrack(), n = t?.inst?.presetName || t?.inst?.preset || t?.inst?.name; box?.querySelectorAll('.li-b').forEach((b) => b.classList.toggle('cur', tab === 'inst' && b.dataset.n === n)); }
export async function preview(id) { await EN.ensure(); if (prev) { try { prev.s.stop(); } catch { /* ended */ } const same = prev.id === id; prev = null; draw(); if (same) return; } const b = await A.buffer(id).catch((e) => toast(e.message)); if (!b) return; const s = new AudioBufferSourceNode(E.ctx, { buffer: b }); s.connect(E.ctx.destination); s.start(); prev = { s, id }; draw(); s.onended = () => { if (prev?.s === s) { prev = null; draw(); } }; }
function files() {
  const L = A.listAssets().filter((a) => !a.hidden && match(a.name)), K = { sf2: ['SoundFonts', 'keys'], sfz: ['Sample instruments', 'keys'], plug: ['Plugins', 'plug'], audio: ['Audio', 'wave'] }, by = { sf2: [], sfz: [], plug: [], audio: [] };
  for (const a of L) {
    const more = btn('icon.tiny', 'more', 'Options for ' + a.name, (e) => menu([a.kind === 'audio' && { text: 'Add to timeline', fn: () => emit('place', { asset: a.id }) }, a.kind === 'audio' && { text: 'Use as sampler instrument', fn: () => useInst({ type: 'sampler', preset: a.name.replace(/\.[^.]+$/, ''), params: {}, zones: [{ asset: a.id, root: 60, lo: 0, hi: 127 }] }, true) }, { text: 'Save to device', ic: 'export', fn: () => emit('save-asset', a.id) }, { text: 'Delete', danger: true, ic: 'trash', fn: async () => { if (await confirmBox('Delete ' + a.name + '?', usedAssets().has(a.id) ? 'This project uses it. Tracks that need it will fall silent. This cannot be undone.' : 'Other saved projects may use it. This cannot be undone.', 'Delete', true)) A.removeAsset(a.id); } }], e.currentTarget), { s: 14 }), nt = fmtBytes(a.size || 0);
    if (a.kind === 'sf2') { const op = open.has(a.id); by.sf2.push(item(a.name, 'keys', () => { op ? open.delete(a.id) : open.add(a.id); draw(); }, { more, note: nt })); if (op) { const d = el('div.sf-l', {}, el('p.muted', { text: 'Reading presets…' })); by.sf2.push(d); font(a.id).then((f) => d.replaceChildren(...f.presets.map((p) => item(p.name, p.bank === 128 ? 'drum' : 'keys', () => useInst({ type: 'sf2', asset: a.id, bank: p.bank, program: p.prog, presetName: p.name, params: {} }), {})))).catch((e) => d.replaceChildren(el('p.muted', { text: e.message }))); } }
    else if (a.kind === 'sfz') by.sfz.push(item(a.name, 'keys', () => useInst({ type: 'sfz', asset: a.id, name: a.name, params: {} }), { more, note: nt })); else if (a.kind === 'audio') by.audio.push(item(a.name, prev?.id === a.id ? 'stop' : 'wave', () => preview(a.id), { more, note: nt, drag: { asset: a.id }, title: 'Click to listen, drag to the timeline' })); else for (const p of a.plugins || []) by.plug.push(item(p.name, 'plug', () => (p.type === 'instrument' ? useInst({ type: 'plugin', kind: a.kind, asset: a.id, entry: p.entry, name: p.name, params: {} }) : addFx(S.selTrack, { type: 'plugin', kind: a.kind, asset: a.id, entry: p.entry, name: p.name })), { more, note: p.type === 'instrument' ? 'instrument' : 'effect' }));
  }
  return [el('div.lib-act', {}, el('button.btn.main', { type: 'button', onclick: () => emit('import') }, icon('import', 15), 'Upload files'), el('button.btn', { type: 'button', onclick: () => emit('vst') }, 'Use a VST')), !A.listAssets().length && el('p.muted.pad', { text: 'Upload plugins, SoundFonts, SFZ instruments, samples, MIDI files or audio. You can also drop them anywhere in Dhun.' }), ...Object.entries(K).map(([k, [n]]) => { if (by[k].length) open.has('x' + n) || (open.add('x' + n), open.add(n)); return group(n, by[k]); })];
}
const SEC = { Keys: 'Recorded instruments', Nepal: 'Made by Dhun' };
function instruments() {
  const out = []; for (const [c, l] of Object.entries(INSTRUMENTS())) { const syn = SYNTHS.includes(c), g = group(c, l.filter((x) => match(x.name) || match(c)).map((x) => item(x.name, drumNotes(x.inst) ? 'drum' : 'keys', () => useInst(x.inst), { drag: { inst: x.inst }, note: !syn && !FD.native && !haveSounds(x.inst) ? fmtBytes(sizeOf(x.inst)) : null, title: syn ? x.name : x.name + ', recorded from the real instrument' }))); if (!g) continue; if (SEC[c] && !q) out.push(el('h3.lib-s', { text: SEC[c] })); out.push(g); }
  if (!q) out.push(el('div.lib-ft', {}, !FD.native && el('button.btn.sm', { type: 'button', onclick: offline }, 'Save all sounds for offline use'), el('button.btn.sm', { type: 'button', onclick: credits }, 'Sound credits'))); return out;
}
async function offline() { if (!(await confirmBox('Save all sounds?', `Recorded instruments normally download when you first use them. This saves all of them now (${fmtBytes(totalBytes())}) so every instrument works without internet.`, 'Save'))) return; try { await busy('Saving sounds…', loadAll); toast('All sounds are saved on this device.'); } catch (e) { toast(e.message); } }
export function credits() { dialog('Sound credits', el('div.cred', {}, el('p', { text: 'The recorded instruments come from musicians and studios who share their work. Dhun trimmed, tuned, levelled, looped and compressed the recordings.' }), Object.values(CREDITS).map((c) => el('p', {}, el('strong', { text: c.what }), el('br'), c.who + '. ' + c.lic + '. ', el('a', { href: c.url, target: '_blank', rel: 'noopener', text: 'Source' })))), {}); }
function draw() {
  if (!box) return; rerender(box, () => { const body = tab === 'inst' ? instruments() : tab === 'fx' ? Object.entries(Object.entries(FX).reduce((o, [k, f]) => ((o[f.cat] ||= []).push([k, f]), o), {})).map(([c, l]) => { open.has('f' + c) || (open.add('f' + c), open.add(c)); return group(c, l.filter(([, f]) => match(f.name)).map(([k, f]) => item(f.name, 'rack', () => addFx(S.selTrack, { type: k })))); }) : files();
    if (tab === 'fx') body.unshift(group('MIDI effects', Object.entries(MFX).filter(([, f]) => match(f.name)).map(([k, f]) => item(f.name, 'beat', () => addMfx(S.selTrack, k)))));
    const T = [['inst', 'keys', 'Instruments'], ['fx', 'rack', 'Effects'], ['my', 'folder', 'My files']];
    return [el('div.lib-rail', { role: 'tablist', 'aria-orientation': 'vertical' }, T.map(([k, ic, l]) => el('button', { type: 'button', role: 'tab', 'aria-selected': tab === k, 'aria-label': l, title: l, 'data-fk': 'lt' + k, onclick: () => { const same = tab === k; tab = k; draw(); emit('lib-tab', same); } }, icon(ic, 20)))), el('div.lib-main', {}, el('h2', { text: T.find((x) => x[0] === tab)[2] }), el('input.text.search', { type: 'search', placeholder: 'Search', 'aria-label': 'Search library', value: q, 'data-fk': 'ls', oninput: (e) => { q = e.target.value.toLowerCase().trim(); const s = e.target.selectionStart; draw(); const n = box.querySelector('.search'); n.focus(); try { n.setSelectionRange(s, s); } catch { /* type=search */ } } }), el('div.lib-l', { 'data-scroll': '' }, body))]; }); mark();
}
on('library', (t) => { tab = t; draw(); });
