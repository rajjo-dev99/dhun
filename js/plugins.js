// Plugin host. Runs three kinds of uploaded plugin:
//   wam      Web Audio Module 2 (zip upload or URL): the open plugin format for the web
//   js       Dhun plugin: one JavaScript module (see examples/)
//   worklet  a bare AudioWorklet processor file
// Native VST/AU binaries are machine code for a desktop OS. No browser can run them; see importer.js for the capture route.
import * as A from './assets.js';
import { unzip } from './zip.js';

const BASE = new URL('../', import.meta.url).href, CACHE = 'dhun-plugins';
const MIME = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json', html: 'text/html', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', wav: 'audio/wav', mp3: 'audio/mpeg', txt: 'text/plain' };

export async function swReady() {
  if (!('serviceWorker' in navigator)) return false;
  if (navigator.serviceWorker.controller) return true;
  return new Promise((r) => { const t = setTimeout(() => r(false), 6000); navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); r(true); }, { once: true }); });
}
/** Find the module to load inside a WAM package. */
export function wamEntry(files) {
  const dec = new TextDecoder(), keys = [...files.keys()], depth = (k) => k.split('/').length, c = [];
  for (const k of keys.filter((x) => /(^|\/)descriptor\.json$/.test(x))) {
    const dir = k.slice(0, -'descriptor.json'.length); let d; try { d = JSON.parse(dec.decode(files.get(k))); } catch { continue; }
    const js = [dir + 'index.js', dir + 'index.mjs', dir + 'dist/index.js', dir + 'main.js', dir + 'plugin.js'].find((x) => files.has(x)); if (js) c.push({ entry: js, desc: d, dep: depth(k) });
  }
  c.sort((a, b) => a.dep - b.dep || a.entry.length - b.entry.length);
  if (c.length) return { all: c, ...c[0] };
  const alt = keys.filter((k) => /\.m?js$/.test(k)).sort((a, b) => depth(a) - depth(b)).find((k) => /createInstance|WebAudioModule/.test(dec.decode(files.get(k))));
  return alt ? { entry: alt, desc: {}, all: [{ entry: alt, desc: {} }] } : null;
}
async function install(id, entry) { // unpack into Cache Storage; the service worker serves it at a real URL, so relative imports and WASM loads work
  if (!window.caches || !(await swReady())) throw new Error('Plugin packages need the Dhun service worker. Reload once, avoid private windows, and open Dhun over https.');
  const c = await caches.open(CACHE), root = `${BASE}__plugin/${id}/`, url = root + entry.split('/').map(encodeURIComponent).join('/');
  if (!(await c.match(root + '.ready'))) {
    for (const [k, v] of unzip(await A.raw(id))) await c.put(root + k.split('/').map(encodeURIComponent).join('/'), new Response(v, { headers: { 'Content-Type': MIME[k.split('.').pop().toLowerCase()] || 'application/octet-stream' } }));
    await c.put(root + '.ready', new Response('1'));
  }
  return url;
}
/** Follow relative imports to name the first file a broken package lacks. */
async function missing(spec) {
  const f = unzip(await A.raw(spec.asset)), seen = new Set(), todo = [spec.entry], dec = new TextDecoder();
  while (todo.length) {
    const k = todo.pop(); if (seen.has(k)) continue; seen.add(k); if (!f.has(k)) return k;
    for (const m of dec.decode(f.get(k)).matchAll(/(?:from|import)\s*['"](\.[^'"]+)['"]/g)) todo.push(decodeURIComponent(new URL(m[1], 'http://x/' + k).pathname.slice(1)));
  }
  return null;
}
const groups = new WeakMap();
async function host(ctx) {
  if (!groups.has(ctx)) groups.set(ctx, (async () => { const { initializeWamHost } = await import('../vendor/wam-host.js'); return (await initializeWamHost(ctx, 'dhun' + Math.random().toString(36).slice(2)))[0]; })());
  return groups.get(ctx);
}
async function wam(ctx, spec) {
  const url = spec.asset ? await install(spec.asset, spec.entry) : spec.url, gid = await host(ctx); let mod;
  try { mod = await import(/* @vite-ignore */ url); } catch (e) { const miss = spec.asset && (await missing(spec)); throw new Error(miss ? `The package is incomplete: it needs “${miss}”, which is not in the zip.` : 'The plugin could not be loaded: ' + e.message); }
  const W = mod.default;
  if (!W?.createInstance) throw new Error('This package is not a Web Audio Module (no createInstance)');
  const inst = await W.createInstance(gid, ctx), node = inst.audioNode; if (spec.state != null) { try { await node.setState(spec.state); } catch (e) { console.warn('Plugin state', e); } }
  let latency = 0; try { latency = ((await Promise.race([node.getCompensationDelay?.(), new Promise((r) => setTimeout(r, 300, 0))])) || 0) / ctx.sampleRate; } catch { /* optional */ }
  return { inst, node, latency, async getState() { try { return await Promise.race([node.getState(), new Promise((r) => setTimeout(r, 800))]); } catch { return undefined; } }, gui: () => inst.createGui?.(), closeGui: (g) => { try { inst.destroyGui?.(g); } catch { /* optional */ } }, dispose() { try { node.disconnect(); node.destroy?.(); } catch { /* ignore */ } } };
}
const mods = new Map();
export async function jsModule(id) { if (!mods.has(id)) mods.set(id, (async () => { const u = URL.createObjectURL(new Blob([await A.raw(id)], { type: 'text/javascript' })); try { const m = await import(/* @vite-ignore */ u); if (!m.default?.create) throw new Error('No default export with a create() function'); return m.default; } finally { URL.revokeObjectURL(u); } })()); mods.get(id).catch(() => mods.delete(id)); return mods.get(id); }
export const jsDefaults = (d) => Object.fromEntries((d.params || []).map((p) => [p.k, p.def]));
export const processorNames = (src) => [...src.matchAll(/registerProcessor\s*\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);

const added = new WeakMap();
async function worklet(ctx, spec) {
  if (!added.has(ctx)) added.set(ctx, new Map()); const m = added.get(ctx);
  if (!m.has(spec.asset)) m.set(spec.asset, (async () => { const u = URL.createObjectURL(new Blob([await A.raw(spec.asset)], { type: 'text/javascript' })); try { await ctx.audioWorklet.addModule(u); } finally { URL.revokeObjectURL(u); } })()); await m.get(spec.asset);
  const n = new AudioWorkletNode(ctx, spec.entry, { outputChannelCount: [2] });
  const defs = [...n.parameters].map(([k, a]) => ({ k, name: k, min: Math.max(-1e5, a.minValue), max: Math.min(1e5, a.maxValue), def: a.defaultValue, unit: '' }));
  return { in: n, out: n, latency: 0, defs, set(q) { for (const [k, a] of n.parameters) if (q[k] != null) a.setTargetAtTime(q[k], ctx.currentTime, 0.01); }, dispose() { n.disconnect(); } };
}
export async function loadPluginEffect(ctx, spec) {
  if (spec.kind === 'wam') { const w = await wam(ctx, spec); return { in: w.node, out: w.node, set() {}, ...w }; }
  if (spec.kind === 'worklet') return worklet(ctx, spec);
  const d = await jsModule(spec.asset); if (d.type === 'instrument') throw new Error(d.name + ' is an instrument, not an effect'); const def = jsDefaults(d), x = await d.create(ctx, { ...def, ...spec.params }, { tempo: 120 });
  if (!x?.input || !x?.output) throw new Error('Plugin did not return input and output nodes');
  return { in: x.input, out: x.output, latency: x.latency || 0, defs: d.params || [], set: (q, tempo) => x.set?.({ ...def, ...q }, tempo), dispose() { x.dispose?.(); try { x.input.disconnect(); x.output.disconnect(); } catch { /* ignore */ } } };
}
export async function loadPluginInstrument(ctx, spec) {
  if (spec.kind === 'wam') {
    const w = await wam(ctx, spec), n = w.node, ev = (t, ...bytes) => n.scheduleEvents({ type: 'wam-midi', time: Math.max(t, ctx.currentTime), data: { bytes } }), out = new GainNode(ctx); n.connect(out); const held = new Map();
    return { ...w, out, set() {}, start(p, v, t) { ev(t, 0x90, p, Math.max(1, Math.round(v * 127))); held.set(p, (held.get(p) || 0) + 1); let done = false; return { release(x) { if (done) return; done = true; ev(x, 0x80, p, 0); }, kill() { done = true; ev(ctx.currentTime, 0x80, p, 0); } }; },
      panic() { try { n.clearEvents(); } catch { /* optional */ } for (const p of held.keys()) ev(ctx.currentTime, 0x80, p, 0); held.clear(); ev(ctx.currentTime, 0xb0, 123, 0); }, bend(s, t) { const v = Math.max(0, Math.min(16383, Math.round((s / 2 + 1) * 8192))); ev(t, 0xe0, v & 127, v >> 7); }, mod(v, t) { ev(t, 0xb0, 1, Math.round(v * 127)); }, dispose() { out.disconnect(); w.dispose(); } };
  }
  const d = await jsModule(spec.asset); if (d.type !== 'instrument') throw new Error(d.name + ' is an effect, not an instrument'); const def = jsDefaults(d), x = await d.create(ctx, { ...def, ...spec.params }, { tempo: 120 }), voices = new Set();
  if (!x?.output || !x.start) throw new Error('Instrument plugin must return output and start()');
  return { out: x.output, defs: d.params || [], set: (q) => x.set?.({ ...def, ...q }), start(p, v, t) { const o = x.start(p, v, t) || {}; const h = { release: (a) => o.release?.(a), kill: (a = ctx.currentTime) => (o.kill || o.release)?.call(o, a) }; voices.add(h); return h; }, panic() { voices.forEach((h) => h.kill()); voices.clear(); }, bend: (s, t) => x.bend?.(s, t), mod: (v, t) => x.mod?.(v, t), dispose() { x.dispose?.(); x.output.disconnect(); } };
}
