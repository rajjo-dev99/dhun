import { unzipSync, zipSync } from '../vendor/fflate.js';
/** Returns Map(path -> Uint8Array), skipping folders and OS junk files. */
export function unzip(ab) {
  let total = 0; let o;
  try { o = unzipSync(new Uint8Array(ab), { filter: (f) => { if (f.name.endsWith('/') || f.name.includes('__MACOSX') || /(^|\/)\._|\.DS_Store$/.test(f.name)) return false; total += f.originalSize; if (total > 1.5e9) throw new Error('Archive is too large to open in a browser'); return true; } }); } catch (e) { throw new Error('Could not open the zip file: ' + e.message); }
  return new Map(Object.entries(o).map(([k, v]) => [k.replace(/\\/g, '/'), v]));
}
export const zip = (map) => zipSync(Object.fromEntries(map), { level: 1 });
