// Small shared helpers. No dependencies.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const db2g = (d) => (d <= -60 ? 0 : Math.pow(10, d / 20));
export const g2db = (g) => (g <= 1e-6 ? -120 : 20 * Math.log10(g));
export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const NN = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (m) => NN[m % 12] + (Math.floor(m / 12) - 1);
export const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
export const fmtBytes = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
export const safeName = (s) => (s || 'untitled').replace(/[^\p{L}\p{M}\p{N}._ -]+/gu, '').trim() || 'untitled';

/** el('div.cls', {onclick, text, title, ...attrs}, ...children) */
export function el(sel, props = {}, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const e = document.createElement(tag || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || (v === false && !k.startsWith('aria-'))) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? e.style.setProperty(p, x) : (e.style[p] = x);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) e[k] = v;
    else e.setAttribute(k, v === true ? (k.startsWith('aria-') ? 'true' : '') : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k);
  return e;
}

/** Replace children, ignoring null and false. */
export const fill = (e, ...kids) => e.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

const subs = {};
export const on = (ev, fn) => ((subs[ev] ||= []).push(fn), fn);
export const emit = (ev, d) => { for (const f of subs[ev] || []) { try { f(d); } catch (e) { console.error('[' + ev + ']', e); } } };

export function download(data, name, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export function pickFiles(accept = '', multiple = true) {
  return new Promise((res) => {
    const i = el('input', { type: 'file', style: { position: 'fixed', left: '-999px' } });
    if (accept) i.accept = accept;
    i.multiple = multiple;
    i.onchange = () => { res([...i.files]); i.remove(); };
    i.addEventListener('cancel', () => { res([]); i.remove(); });
    document.body.append(i); i.click();
  });
}
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const tick = () => new Promise((r) => setTimeout(r, 0));
