/**
 * Surfaces for High Rendering: the grain of anodised aluminium, brushing marks, the weave of a belt, flour, the bench. Every one is a formula that the
 * graphics chip turns into a picture of the wanted size, so there is nothing to download and no size where it gets blurred.
 *
 * A surface fills one of five places (SLOTS). Two layers per place:
 *   A  slope in x and y, roughness, height       B  colour (times two), how much of it is metal
 * All tiles repeat without a seam. Sizes are true: mm is the width of one tile on the part.
 */
import * as T from 'three';
import {kernel, sheets} from './gpu.js';

export const SLOTS = ['housing', 'metal', 'belt', 'flour', 'bench'];

const NOISE = /* glsl */`
  uvec3 h3(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
  vec3 rnd(ivec2 p, ivec2 n, int s) { p = ((p % n) + n) % n; return vec3(h3(uvec3(p, s)) >> 8u) * 5.9604645e-8; }
  /** Smooth noise that repeats after n cells. */
  float vn(vec2 u, ivec2 n, int s) { vec2 q = u * vec2(n); ivec2 i = ivec2(floor(q)); vec2 f = q - vec2(i); f = f * f * f * (f * (f * 6. - 15.) + 10.); return mix(mix(rnd(i, n, s).x, rnd(i + ivec2(1, 0), n, s).x, f.x), mix(rnd(i + ivec2(0, 1), n, s).x, rnd(i + ivec2(1, 1), n, s).x, f.x), f.y); }
  float vn(vec2 u, int n, int s) { return vn(u, ivec2(n), s); }
  float fbm(vec2 u, int n, int s) { float a = .5, r = 0.; for (int i = 0; i < 6; i++) { r += a * vn(u, n, s + i); n *= 2; a *= .5; } return r / .984; }
  /** Cells: distance to the nearest and the second nearest point, and a number for the nearest. */
  vec3 cells(vec2 u, int n, int s) { vec2 q = u * float(n); ivec2 i = ivec2(floor(q)); vec2 f = q - vec2(i); float a = 9., b = 9., k = 0.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec3 r = rnd(i + ivec2(x, y), ivec2(n), s); vec2 d = vec2(x, y) + r.xy - f; float e = dot(d, d); if (e < a) { b = a; a = e; k = r.z; } else if (e < b) b = e; } return vec3(sqrt(a), sqrt(b), k); }
  float lines(vec2 u, int n, int s) { return .55 * vn(u, ivec2(3, n), s) + .30 * vn(u, ivec2(7, n * 2), s + 1) + .15 * vn(u, ivec2(17, n * 4), s + 2); }`;

/**
 * text: sets h (height in mm), r (roughness, .5 = as the part has it), c (colour, .5 = as the part has it), k (metal, .5 = as the part has it) at u, 0 to 1 over the tile.
 * tint: colour of the whole part times this. rough, metal: added to the part.
 */
export const SURFACES = {
  housing: {
    anodised: {label: 'Black anodised', mm: 12, text: 'float a = fbm(u, 96, 1), b = vn(u, 300, 9), d = lines(u, 160, 21); h = .0035 * a + .0022 * b + .0016 * d; r = .5 + .22 * (b - .5) + .16 * (d - .5) + .10 * (fbm(u, 6, 40) - .5); c = vec3(.5 + .05 * (a - .5) + .05 * (fbm(u, 5, 50) - .5)); vec3 p = cells(u, 46, 60); float pit = smoothstep(.10, .03, p.x) * step(.82, p.z); h -= .006 * pit; r += .2 * pit;'},
    blasted: {label: 'Bead blasted', mm: 10, text: 'float a = 1. - cells(u, 120, 3).x, b = 1. - cells(u, 210, 5).x; h = .010 * a * a + .006 * b * b; r = .60 + .10 * (a - .5); c = vec3(.5 + .06 * (a - .5));', rough: .06},
    grey: {label: 'Titanium grey', mm: 12, text: 'float a = fbm(u, 96, 1), b = vn(u, 300, 9); h = .0035 * a + .0022 * b; r = .5 + .22 * (b - .5) + .10 * (fbm(u, 6, 40) - .5); c = vec3(.5 + .05 * (a - .5));', tint: [3.1, 3.0, 2.85], metal: .20},
    silver: {label: 'Silver anodised', mm: 12, text: 'float a = fbm(u, 110, 1), b = vn(u, 320, 9); h = .0030 * a + .0018 * b; r = .5 + .18 * (b - .5); c = vec3(.5 + .04 * (a - .5));', tint: [7.4, 7.4, 7.5], metal: .34, rough: -.02},
    powder: {label: 'Powder coated', mm: 16, text: 'float a = fbm(u, 16, 2), b = fbm(u, 44, 7), d = cells(u, 150, 11).x; h = .030 * a + .010 * b; r = .62 + .10 * (b - .5); c = vec3(.5 + .04 * (a - .5) + .03 * (d - .4)); k = .1;', rough: .10, metal: -.5},
  },
  metal: {
    brushed: {label: 'Brushed', mm: 22, text: 'float a = lines(u, 220, 1), b = lines(u, 90, 31); h = .0040 * a + .0030 * b; r = .5 + .55 * (a - .5) + .20 * (b - .5); c = vec3(.5 + .16 * (a - .5) + .08 * (fbm(u, 5, 50) - .5)); float s = smoothstep(.86, .90, vn(u, ivec2(2, 340), 77)); h -= .004 * s; r += .16 * s;'},
    extruded: {label: 'Extruded', mm: 26, text: 'float a = lines(u, 60, 1), b = lines(u, 240, 31), d = fbm(u, 9, 60); h = .0050 * a + .0016 * b; r = .52 + .24 * (a - .5) + .14 * (d - .5); c = vec3(.5 + .07 * (a - .5) + .09 * (d - .5));', rough: .03},
    ground: {label: 'Ground', mm: 14, text: 'float a = lines(u, 300, 1), b = lines(u.yx, 300, 2), d = fbm(u, 40, 9); h = .0022 * a + .0010 * b + .001 * d; r = .45 + .30 * (a - .5) + .12 * (b - .5); c = vec3(.5 + .06 * (a - .5));', rough: -.05},
    polished: {label: 'Polished', mm: 40, text: 'float a = fbm(u, 7, 1), s = smoothstep(.93, .96, vn(u, ivec2(3, 420), 5)) + smoothstep(.93, .96, vn(u.yx, ivec2(4, 390), 8)); h = .0010 * a - .0010 * s; r = .5 + .14 * (a - .5) + .20 * s; c = vec3(.5);', rough: -.19},
    satin: {label: 'Blasted aluminium', mm: 9, text: 'float a = 1. - cells(u, 130, 3).x, b = fbm(u, 60, 8); h = .008 * a * a + .003 * b; r = .60 + .12 * (a - .5); c = vec3(.5 + .05 * (a - .5));', rough: .10},
  },
  belt: {
    pu: {label: 'Smooth PU', mm: 18, text: 'float a = fbm(u, 34, 3), b = fbm(u, 120, 9); h = .010 * a + .004 * b; r = .5 + .20 * (a - .5) + .12 * (b - .5); c = vec3(.5 + .08 * (a - .5));'},
    weave: {label: 'Woven', mm: 12, text: 'vec2 q = u * 20.; ivec2 i = ivec2(floor(q)); vec2 f = q - vec2(i) - .5; bool o = ((i.x + i.y) & 1) == 0; float w = o ? cos(f.x * 3.1416) * sqrt(max(0., 1. - 3.4 * f.y * f.y)) : cos(f.y * 3.1416) * sqrt(max(0., 1. - 3.4 * f.x * f.x)), y = o ? vn(u, ivec2(60, 400), 5) : vn(u, ivec2(400, 60), 6); h = .10 * max(0., w) + .010 * y; r = .66 + .16 * (y - .5); c = vec3(.34 + .22 * max(0., w) + .10 * (y - .5));', tint: [1.5, 1.5, 1.55], rough: .08},
    grip: {label: 'Grip top', mm: 14, text: 'vec2 q = u * 9.; q.x += .5 * mod(floor(q.y), 2.); vec2 f = fract(q) - .5; float d = max(abs(f.x), abs(f.x) * .5 + abs(f.y) * .87), k0 = smoothstep(.44, .34, d); h = .34 * k0 + .010 * fbm(u, 90, 4); r = .60 - .12 * k0; c = vec3(.42 + .10 * k0);'},
    white: {label: 'White food belt', mm: 18, text: 'float a = fbm(u, 34, 3), b = fbm(u, 120, 9); h = .008 * a + .003 * b; r = .5 + .16 * (a - .5); c = vec3(.5 + .03 * (a - .5));', tint: [44, 43, 41], rough: -.14},
  },
  flour: {
    fine: {label: 'White flour', mm: 22, text: 'vec3 p = cells(u, 150, 2), q = cells(u, 60, 5); float a = fbm(u, 90, 3), d = fbm(u, 12, 8), l = smoothstep(.55, .10, q.x) * step(.72, q.z); h = .10 * a + .06 * (1. - p.x) + .16 * d + .16 * l; r = .5; c = vec3(.5 + .10 * (a - .5) + .05 * (d - .5) - .05 * smoothstep(.3, .8, p.x));'},
    grain: {label: 'Whole grain', mm: 24, text: 'vec3 p = cells(u, 130, 2), q = cells(u, 34, 5), w = cells(u + .37, 70, 15); float a = fbm(u, 80, 3), d = fbm(u, 12, 8), s = smoothstep(.34, .20, q.x) * step(.62, q.z), t = smoothstep(.30, .16, w.x) * step(.70, w.z); h = .12 * a + .08 * (1. - p.x) + .16 * d + .14 * s; r = .5; c = vec3(.5, .485, .455) * (1. + .20 * (a - .5)); c = mix(c, vec3(.30, .20, .115), .82 * s); c = mix(c, vec3(.36, .26, .17), .7 * t);', tint: [.96, .93, .86]},
    semolina: {label: 'Semolina', mm: 20, text: 'vec3 p = cells(u, 46, 2), q = cells(u + .21, 74, 6); float a = smoothstep(.62, .05, p.x), b = smoothstep(.62, .05, q.x), d = fbm(u, 14, 8); h = .34 * a + .16 * b + .14 * d; r = .5; c = vec3(.50 + .07 * (p.z - .5) - .16 * smoothstep(.35, .75, p.x), .49 + .07 * (p.z - .5) - .16 * smoothstep(.35, .75, p.x), .46 + .05 * (p.z - .5) - .15 * smoothstep(.35, .75, p.x));', tint: [1., .93, .74]},
    maize: {label: 'Maize', mm: 20, text: 'vec3 p = cells(u, 66, 2), q = cells(u + .21, 110, 6); float a = smoothstep(.62, .05, p.x), b = smoothstep(.62, .05, q.x), d = fbm(u, 14, 8); h = .24 * a + .10 * b + .14 * d; r = .5; c = vec3(.5 + .10 * (p.z - .5)) - .13 * smoothstep(.35, .75, p.x);', tint: [1.02, .80, .34]},
  },
  bench: {
    studio: {label: 'Studio table', mm: 420, text: 'float a = fbm(u, 60, 3), d = fbm(u, 5, 8); h = .06 * a; r = .5 + .10 * (a - .5) + .10 * (d - .5); c = vec3(.5 + .03 * (a - .5) + .03 * (d - .5));'},
    concrete: {label: 'Concrete', mm: 900, text: 'float a = fbm(u, 7, 3), b = fbm(u, 44, 6), d = fbm(u, 190, 9); vec3 p = cells(u, 52, 12), q = cells(u + .4, 17, 14); float o = smoothstep(.20, .07, p.x) * step(.80, p.z), l = smoothstep(.02, .0, q.y - q.x) * step(.9, q.z); h = 1.1 * a + .7 * b + .3 * d - 2.2 * o; r = .66 + .22 * (b - .5) - .20 * (a - .5) + .1 * o; c = vec3(.5 + .34 * (a - .5) + .16 * (b - .5) + .10 * (d - .5) - .20 * o - .04 * l) * vec3(1.01, 1., .975);', tint: [4.6, 4.3, 3.6]},
    epoxy: {label: 'Epoxy floor', mm: 700, text: 'float a = fbm(u, 5, 3), b = fbm(u, 30, 6); vec3 p = cells(u, 120, 12); float f = smoothstep(.36, .28, p.x) * step(.80, p.z); h = .5 * a; r = .34 + .12 * (b - .5); c = vec3(.5 + .05 * (a - .5)) + (p.z > .9 ? .22 : -.18) * f;', tint: [3.0, 3.25, 3.3], rough: -.20},
    steel: {label: 'Steel table', mm: 340, text: 'float a = lines(u, 420, 1), b = lines(u, 150, 31), d = fbm(u, 5, 60); h = .010 * a; r = .42 + .30 * (a - .5) + .12 * (d - .5); c = vec3(.5 + .10 * (a - .5) + .07 * (b - .5) + .06 * (d - .5)); k = 1.;', tint: [11, 11, 10.4], rough: -.12},
    wood: {label: 'Oak table', mm: 760, text: 'float row = floor(u.y * 6.), n = rnd(ivec2(0, int(row)), ivec2(1, 6), 3).x; vec2 q = vec2(u.x, u.y); float w = vn(q + vec2(n, 0.), ivec2(4, 60), 5), g = lines(q + vec2(n, 0.), 260, 7), y = fbm(q + vec2(n, 0.), 6, 11), t = .5 + .5 * sin(6.2832 * (q.y * 6. * 9. + 2.4 * vn(q + vec2(n, 0.), ivec2(3, 18), 9))), e = min(fract(u.y * 6.), 1. - fract(u.y * 6.)), j = smoothstep(.0, .012, e), v = smoothstep(.80, .90, vn(q, ivec2(24, 700), 21)); h = .20 * g + .5 * j - .35 * v; r = .54 + .20 * (g - .5) + .2 * (1. - j); c = (vec3(.50, .335, .19) * (.72 + .24 * t + .30 * (w - .5) + .22 * (g - .5) + .3 * (y - .5) + .22 * (n - .5))) * mix(.35, 1., j) * (1. - .30 * v);', tint: [5.4, 5.0, 4.3], rough: .02},
    white: {label: 'White studio', mm: 420, text: 'float a = fbm(u, 60, 3); h = .04 * a; r = .5 + .08 * (a - .5); c = vec3(.5 + .01 * (a - .5));', tint: [15.5, 14.1, 12.2], rough: .04},
  },
};
export const FIRST = {housing: 'anodised', metal: 'brushed', belt: 'pu', flour: 'fine', bench: 'studio'};

/** Turns surfaces into layers of two big pictures. */
export function createSurfaces(renderer) {
  const most = renderer.capabilities.getMaxAnisotropy(), programs = new Map(), none = new Uint8Array([128, 128, 128, 128]);
  const flat = () => { const t = new T.DataArrayTexture(none.slice(), 1, 1, 1); t.format = T.RGBAFormat; t.needsUpdate = true; return t; }, empty = [flat(), flat()];
  /** One entry per place: tiles per mm, strength of the slope, change of roughness and of metal. And its colour. */
  const me = {size: 0, chosen: {}, uniforms: {uTexA: {value: empty[0]}, uTexB: {value: empty[1]}, uTex: {value: SLOTS.map(() => new T.Vector4(.05, 0, 0, 0))}, uTint: {value: SLOTS.map(() => new T.Color(1, 1, 1))}, uTexOn: {value: 0}}, bytes: 0, busy: false, set, clear, dispose() { clear(); for (const p of programs.values()) for (const k of p) k.dispose(); programs.clear(); empty.forEach(t => t.dispose()); }};
  let A = null, B = null;
  function program(slot, name) {
    const key = slot + '/' + name; if (programs.has(key)) return programs.get(key); const s = SURFACES[slot][name];
    const tall = kernel('surface ' + key, `uniform vec2 uSize; ${NOISE} void main() { vec2 u = gl_FragCoord.xy / uSize; float h = 0., r = .5, k = .5; vec3 c = vec3(.5); { ${s.text} } o0 = vec4(h, 0., 0., 1.); }`, {uSize: {value: new T.Vector2()}});
    const pack = kernel('pack ' + key, `uniform vec2 uSize; uniform float uMmPerPx, uGain; uniform sampler2D tH; uniform int uLayer; ${NOISE}
      float tallAt(ivec2 e) { ivec2 n = ivec2(uSize); return texelFetch(tH, ((e % n) + n) % n, 0).r; }
      void main() { ivec2 pix = ivec2(gl_FragCoord.xy); vec2 u = gl_FragCoord.xy / uSize; float h = 0., r = .5, k = .5; vec3 c = vec3(.5); { ${s.text} }
        if (uLayer == 0) { vec2 slope = vec2(tallAt(pix + ivec2(1, 0)) - tallAt(pix - ivec2(1, 0)), tallAt(pix + ivec2(0, 1)) - tallAt(pix - ivec2(0, 1))) / (2. * uMmPerPx) * uGain, g = slope; float hill = (tallAt(pix) - .25 * (tallAt(pix + ivec2(3, 0)) + tallAt(pix - ivec2(3, 0)) + tallAt(pix + ivec2(0, 3)) + tallAt(pix - ivec2(0, 3)))) / uMmPerPx * .5 * uGain; o0 = vec4(clamp(.5 - .5 * g, 0., 1.), clamp(r, 0., 1.), clamp(.5 + hill, 0., 1.)); }
        else o0 = vec4(clamp(c, 0., 1.), clamp(k, 0., 1.)); }`, {uSize: {value: new T.Vector2()}, uMmPerPx: {value: 1}, uGain: {value: 1}, tH: {value: null}, uLayer: {value: 0}});
    programs.set(key, [tall, pack]); return [tall, pack];
  }
  function clear() { for (const t of [A, B]) t?.dispose(); A = B = null; me.size = 0; me.chosen = {}; me.bytes = 0; me.uniforms.uTexA.value = empty[0]; me.uniforms.uTexB.value = empty[1]; me.uniforms.uTexOn.value = 0; }
  /** The steepest slope a layer can hold is one: gentle surfaces are stored stronger and turned down again in the shader. */
  const GAIN = {housing: 6, metal: 6, belt: 1.2, flour: 1, bench: 4};
  /** choice: {housing, metal, belt, flour, bench} by name. size: points of a tile. Returns true when something changed. */
  function set(choice, size) {
    if (size !== me.size) { clear(); me.size = size; const make = () => { const t = new T.WebGLArrayRenderTarget(size, size, SLOTS.length, {depthBuffer: false}); Object.assign(t.texture, {format: T.RGBAFormat, type: T.UnsignedByteType, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, generateMipmaps: true, anisotropy: most, colorSpace: T.NoColorSpace}); return t; }; A = make(); B = make(); me.bytes = size * size * 4 * SLOTS.length * 2 * 4 / 3; }
    const todo = SLOTS.map((slot, i) => [slot, i]).filter(([slot]) => me.chosen[slot] !== (choice[slot] ?? FIRST[slot])); if (!todo.length) return false;
    const high = sheets(size, size, ['f1']), back = renderer.getRenderTarget(), auto = renderer.autoClear; renderer.autoClear = false;
    todo.forEach(([slot, i], n) => {
      const name = SURFACES[slot][choice[slot]] ? choice[slot] : FIRST[slot], s = SURFACES[slot][name], [tall, pack] = program(slot, name), last = n === todo.length - 1; tall.uniforms.uSize.value.set(size, size); tall.run(renderer, high);
      Object.assign(pack.uniforms.uMmPerPx, {value: s.mm / size}); pack.uniforms.uGain.value = GAIN[slot]; pack.uniforms.uSize.value.set(size, size); pack.uniforms.tH.value = high.texture;
      [A, B].forEach((t, layer) => { t.texture.generateMipmaps = last; pack.uniforms.uLayer.value = layer; t.scissorTest = false; t.viewport.set(0, 0, size, size); renderer.setRenderTarget(t, i); renderer.render(pack.scene, new T.Camera()); });
      me.chosen[slot] = name; me.uniforms.uTex.value[i].set(1 / s.mm, 1 / GAIN[slot], s.rough ?? 0, s.metal ?? 0); me.uniforms.uTint.value[i].setRGB(...(s.tint ?? [1, 1, 1]));
    });
    renderer.setRenderTarget(back); renderer.autoClear = auto; high.dispose(); me.uniforms.uTexA.value = A.texture; me.uniforms.uTexB.value = B.texture; me.uniforms.uTexOn.value = 1; return true;
  }
  return me;
}
