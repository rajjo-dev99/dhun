// Project model: plain JSON data, undo history, selection. Nothing here touches audio or the DOM.
import { uid, emit, clamp } from './util.js';

export const VERSION = 2;
export const COLORS = ['#ef6a5b', '#f2a541', '#e3c94a', '#8ecb5a', '#3fc1a5', '#4fb0e8', '#8f90f2', '#d57bd1', '#c4936a', '#8fa3ad'];

export const S = {
  P: null,                       // current project
  selTrack: null, selRegions: new Set(), selNotes: new Set(), editRegion: null,
  tool: 'select', snap: 0.25, ppb: 28, trackH: 72, view: 'arrange', lanes: true,
  settings: { countIn: 1, latencyMs: 0, theme: 'dark', inputDevice: '', outputDevice: '', latencyHint: 'interactive', typing: false, bits: 24, eco: 'auto', velCurve: 1 },
};
try { Object.assign(S.settings, JSON.parse(localStorage.getItem('dhun.settings') || '{}')); } catch { /* storage blocked */ }
export const saveSettings = () => { try { localStorage.setItem('dhun.settings', JSON.stringify(S.settings)); } catch { /* ignore */ } };

export function newTrack(type, o = {}) {
  const n = S.P ? S.P.tracks.filter((t) => t.type === type).length + 1 : 1;
  const idx = S.P ? S.P.tracks.filter((t) => t.type !== 'bus').length : 0;
  return {
    id: uid(), type, name: { audio: 'Audio ', inst: 'Instrument ', bus: 'Bus ' }[type] + n,
    color: type === 'bus' ? '#8fa3ad' : COLORS[idx % 9], vol: 0, pan: 0, mute: false, solo: false, arm: false, mon: false,
    input: { device: '', ch: '1' }, inst: type === 'inst' ? { type: 'real', preset: 'Concert Grand', art: 'Normal', params: {} } : null,
    inserts: [], midifx: [], sends: {}, regions: [], clips: {}, auto: { vol: [], pan: [] }, lane: '', frozen: null, ...o,
  };
}
export function newProject(name = 'Untitled') {
  const keep = S.P; S.P = null; // track numbering starts fresh
  const p = {
    v: VERSION, id: uid(), name, tempo: 110, sig: [4, 4], tracks: [], loop: { on: false, s: 0, e: 16 }, key: { root: 0, scale: 'major' }, chords: [], markers: [], launchQ: 4, midiMap: {},
    scenes: Array.from({ length: 8 }, (_, i) => ({ id: 's' + (i + 1), name: 'Scene ' + (i + 1) })),
    master: { vol: 0, inserts: [{ id: uid(), type: 'limiter', on: true, params: {} }] }, assets: {},
  };
  const rev = newTrack('bus', { name: 'Reverb', inserts: [{ id: uid(), type: 'reverb', on: true, params: { mix: 100 } }] });
  const dly = newTrack('bus', { name: 'Delay', inserts: [{ id: uid(), type: 'delay', on: true, params: { mix: 100 } }] });
  p.tracks.push(rev, dly); S.P = keep;
  return p;
}
/** Bring older or damaged project files up to the current shape. */
export function migrate(p) {
  if (!p || !Array.isArray(p.tracks)) throw new Error('This is not a Dhun project.');
  if ((p.v || 0) > VERSION) throw new Error('This project was made with a newer version of Dhun.');
  const base = newProject(p.name);
  p = { ...base, ...p, v: VERSION, scenes: p.scenes?.length ? p.scenes : base.scenes, master: { ...base.master, ...(p.master || {}) } };
  p.tempo = clamp(+p.tempo || 110, 20, 300);
  p.tracks = p.tracks.map((t) => {
    const d = newTrack(['audio', 'inst', 'bus'].includes(t.type) ? t.type : 'audio');
    const m = { ...d, ...t, input: { ...d.input, ...(t.input || {}) }, auto: { ...d.auto, ...(t.auto || {}) } };
    m.regions = (t.regions || []).filter((r) => r && isFinite(r.start));
    return m;
  });
  return p;
}

// ---- history (snapshot based: a project is small, audio lives outside it) ----
let undoS = [], redoS = [], last = '';
const strip = () => JSON.stringify(S.P);
export function setProject(p) {
  S.P = p; undoS = []; redoS = []; last = strip();
  S.selRegions.clear(); S.selNotes.clear(); S.editRegion = null;
  S.selTrack = (p.tracks.find((t) => t.type !== 'bus') || p.tracks[0])?.id || null;
  emit('project'); emit('change', { all: true });
}
export function commit(label = '') {
  syncLinks(); const now = strip();
  if (now !== last) { undoS.push(last); if (undoS.length > 150) undoS.shift(); redoS = []; last = now; }
  emit('change', { label });
}
/** Linked regions share their notes, like a pattern used in several places. The one that changed wins. */
const linkSig = new Map(), content = (r) => JSON.stringify([r.notes, r.ctl, r.swing, r.drummer]);
function syncLinks() {
  const g = new Map(); for (const t of S.P.tracks) for (const r of [...t.regions, ...Object.values(t.clips || {})]) if (r.link) (g.get(r.link) || g.set(r.link, []).get(r.link)).push(r);
  for (const [k, list] of g) {
    if (list.length < 2) { linkSig.delete(k); continue; } const prev = linkSig.get(k), sg = list.map(content), i = Math.max(0, sg.findIndex((x) => x !== prev)), src = list[i];
    list.forEach((r, j) => { if (sg[j] !== sg[i]) { const c = structuredClone({ notes: src.notes, ctl: src.ctl || [], swing: src.swing, drummer: src.drummer }); Object.assign(r, c); } }); linkSig.set(k, sg[i]);
  }
}
/** Switch a region to another take, keeping any trimming or splits. */
export function chooseTake(r, i) { const sh = r.off - r.takes[r.take || 0].off, k = r.takes[i]; r.take = i; r.asset = k.asset; r.off = Math.max(0, k.off + sh); }
/** Loop length in beats of a session clip. */
export const clipLen = (c, P = S.P) => (c.kind === 'midi' ? c.len : Math.max(1, Math.round((c.dur * P.tempo) / 60)));
function jump(from, to) {
  if (!from.length) return false;
  to.push(last); last = from.pop();
  S.P = JSON.parse(last);
  const ids = new Set(S.P.tracks.flatMap((t) => [...t.regions, ...Object.values(t.clips || {})].map((r) => r.id)));
  for (const id of [...S.selRegions]) if (!ids.has(id)) S.selRegions.delete(id);
  if (S.editRegion && !ids.has(S.editRegion)) S.editRegion = null;
  S.selNotes.clear();
  if (!track(S.selTrack)) S.selTrack = S.P.tracks[0]?.id || null;
  emit('change', { all: true });
  return true;
}
export const undo = () => jump(undoS, redoS);
export const redo = () => jump(redoS, undoS);

// ---- queries ----
export const track = (id) => S.P?.tracks.find((t) => t.id === id);
export const selTrack = () => track(S.selTrack);
export const spb = (P = S.P) => 60 / P.tempo;
export const barLen = (P = S.P) => (P.sig[0] * 4) / P.sig[1];
export const rLen = (r, P = S.P) => (r.kind === 'midi' ? r.len : r.dur / spb(P));
export function findRegion(id) {
  for (const t of S.P.tracks) { const r = t.regions.find((x) => x.id === id); if (r) return { t, r }; const c = Object.entries(t.clips || {}).find(([, x]) => x.id === id); if (c) return { t, r: c[1], scene: c[0] }; }
  return null;
}
export const projectEnd = (P = S.P) => P.tracks.reduce((m, t) => Math.max(m, ...t.regions.map((r) => r.start + rLen(r, P))), 0);
export const snapB = (b, dir = 0) => { const s = S.snap; if (!s) return b; return (dir < 0 ? Math.floor(b / s + 1e-6) : dir > 0 ? Math.ceil(b / s - 1e-6) : Math.round(b / s)) * s; };
export function insertByOwner(owner) { return owner === 'master' ? S.P.master : track(owner); }

// ---- region edits ----
export const cloneRegion = (r, o = {}) => ({ ...structuredClone(r), id: uid(), ...o });
export function splitRegion(t, r, b) {
  const rel = b - r.start, L = rLen(r);
  if (rel <= 0.001 || rel >= L - 0.001) return null;
  const right = cloneRegion(r, { start: b });
  if (r.kind === 'midi') {
    right.len = L - rel; right.notes = []; const left = [];
    for (const n of r.notes) {
      if (n.t >= rel) right.notes.push({ ...n, t: n.t - rel });
      else left.push({ ...n, d: Math.min(n.d, rel - n.t) });
    }
    right.ctl = (r.ctl || []).filter((c) => c.t >= rel).map((c) => ({ ...c, t: c.t - rel }));
    r.ctl = (r.ctl || []).filter((c) => c.t < rel);
    r.notes = left; r.len = rel;
  } else {
    const s = rel * spb();
    right.off = r.off + s; right.dur = r.dur - s; right.fi = 0; r.dur = s; r.fo = 0;
    r.fi = Math.min(r.fi || 0, r.dur); right.fo = Math.min(right.fo || 0, right.dur);
  }
  t.regions.push(right);
  return right;
}
/** Clear a time range on a track (used when recording audio over existing audio). */
export function cutRange(t, a, b) {
  for (const r of [...t.regions]) {
    let s = r.start, e = s + rLen(r);
    if (e <= a || s >= b) continue;
    let mid = r;
    if (s < a) mid = splitRegion(t, r, a) || r;
    if (mid.start + rLen(mid) > b) splitRegion(t, mid, b);
    if (mid.start >= a - 1e-6 && mid.start < b) t.regions = t.regions.filter((x) => x !== mid);
  }
}
/** Assets referenced by the current project (for export and cleanup). */
export function usedAssets(P = S.P) {
  const out = new Set();
  const walk = (o) => { if (!o || typeof o !== 'object') return; for (const [k, v] of Object.entries(o)) { if (k === 'asset' && typeof v === 'string') out.add(v); else if (typeof v === 'object') walk(v); } };
  walk(P.tracks); walk(P.master);
  return out;
}
