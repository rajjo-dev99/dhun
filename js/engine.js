// Live engine: audio context, transport, metronome, recording, live input and latency calibration.
import { S, spb, barLen, projectEnd, track, selTrack, newTrack, cutRange, commit, saveSettings, cloneRegion, clipLen, rLen } from './model.js';
import { Graph } from './graph.js';
import { on, emit, uid, clamp } from './util.js';
import * as A from './assets.js';
import * as DB from './storage.js';
import { encodeWav, makePeaks } from './codec.js';
import { drumNotes } from './instruments.js';
import { eco } from './perf.js';
import * as PM from './params.js';
import { LiveFx } from './midifx.js';

export const E = { ctx: null, graph: null, playing: false, recording: false, pos: 0, metro: false, rec: null, countIn: 0, sess: new Map(), slotRec: null, perform: null, hist: [], write: false };
let anchors = [], next = 0, chase = false, timer = null, startedAt = 0, recStart = null, clicks = new Set(), clickOut = null, ending = false;
const LOOKAHEAD = eco() ? 0.3 : 0.18;

export const supported = () => typeof AudioContext !== 'undefined' && typeof AudioWorkletNode !== 'undefined' && window.isSecureContext;
let starting = null;
/** Call from a user gesture. */
export function start() { return (starting ||= (async () => {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* iOS only */ }
  const ctx = (E.ctx = new AudioContext({ latencyHint: S.settings.latencyHint === 'safe' ? 'playback' : S.settings.latencyHint === 'balanced' ? 'balanced' : eco() && S.settings.latencyHint !== 'lowest' ? 'balanced' : 'interactive' })); ctx.resume();
  if (S.settings.outputDevice && ctx.setSinkId) ctx.setSinkId(S.settings.outputDevice).catch(() => {});
  E.graph = await new Graph(ctx).init(); E.graph.sess = E.sess; PM.setGraph(E.graph); clickOut = new GainNode(ctx, { gain: 0.6 }); clickOut.connect(ctx.destination);
  ctx.addEventListener('statechange', () => { if (ctx.state !== 'running' && E.playing) { stop(); emit('toast', 'Audio was interrupted by the device. Press play to continue.'); } emit('ctx'); });
  timer = new Worker(URL.createObjectURL(new Blob(['let t;onmessage=e=>{clearInterval(t);if(e.data)t=setInterval(()=>postMessage(0),e.data)}'], { type: 'text/javascript' }))); // worker timer: not slowed in background tabs
  timer.onmessage = pump; if (S.P) await E.graph.sync(S.P); emit('ctx'); return E;
})().catch((e) => { starting = null; throw e; })); }
export async function ensure() { await start(); if (E.ctx.state !== 'running') await Promise.race([E.ctx.resume(), new Promise((r) => setTimeout(r, 1500))]); return E; }

// ---- project changes ----
let audioSig = ''; const sig = () => S.P.tempo + '|' + S.P.tracks.map((t) => t.regions.filter((r) => r.kind === 'audio').map((r) => [r.id, r.start, r.off, r.dur, r.gain, r.fi, r.fo, r.mute, r.asset].join()).join(';') + (t.frozen?.asset || '')).join('|');
on('change', () => { if (!E.graph) return; const g = sig(), ch = g !== audioSig; audioSig = g; E.graph.sync(S.P); if (E.playing && ch && !E.recording) reseat(); if (!E.playing) E.graph.autoStatic(S.P, E.pos); refreshInputs(); });
on('project', () => { if (E.playing) stop(); E.pos = 0; E.sess.clear(); E.hist.length = 0; });

// ---- transport ----
const timeOf = (b) => { const a = anchors[anchors.length - 1]; return a.t + (b - a.b) * spb(); };
const outLat = () => { const c = E.ctx; return (c.outputLatency || 0) + (c.outputLatency ? 0 : c.baseLatency || 0); };
/** Beat that is audible right now. */
export function position() {
  if (!E.playing) return E.pos; const t = E.ctx.currentTime - Math.min(0.5, outLat()); let a = anchors[0]; for (const x of anchors) if (x.t <= t) a = x; return Math.max(a.b, a.b + (t - a.t) / spb());
}
const looping = () => S.P.loop.on && !E.sess.size && S.P.loop.e - S.P.loop.s >= 0.25;
let waiting = false;
export async function play({ from = null, countIn = 0 } = {}) {
  await ensure(); if (E.playing) return; if (from != null) E.pos = from; await E.graph.chain; if ([...E.graph.strips.values()].some((s) => s.inst?.state === 'loading' && track(s.id)?.regions.length)) { if (waiting) return; waiting = true; emit('hint', 'Loading the sounds for this song…'); try { await E.graph.ready(60000); } finally { waiting = false; } }
  if (looping() && E.pos >= S.P.loop.e) E.pos = S.P.loop.s;
  startedAt = E.pos; anchors = [{ t: E.ctx.currentTime + 0.09, b: E.pos - countIn }]; next = E.pos - countIn; recStart = E.pos; E.countIn = countIn; chase = true; ending = E.pos < projectEnd(); for (const q of E.sess.values()) { const l = q[q.length - 1]; q.length = 0; if (l && l.e === Infinity) q.push({ ...l, s: E.pos }); } E.playing = true; timer.postMessage(25); pump(); emit('transport');
}
function pump() {
  arpTick(); if (!E.playing) return; const P = S.P, now = E.ctx.currentTime, hz = now + LOOKAHEAD + (document.hidden ? 1 : 0);
  if (timeOf(next) < now - 0.25) { const b = next + (now - timeOf(next)) / spb() + 0.02; next = b; chase = true; } // the page was frozen: skip ahead instead of bunching up
  E.graph.flush(now + 0.012);
  for (let i = 0; i < 64 && timeOf(next) < hz; i++) {
    let end = next + (hz - timeOf(next)) / spb(), wrap = false; const L = looping() && next < P.loop.e; if (L && end >= P.loop.e) { end = P.loop.e; wrap = true; } if (next < recStart && end > recStart) end = recStart; slotTick(end);
    const t0 = timeOf(next); if (E.metro || next < recStart) metro(next, end, t0);
    if (next >= recStart - 1e-9) { E.graph.schedule(P, next, end, t0, { chase, cap: L ? P.loop.e : Infinity }); chase = false; }
    if (wrap) { const t = timeOf(P.loop.e); anchors.push({ t, b: P.loop.s }); if (anchors.length > 12) anchors.splice(0, anchors.length - 12); next = P.loop.s; recStart = Math.min(recStart, next); chase = true; if (E.rec) wrapRecording(t); } else next = end;
  }
  slotDone(); const p = position(); if (ending && !E.recording && !looping() && !E.sess.size && p > projectEnd() + barLen() * 2) { stop(); seek(startedAt); }
}
function metro(b0, b1, t0) {
  const beat = 4 / S.P.sig[1], n = S.P.sig[0]; for (let k = Math.ceil(b0 / beat - 1e-6); k * beat < b1 - 1e-6; k++) { const t = t0 + (k * beat - b0) * spb(), hi = ((k % n) + n) % n === 0; click(t, hi ? 1760 : 1175, hi ? 1 : 0.6); }
}
function click(t, f, v) { const c = E.ctx, o = new OscillatorNode(c, { frequency: f, type: 'triangle' }), g = new GainNode(c, { gain: 0 }); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.045); o.connect(g); g.connect(clickOut); o.start(t); o.stop(t + 0.05); clicks.add(o); o.onended = () => { clicks.delete(o); g.disconnect(); }; }
function halt() { E.graph.stopAll(); for (const c of clicks) try { c.stop(); } catch { /* ended */ } clicks.clear(); }
export function stop() {
  if (E.recording) return void finishRecording(); if (!E.playing) return; E.pos = Math.max(0, position()); E.playing = false; timer.postMessage(0); halt(); E.graph.autoStatic(S.P, E.pos); if (E.slotRec) cancelSlot(); if (E.perform) finishPerform(); emit('transport');
}
export function seek(b) { b = Math.max(0, b); if (E.recording) return; if (E.playing) { halt(); anchors = [{ t: E.ctx.currentTime + 0.05, b }]; next = b; recStart = b; startedAt = b; chase = true; ending = b < projectEnd(); for (const q of E.sess.values()) { const l = q[q.length - 1]; q.length = 0; if (l && l.e === Infinity) q.push({ ...l, s: Math.floor(b / barLen()) * barLen() }); } pump(); } else { E.pos = b; E.graph?.autoStatic(S.P, b); } emit('transport'); }
export function reseat() { if (E.playing) seek(position()); }
export const toggle = () => (E.playing ? stop() : play());
export function setTempo(v) { const b = position(); S.P.tempo = clamp(v, 20, 300); if (E.playing) { halt(); anchors = [{ t: E.ctx.currentTime + 0.05, b }]; next = b; recStart = Math.min(recStart, b); chase = true; } }

// ---- audio inputs ----
const streams = new Map(); // device id -> {stream, node}
const inputs = new Map();  // track id -> chain
export async function openInput(dev) {
  if (streams.has(dev)) return streams.get(dev); if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not allow audio input here. Use https and a current browser.');
  const p = (async () => { try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { /* iOS only */ }
    const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }; let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { ...base, channelCount: { ideal: 2 }, ...(dev ? { deviceId: { exact: dev } } : {}) } }); } catch (e) { if (e.name === 'OverconstrainedError' || (e.name === 'NotFoundError' && dev)) stream = await navigator.mediaDevices.getUserMedia({ audio: base }); else throw new Error({ NotAllowedError: 'Microphone access is blocked. Allow it in the browser’s site settings, then arm the track again.', NotFoundError: 'No microphone or audio interface was found.', NotReadableError: 'The input is in use by another program.' }[e.name] || e.message); }
    stream.getAudioTracks()[0].addEventListener('ended', () => { streams.delete(dev); emit('toast', 'The audio input was disconnected.'); if (E.recording) finishRecording(); for (const t of S.P.tracks) if (t.type === 'audio' && t.input.device === dev) { t.arm = false; closeInput(t.id); } emit('ui'); });
    return { stream, node: E.ctx.createMediaStreamSource(stream) }; })();
  streams.set(dev, p); p.catch(() => streams.delete(dev)); return p;
}
async function chainFor(t) {
  const key = t.input.device + '|' + t.input.ch; let c = inputs.get(t.id); if (c?.key === key) return c; if (c) closeInput(t.id, true);
  const s = await openInput(t.input.device || S.settings.inputDevice || ''), x = E.ctx, src = s.node, sp = new ChannelSplitterNode(x, { numberOfOutputs: 2 }), out = new GainNode(x, { channelCount: 2, channelCountMode: 'explicit' }), an = new AnalyserNode(x, { fftSize: 1024 }), mon = new GainNode(x, { gain: 0 }), nodes = [sp, out, an, mon];
  if (t.input.ch === 'st') src.connect(out); else { const m = new GainNode(x, { channelCount: 1, channelCountMode: 'explicit' }); src.connect(sp); const n = s.stream.getAudioTracks()[0].getSettings?.().channelCount || 1; sp.connect(m, t.input.ch === '2' && n > 1 ? 1 : 0); m.connect(out); nodes.push(m); }
  out.connect(an); out.connect(mon); c = { key, out, an, mon, src, nodes, sp, dev: t.input.device || S.settings.inputDevice || '' }; inputs.set(t.id, c); return c;
}
export function dropStream(dev) { streams.delete(dev); }
export function closeInput(id, keep) {
  const c = inputs.get(id); if (c) { try { c.src.disconnect(c.key.endsWith('st') ? c.out : c.sp); } catch { /* gone */ } c.nodes.forEach((n) => n.disconnect()); inputs.delete(id); } if (keep) return;
  for (const [d, p] of streams) if (![...inputs.values()].some((x) => x.dev === d)) { streams.delete(d); p.then((s) => s.stream.getTracks().forEach((k) => k.stop())).catch(() => {}); }
  try { if (!streams.size && navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* iOS only */ }
}
async function refreshInputs() {
  if (!E.graph) return; const live = new Set();
  for (const t of S.P.tracks) if (t.type === 'audio' && (t.arm || t.mon)) { live.add(t.id); try { const c = await chainFor(t); const st = E.graph.strips.get(t.id); if (st && !c.wired) { c.mon.connect(st.in); c.wired = true; } c.mon.gain.setTargetAtTime(t.mon ? 1 : 0, E.ctx.currentTime, 0.01); } catch (e) { t.arm = t.mon = false; emit('toast', e.message); emit('ui'); } }
  for (const id of [...inputs.keys()]) if (!live.has(id) && !E.recording) closeInput(id);
}
export async function setArm(t, v) { t.arm = v; if (v) await ensure(); await refreshInputs(); emit('ui'); }
export async function setMon(t, v) { t.mon = v; if (v) await ensure(); await refreshInputs(); emit('ui'); }
export function inputLevel(id) { const c = inputs.get(id); if (!c) return 0; const b = (c.b ||= new Float32Array(1024)); c.an.getFloatTimeDomainData(b); let m = 0; for (const v of b) m = Math.max(m, Math.abs(v)); return m; }
export async function devices() { try { const d = await navigator.mediaDevices.enumerateDevices(); return { in: d.filter((x) => x.kind === 'audioinput'), out: d.filter((x) => x.kind === 'audiooutput') }; } catch { return { in: [], out: [] }; } }
navigator.mediaDevices?.addEventListener?.('devicechange', () => emit('hw'));
function capture(src, onChunk) {
  const n = new AudioWorkletNode(E.ctx, 'dhun-capture', { outputChannelCount: [1] }), z = new GainNode(E.ctx, { gain: 0 }); src.connect(n); n.connect(z); z.connect(E.ctx.destination); let done; const fin = new Promise((r) => (done = r));
  n.port.onmessage = (e) => (e.data.done ? done() : onChunk(e.data)); return { async stop() { n.port.postMessage('stop'); await Promise.race([fin, new Promise((r) => setTimeout(r, 1000))]); try { src.disconnect(n); } catch { /* gone */ } n.disconnect(); z.disconnect(); } };
}
const join = (chunks, c, from, len) => { const o = new Float32Array(len); for (const k of chunks) { const s = k.frame - from, d = k.data[c]; if (s >= len || s + d.length <= 0) continue; const a = Math.max(0, -s); o.set(d.subarray(a, Math.min(d.length, len - s)), Math.max(0, s)); } return o; };

// ---- recording ----
/** Round trip in seconds: what you hear is late by the output, what we capture is late by the input. */
export const roundTrip = () => (S.settings.latencyMs > 0 ? S.settings.latencyMs / 1000 : (E.ctx.outputLatency || E.ctx.baseLatency || 0.01) + 0.012);
export async function record() {
  if (E.recording) return stop(); await ensure(); if (E.playing) stop();
  let arm = S.P.tracks.filter((t) => t.arm && t.type !== 'bus');
  if (!arm.length) { const t = selTrack(); if (!t || t.type === 'bus') { emit('toast', 'Select or arm an audio or instrument track first.'); return; } t.arm = true; arm = [t]; }
  const st0 = selTrack(); if (st0?.type === 'inst' && !arm.includes(st0)) { st0.arm = true; arm.push(st0); }
  await refreshInputs(); arm = arm.filter((t) => t.arm && !t.frozen); if (!arm.length) return; emit('ui'); E.sess.clear(); if (looping()) E.pos = S.P.loop.s;
  const R = (E.rec = { start: E.pos, takes: [], midi: new Map(), t0: 0, passes: [], loop: looping() });
  try {
    for (const t of arm) if (t.type === 'audio') {
      const c = await chainFor(t), k = { track: t.id, id: uid(), chunks: [], peaks: [], stereo: t.input.ch === 'st', n: 0 }; await DB.put('takes', { key: k.id + '/meta', id: k.id, meta: { project: S.P.id, track: t.name, rate: E.ctx.sampleRate, stereo: k.stereo, when: Date.now() } }).catch(() => {});
      k.cap = capture(c.out, (d) => { k.chunks.push(d); let lo = 0, hi = 0; for (const v of d.data[0]) { if (v < lo) lo = v; if (v > hi) hi = v; } k.peaks.push({ f: d.frame, lo, hi }); DB.put('takes', { key: `${k.id}/${String(k.n++).padStart(7, '0')}`, id: k.id, frame: d.frame, data: d.data }).catch(() => { if (!k.warned) { k.warned = true; emit('toast', 'Storage is full: the take is only in memory. Stop and export soon.'); } }); }); R.takes.push(k);
    } else R.midi.set(t.id, { notes: [], ctl: [], open: new Map() });
  } catch (e) { emit('toast', e.message); for (const k of R.takes) await k.cap?.stop(); E.rec = null; return; }
  for (const k of R.takes) E.graph.skip.add(k.track); E.recording = true; await play({ countIn: S.settings.countIn * barLen() }); R.t0 = anchors[0].t + E.countIn * spb(); R.passes.unshift(R.t0); emit('transport');
}
/** The loop came round while recording: audio becomes a new take, MIDI keeps layering and is heard straight away. */
function wrapRecording(t) { const R = E.rec, L = S.P.loop; R.passes.push(t); for (const [id, m] of R.midi) { const notes = m.notes.filter((n) => !m.open.size || ![...m.open.values()].includes(n)).map((n) => ({ ...n, t: n.t - L.s })); E.graph.extra.set(id, { id: 'rec', kind: 'midi', start: L.s, len: L.e - L.s, notes, ctl: [] }); } }
async function finishRecording() {
  const R = E.rec; if (!R || R.closing) return; R.closing = true; const endB = Math.max(0, position()), rt = roundTrip(), sr = E.ctx.sampleRate; await new Promise((r) => setTimeout(r, rt * 1000 + 40));
  for (const k of R.takes) await k.cap.stop(); for (const id of R.midi.keys()) for (const p of [...(R.midi.get(id).open.keys())]) recOff(id, p, endB);
  const endT = E.ctx.currentTime - rt; E.graph.skip.clear(); E.graph.extra.clear(); E.recording = false; E.playing = false; E.pos = endB; timer.postMessage(0); halt(); E.rec = null;
  const looped = R.passes.length > 1, loopS = (S.P.loop.e - S.P.loop.s) * spb(), secs = looped ? endT - R.t0 : (endB - R.start) * spb(); let made = 0;
  if (secs > 0.05) {
    for (const k of R.takes) {
      const t = track(k.track); if (!t || !k.chunks.length) continue; const from = Math.round((R.t0 + rt) * sr), len = Math.round(secs * sr), ch = (k.stereo ? [0, 1] : [0]).map((c) => join(k.chunks, c, from, len));
      try { const id = await A.addAsset(encodeWav(ch, sr, 32), { name: `${t.name} take ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).replace(':', '.')}`, kind: 'audio', ext: 'wav', rec: true }); const b = new AudioBuffer({ length: len, sampleRate: sr, numberOfChannels: ch.length }); ch.forEach((x, i) => b.copyToChannel(x, i)); A.setBuffer(id, b); const nr = { id: uid(), kind: 'audio', name: t.name, asset: id, start: R.start, off: 0, dur: secs, gain: 0, fi: 0, fo: 0 }, prevTake = [];
        if (looped) { const T = R.passes.map((p, i) => ({ asset: id, off: p - R.t0, dur: Math.min(loopS, endT - p), name: `Take ${i + 1}` })).filter((k, i) => i === 0 || k.dur > Math.min(1, loopS * 0.3)); nr.dur = loopS; nr.takes = T; let a = T.length - 1; if (a && T[a].dur < loopS * 0.9) a--; nr.take = a; nr.off = T[a].off; }
        else { const q = t.regions.find((x) => x.kind === 'audio' && x.start <= R.start + 0.02 && x.start + rLen(x) >= endB - 0.05); if (q) { const d = (R.start - q.start) * spb(); prevTake.push(...(q.takes || [{ asset: q.asset, off: q.off, name: 'Take 1' }]).map((k) => ({ ...k, off: k.off + d + (q.takes ? q.off - q.takes[q.take || 0].off : 0) }))); nr.takes = [...prevTake, { asset: id, off: 0, name: `Take ${prevTake.length + 1}` }]; nr.take = prevTake.length; } }
        cutRange(t, R.start, R.start + nr.dur / spb()); t.regions.push(nr); made++; if (nr.takes) emit('toast', `${nr.takes.length} takes kept. Right-click the region to choose, or split it and pick a take for each part.`); await dropTake(k.id); } catch (e) { emit('toast', 'Could not store the take: ' + e.message + '. It can be recovered when you reopen Dhun.'); }
    }
    for (const [id, m] of R.midi) { const t = track(id); if (!t || !m.notes.length) continue; const B = barLen(), s = looped ? S.P.loop.s : Math.floor(R.start / B) * B, e = looped ? S.P.loop.e : Math.max(s + B, Math.ceil(Math.max(endB - 0.1, ...m.notes.map((n) => n.t + 0.05)) / B) * B); t.regions.push({ id: uid(), kind: 'midi', name: t.name, start: s, len: e - s, notes: m.notes.map((n) => ({ ...n, t: Math.max(0, n.t - s) })), ctl: m.ctl.map((c) => ({ ...c, t: Math.max(0, c.t - s) })) }); made++; }
  } else for (const k of R.takes) await dropTake(k.id);
  emit('transport'); commit('Record'); if (!made && secs > 0.05) emit('toast', 'Nothing was recorded.'); seek(R.start);
}
async function dropTake(id) { for (const k of await DB.keys('takes').catch(() => [])) if (String(k).startsWith(id + '/')) await DB.del('takes', k); }
/** Recordings interrupted by a crash or a closed tab. */
export async function orphanTakes() { const m = {}; for (const r of await DB.all('takes').catch(() => [])) { const o = (m[r.id] ||= { id: r.id, chunks: [] }); if (r.meta) o.meta = r.meta; else o.chunks.push(r); } return Object.values(m); }
export async function recoverTake(o) {
  if (!o.meta || !o.chunks.length) return dropTake(o.id); o.chunks.sort((a, b) => a.frame - b.frame); const f0 = o.chunks[0].frame, l = o.chunks[o.chunks.length - 1], n = l.frame + l.data[0].length - f0, ch = (o.meta.stereo ? [0, 1] : [0]).map((c) => join(o.chunks, c, f0, n));
  const id = await A.addAsset(encodeWav(ch, o.meta.rate, 32), { name: 'Recovered ' + o.meta.track, kind: 'audio', ext: 'wav', rec: true }); await A.buffer(id); const t = newTrack('audio', { name: 'Recovered' }); t.regions.push({ id: uid(), kind: 'audio', name: 'Recovered take', asset: id, start: 0, off: 0, dur: n / o.meta.rate, gain: 0, fi: 0, fo: 0 }); S.P.tracks.unshift(t); await dropTake(o.id); commit('Recover take');
}
export const discardTake = (o) => dropTake(o.id);

// ---- live playing (MIDI, computer keys, on-screen keys) ----
const held = new Map(); let pedal = false; const pedaled = new Set(); // key -> voices
const targets = () => { const a = S.P.tracks.filter((t) => t.type === 'inst' && t.arm), s = selTrack(); if (s?.type === 'inst' && !a.includes(s)) a.push(s); return a; };
const arps = new Map(); // track id -> LiveFx
const liveFx = (t) => { let a = arps.get(t.id); if (!a) arps.set(t.id, (a = new LiveFx())); return a; };
const gridTime = (b) => { if (!E.playing) return E.ctx.currentTime + 0.005; const p = next - 1e-6, now = E.ctx.currentTime, a = anchors[anchors.length - 1], cur = a.b + (now - a.t) / spb(); return timeOf(Math.ceil(Math.min(cur, p + 4) / b) * b); };
function arpTick() { for (const [id, a] of arps) { if (!a.arp.length) continue; const t = track(id), i = E.graph.strips.get(id)?.inst; if (!t || !i) { a.arp = []; continue; } a.tick(t, S.P, E.ctx.currentTime, 0.09, (p, v, at, d) => { const x = i.start(p, v, at); x.release(at + d); }, gridTime); } if (!E.playing && ![...arps.values()].some((a) => a.arp.length) && arpOn) { arpOn = false; timer.postMessage(0); } }
let arpOn = false;
const curve = (v) => Math.max(0.02, Math.min(1, v ** (S.settings.velCurve || 1)));
export function noteOn(p, v = 0.8) {
  if (!E.graph) { start().then(() => 0); return; } if (E.ctx.state !== 'running') E.ctx.resume(); v = curve(v); if (held.has(p)) noteOff(p, true); const vs = [], b = position(), now = E.ctx.currentTime, h = { p, v, on: now, off: 0, b: E.playing ? b : null }; E.hist.push(h); if (E.hist.length > 600) E.hist.splice(0, 200);
  for (const t of targets()) {
    const st = E.graph.strips.get(t.id); if (t.frozen) { emit('hint', 'This track is frozen. Unfreeze it to play.'); continue; }
    if (st?.inst) { try { const N = liveFx(t).down(t, p, v, S.P); if (N) for (const n of N) vs.push(st.inst.start(n.p, n.v, now + n.dt)); else { vs.push({ release: () => arps.get(t.id)?.up(p) }); if (!E.playing && !arpOn) { arpOn = true; timer.postMessage(25); } arpTick(); } } catch (e) { console.error(e); } }
    const m = E.recording && E.rec?.midi.get(t.id); if (m && b > E.rec.start - 0.35) { const n = { i: uid(), p, v, t: Math.max(E.rec.start, b), d: 0.1 }; m.notes.push(n); m.open.set(p, n); } const q = E.slotRec; if (q && q.kind === 'midi' && q.track === t.id && b > q.s - 0.35) { const n = { i: uid(), p, v, t: Math.max(0, b - q.s), d: 0.1 }; q.notes.push(n); q.open.set(p, n); }
  }
  held.set(p, vs); vs.h = h; emit('key', { p, on: true }); if (!vs.length && !targets().length) emit('hint', 'Select an instrument track to play it.');
}
function recOff(id, p, b) { const m = E.rec?.midi.get(id), n = m?.open.get(p); if (n) { n.d = Math.max(0.05, b < n.t ? (E.rec.passes.length > 1 ? S.P.loop.e - n.t : 0.05) : b - n.t); m.open.delete(p); } }
export function noteOff(p, force) { emit('key', { p, on: false }); if (pedal && !force) { pedaled.add(p); return; } const vs = held.get(p); if (!vs) return; held.delete(p); pedaled.delete(p); if (vs.h) vs.h.off = E.ctx.currentTime; for (const v of vs) v.release(E.ctx.currentTime); if (E.recording) for (const id of E.rec.midi.keys()) recOff(id, p, position()); const q = E.slotRec, n = q?.open?.get(p); if (n) { n.d = Math.max(0.05, position() - q.s - n.t); q.open.delete(p); } }
/** Turn what was just played into a region, even if nothing was recording. */
export function captureMidi() {
  const t = targets()[0], H = E.hist; if (!H.length) return emit('toast', 'Play something first. Dhun remembers the last few minutes.'); if (!t) return emit('toast', 'Select an instrument track first.'); let i = H.length - 1; while (i > 0 && H[i].on - (H[i - 1].off || H[i - 1].on) < 6) i--; const N = H.slice(i), B = barLen(), sp = spb(), live = N.every((n) => n.b != null) && N.every((n, k) => !k || n.b >= N[k - 1].b - 0.01), t0 = live ? 0 : N[0].on, base = live ? Math.floor(N[0].b / B) * B : Math.ceil(E.pos / B - 0.01) * B, now = E.ctx.currentTime;
  const notes = N.map((n) => ({ i: uid(), p: n.p, v: n.v, t: live ? n.b - base : (n.on - t0) / sp, d: Math.max(0.05, ((n.off || now) - n.on) / sp) })), len = Math.max(B, Math.ceil(Math.max(...notes.map((n) => n.t + 0.05)) / B) * B); t.regions.push({ id: uid(), kind: 'midi', name: t.name + ' capture', start: base, len, notes, ctl: [] }); H.length = 0; commit('Capture'); emit('toast', `Captured ${notes.length} notes on ${t.name}.`);
}

// ---- session: clips launched on the beat ----
const quant = () => S.P.launchQ || 0;
const nextQ = () => { const q = quant(); if (!q) return next; let b = Math.ceil(position() / q - 1e-4) * q; while (b < next - 1e-6) b += q; return b; };
export async function launch(id, scene) { const t = track(id); if (!t?.clips[scene]) return stopTrack(id); if (t.frozen) return emit('toast', 'Unfreeze this track to play clips.'); const list = E.sess.get(id) || []; if (!E.playing) { for (const q of E.sess.values()) q.length = 0; list.push({ scene, s: E.pos, e: Infinity }); E.sess.set(id, list); await play(); } else put(id, { scene, s: nextQ(), e: Infinity }); emit('session'); }
function put(id, slot) { const L = E.sess.get(id) || []; if (!E.sess.has(id)) { const st = E.graph.strips.get(id), tm = Math.max(E.ctx.currentTime, timeOf(slot.s)); if (st) { for (const c of st.clips) c.stop(tm); for (const x of st.sched) if (x.end - 8 > tm) x.v.kill?.(tm); } if (slot.s > next + 1e-6) L.push({ scene: null, s: 0, e: slot.s, arr: true }); } for (const q of L) if (q.e > slot.s) { q.e = slot.s; if (q.s >= q.e) q.dead = true; } const st = E.graph.strips.get(id), tm = timeOf(slot.s); if (st) for (const c of st.clips) c.stop(tm); if (slot.scene != null) L.push(slot); const p = position(); E.sess.set(id, L.filter((q) => !q.dead && q.e > p - 1)); if (E.perform) E.perform.push({ id, ...slot }); }
export async function launchScene(scene) { const P = S.P; if (!E.playing) { for (const t of P.tracks) if (t.clips?.[scene] && !t.frozen) E.sess.set(t.id, [{ scene, s: E.pos, e: Infinity }]); if (E.sess.size) await play(); } else for (const t of P.tracks) if (t.type !== 'bus') { if (t.clips?.[scene] && !t.frozen) put(t.id, { scene, s: nextQ(), e: Infinity }); else if (E.sess.has(t.id)) stopTrack(t.id); } emit('session'); }
export function stopTrack(id) { if (!E.playing) { E.sess.delete(id); emit('session'); return; } put(id, { scene: null, s: nextQ() }); emit('session'); }
export function stopClips() { for (const t of S.P.tracks) if (E.sess.has(t.id)) stopTrack(t.id); }
/** Give the tracks back to the arrangement. */
export function toArrangement(id) { const b = position(); if (id) E.sess.delete(id); else E.sess.clear(); if (E.playing) seek(b); emit('session'); }
/** State for the grid: playing | queued | '' plus progress 0..1 */
export function slotState(id, scene) { const L = E.sess.get(id), r = E.slotRec; if (r && r.track === id && r.scene === scene) return { st: position() < r.s ? 'arming' : 'rec', p: 0 }; if (!L || !E.playing) return { st: '', p: 0 }; const b = position(); for (const q of L) if (q.scene === scene) { if (q.s > b) return { st: 'queued', p: 0 }; if (q.e > b) { const c = track(id)?.clips[scene]; if (!c) continue; const n = clipLen(c); return { st: q.e < Infinity ? 'stopping' : 'playing', p: ((b - q.s) % n) / n }; } } return { st: '', p: 0 }; }
/** Beat inside a session clip that is playing, or null. */
export function clipPos(r) { for (const [id, L] of E.sess) for (const q of L) { const c = track(id)?.clips[q.scene]; if (c?.id === r.id && E.playing) { const b = position(); if (b >= q.s && b < q.e) return (b - q.s) % clipLen(c); } } return null; }
/** Record straight into a slot. The first press starts on the next beat boundary, the second closes the loop. */
export async function recordSlot(id, scene) {
  const r = E.slotRec; if (r) { if (r.e == null) { const Q = quant() || barLen(); r.e = Math.max(r.s + Q, r.s + Math.ceil((nextQ() - r.s) / Q - 1e-6) * Q); } return; } const t = track(id); await ensure(); if (E.recording) return; if (!E.playing) { E.sess.set(id, E.sess.get(id) || []); await play({ countIn: S.settings.countIn * barLen() }); } const q = { track: id, scene, kind: t.type === 'inst' ? 'midi' : 'audio', s: Math.max(nextQ(), recStart), e: null, notes: [], open: new Map(), chunks: [] };
  if (q.kind === 'audio') { try { const c = await chainFor(t); q.cap = capture(c.out, (d) => q.chunks.push(d)); q.stereo = t.input.ch === 'st'; } catch (e) { emit('toast', e.message); return; } } E.slotRec = q; if (!E.sess.has(id)) put(id, { scene: null, s: q.s }); emit('session'); emit('transport');
}
function cancelSlot() { const q = E.slotRec; E.slotRec = null; q?.cap?.stop(); emit('session'); }
function slotTick(end) { const q = E.slotRec; if (!q || q.e == null || q.done || end < q.e - 1e-6) return; q.done = true; const t = track(q.track); if (q.kind === 'midi') { t.clips[q.scene] = { id: uid(), kind: 'midi', name: t.name, start: 0, len: q.e - q.s, notes: q.notes, ctl: [] }; put(q.track, { scene: q.scene, s: q.e, e: Infinity }); q.clip = t.clips[q.scene]; } }
async function slotDone() { const q = E.slotRec; if (!q?.done || q.busy) return; const rt = roundTrip(); if (position() < q.e + (q.kind === 'midi' ? 0.05 : rt / spb() + 0.12)) return; q.busy = true; const t = track(q.track), sr = E.ctx.sampleRate; if (q.kind === 'midi') { for (const n of q.open.values()) n.d = Math.max(0.05, q.e - q.s - n.t); for (const n of q.notes) if (n.t >= q.clip.len) n.t = 0; } else { const from = Math.round((timeOf(q.s) + rt) * sr), len = Math.round((q.e - q.s) * spb() * sr), ch = (q.stereo ? [0, 1] : [0]).map((c) => join(q.chunks, c, from, len)); q.cap.stop(); const id = await A.addAsset(encodeWav(ch, sr, 32), { name: t.name + ' loop', kind: 'audio', ext: 'wav', rec: true }), b = new AudioBuffer({ length: len, sampleRate: sr, numberOfChannels: ch.length }); ch.forEach((x, i) => b.copyToChannel(x, i)); A.setBuffer(id, b); t.clips[q.scene] = { id: uid(), kind: 'audio', name: t.name, asset: id, start: 0, off: 0, dur: len / sr, gain: 0, fi: 0, fo: 0 }; put(q.track, { scene: q.scene, s: q.e, e: Infinity, chase: true }); } E.slotRec = null; commit('Record clip'); emit('session'); }
/** Write a live clip performance into the arrangement. */
export async function perform() { if (E.perform) return stop(); E.perform = []; E.performAt = null; for (const [id, L] of E.sess) for (const q of L) if (q.e === Infinity) E.perform.push({ id, ...q, s: E.playing ? position() : E.pos }); if (!E.playing) await play(); E.performAt = position(); emit('session'); emit('transport'); }
function finishPerform() {
  const H = E.perform, end = E.pos; E.perform = null; if (end - (E.performAt ?? end) < 0.5) return emit('session'); const by = new Map(); for (const h of H) (by.get(h.id) || by.set(h.id, []).get(h.id)).push(h); let n = 0;
  for (const [id, L] of by) { const t = track(id); if (!t) continue; L.sort((a, b) => a.s - b.s); const first = Math.max(0, L[0].s); cutRange(t, first, end); if (t.regions.some((r) => r.kind === 'midi')) t.regions = t.regions.filter((r) => r.start + rLen(r) <= first + 1e-6 || r.start >= end); L.forEach((h, i) => { const c = h.scene != null && t.clips[h.scene], e = Math.min(end, L[i + 1]?.s ?? end); if (!c) return; const len = clipLen(c); for (let b = h.s; b < e - 0.02; b += len) { const r = cloneRegion(c, { start: b }); if (r.kind === 'midi') r.len = Math.min(len, e - b); else r.dur = Math.min(r.dur, (e - b) * spb()); t.regions.push(r); n++; } }); }
  E.sess.clear(); commit('Session performance'); emit('session'); emit('toast', n ? `Your performance is in the arrangement: ${n} regions.` : 'No clips were launched.'); if (n) emit('view', 'arrange');
}
export function sustain(on) { pedal = on; if (!on) for (const p of [...pedaled]) noteOff(p, true); }
export function control(k, v) { const b = E.graph && position(); for (const t of targets()) { const i = E.graph?.strips.get(t.id)?.inst; if (k === 'pb') i?.bend?.(v * 2, E.ctx.currentTime); else i?.mod?.(v, E.ctx.currentTime); const m = E.recording && E.rec.midi.get(t.id); if (m && b >= E.rec.start) m.ctl.push({ t: b, k, v }); } }
export function panic() { pedal = false; pedaled.clear(); held.clear(); for (const a of arps.values()) a.arp = []; if (!E.graph) return; for (const s of E.graph.strips.values()) { s.inst?.panic?.(); for (const v of [...(s.inst?.voices || [])]) v.kill(); } emit('keys-clear'); }
/** Short audition of one note on a track. */
export function audition(id, p, v = 0.8, sec = 0.35) { const i = E.graph?.strips.get(id)?.inst; if (!i || E.ctx.state !== 'running') return; const x = i.start(p, v, E.ctx.currentTime); x.release(E.ctx.currentTime + sec); }
export const isDrum = (t) => !!drumNotes(t?.inst);

/** Plays clicks and finds them in the input. Needs speakers near the microphone, or a loopback cable. */
export async function calibrate() {
  await ensure(); if (E.playing) stop(); const s = await openInput(S.settings.inputDevice || ''), got = [], cap = capture(s.node, (d) => got.push(d)), sr = E.ctx.sampleRate, t0 = E.ctx.currentTime + 0.5, N = 6; const g = clickOut.gain.value; clickOut.gain.value = 1; for (let i = 0; i < N; i++) click(t0 + i * 0.5, 2200, 1);
  await new Promise((r) => setTimeout(r, 500 + N * 500 + 400)); await cap.stop(); clickOut.gain.value = g; if (!inputs.size) closeInput('');
  if (!got.length) throw new Error('No input signal'); const f0 = got[0].frame, l = got[got.length - 1], x = join(got, 0, f0, l.frame + l.data[0].length - f0), ds = [];
  for (let i = 0; i < N; i++) { const a = Math.round((t0 + i * 0.5) * sr) - f0, seg = x.subarray(Math.max(0, a), a + Math.round(0.45 * sr)); let pk = 0; for (const v of seg) pk = Math.max(pk, Math.abs(v)); const floor = x.subarray(Math.max(0, a - 2000), Math.max(1, a)).reduce((m, v) => Math.max(m, Math.abs(v)), 0); if (pk < 0.004 || pk < floor * 4) continue; ds.push(seg.findIndex((v) => Math.abs(v) > pk * 0.4) / sr); }
  if (ds.length < 3) throw new Error('The clicks were not heard. Turn the speakers up, unplug headphones, and place the microphone near a speaker.'); ds.sort((a, b) => a - b); const m = ds[ds.length >> 1]; if (ds[ds.length - 1] - ds[0] > 0.03) throw new Error('The result varied too much. Try again in a quieter room.');
  S.settings.latencyMs = Math.round(m * 10000) / 10; saveSettings(); return S.settings.latencyMs;
}

// ---- export ----
/** Render to an AudioBuffer-like {chs, rate}. only: track id for stems (keeps sends to buses). */
export async function render({ from = 0, to, rate = 44100, tail = 6, only = null, onProgress = () => {} }) {
  const P = structuredClone(S.P); if (only) for (const t of P.tracks) if (t.type !== 'bus') { t.solo = t.id === only; if (t.solo) t.mute = false; } const sp = spb(P), LEAD = 0.05, body = (to - from) * sp;
  const usesWam = P.tracks.some((t) => t.inst?.kind === 'wam' || t.inserts.some((i) => i.kind === 'wam')) || P.master.inserts.some((i) => i.kind === 'wam');
  if (P.tracks.some((t) => t.inst?.kind === 'wam' && !t.mute && t.regions.length && (!only || t.id === only)) && /applewebkit/i.test(navigator.userAgent) && !/chrome|chromium/i.test(navigator.userAgent)) throw Object.assign(new Error('Safari cannot play plugin instruments offline'), { offline: true });
  const total = Math.ceil((LEAD + body + tail + 1) * rate); if (total > rate * 60 * 45) throw new Error('Songs over 45 minutes are too long to export in a browser.'); const ctx = new OfflineAudioContext(2, total, rate), g = await new Graph(ctx, { offline: true }).init(); await g.sync(P);
  for (const s of g.strips.values()) { const t = P.tracks.find((x) => x.id === s.id); if (t?.inst?.type === 'real' && s.errors.has('inst')) throw new Error(t.name + ': ' + s.errors.get('inst')); }
  const bad = []; for (const s of [g.master, ...g.strips.values()]) for (const [k, m] of s.errors) if (!E.graph.strip(s.id)?.errors.has(k)) bad.push(m); if (bad.length) throw Object.assign(new Error('A plugin could not render offline: ' + bad[0]), { offline: true }); if (usesWam) await new Promise((r) => setTimeout(r, 400));
  const lanes = [...P.tracks, P.master].some((t) => !t.frozen && Object.entries(t.auto || {}).some(([k, v]) => k.includes(':') && v.length)); if (lanes && !ctx.suspend) throw Object.assign(new Error('This browser cannot render knob automation offline'), { offline: true });
  const step = 4 / sp, go = (b, first) => g.schedule(P, b, Math.min(to, b + step), LEAD + (b - from) * sp, { chase: first, cap: to });
  if (ctx.suspend) { // render in 4-second slices to keep memory low, and step knob automation as we go
    const q = (t) => (Math.floor((t * rate) / 128) * 128) / rate, at = new Map(), add = (t, f) => { const k = q(t); if (k <= 0) return f(); (at.get(k) || at.set(k, []).get(k)).push(f); };
    go(from, true); for (let b = from + step; b < to; b += step) { const B = b; add(LEAD + (b - from) * sp - 0.03, () => { onProgress((((B - from) * sp) / (body + tail)) * 0.95); go(B, false); }); } if (lanes) for (let t = 0.05; t < LEAD + body; t += 0.05) add(t, () => {});
    for (const [t, F] of at) if (t < total / rate - 0.01) ctx.suspend(t).then(() => { try { for (const f of F) f(); g.flush(t + 0.03); } finally { ctx.resume(); } }); g.flush(LEAD);
  } else for (let b = from, f = true; b < to; b += step, f = false) go(b, f);
  const buf = await ctx.startRendering(); g.dispose(); const head = Math.round((LEAD + g.latency) * rate), min = Math.round(body * rate); let end = Math.min(buf.length - head, Math.round((body + tail) * rate)); const chs = [0, 1].map((c) => buf.getChannelData(c).subarray(head, head + end));
  while (end > min && Math.abs(chs[0][end - 1]) < 1e-4 && Math.abs(chs[1][end - 1]) < 1e-4) end--; onProgress(1); return { chs: chs.map((x) => x.slice(0, end)), rate };
}
/** Real-time bounce, for plugins that refuse to run offline. */
export async function bounceLive({ from = 0, to, tail = 6, onProgress = () => {} }) {
  await ensure(); if (E.playing) stop(); const lp = S.P.loop.on, mt = E.metro; S.P.loop.on = false; E.metro = false; const got = [], cap = capture(E.graph.master.out, (d) => got.push(d)), sr = E.ctx.sampleRate, sp = spb(); await play({ from }); ending = false; const t0 = anchors[0].t, end = t0 + (to - from) * sp;
  try { while (E.playing && E.ctx.currentTime < end) { onProgress((E.ctx.currentTime - t0) / (end - t0 + tail)); await new Promise((r) => setTimeout(r, 20)); } const early = E.ctx.currentTime < end; stop(); if (early) throw new Error('Export stopped'); await new Promise((r) => setTimeout(r, tail * 1000)); } finally { await cap.stop(); S.P.loop.on = lp; E.metro = mt; }
  const n = Math.round(((to - from) * sp + tail) * sr); return { chs: [0, 1].map((c) => join(got, c, Math.round((t0 + E.graph.latency) * sr), n)), rate: sr };
}
export { makePeaks };

/** Freeze: render the track with its instrument and effects, then free them. */
export async function freeze(t, onProgress) {
  if (t.frozen) { t.frozen = null; commit('Unfreeze'); return; } await ensure(); if (E.playing) stop(); await E.graph.captureStates(S.P); const sv = { m: S.P.master, s: t.sends, v: t.vol, p: t.pan, a: t.auto, mu: t.mute }; let r; try { S.P.master = { vol: 0, inserts: [] }; t.sends = {}; t.vol = 0; t.pan = 0; t.mute = false; t.auto = { ...t.auto, vol: [], pan: [] }; r = await render({ from: 0, to: Math.max(1, projectEnd()), rate: E.ctx.sampleRate, only: t.id, onProgress }); } finally { S.P.master = sv.m; t.sends = sv.s; t.vol = sv.v; t.pan = sv.p; t.auto = sv.a; t.mute = sv.mu; }
  const id = await A.addAsset(encodeWav(r.chs, r.rate, 24), { name: t.name + ' frozen', kind: 'audio', ext: 'wav', hidden: true }); t.frozen = { asset: id, dur: r.chs[0].length / r.rate, off: 0 }; t.arm = false; commit('Freeze');
}
/** Start the audio clock position helpers used by the recorder UI. */
export const isLooping = looping;
