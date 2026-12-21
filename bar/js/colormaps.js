// Colour maps shared with the KinoCam repo: turbo (thermal.js) and inferno (shaders.js).
export function turbo(t) {
  t = Math.max(.08, Math.min(1, t));
  if (t > .45) t = t < .70 ? .45 + 1.6 * (t - .45) : .85 + .5 * (t - .70);
  const r = .13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))));
  const g = .09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))));
  const b = .1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))));
  const a = Math.min(1, Math.max(0, (t - .83) / .12));
  return [Math.max(0, Math.min(1, r + a * (.98 - r))), Math.max(0, Math.min(1, g + a * (.135 - g))), Math.max(0, Math.min(1, b + a * (.075 - b)))];
}
export const turboCss = t => { const [r, g, b] = turbo(t); return `rgb(${Math.round(255 * r)},${Math.round(255 * g)},${Math.round(255 * b)})`; };
export const heatGradient = 'linear-gradient(90deg,' + Array.from({length: 41}, (_, i) => turboCss(i / 40)).join(',') + ')';
export const INFERNO_LUT = [[0,0,4],[40,11,84],[101,21,110],[159,42,99],[212,72,66],[245,125,21],[250,193,39],[252,255,164]];
export function inferno(t) {
  const s = Math.max(0, Math.min(1, t)) * (INFERNO_LUT.length - 1);
  const i = Math.min(INFERNO_LUT.length - 2, Math.floor(s)), f = s - i, a = INFERNO_LUT[i], b = INFERNO_LUT[i + 1];
  return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)];
}
export const infernoGradient = 'linear-gradient(90deg,' + Array.from({length: 21}, (_, i) => { const [r, g, b] = inferno(i / 20); return `rgb(${r},${g},${b})`; }).join(',') + ')';
