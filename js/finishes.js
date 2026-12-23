/**
 * What the parts are made of. The model files only know names and rough colours; here every name gets the finish of the real thing.
 * Colours are sRGB. Metal parts reflect the studio, so their colour is the colour of the reflection.
 */
import * as T from 'three';
import {finish} from './look.js';

// [name, colour, metal, rough, {grain, brushed, size, coat, cap, kind}, glow]
const LIST = [
  [/^Midnight/, 0x4d525a, .52, .37, {grain: .35, brushed: .24, size: .075}],                                 // black hard anodised aluminium
  [/^GoyaLab \| matte/, 0x2c2f34, .30, .44, {grain: .8, size: .10}],
  [/^Graphite/, 0x555a62, .55, .36, {grain: .4, size: .12}],
  [/^Lens black/, 0x26282d, .30, .32, {grain: .3, size: .16}],
  [/^Satin aluminium/, 0xd2d4d6, 1, .33, {brushed: .55, size: .055}],
  [/^Ground steel/, 0xbcbfc3, 1, .23, {brushed: .30, size: .07}],
  [/^Nickel/, 0xcfccc2, 1, .25, {brushed: .2}],
  [/^Silicone jacket/, 0x22252b, 0, .50], [/^Gasket/, 0x101215, 0, .60], [/^PU \| belt/, 0x1d2024, 0, .62, {grain: .5, size: .08, kind: 4}],
  [/^T1 \| indigo/, 0x4a4c86, 0, .46], [/^T2 \| copper/, 0x96463a, 0, .46], [/^Sync \| amber/, 0xf0a02c, 0, .42], [/^Trigger pair/, 0xc8741f, 0, .45],
  [/^Terminal block/, 0x2f8a56, 0, .50], [/^Display \| black/, 0x0a0c0f, 0, .30],
  [/^VIS \| violet/, 0x8f79ff, .15, .34, {}, .10], [/^NIR \| vermilion/, 0xff5b40, .15, .34, {}, .10], [/^Laser mark/, 0xeef1f4, 0, .5, {}, .10], [/^Secondary mark/, 0x9fb0bd, 0, .5, {}, .06],
  [/^Control \| ice/, 0x7fdcf0, 0, .35, {}, .55], [/^Ready/, 0x3cff9e, 0, .3, {}, 2.2], [/^Power \| blue/, 0x3b9cff, 0, .3, {}, 2.6],
  [/^KinoCam (VIS|NIR)/, null, 0, .44, {coat: .55}], [/^GoyaLab T-Li(ght|nk)/, null, 0, .50, {coat: .30}],
  // light heads: anodised parts of the UV heads, then the B01 bar
  [/^anod_black$/, 0x52565e, .58, .36, {grain: .35, brushed: .24, size: .075, cap: 0x9aa1a9}], [/^anod_black2$/, 0x565b63, .40, .39, {grain: .6, size: .10, cap: 0xa2a9b0}], [/^sheet_black$/, 0x3d4147, .30, .46, {grain: .6, size: .12, cap: 0x8f969e}],
  [/^anod_grey$/, 0xb9bfc7, .85, .38, {grain: .45, size: .10, cap: 0xb4bbc3}], [/^alu$/, 0xd3d6d9, 1, .34, {brushed: .5, size: .06, cap: 0xb4bbc3}], [/^mirror$/, 0xeef1f4, 1, .10, {cap: 0xb4bbc3}],
  [/^steel$/, 0xc3c6ca, 1, .26, {brushed: .25, cap: 0x7f868e}], [/^stainless$/, 0xc9cbce, 1, .27, {brushed: .25, cap: 0x868d95}], [/^nickel$/, 0xcfc9ba, 1, .24, {cap: 0x8d8f8c}], [/^steel_black$/, 0x2b2e33, .55, .42, {cap: 0x7f868e}],
  [/^pcb$/, 0xc98a5e, .55, .42, {cap: 0xc27d4e}], [/^gold$/, 0xe9bd62, 1, .24, {cap: 0xd1a850}], [/^tin$/, 0xc8cbcf, 1, .30, {cap: 0x9a9fa5}],
  [/^graphite$/, 0x4a4e55, .40, .42, {grain: .6, size: .11, cap: 0x5a6069}], [/^silicone$/, 0xc9482f, 0, .48, {cap: 0xb24029}], [/^red$/, 0xc9482f, 0, .48], [/^seal$/, 0x3d8f8a, 0, .55], [/^rubber$/, 0x25282c, 0, .6], [/^tim$/, 0xb7bcc4, 0, .55], [/^ink$/, 0x474c54, .35, .41, {grain: .6, size: .11, cap: 0x9aa1a9}],
  [/^board$/, 0x27685f, 0, .40, {coat: .3, cap: 0xb98a5a}], [/^white$/, 0xeeebe2, 0, .46], [/^white_plastic2?$/, 0xe4e4e0, 0, .44, {cap: 0xd4d4d0}], [/^poly_black$/, 0x24272c, 0, .46, {cap: 0x43474e}], [/^black_plastic$/, 0x1b1d20, 0, .46, {cap: 0x3a3e44}], [/^ceramic$/, 0xf1ede2, 0, .42, {coat: .25, cap: 0xe4dfd2}],
  [/^thermostat$/, 0x3459c8, 0, .42, {cap: 0x2c4aa6}], [/^fan_black$/, 0x202327, 0, .50, {cap: 0x3d4249}], [/^fan_rotor$/, 0x2b2f35, 0, .44, {coat: .2, cap: 0x474c54}], [/^filter_mat$/, 0xe6e0cf, 0, .92, {grain: 1, size: .30, cap: 0xd8d1be}], [/^violet$/, 0x7a4ef0, .30, .38, {grain: .5, size: .12, cap: 0x9aa1a9}], [/^ember$/, 0xd64f2a, .30, .38, {grain: .5, size: .12, cap: 0x9aa1a9}], [/^mask$/, 0x1b1d20, 0, .46, {cap: 0x3a3e44}],
];
/** Clear parts: colour, opacity, colour of a cut, glass (thickness in mm, radius of a round rod, colour depth). */
const CLEAR = {quartz: [0xe2f2ff, .24, 0xa9d4f2, [10, 5, .8]], bk7: [0xd6eeff, .28, 0x9bcaf0, [3.4, 0, .5]], zwb2: [0x3a17a8, .78, 0x4322b8, [2, 0, 1.1]], led_glass: [0xeef3ff, .14, 0xc9d6ee], nir_glass: [0xfff0ea, .14, 0xeed6cb], lens: [0xd6eeff, .28, 0x9bcaf0, [5, 0, .5]], filter: [0x3a17a8, .78, 0x4322b8, [2, 0, 1.1]], 'AR | front element': [0x6a5cc0, .55, 0x9bcaf0, [4, 0, .6]]};
const done = new WeakSet(), simple = new WeakMap();
/**
 * Coated and clear parts of the model files as standard materials. One piece of real glass would make three.js draw the whole scene a
 * second time, in every picture and with a second set of programs.
 */
function standard(m) {
  if (!m?.isMeshPhysicalMaterial) return m;
  if (!simple.has(m)) { const s = new T.MeshStandardMaterial(); T.MeshStandardMaterial.prototype.copy.call(s, m); simple.set(m, s); }
  return simple.get(m);
}

/** Gives one material its finish and returns it. Materials without a known name keep their own values. */
export function refine(m) {
  m = standard(m);
  if (!m?.isMeshStandardMaterial || done.has(m)) return m;
  done.add(m); m.normalMap = m.roughnessMap = m.metalnessMap = m.bumpMap = m.aoMap = null;
  if (CLEAR[m.name]) {
    const [c, o, cap, glass] = CLEAR[m.name]; m.color.setHex(c); m.opacity = o; m.transparent = true; m.depthWrite = false; m.side = T.FrontSide; m.metalness = 0; m.roughness = .05; m.defines = {...m.defines, GLASS: 1}; return finish(m, {cap, glass});
  }
  const hit = LIST.find(([name]) => name.test(m.name)); if (!hit) return m;
  const [, colour, metal, rough, f, glow] = hit; if (colour !== null) m.color.setHex(colour); m.metalness = metal; m.roughness = rough; finish(m, f);
  if (glow !== undefined) { m.emissive.setHex(colour); m.emissiveIntensity = glow; } else if (m.emissive && !m.map) m.emissive.setHex(0);
  return m;
}
/** All materials under an object. thin: names of meshes that are open shells and have to be drawn from both sides. */
export function refineAll(root, thin = /(?!)/) {
  root.traverse(o => { if (!o.isMesh) return; o.material = Array.isArray(o.material) ? o.material.map(refine) : refine(o.material); for (const m of [o.material].flat()) { if (m.isMeshStandardMaterial && !m.transparent) m.side = thin.test(o.name) || thin.test(m.name) ? T.DoubleSide : T.FrontSide; } });
  return root;
}
