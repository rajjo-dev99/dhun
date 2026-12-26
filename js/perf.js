// Eco mode: lighter processing for slow computers and phones. 'auto' looks at the hardware.
import { S } from './model.js';
const weak = (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 8) <= 3 || (/android|iphone|ipad/i.test(navigator.userAgent) && (navigator.hardwareConcurrency || 4) <= 6);
export const isWeak = weak;
const small = (navigator.deviceMemory || 8) <= 2 || (/android|iphone|ipad/i.test(navigator.userAgent) && (navigator.hardwareConcurrency || 4) <= 6);
/** Little memory: recorded instruments use one channel and fewer takes. A slow processor alone does not need that. */
export const lowMemory = () => (S.settings.eco === 'on' ? true : S.settings.eco === 'off' ? false : small);
export const eco = () => (S.settings.eco === 'on' ? true : S.settings.eco === 'off' ? false : weak);
