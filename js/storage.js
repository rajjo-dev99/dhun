// IndexedDB: projects, assets (imported files and recordings) and live recording chunks.
// If the browser blocks storage (some private windows), everything still works in memory.
let dbp = null;
const mem = { projects: new Map(), assets: new Map(), takes: new Map(), kv: new Map() };
export let persistent = true;

function open() {
  return (dbp ||= new Promise((res) => {
    let rq;
    const fail = (e) => { console.warn('Storage unavailable, using memory', e); persistent = false; res(null); };
    try { rq = indexedDB.open('dhun', 1); } catch (e) { return fail(e); }
    rq.onupgradeneeded = () => {
      const d = rq.result;
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('assets', { keyPath: 'id' });
      d.createObjectStore('takes', { keyPath: 'key' });
      d.createObjectStore('kv', { keyPath: 'key' });
    };
    rq.onsuccess = () => { const d = rq.result; d.onversionchange = () => d.close(); res(d); };
    rq.onerror = () => fail(rq.error);
    rq.onblocked = () => fail('blocked');
  }));
}
async function tx(store, mode, fn) {
  const db = await open();
  if (!db) return fn(null, mem[store]);
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode); const r = fn(t.objectStore(store));
    t.oncomplete = () => res(r && 'result' in r ? r.result : undefined);
    t.onabort = t.onerror = () => rej(t.error || new Error('Storage error'));
  });
}
const keyOf = (s, v) => (s === 'takes' || s === 'kv' ? v.key : v.id);
export const put = (s, v) => tx(s, 'readwrite', (o, m) => (o ? o.put(v) : void m.set(keyOf(s, v), v)));
export const get = async (s, k) => { const db = await open(); return db ? tx(s, 'readonly', (o) => o.get(k)) : mem[s].get(k); };
export const del = (s, k) => tx(s, 'readwrite', (o, m) => (o ? o.delete(k) : void m.delete(k)));
export const all = async (s) => { const db = await open(); return db ? tx(s, 'readonly', (o) => o.getAll()) : [...mem[s].values()]; };
export const keys = async (s) => { const db = await open(); return db ? tx(s, 'readonly', (o) => o.getAllKeys()) : [...mem[s].keys()]; };
export async function askPersist() { try { return await navigator.storage?.persist?.(); } catch { return false; } }
export async function usage() { try { return await navigator.storage.estimate(); } catch { return null; } }
