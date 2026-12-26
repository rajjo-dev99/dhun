// External MIDI keyboards through Web MIDI, with hot-plugging.
import * as EN from './engine.js';
import { emit, on } from './util.js';
import { S, commit } from './model.js';
import * as PM from './params.js';
let learn = null, lt;
on('learn', (a) => { learn = a; emit('toast', `Move a knob or slider on your MIDI device to control ${PM.label(a.owner, a.key)}.`); if (st !== 'on') connect(); });
on('unlearn', (a) => { const m = S.P.midiMap; for (const k of Object.keys(m)) if (m[k].owner === a.owner && m[k].key === a.key) delete m[k]; commit('Forget MIDI control'); });
let acc = null, st = 'off'; export const supported = () => typeof navigator.requestMIDIAccess === 'function'; export const state = () => st; export const inputs = () => (acc ? [...acc.inputs.values()].filter((i) => i.state === 'connected').map((i) => i.name || 'MIDI device') : []);
export async function connect(quiet) {
  if (acc) return true; if (!supported()) return false;
  try { acc = await navigator.requestMIDIAccess({ sysex: false }); st = 'on'; acc.onstatechange = (e) => { bind(); if (e.port?.type === 'input') { const c = e.port.state === 'connected'; if (seen.get(e.port.id) !== c) { seen.set(e.port.id, c); emit('toast', `${e.port.name || 'MIDI device'} ${c ? 'connected' : 'disconnected'}.`); if (!c) EN.panic(); } } emit('midi'); }; bind(); emit('midi'); try { localStorage.setItem('dhun.midi', '1'); } catch { /* ignore */ } return true; } catch (e) { st = 'denied'; if (!quiet) emit('toast', 'MIDI access was not allowed. Allow it in the browser’s site settings.'); return false; }
}
const seen = new Map(); function bind() { for (const i of acc.inputs.values()) { if (!seen.has(i.id)) seen.set(i.id, i.state === 'connected'); i.onmidimessage = msg; } }
/** Reconnect silently if the user connected before. */
export async function resume() { try { if (localStorage.getItem('dhun.midi') && supported()) { const p = await navigator.permissions?.query({ name: 'midi' }).catch(() => null); if (!p || p.state === 'granted') await connect(true); } } catch { /* optional */ } }
export function msg({ data: [s, a = 0, b = 0] }) { const t = s & 0xf0; if (s >= 0xf0) return; if (t === 0xb0 && a < 120 && a !== 64) { const id = (s & 15) + ':' + a; if (learn) { S.P.midiMap[id] = { ...learn }; emit('toast', `${PM.label(learn.owner, learn.key)} now follows controller ${a}.`); learn = null; commit('Learn MIDI control'); return; } const m = S.P.midiMap?.[id]; if (m) { const r = PM.resolve(m.owner, m.key); if (r) { const v = PM.fromNorm(r, b / 127); r.set(v); emit('param-live', { ...m, v }); emit('param-touch', { ...m, v }); clearTimeout(lt); lt = setTimeout(() => commit('MIDI control'), 600); } return; } } if (t === 0x90 && b) EN.noteOn(a, b / 127); else if (t === 0x80 || t === 0x90) EN.noteOff(a); else if (t === 0xe0) EN.control('pb', Math.max(-1, Math.min(1, ((b << 7) + a - 8192) / 8191))); else if (t === 0xb0) { if (a === 64) EN.sustain(b >= 64); else if (a === 1) EN.control('mod', b / 127); else if (a === 120 || a === 123) EN.panic(); } emit('midi-in', { n: t === 0x90 && b ? a : null }); }
