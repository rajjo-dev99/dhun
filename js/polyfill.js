// Fills gaps in browsers from about 2021 (Chrome 80, Firefox 78, Safari 14.1).
if (typeof structuredClone !== 'function') globalThis.structuredClone = (o) => (o === undefined ? o : JSON.parse(JSON.stringify(o, (k, v) => (v === Infinity ? '__inf' : v)), (k, v) => (v === '__inf' ? Infinity : v)));
if (!Element.prototype.replaceChildren) Element.prototype.replaceChildren = function (...n) { while (this.lastChild) this.removeChild(this.lastChild); this.append(...n); };
if (!window.ResizeObserver) window.ResizeObserver = class { constructor(f) { this.f = f; } observe() { addEventListener('resize', this.f); setTimeout(this.f, 0); } disconnect() { removeEventListener('resize', this.f); } };
if (!window.CSS) window.CSS = {}; if (!CSS.escape) CSS.escape = (s) => String(s).replace(/[^\w-]/g, '\\$&');
