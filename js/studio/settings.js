/**
 * What the Studio menu can change about the picture. One plain object, the same for the machine view and for the light heads.
 * engine: 'raster' standard picture, 'high' High Rendering, 'path' the same with a path traced picture as soon as the view rests.
 */
export const PICTURE = Object.freeze({
  engine: 'raster', detail: true,
  scale: 1, msaa: 4, taa: false, stills: 96,                                             // points per point of the screen, edges, pictures of the still image
  samples: 512, bounces: 5, denoise: true, power: 1, live: false,                        // path tracing. power: 0 gentle, 1 normal, 2 everything the chip has
  bounce: true, mirror: true, dust: true, haze: 1,
  light: 'studio', lightPower: 1, lightTurn: 0, warmth: 0, hard: .5,
  housing: 'anodised', metal: 'brushed', belt: 'pu', flour: 'fine', bench: 'studio', textures: 1024, relief: 1,
  bloom: 1, exposure: 0, curve: 'true', vignette: .16, grain: 0, fringe: 0, blur: 0,     // the camera. blur: 0 no depth of field, 1 a lot
});
export const CURVES = {true: 0, film: 1, gentle: 2};

/** Ready sets. The names are the buttons at the top of the menu. */
export const PRESETS = {
  standard: {label: 'Standard', note: 'Any computer', set: {engine: 'raster'}},
  high: {label: 'High', note: 'Graphics card', set: {engine: 'high'}},
  ultra: {label: 'Ultra', note: 'Fast graphics card', set: {engine: 'high', msaa: 8, taa: true, stills: 256, scale: 1.25, textures: 2048, relief: 1.15}},
  max: {label: 'Max', note: 'RTX class, path traced', set: {engine: 'path', msaa: 8, taa: true, stills: 128, scale: 1, samples: 8192, bounces: 12, power: 2, live: true, textures: 4096, relief: 1.25, blur: .12, haze: 1.2}},
};
/** Settings that say what is shown and not how well: choosing a preset leaves them alone. */
export const TASTE = ['light', 'lightPower', 'lightTurn', 'warmth', 'hard', 'housing', 'metal', 'belt', 'flour', 'bench', 'exposure', 'curve', 'vignette', 'grain', 'fringe', 'bloom', 'haze', 'dust'];

export function withPreset(now, name) { const out = {...PICTURE, ...PRESETS[name].set}; for (const k of TASTE) if (!(k in PRESETS[name].set)) out[k] = now[k] ?? PICTURE[k]; return out; }
/** Name of the preset these settings belong to, or 'custom'. */
export function presetOf(s) { return Object.keys(PRESETS).find(name => { const p = withPreset(s, name); return Object.keys(PICTURE).every(k => p[k] === s[k] || p.engine === 'raster' && s.engine === 'raster'); }) ?? 'custom'; }
/** Unknown names and impossible numbers of an old store are replaced. */
export function clean(s, surfaces = null) {
  const out = {...PICTURE}; for (const k in PICTURE) if (s && typeof s[k] === typeof PICTURE[k] && (typeof s[k] !== 'number' || Number.isFinite(s[k]))) out[k] = s[k];
  if (!['raster', 'high', 'path'].includes(out.engine)) out.engine = 'raster'; if (!(out.curve in CURVES)) out.curve = 'true'; if (surfaces) for (const slot in surfaces) if (!surfaces[slot][out[slot]]) out[slot] = PICTURE[slot]; return out;
}
