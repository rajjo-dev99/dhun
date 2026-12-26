// The "Dhun" folder on the user's device (Chrome, Edge and other browsers with the File System Access API).
//   Dhun/<Project name>/project.json      the arrangement
//   Dhun/<Project name>/files/…           recordings, samples, SoundFonts and plugins it uses
//   Dhun/Exports/…                        finished songs
// Browsers without this API keep projects in browser storage and use .dhun file downloads instead.
import * as DB from './storage.js';
import * as A from './assets.js';
import { safeName, emit } from './util.js';
import { usedAssets } from './model.js';

// ---- Windows and Mac apps: the same interface, backed by the program's own file access ----
export const native = document.documentElement.dataset.native || ''; export let nativePath = '';
const api = async (p, o = {}) => { const r = await fetch('api/' + p, { ...o, headers: { 'X-Dhun': '1' } }); if (!r.ok) throw Object.assign(new Error(r.status === 404 ? 'Not found' : (await r.text()).trim() || 'File error ' + r.status), { name: r.status === 404 ? 'NotFoundError' : 'Error' }); return r; }, enc = encodeURIComponent;
class NFile { constructor(p, name) { this.kind = 'file'; this.p = p; this.name = name; } async getFile() { const b = await (await api('file?path=' + enc(this.p))).arrayBuffer(); return { arrayBuffer: async () => b, text: async () => new TextDecoder().decode(b) }; } async createWritable() { const parts = [], p = this.p; return { async write(d) { parts.push(d); }, async close() { await api('file?path=' + enc(p), { method: 'PUT', body: new Blob(parts) }); }, async abort() {} }; } }
class NDir {
  constructor(p, name) { this.kind = 'directory'; this.p = p; this.name = name; } sub(n) { return this.p ? this.p + '/' + n : n; }
  async getDirectoryHandle(n, o = {}) { await api('ls?path=' + enc(this.sub(n)), { method: o.create ? 'POST' : 'GET' }); return new NDir(this.sub(n), n); } async getFileHandle(n) { return new NFile(this.sub(n), n); } async removeEntry(n) { await api('file?path=' + enc(this.sub(n)), { method: 'DELETE' }); }
  async *entries() { for (const e of await (await api('ls?path=' + enc(this.p))).json()) yield [e.name, e.dir ? new NDir(this.sub(e.name), e.name) : new NFile(this.sub(e.name), e.name)]; } async *keys() { for await (const [k] of this.entries()) yield k; }
}
export const openNative = () => api('open', { method: 'POST' });

let root = null, saved = null; // root: ready to use. saved: remembered but needs a click to unlock.
const names = new Map();       // project id -> folder name
export const supported = () => !!native || typeof window.showDirectoryPicker === 'function';
export const ready = () => !!root;
export const remembered = () => !!saved && !root;

export async function init() {
  if (native) { try { const i = await (await api('info')).json(); nativePath = i.folder; root = new NDir('', 'Dhun'); await scan(); if (i.restarts > 0) emit('toast', 'The Dhun window was reopened after a problem. Your work was saved automatically.'); } catch (e) { console.error(e); root = null; emit('toast', 'The Dhun folder could not be opened: ' + e.message); } emit('folder'); return; }
  if (!supported()) return;
  try {
    saved = (await DB.get('kv', 'folder'))?.handle || null;
    if (saved && (await saved.queryPermission({ mode: 'readwrite' })) === 'granted') { root = saved; await scan(); }
  } catch (e) { console.warn('Folder not available', e); saved = null; }
  emit('folder');
}
/** Must be called from a click. */
export async function connect() {
  if (saved && !root) {
    if ((await saved.requestPermission({ mode: 'readwrite' })) === 'granted') {
      try { root = saved; await scan(); emit('folder'); return true; } catch { root = null; saved = null; } // folder was moved or deleted: pick again
    } else return false;
  }
  let h; try { h = await window.showDirectoryPicker({ id: 'dhun', mode: 'readwrite', startIn: 'documents' }); } catch (e) { if (e.name === 'AbortError') return false; throw e; }
  root = h.name.toLowerCase() === 'dhun' ? h : await h.getDirectoryHandle('Dhun', { create: true });
  saved = root; try { await DB.put('kv', { key: 'folder', handle: root }); } catch { /* works for this session only */ }
  await scan(); emit('folder'); return true;
}
async function read(dir, name) { return (await dir.getFileHandle(name)).getFile(); }
async function write(dir, name, data) { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); try { await w.write(data); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; } }

let index = [];
export async function scan() {
  index = []; names.clear();
  for await (const [name, h] of root.entries()) {
    if (h.kind !== 'directory' || name === 'Exports' || name === 'Trash') continue;
    try { const p = JSON.parse(await (await read(h, 'project.json')).text()); names.set(p.id, name); index.push({ id: p.id, name: p.name, saved: p.saved || 0, folder: name }); } catch { /* not a project folder */ }
  }
  return index;
}
export const list = () => index;

const fileName = (id, m) => `${safeName((m.name || 'file').replace(/\.[^.]+$/, '')).slice(0, 60)}-${id}.${m.ext || { sf2: 'sf2', js: 'js', audio: 'wav' }[m.kind] || 'zip'}`;
let chain = Promise.resolve();
/** Writes are queued so two saves can never interleave. */
export function save(P) { const snap = JSON.parse(JSON.stringify(P)); return (chain = chain.catch(() => {}).then(() => doSave(snap))); }
async function doSave(P) {
  if (!root) return;
  let folder = names.get(P.id); const want = safeName(P.name).slice(0, 80);
  if (!folder) { const taken = new Set([...names.values()].map((x) => x.toLowerCase()).concat('exports')); folder = want; for (let i = 2; taken.has(folder.toLowerCase()); i++) folder = `${want} ${i}`; names.set(P.id, folder); }
  const dir = await root.getDirectoryHandle(folder, { create: true }), fd = await dir.getDirectoryHandle('files', { create: true });
  const have = new Set(); for await (const k of fd.keys()) have.add(k);
  P.files = {};
  for (const id of usedAssets(P)) { const m = A.meta(id); if (!m) continue; const fn = fileName(id, m); P.files[id] = fn; if (!have.has(fn)) { try { await write(fd, fn, await A.raw(id)); } catch (e) { if (!/^Missing file/.test(e.message)) throw e; } } }
  await write(dir, 'project.json', JSON.stringify(P, null, 1));
  const e = index.find((x) => x.id === P.id); if (e) Object.assign(e, { name: P.name, saved: P.saved }); else index.push({ id: P.id, name: P.name, saved: P.saved, folder });
}
export async function load(id) {
  const folder = names.get(id); if (!root || !folder) return null;
  const dir = await root.getDirectoryHandle(folder), P = JSON.parse(await (await read(dir, 'project.json')).text());
  const known = new Set(await DB.keys('assets')); let fd; try { fd = await dir.getDirectoryHandle('files'); } catch { return P; }
  for (const [aid, fn] of Object.entries(P.files || {})) if (!known.has(aid)) { try { await A.addAsset(await (await read(fd, fn)).arrayBuffer(), { ...(P.assets?.[aid] || { name: fn, kind: 'audio' }), id: aid }); } catch (e) { console.warn('Missing', fn, e); } }
  return P;
}
export async function remove(id) { const f = names.get(id); if (root && f) { await root.removeEntry(f, { recursive: true }); names.delete(id); index = index.filter((x) => x.id !== id); } }
/** Save an exported song into Dhun/Exports. Returns the path, or null when no folder is connected. */
export async function saveExport(name, data) { if (!root) return null; const d = await root.getDirectoryHandle('Exports', { create: true }); await write(d, name, data); return `Dhun/Exports/${name}`; }
