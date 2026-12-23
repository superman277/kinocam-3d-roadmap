/**
 * Path tracer: follows light the way it really goes, from the eye back to the lamps, with every bounce between the parts. Soft shadows,
 * light from the flour on the metal, glass that bends and tints, blurred reflections: all of it follows from one rule and nothing is added.
 *
 * It runs in the shaders of WebGL 2. A picture is made of samples, each sample of short steps that every compiler can handle:
 *   trace: which triangle does the ray hit (tree of bvh.js)     shade: what does the surface do with the light     shadow: is the lamp hidden
 * Samples are averaged as 32 bit numbers. What moves by itself (belt, screen) is left open in the picture and drawn on top by stage.js.
 *
 * Units: as in the scene, U.uMm mm per unit. Lamps are the soft boxes of the studio (look.js) at their true places in the room.
 */
import * as T from 'three';
import {U, studioLamps} from '../look.js';
import {sheets, table, rows, kernel, compile, RANDOM} from './gpu.js';
import {collect, labelSheet, MAT} from './collect.js';

export const LAMPS = 18;
const WIDE = 2048;

/* ------------------------------------------------------------------ pieces of the shaders */
/** Evenly spread numbers in four dimensions (Roberts), another start for every point of the picture. Whole numbers: exact for any number of samples. */
const EVEN = /* glsl */`
  vec4 even(uvec2 p, uint n, uint k, uvec4 way) { uvec4 v = uvec4(p, k, 20011u) * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> 16u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; return vec4((v + n * way) >> 8u) * 5.9604645e-8; }
  const uvec4 WAY_A = uvec4(3679390609u, 3152041523u, 2700274805u, 2313257605u), WAY_B = uvec4(3992636521u, 3711525497u, 3450206917u, 3207286453u), WAY_C = uvec4(2981469101u, 2771551033u, 2576413063u, 2395014683u);`;
/** Place on the bed of flour for its pattern: seen from above, or from the side where the bed ends. a and b: directions of the pattern. */
const BED = /* glsl */`
  vec2 bed(vec3 P, vec3 G, out vec3 a, out vec3 b) { bool z = abs(uFloor.z) > .5; if (abs(dot(G, uFloor.xyz)) > .5) { a = vec3(1., 0., 0.); b = z ? vec3(0., 1., 0.) : vec3(0., 0., -1.); } else { b = uFloor.xyz; a = normalize(cross(b, G)); } return vec2(dot(P, a), dot(P, b)); }`;
const HITS = /* glsl */`
  uniform sampler2D tNodes, tTri; uniform vec4 uCut; uniform float uSkin;
  ivec2 at(int i) { return ivec2(i & ${WIDE - 1}, i >> 11); }
  vec2 slab(vec3 lo, vec3 hi, vec3 o, vec3 inv, float far) { vec3 a = (lo - o) * inv, b = (hi - o) * inv, n = min(a, b), f = max(a, b); return vec2(max(max(n.x, n.y), max(n.z, 0.)), min(min(f.x, f.y), min(f.z, far)) * 1.0000004); }`;

const TRACE = /* glsl */`
  uniform sampler2D tO, tD; uniform vec4 uFloor; uniform float uMm; ${HITS}
  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy); vec4 O = texelFetch(tO, px, 0); int st = int(O.w); o0 = vec4(-1., -1., 0., 0.); if ((st & 1) == 0) return;
    vec3 o = O.xyz, d = texelFetch(tD, px, 0).xyz, inv = 1. / (abs(d) + 1e-20) * vec3(d.x < 0. ? -1. : 1., d.y < 0. ? -1. : 1., d.z < 0. ? -1. : 1.); int skip = (st & 8) != 0 ? 4 : 2; float best = 1e20, side0 = dot(uCut.xyz, o) + uCut.w, touch = side0 < 0. ? .05 / uMm : 0.; vec4 hit = vec4(-1., -1., 0., 0.); bool back = false;
    float down = dot(uFloor.xyz, d); if (down < -1e-6) { float t = -(dot(uFloor.xyz, o) + uFloor.w) / down; if (t > 0.) { best = t; hit = vec4(t, -2., 0., 0.); } }
    int stack[32]; float dist[32]; int sp = 0, node = 0;
    for (int step_ = 0; step_ < 1024; step_++) {
      vec4 a = texelFetch(tNodes, at(node * 4), 0), b = texelFetch(tNodes, at(node * 4 + 1), 0), c = texelFetch(tNodes, at(node * 4 + 2), 0), e = texelFetch(tNodes, at(node * 4 + 3), 0);
      vec2 s0 = slab(a.xyz, b.xyz, o, inv, best + touch), s1 = slab(c.xyz, e.xyz, o, inv, best + touch); bool h0 = s0.x <= s0.y, h1 = s1.x <= s1.y;
      int from = 0, count = 0, from2 = 0, count2 = 0; if (h0 && b.w > .5) { from = int(a.w); count = int(b.w); h0 = false; } if (h1 && e.w > .5) { from2 = int(c.w); count2 = int(e.w); h1 = false; }
      for (int i = 0; i < 8; i++) {
        if (i >= count + count2) break; int id = i < count ? from + i : from2 + i - count;
        vec4 p = texelFetch(tTri, at(id * 3), 0), e1 = texelFetch(tTri, at(id * 3 + 1), 0), e2 = texelFetch(tTri, at(id * 3 + 2), 0); int flag = int(p.w); if ((flag & skip) != 0) continue;
        vec3 h = cross(d, e2.xyz); float det = dot(e1.xyz, h); if (abs(det) < 1e-24) continue; float f = 1. / det; vec3 s = o - p.xyz; float u = f * dot(s, h); if (u < 0. || u > 1.) continue; vec3 q = cross(s, e1.xyz); float v = f * dot(d, q); if (v < 0. || u + v > 1.) continue; float t = f * dot(e2.xyz, q);
        bool in_ = det < 0. && (flag & 1) != 0; float near = in_ && side0 < 0. ? t - touch : t;      // where two cut parts touch, their faces lie in one place: the part the ray is in counts
        if (t <= uSkin || near >= best) continue; if ((flag & 1) != 0 && side0 + dot(uCut.xyz, d) * t < 0.) continue;
        best = near; hit = vec4(t, float(id), u, v); back = in_;
      }
      if (h0 && h1) { bool first = s0.x <= s1.x; if (sp < 32) { stack[sp] = first ? int(c.w) : int(a.w); dist[sp] = first ? s1.x : s0.x; sp++; } node = first ? int(a.w) : int(c.w); }
      else if (h0) node = int(a.w); else if (h1) node = int(c.w);
      else { node = -1; for (int k = 0; k < 32; k++) { if (sp == 0) break; sp--; if (dist[sp] < best + touch) { node = stack[sp]; break; } } if (node < 0) break; }
    }
    if (back && side0 < 0.) { hit.x = -side0 / dot(uCut.xyz, d); hit.z = -1.; }      // through the cut into a part: this is its cut face
    o0 = hit;
  }`;

/** Light that reaches a point from a lamp: 1 where nothing is in the way, less behind glass. */
const SHADOW = /* glsl */`
  uniform sampler2D tS, tW, tMat; ${HITS}
  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy); vec4 S = texelFetch(tS, px, 0); o0 = vec4(0.); if (S.w <= 0.) return;
    vec3 o = S.xyz, d = texelFetch(tW, px, 0).xyz, inv = 1. / (abs(d) + 1e-20) * vec3(d.x < 0. ? -1. : 1., d.y < 0. ? -1. : 1., d.z < 0. ? -1. : 1.), pass = vec3(1.); float side0 = dot(uCut.xyz, o) + uCut.w;
    int stack[32]; int sp = 0, node = 0;
    for (int step_ = 0; step_ < 1024; step_++) {
      vec4 a = texelFetch(tNodes, at(node * 4), 0), b = texelFetch(tNodes, at(node * 4 + 1), 0), c = texelFetch(tNodes, at(node * 4 + 2), 0), e = texelFetch(tNodes, at(node * 4 + 3), 0);
      vec2 s0 = slab(a.xyz, b.xyz, o, inv, S.w), s1 = slab(c.xyz, e.xyz, o, inv, S.w); bool h0 = s0.x <= s0.y, h1 = s1.x <= s1.y;
      int from = 0, count = 0, from2 = 0, count2 = 0; if (h0 && b.w > .5) { from = int(a.w); count = int(b.w); h0 = false; } if (h1 && e.w > .5) { from2 = int(c.w); count2 = int(e.w); h1 = false; }
      for (int i = 0; i < 8; i++) {
        if (i >= count + count2) break; int id = i < count ? from + i : from2 + i - count;
        vec4 p = texelFetch(tTri, at(id * 3), 0), e1 = texelFetch(tTri, at(id * 3 + 1), 0), e2 = texelFetch(tTri, at(id * 3 + 2), 0); int flag = int(p.w); if ((flag & 2) != 0) continue;
        vec3 h = cross(d, e2.xyz); float det = dot(e1.xyz, h); if (abs(det) < 1e-24) continue; float f = 1. / det; vec3 s = o - p.xyz; float u = f * dot(s, h); if (u < 0. || u > 1.) continue; vec3 q = cross(s, e1.xyz); float v = f * dot(d, q); if (v < 0. || u + v > 1.) continue; float t = f * dot(e2.xyz, q);
        if (t <= uSkin || t >= S.w) continue; if ((flag & 1) != 0 && side0 + dot(uCut.xyz, d) * t < 0.) continue;
        if ((flag & 8) == 0) return; pass *= mix(vec3(1.), sqrt(texelFetch(tMat, ivec2(0, int(e1.w)), 0).rgb), .8) * .93;
      }
      if (h0 && h1) { if (sp < 32) { stack[sp] = int(c.w); sp++; } node = int(a.w); } else if (h0) node = int(a.w); else if (h1) node = int(c.w); else { if (sp == 0) break; sp--; node = stack[sp]; }
    }
    o0 = vec4(pass, 1.);
  }`;

/** First ray of a sample: a place in the pixel and, with an aperture, on the lens. */
const START = /* glsl */`
  uniform mat4 uUnproject; uniform vec3 uEye, uRight, uUp; uniform vec2 uSize; uniform vec4 uLens; uniform uint uSample; uniform ivec2 uAt; ${EVEN}
  void main() {
    vec2 here = floor(gl_FragCoord.xy) + vec2(uAt); vec4 r = even(uvec2(here), uSample, 1u, WAY_A); vec2 j = r.xy;
    j = vec2(j.x < .5 ? sqrt(2. * j.x) - 1. : 1. - sqrt(2. - 2. * j.x), j.y < .5 ? sqrt(2. * j.y) - 1. : 1. - sqrt(2. - 2. * j.y)) * .85;      // a tent over the pixel: smooth edges
    vec2 q = (here + .5 + j) / uSize * 2. - 1.; vec4 f = uUnproject * vec4(q, 1., 1.); vec3 d = normalize(f.xyz / f.w - uEye), o = uEye;
    if (uLens.x > 0.) { float reach = uLens.y / max(1e-6, dot(d, cross(uUp, uRight))); vec3 aim = o + d * reach; float a = 6.2831853 * r.z, b = uLens.x * sqrt(r.w); if (uLens.z > 2.5) { float s = 6.2831853 / uLens.z, k = cos(s * .5) / cos(mod(a, s) - s * .5); b *= k; } o += uRight * (b * cos(a)) + uUp * (b * sin(a)); d = normalize(aim - o); }
    o0 = vec4(o, 27.); o1 = vec4(d, 1e9); o2 = vec4(1., 1., 1., 0.); o3 = vec4(0., 0., 0., 1.); o4 = o5 = o6 = vec4(0.);      // alive, straight from the camera
  }`;

const SHADE = /* glsl */`
  uniform sampler2D tO, tD, tT, tL, tC, tV, tHit, tTri, tMat, tGrain; uniform usampler2D tNor, tUv; uniform sampler2DArray tMaps, uTexA, uTexB; uniform vec4 uTex[5]; uniform vec3 uTint[5]; uniform float uTexOn, uRelief, uTexSize;
  uniform vec4 uCut, uFloor, uSun, uView; uniform vec3 uSunC, uSky, uHorizon, uBench, uFloorC, uDeep, uGlow, uMiddle; uniform vec4 uBack; uniform mat3 uFrame; uniform mat4 uProject; uniform vec2 uSize; uniform float uMm, uSkin, uPixel, uReach, uClamp; uniform uint uSample; uniform int uBounce, uLast, uLampN; uniform ivec2 uAt;
  uniform vec4 uLc[${LAMPS}], uLu[${LAMPS}], uLv[${LAMPS}], uLe[${LAMPS}]; ${RANDOM} ${EVEN}
  ivec2 at(int i) { return ivec2(i & ${WIDE - 1}, i >> 11); }
  vec3 un(uint p) { vec2 e = vec2(int(p << 16u) >> 16, int(p) >> 16) / 32767.; vec3 v = vec3(e, 1. - abs(e.x) - abs(e.y)); float t = max(-v.z, 0.); v.x += v.x >= 0. ? -t : t; v.y += v.y >= 0. ? -t : t; return normalize(v); }
  mat3 around(vec3 n) { float s = n.z >= 0. ? 1. : -1., a = -1. / (s + n.z), b = n.x * n.y * a; return mat3(vec3(1. + s * n.x * n.x * a, s * b, -s * n.x), vec3(b, s + n.y * n.y * a, -n.y), n); }
  float lum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
  /** Light of the room without its lamps. */
  vec3 room(vec3 d) { float z = (uFrame * d).z, up = smoothstep(-.05, .55, z), low = 1. - smoothstep(-.45, .02, z); return mix(mix(uHorizon, uSky, up), uBench, low); }
  float soft(vec2 p, float edge) { vec2 a = abs(p); if (a.x > 1. || a.y > 1.) return 0.; vec2 e = 1. - smoothstep(vec2(1. - edge), vec2(1.), a); return e.x * e.y * (1. - .28 * dot(a, a)); }
  /** Lamp i seen from o along d: its light and how likely it was to be chosen there (per sr). */
  vec3 lamp(int i, vec3 o, vec3 d, float far, out float pdf) {
    pdf = 0.; vec3 u = uLu[i].xyz, v = uLv[i].xyz, n = cross(u, v); float area = length(n) * 4.; n = normalize(n); float k = dot(d, n); if (abs(k) < 1e-5 || (uLe[i].w > .5 && k > 0.)) return vec3(0.); float t = dot(uLc[i].xyz - o, n) / k; if (t <= 0. || t >= far) return vec3(0.);
    vec3 q = o + d * t - uLc[i].xyz; vec2 p = vec2(dot(q, u) / dot(u, u), dot(q, v) / dot(v, v)); if (abs(p.x) > 1. || abs(p.y) > 1.) return vec3(0.); pdf = t * t / (abs(k) * area); return uLe[i].rgb * (uLv[i].w > 0. ? soft(p, uLv[i].w) : 1.);
  }
  float ggx(float nh, float a2) { float d = nh * nh * (a2 - 1.) + 1.; return a2 / (3.14159265 * d * d); }
  float smith(float nx, float a2) { return 2. * nx / (nx + sqrt(a2 + (1. - a2) * nx * nx)); }
  // surface at the point: matt colour, mirror colour, roughness squared, varnish
  vec3 kD, kS; float A2, coat, pS, pC;
  /** Light that goes from l to v, times cos, and the chance that the surface would have chosen l itself. */
  vec3 surface(vec3 n, vec3 v, vec3 l, out float pdf) {
    pdf = 0.; float nl = dot(n, l), nv = dot(n, v); if (nl <= 0. || nv <= 0.) return vec3(0.); vec3 h = normalize(v + l); float nh = max(0., dot(n, h)), vh = max(0., dot(v, h)), F = pow(1. - vh, 5.), D = ggx(nh, A2), g1 = smith(nv, A2), g2 = smith(nl, A2);
    vec3 f = kS + (1. - kS) * F, c = kD * (1. - f) * (nl / 3.14159265) + f * (D * g1 * g2 / (4. * nv)); float ps = D * g1 / (4. * nv);
    if (coat > 0.) { float fc = coat * (.04 + .96 * F), dc = ggx(nh, .0002), gc = smith(nv, .0002); c = c * (1. - fc) + vec3(fc * dc * gc * smith(nl, .0002) / (4. * nv)); pdf = pC * dc * gc / (4. * nv); }
    pdf += (1. - pC) * (pS * ps + (1. - pS) * nl / 3.14159265); return c;
  }
  vec3 facet(vec3 v, float a, vec2 r) {                      // visible normals of a rough mirror, v in its own frame
    vec3 w = normalize(vec3(a * v.xy, v.z)); float ph = 6.2831853 * r.x, z = (1. - r.y) * (1. + w.z) - w.z, s = sqrt(max(0., 1. - z * z)); vec3 c = vec3(s * cos(ph), s * sin(ph), z) + w; return normalize(vec3(a * c.xy, max(1e-6, c.z)));
  }
  float fresnel(float c, float eta) { float g = eta * eta - 1. + c * c; if (g < 0.) return 1.; g = sqrt(g); float a = (g - c) / (g + c), b = (c * (g + c) - 1.) / (c * (g - c) + 1.); return .5 * a * a * (1. + b * b); }
  ${BED}
  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy); vec4 O = texelFetch(tO, px, 0), D = texelFetch(tD, px, 0), T = texelFetch(tT, px, 0), L = texelFetch(tL, px, 0), hit = texelFetch(tHit, px, 0); int st = int(O.w);
    if (uBounce > 0) { vec3 add = texelFetch(tC, px, 0).rgb * texelFetch(tV, px, 0).rgb; if (uBounce > 1) add *= min(1., uClamp / max(uClamp, max(add.r, max(add.g, add.b)))); L.rgb += add; }
    o0 = vec4(O.xyz, 0.); o1 = D; o2 = T; o3 = L; o4 = vec4(0.); o5 = vec4(0.); o6 = vec4(0.); if ((st & 1) == 0) return;
    uvec2 here = uvec2(px + uAt); seed = uvec4(here, uSample, uint(uBounce) * 9781u + 5u); vec4 r = rnd4(), r2 = rnd4(); if (uBounce == 0) { r = even(here, uSample, 2u, WAY_B); r2 = even(here, uSample, 3u, WAY_C); } vec3 o = O.xyz, d = D.xyz; float t = hit.x; bool eye = (st & 16) != 0, mirror = (st & 2) != 0, inside = (st & 4) != 0;
    // lamps close to the parts have no body: a ray that crosses one takes its light along
    if (!eye) for (int i = 0; i < ${LAMPS}; i++) { if (i >= uLampN) break; if (uLe[i].w < .5) continue; float p; vec3 e = lamp(i, o, d, hit.y < -.5 && hit.y > -1.5 ? 1e20 : t, p); if (p > 0.) { float w = mirror ? 1. : D.w / (D.w + p * uLc[i].w); vec3 add = T.rgb * e * w; L.rgb += min(add, vec3(uClamp)); } }
    if (hit.y == -1.) {                                      // nothing hit: the room
      if (eye) { vec4 f = uProject * vec4(o + d, 1.); vec2 q = f.xy / f.w, a = (q - uBack.xy) * vec2(uBack.w, 1.) / uBack.z; L.rgb += T.rgb * mix(uDeep, uGlow, exp(-dot(a, a) * .85)); }
      else {
        vec3 e = room(d); L.rgb += T.rgb * e; float c = dot(d, uSun.xyz);
        for (int i = 0; i < ${LAMPS}; i++) { if (i >= uLampN) break; if (uLe[i].w > .5) continue; float p; vec3 g = lamp(i, o, d, 1e20, p); if (p > 0.) L.rgb += min(T.rgb * g * (mirror ? 1. : D.w / (D.w + p * uLc[i].w)), vec3(uClamp)); }
        if (c > uSun.w) { float p = 1. / (6.2831853 * (1. - uSun.w)); L.rgb += min(T.rgb * uSunC * (mirror ? 1. : D.w / (D.w + p * .25)), vec3(uClamp)); }
      }
      o3 = L; return;
    }
    vec3 P, N, G, base, glowing = vec3(0.); float metal = 0., rough = .5; int kind = 0; float open_ = 1.; coat = 0.; float way = t * uPixel;
    if (hit.y < -1.5) {                                      // the bench
      P = o + d * t; N = G = uFloor.xyz; vec3 q = P - uMiddle; q -= G * dot(q, G); float far = length(q) / uReach; vec2 p = abs(G.z) > .5 ? P.xy : vec2(P.x, -P.z);
      vec4 g = textureLod(tGrain, p * uMm * .0021, 0.) - .5, f = textureLod(tGrain, p * uMm * .043, max(0., log2(way * uMm * .043 * 256.))) - .5; base = uFloorC * (1. + .03 * g.a); rough = .42 + .03 * f.a; open_ = 1. - smoothstep(.16, .96, far);
      if (uTexOn > .5) { vec4 X = uTex[4]; vec2 k = p * uMm * X.x; float lod = max(0., log2(way * uMm * X.x * uTexSize)); vec4 a = textureLod(uTexA, vec3(k, 4.), lod), b = textureLod(uTexB, vec3(k, 4.), lod), b2 = textureLod(uTexB, vec3(k.yx * .237 + .41, 4.), max(0., lod - 2.)); vec2 s = (a.xy * 2. - 1.) * X.y * uRelief; base = min(uFloorC * uTint[4] * b.rgb * 2. * (.86 + .28 * dot(b2.rgb, vec3(.3333))), vec3(.92)); rough = clamp((rough + X.z) * (1. + (a.z - .5) * 1.5), .04, 1.); N = normalize(G + (abs(G.z) > .5 ? vec3(s, 0.) : vec3(s.x, 0., -s.y))); metal = clamp(b.a * 2. - 1., 0., 1.); }
      if (r2.x > open_) { if (eye) { vec4 h = uProject * vec4(P, 1.); vec2 a = (h.xy / h.w - uBack.xy) * vec2(uBack.w, 1.) / uBack.z; L.rgb += T.rgb * mix(uDeep, uGlow, exp(-dot(a, a) * .85)); } else L.rgb += T.rgb * room(d); o3 = L; return; }
    } else {
      int id = int(hit.y); vec4 p0 = texelFetch(tTri, at(id * 3), 0), e1 = texelFetch(tTri, at(id * 3 + 1), 0), e2 = texelFetch(tTri, at(id * 3 + 2), 0); int m = int(e1.w); bool cap = hit.z < 0.;
      vec4 m0 = texelFetch(tMat, ivec2(0, m), 0), m1 = texelFetch(tMat, ivec2(1, m), 0), m2 = texelFetch(tMat, ivec2(2, m), 0), m3 = texelFetch(tMat, ivec2(3, m), 0), m4 = texelFetch(tMat, ivec2(4, m), 0), m5 = texelFetch(tMat, ivec2(5, m), 0);
      base = m0.rgb; metal = m0.w; rough = m1.x; coat = m1.y; kind = int(m1.z + .5); glowing = m2.rgb; G = normalize(cross(e1.xyz, e2.xyz)); uvec4 nn = texelFetch(tNor, at(id), 0);
      if (kind == 2) { if (eye) { o3 = vec4(L.rgb, 0.); return; } kind = 0; }      // room for something that is drawn on top
      if (cap) { P = o + d * t; N = G = -uCut.xyz; } else { P = p0.xyz + e1.xyz * hit.z + e2.xyz * hit.w; N = nn.x == 0u ? G : normalize(un(nn.x) * (1. - hit.z - hit.w) + un(nn.y) * hit.z + un(nn.z) * hit.w); if (dot(N, G) < 0.) G = -G; }
      if (nn.w > 0u && !cap) { uvec4 q = texelFetch(tUv, at(int(nn.w) - 1), 0); vec2 a = unpackHalf2x16(q.x), b = unpackHalf2x16(q.y), c = unpackHalf2x16(q.z), uv = a * (1. - hit.z - hit.w) + b * hit.z + c * hit.w; float size = sqrt(abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / max(1e-20, length(cross(e1.xyz, e2.xyz)))); vec4 s = textureLod(tMaps, vec3(uv, float(q.w) - 1.), max(0., log2(way * size * 1024.) - .5)); base *= pow(s.rgb, vec3(2.2)); }
      if (kind == 3) { if (r2.x > m1.w) { o0 = vec4(P + d * uSkin * 3., float(st)); o3 = L; return; } kind = 0; }
      if (kind == 1) {                                       // clear part: mirrored or bent
        bool out_ = dot(d, G) > 0. && !cap; vec3 n = out_ ? -N : N; if (dot(n, d) > 0.) n = out_ ? -G : G; if (out_) T.rgb *= pow(max(base, vec3(.002)), vec3(t * uMm / max(m5.x, .1) * m5.z)); float c = -dot(d, n), eta = out_ ? 1. / m5.w : m5.w, f = fresnel(c, eta); vec3 e; bool bent = r2.x >= f;
        if (bent) { e = refract(d, n, 1. / eta); if (dot(e, e) < .5) { e = reflect(d, n); bent = false; } } else e = reflect(d, n);
        L.rgb += T.rgb * glowing; int next = 3 | (st & 16); bool in_ = bent ? !out_ : out_; if (in_) next |= 4; vec3 side = bent ? -n : n; o0 = vec4(P + side * uSkin, float(uBounce >= uLast ? 0 : next)); o1 = vec4(normalize(e), 1e9); o2 = T; o3 = L; return;
      }
      if (cap) {                                             // cut face: hatched like in a drawing, in the colour of its own metal
        vec3 a = normalize(cross(N, abs(N.z) < .8 ? vec3(0., 0., 1.) : vec3(1., 0., 0.))), b = cross(N, a); vec2 q = vec2(dot(P, a), dot(P, b)) * uMm; float id_ = floor(m2.w + .5), turn = mod(id_, 2.) < .5 ? 1. : -1., s = (q.x * turn + q.y) * .7071 / (1.5 + .45 * mod(id_, 4.)), w = way * uMm / 1.5, h = abs(fract(s) - .5) * 2., ink = smoothstep(.80 - w * 1.6, .80 + w * 1.6, h) * (1. - smoothstep(.35, .9, w));
        base = m4.rgb * (1. - .40 * ink); metal = 0.; rough = .62; coat = 0.; glowing = vec3(0.);
      } else if (dot(d, G) > 0.) { N = -N; G = -G; }
      if (kind == 4 && uTexOn > .5 && !cap) {                // flour
        vec4 X = uTex[3]; vec3 ka, kb; vec2 k = bed(P, G, ka, kb) * uMm * X.x; float lod = max(0., log2(way * uMm * X.x * uTexSize)); vec4 a_ = textureLod(uTexA, vec3(k, 3.), lod), b_ = textureLod(uTexB, vec3(k, 3.), lod), a2 = textureLod(uTexA, vec3(k.yx * .31 + .37, 3.), max(0., lod - 1.7)); vec2 s = (a_.xy * 2. - 1.) * .85 * uRelief + (a2.xy * 2. - 1.) * .35;
        N = normalize(N + ka * s.x + kb * s.y); base = min(base * uTint[3] * b_.rgb * 2.16 * (1. + (a_.w - .5) * .9), vec3(.97)); rough = .95;
      } else if (m3.w > .5 && !cap && uTexOn > .5) {         // surfaces of textures.js
        vec4 x = texelFetch(tMat, ivec2(6, m), 0), y = texelFetch(tMat, ivec2(7, m), 0), z = texelFetch(tMat, ivec2(8, m), 0); vec3 g = abs(vec3(dot(x.xyz, G), dot(y.xyz, G), dot(z.xyz, G))); int slot = m3.w > 3.5 ? 2 : m3.w > 1.5 && m3.w < 2.5 ? 1 : 0; vec4 X = uTex[slot]; vec3 p = vec3(dot(x.xyz, P) + x.w, dot(y.xyz, P) + y.w, dot(z.xyz, P) + z.w) * uMm * X.x, tx, ty; vec2 uv;
        if (g.z >= g.x && g.z >= g.y) { uv = p.xy; tx = x.xyz; ty = y.xyz; } else if (g.x > g.y) { uv = p.zy; tx = z.xyz; ty = y.xyz; } else { uv = p.xz; tx = x.xyz; ty = z.xyz; } float lod = max(0., log2(way * uMm * X.x * uTexSize)); vec4 a_ = textureLod(uTexA, vec3(uv, float(slot)), lod), b_ = textureLod(uTexB, vec3(uv, float(slot)), lod); vec2 s = (a_.xy * 2. - 1.) * X.y * uRelief;
        N = normalize(N + normalize(tx) * s.x + normalize(ty) * s.y); rough = clamp((rough + X.z) * (1. + (a_.z - .5) * 1.5), .035, 1.); metal = clamp(metal + X.w, 0., 1.); base = min(base * uTint[slot] * b_.rgb * 2. * min(1., 1. + (a_.w - .5) * .7), vec3(.95));
      } else if (m3.x + m3.y > 0. && !cap) {                 // finish of the metal, measured in mm on the part
        vec4 x = texelFetch(tMat, ivec2(6, m), 0), y = texelFetch(tMat, ivec2(7, m), 0), z = texelFetch(tMat, ivec2(8, m), 0); vec3 p = vec3(dot(x.xyz, P) + x.w, dot(y.xyz, P) + y.w, dot(z.xyz, P) + z.w), g = abs(vec3(dot(x.xyz, G), dot(y.xyz, G), dot(z.xyz, G))); p *= uMm * m3.z;
        vec2 uv = g.z > g.x && g.z > g.y ? p.xy : g.x > g.y ? p.zy : p.xz; float lod = max(0., log2(way * uMm * m3.z * 256.)); vec4 a = textureLod(tGrain, uv, lod) - .5, l = textureLod(tGrain, uv * .083 + .31, max(0., lod - 3.6)) - .5; vec3 q = normalize(cross(N, abs(N.z) < .8 ? vec3(0., 0., 1.) : vec3(1., 0., 0.)));
        N = normalize(N + (q * a.x + cross(N, q) * a.y) * m3.x * .42); rough = clamp(rough * (1. + m3.y * a.z * .9 + .16 * l.w * min(1., m3.x + m3.y * 1.6)), .04, 1.); base *= 1. + .20 * m3.y * a.z + .07 * l.w * min(1., m3.x + m3.y);
      }
    }
    vec3 V = -d; float nv = dot(N, V); if (nv < .02) { N = normalize(N + V * (.02 - nv + 1e-3)); nv = dot(N, V); }
    if (mirror || max(glowing.r, max(glowing.g, glowing.b)) < 1.) L.rgb += T.rgb * glowing;
    kD = base * (1. - metal); kS = mix(vec3(.04), base, metal); float a = max(rough * rough, .012); A2 = a * a; float F0 = pow(1. - nv, 5.), wS = lum(kS + (1. - kS) * F0), wD = lum(kD); pS = clamp(wS / max(wS + wD, 1e-5), .12, .95); pC = coat > 0. ? clamp(coat * (.04 + .96 * F0) * 2.5, .04, .6) : 0.;
    // one lamp, chosen by the light it could bring here
    float sum = 0., w[${LAMPS}]; for (int i = 0; i < ${LAMPS}; i++) { w[i] = 0.; if (i >= uLampN) continue; vec3 c = uLc[i].xyz - P, n = cross(uLu[i].xyz, uLv[i].xyz); float s = length(n) * 4., e = dot(c, c), far = sqrt(e), reach = length(uLu[i].xyz) + length(uLv[i].xyz); if (dot(N, c) < -reach) continue; float k = -dot(normalize(n), c) / far; if (uLe[i].w > .5 && k < -reach / far) continue; w[i] = lum(uLe[i].rgb) * s * (abs(k) * .8 + .2) / (e + s * .3); sum += w[i]; }
    float sunny = dot(N, uSun.xyz) > -.14 ? lum(uSunC) * 6.2831853 * (1. - uSun.w) : 0.; sum += sunny; float pick = r2.y * sum; int which = -1; for (int i = 0; i < ${LAMPS}; i++) { if (i >= uLampN) break; if (w[i] <= 0.) continue; pick -= w[i]; if (pick <= 0.) { which = i; break; } }
    vec3 l = vec3(0.), e = vec3(0.); float pdf = 0., far = 1e20, alone = 0.;
    if (sum > 0.) {
      if (which >= 0) { vec3 q = uLc[which].xyz + uLu[which].xyz * (2. * r2.z - 1.) + uLv[which].xyz * (2. * r2.w - 1.) - P; float f = length(q); l = q / f; far = f - 2. * uSkin; float p; e = lamp(which, P, l, 1e20, p); pdf = p * w[which] / sum; alone = p * .25; if (uLe[which].w < .5) far = 1e20; }
      else { float c = 1. - r2.z * (1. - uSun.w), s = sqrt(max(0., 1. - c * c)), h = 6.2831853 * r2.w; l = around(uSun.xyz) * vec3(s * cos(h), s * sin(h), c); e = uSunC; alone = .25 / (6.2831853 * (1. - uSun.w)); pdf = sunny / sum * alone * 4.; }
      float own; vec3 f = surface(N, V, l, own); if (pdf > 0. && dot(l, G) > 0. && lum(f * e) > 0.) { o4 = vec4(P + G * uSkin, far); o5 = vec4(l, 0.); o6 = vec4(T.rgb * f * e / pdf * (alone / (alone + own)), 0.); }
    }
    if (uBounce >= uLast) { o3 = L; return; }
    // the way the light goes on
    mat3 B = around(N); vec3 vl = V * B, next; if (r.w < pC) { vec3 h = facet(vl, .0141, r.xy); next = B * reflect(-vl, h); } else if (r.z < pS) { vec3 h = facet(vl, a, r.xy); next = B * reflect(-vl, h); } else { float s = sqrt(r.x), h = 6.2831853 * r.y; next = B * vec3(s * cos(h), s * sin(h), sqrt(max(0., 1. - r.x))); }
    float p; vec3 f = surface(N, V, next, p); o3 = L; if (p <= 0. || dot(next, G) <= 0.) return; T.rgb *= f / p;
    if (uBounce > 2) { float keep = clamp(max(T.r, max(T.g, T.b)), .05, .95); if (rnd4().x > keep) return; T.rgb /= keep; }
    o0 = vec4(P + G * uSkin, 1.); o1 = vec4(next, p); o2 = T;
  }`;

/** Adds the finished sample to the mean of all samples. */
const GATHER = /* glsl */`
  uniform sampler2D tL, tC, tV, tMean; uniform float uShare, uTop; uniform ivec2 uAt;
  void main() { ivec2 full = ivec2(gl_FragCoord.xy), px = full - uAt; vec4 L = texelFetch(tL, px, 0); L.rgb += texelFetch(tC, px, 0).rgb * texelFetch(tV, px, 0).rgb; if (any(isnan(L)) || any(isinf(L))) L = vec4(0., 0., 0., 1.); L.rgb = min(L.rgb, vec3(uTop)); o0 = mix(texelFetch(tMean, full, 0), L, uShare); }`;
/** Colour, direction and distance of what the camera sees first: the filter keeps edges with them. */
const GUIDE = /* glsl */`
  uniform sampler2D tO, tD, tHit, tTri, tMat, tA, tN; uniform usampler2D tNor, tUv; uniform sampler2DArray tMaps; uniform vec4 uFloor, uCut; uniform vec3 uFloorC, uMiddle; uniform ivec2 uAt; uniform float uReach, uShare, uPixel, uTexOn, uTexSize, uMm; uniform vec3 uTint[5]; uniform vec4 uTex[5]; uniform sampler2DArray uTexB;
  ivec2 at(int i) { return ivec2(i & ${WIDE - 1}, i >> 11); }
  vec3 un(uint p) { vec2 e = vec2(int(p << 16u) >> 16, int(p) >> 16) / 32767.; vec3 v = vec3(e, 1. - abs(e.x) - abs(e.y)); float t = max(-v.z, 0.); v.x += v.x >= 0. ? -t : t; v.y += v.y >= 0. ? -t : t; return normalize(v); }
  ${BED}
  void main() {
    ivec2 full = ivec2(gl_FragCoord.xy), px = full - uAt; vec4 hit = texelFetch(tHit, px, 0); vec3 c = vec3(1.), n = vec3(0.); float far = 1e3; if (hit.y < -1.5) { c = uFloorC; n = uFloor.xyz; far = hit.x; if (uTexOn > .5) { vec3 P = texelFetch(tO, px, 0).xyz + texelFetch(tD, px, 0).xyz * far; vec2 k = (abs(n.z) > .5 ? P.xy : vec2(P.x, -P.z)) * uMm * uTex[4].x; float lod = max(0., log2(far * uPixel * uMm * uTex[4].x * uTexSize)); c = min(c * uTint[4] * textureLod(uTexB, vec3(k, 4.), lod).rgb * 2. * (.86 + .28 * dot(textureLod(uTexB, vec3(k.yx * .237 + .41, 4.), max(0., lod - 2.)).rgb, vec3(.3333))), vec3(.92)); }
      vec3 q = texelFetch(tO, px, 0).xyz + texelFetch(tD, px, 0).xyz * hit.x - uMiddle; q -= n * dot(q, n); if (length(q) > .80 * uReach) { c = vec3(1.); n = vec3(0.); far = 1e3; } }      // far out the bench has faded into the backdrop: it counts as such
    else if (hit.y >= 0.) { int id = int(hit.y); int m = int(texelFetch(tTri, at(id * 3 + 1), 0).w); uvec4 q = texelFetch(tNor, at(id), 0); vec4 m0 = texelFetch(tMat, ivec2(0, m), 0); c = texelFetch(tMat, ivec2(1, m), 0).z == 1. ? vec3(1.) : m0.rgb; far = hit.x; float cls = texelFetch(tMat, ivec2(3, m), 0).w; if (uTexOn > .5 && hit.z >= 0. && texelFetch(tMat, ivec2(1, m), 0).z == 4.) { vec3 P = texelFetch(tO, px, 0).xyz + texelFetch(tD, px, 0).xyz * far; vec3 ka, kb; vec2 k = bed(P, normalize(cross(texelFetch(tTri, at(id * 3 + 1), 0).xyz, texelFetch(tTri, at(id * 3 + 2), 0).xyz)), ka, kb) * uMm * uTex[3].x; c = min(c * uTint[3] * textureLod(uTexB, vec3(k, 3.), max(0., log2(far * uPixel * uMm * uTex[3].x * uTexSize))).rgb * 2.16, vec3(.97)); }
      if (uTexOn > .5 && cls > .5 && hit.z >= 0.) { int slot = cls > 3.5 ? 2 : cls > 1.5 && cls < 2.5 ? 1 : 0; vec4 x = texelFetch(tMat, ivec2(6, m), 0), y = texelFetch(tMat, ivec2(7, m), 0), z = texelFetch(tMat, ivec2(8, m), 0); vec3 e1 = texelFetch(tTri, at(id * 3 + 1), 0).xyz, e2 = texelFetch(tTri, at(id * 3 + 2), 0).xyz, P = texelFetch(tTri, at(id * 3), 0).xyz + e1 * hit.z + e2 * hit.w, G = normalize(cross(e1, e2)), g = abs(vec3(dot(x.xyz, G), dot(y.xyz, G), dot(z.xyz, G))), p = vec3(dot(x.xyz, P) + x.w, dot(y.xyz, P) + y.w, dot(z.xyz, P) + z.w) * uMm * uTex[slot].x;
        c = min(c * uTint[slot] * textureLod(uTexB, vec3(g.z >= g.x && g.z >= g.y ? p.xy : g.x > g.y ? p.zy : p.xz, float(slot)), max(0., log2(far * uPixel * uMm * uTex[slot].x * uTexSize))).rgb * 2., vec3(.95)); }
      if (q.w > 0u && hit.z >= 0.) { uvec4 e = texelFetch(tUv, at(int(q.w) - 1), 0); vec2 a = unpackHalf2x16(e.x), b = unpackHalf2x16(e.y), d = unpackHalf2x16(e.z); vec3 e1 = texelFetch(tTri, at(id * 3 + 1), 0).xyz, e2 = texelFetch(tTri, at(id * 3 + 2), 0).xyz; float size = sqrt(abs((b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x)) / max(1e-20, length(cross(e1, e2)))); c *= pow(textureLod(tMaps, vec3(a * (1. - hit.z - hit.w) + b * hit.z + d * hit.w, float(e.w) - 1.), max(0., log2(far * uPixel * size * 1024.) - .5)).rgb, vec3(2.2)); } if (hit.z < 0.) { n = -uCut.xyz; c = texelFetch(tMat, ivec2(4, m), 0).rgb; vec3 P = texelFetch(tO, px, 0).xyz + texelFetch(tD, px, 0).xyz * far, a = normalize(cross(n, abs(n.z) < .8 ? vec3(0., 0., 1.) : vec3(1., 0., 0.))), b = cross(n, a); vec2 e = vec2(dot(P, a), dot(P, b)) * uMm; float id_ = floor(texelFetch(tMat, ivec2(2, m), 0).w + .5), turn = mod(id_, 2.) < .5 ? 1. : -1., s = (e.x * turn + e.y) * .7071 / (1.5 + .45 * mod(id_, 4.)), w = far * uPixel * uMm / 1.5, h = abs(fract(s) - .5) * 2.; c *= 1. - .40 * smoothstep(.80 - w * 1.6, .80 + w * 1.6, h) * (1. - smoothstep(.35, .9, w)); } else n = normalize(un(q.x) * (1. - hit.z - hit.w) + un(q.y) * hit.z + un(q.z) * hit.w); if (dot(n, texelFetch(tD, px, 0).xyz) > 0.) n = -n; }
    o0 = mix(texelFetch(tA, full, 0), vec4(max(c, vec3(.03)), 1.), uShare); o1 = mix(texelFetch(tN, full, 0), vec4(n, far), uShare);
  }`;
/** Takes the noise out of a picture with few samples: neighbours count when they have the same direction, distance and brightness (à trous). */
const SMOOTH = /* glsl */`
  uniform sampler2D tP, tA, tN; uniform float uStep, uTone; uniform int uFirst, uEnd, uLow;
  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy), size = textureSize(tP, 0) - 1; vec4 a0 = texelFetch(tA, px, 0), n0 = texelFetch(tN, px, 0), p0 = texelFetch(tP, px, 0); a0.rgb = max(a0.rgb, vec3(.03)); if (uFirst == 1) p0.rgb /= a0.rgb; vec4 s = p0 * .140625; float w = .140625, l0 = dot(p0.rgb, vec3(.3, .6, .1)); vec4 lo = vec4(1e9), hi = vec4(-1e9);
    float k[3] = float[3](.375, .25, .0625);
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { if (x == 0 && y == 0) continue; ivec2 q = clamp(px + ivec2(x, y) * int(uStep), ivec2(uLow, 0), size); vec4 a = max(texelFetch(tA, q, 0), vec4(.03)), n = texelFetch(tN, q, 0), p = texelFetch(tP, q, 0); if (uFirst == 1) p.rgb /= a.rgb;
      float l = dot(p.rgb, vec3(.3, .6, .1)), e = pow(max(0., dot(n.xyz, n0.xyz)), 48.) * exp(-abs(n.w - n0.w) / (n0.w * .004 * uStep + 1e-6)) * exp(-abs(l - l0) / (uTone * (sqrt(max(l0, 0.)) + .04))) * step(length(a.rgb - a0.rgb), .12); if (dot(n0.xyz, n0.xyz) < .2) e = dot(n.xyz, n.xyz) < .2 ? 1. : 0.; e *= k[abs(x)] * k[abs(y)]; s += p * e; w += e; }
    s /= w; if (uEnd == 1) s.rgb *= a0.rgb; o0 = vec4(s.rgb, p0.a);
  }`;

/** Without surfaces.js: places that stay empty. */
function EMPTY() { const t = new T.DataArrayTexture(new Uint8Array(4), 1, 1, 1); t.format = T.RGBAFormat; t.needsUpdate = true; return {uTexA: {value: t}, uTexB: {value: t}, uTex: {value: Array.from({length: 5}, () => new T.Vector4())}, uTint: {value: Array.from({length: 5}, () => new T.Color(1, 1, 1))}, uTexOn: {value: 0}}; }

/**
 * One sample per point is all there is time for while the camera moves. So every point takes over what was known about its place in the picture before:
 * where was it, was it the same surface there. The light without the colour of the surface is averaged, with how much it varies.
 */
const FLOW = /* glsl */`
  uniform sampler2D tP, tA, tN, tWas, tHeld, tMoments; uniform mat4 uUnproject, uBefore; uniform vec3 uEye, uEyeWas; uniform vec2 uSize, uWas; uniform float uKeep; uniform int uLow;
  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy); vec4 a = max(texelFetch(tA, px, 0), vec4(.03)), n = texelFetch(tN, px, 0), p = texelFetch(tP, px, 0); vec3 c = min(p.rgb / a.rgb, vec3(24.)); float l = dot(c, vec3(.3, .6, .1)), len = 0., sum = 0.; vec4 held = vec4(0.); vec2 mom = vec2(0.);
    vec4 f = uUnproject * vec4((vec2(px) + .5) / uSize * 2. - 1., 1., 1.); vec3 P = uEye + normalize(f.xyz / f.w - uEye) * min(n.w, 900.); vec4 q = uBefore * vec4(P, 1.); bool open_ = n.w >= 900.; vec2 u = (open_ ? (vec2(px) + .5) / uSize : q.xy / q.w * .5 + .5) * uWas - .5; int edge = int(float(uLow) * uWas.x / uSize.x); float far = length(P - uEyeWas);
    if (open_ || q.w > 0.) { ivec2 b = ivec2(floor(u)); vec2 g = u - vec2(b); for (int i = 0; i < 4; i++) { ivec2 o = ivec2(i & 1, i >> 1), s = b + o; if (s.x < edge || s.y < 0 || s.x >= int(uWas.x) || s.y >= int(uWas.y)) continue; vec4 w = texelFetch(tWas, s, 0); if (open_ ? w.w < 500. : abs(w.w - far) > far * .012) continue; if (dot(n.xyz, n.xyz) > .3 && dot(w.xyz, n.xyz) < .86) continue; float k = (o.x == 1 ? g.x : 1. - g.x) * (o.y == 1 ? g.y : 1. - g.y); vec4 m = texelFetch(tMoments, s, 0); held += texelFetch(tHeld, s, 0) * k; mom += m.gb * k; len += m.r * k; sum += k; } }
    if (sum > .02) { held /= sum; mom /= sum; len /= sum; } else len = 0.; len = min(len + 1., uKeep); float k = 1. / len; o0 = vec4(mix(held.rgb, c, k), mix(held.a, p.a, k)); o1 = vec4(len, mix(mom, vec2(l, l * l), max(k, .06)), 0.);
  }`;
/** A finished still picture as the start of a moving one: light without the colour of the surface, and how sure it is. */
const SEED = /* glsl */`uniform sampler2D tP, tA; uniform float uKeep; void main() { ivec2 px = ivec2(gl_FragCoord.xy); vec4 p = texelFetch(tP, px, 0); vec3 c = min(p.rgb / max(texelFetch(tA, px, 0).rgb, vec3(.03)), vec3(24.)); float l = dot(c, vec3(.3, .6, .1)); o0 = vec4(c, p.a); o1 = vec4(uKeep, l, l * l, 0.); }`;
/** Neighbours help where a point is still uncertain: wide at first, hardly at all once it knows enough. */
const SETTLE = /* glsl */`
  uniform sampler2D tP, tA, tN, tMoments; uniform float uStep; uniform int uEnd, uLow;
  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy), size = textureSize(tP, 0) - 1; vec4 p0 = texelFetch(tP, px, 0), n0 = texelFetch(tN, px, 0), m = texelFetch(tMoments, px, 0); float l0 = dot(p0.rgb, vec3(.3, .6, .1)), v = max(0., m.b - m.g * m.g), dev = m.r < 4. ? l0 * 1.2 + .3 : 3.2 * sqrt(v / m.r) + .01; vec4 s = p0 * .140625; float w = .140625, k[3] = float[3](.375, .25, .0625);
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { if (x == 0 && y == 0) continue; ivec2 q = clamp(px + ivec2(x, y) * int(uStep), ivec2(uLow, 0), size); vec4 n = texelFetch(tN, q, 0), p = texelFetch(tP, q, 0); float e = pow(max(0., dot(n.xyz, n0.xyz)), 64.) * exp(-abs(n.w - n0.w) / (n0.w * .004 * uStep + 1e-6)) * exp(-abs(dot(p.rgb, vec3(.3, .6, .1)) - l0) / dev); if (dot(n0.xyz, n0.xyz) < .2) e = dot(n.xyz, n.xyz) < .2 ? exp(-abs(dot(p.rgb, vec3(.3, .6, .1)) - l0) / (m.r < 4. ? dev : dev * .35)) : 0.; e *= k[abs(x)] * k[abs(y)]; s += p * e; w += e; }
    s /= w; o0 = s; if (uEnd == 1) o0.rgb *= max(texelFetch(tA, px, 0).rgb, vec3(.03));
  }`;

/* ------------------------------------------------------------------ the tracer */
/**
 * floor(): {normal, level, colour, middle, reach} of the bench. areas(): lights near the parts as in high.js. backdrop(): {deep, glow, at, aspect}.
 */
export function createTracer({renderer, floor, areas, backdrop, surfaces = null, workerURL = new URL('./bvh_worker.js?v=box1', import.meta.url)}) {
  const v3 = () => new T.Vector3(), none = table(new Float32Array(4), 1, 1), noneU = table(new Uint32Array(4), 1, 1), u = x => ({value: x}), list = () => Array.from({length: LAMPS}, () => new T.Vector4());
  const shared = {tNodes: u(none), tTri: u(none), tNor: u(noneU), tUv: u(noneU), tMat: u(none), tMaps: u(labelSheet([])), tGrain: U.uGrain, uCut: u(new T.Vector4(0, 0, 0, 1)), uFloor: u(new T.Vector4(0, 0, 1, 0)), uSkin: u(1e-6), uMm: U.uMm, uFrame: U.uFrame,
    uSun: u(new T.Vector4(0, 0, 1, .99)), uSunC: u(new T.Color()), uSky: u(new T.Color()), uHorizon: u(new T.Color()), uBench: u(new T.Color()), uFloorC: u(new T.Color()), uMiddle: u(v3()), uReach: u(1), uDeep: u(new T.Color()), uGlow: u(new T.Color()), uBack: u(new T.Vector4(0, 0, 1, 1)), uView: u(new T.Vector4()),
    uLc: u(list()), uLu: u(list()), uLv: u(list()), uLe: u(list()), uLampN: u(0), uUnproject: u(new T.Matrix4()), uProject: u(new T.Matrix4()), uEye: u(v3()), uRight: u(v3()), uUp: u(v3()), uSize: u(new T.Vector2(1, 1)), uLens: u(new T.Vector4()), uPixel: u(.001), uSample: u(0), uBounce: u(0), uLast: u(4), uClamp: u(12),
    ...(surfaces?.uniforms ?? EMPTY()), uRelief: U.uRelief ?? u(1.5), uTexSize: u(1024),
    tO: u(null), tD: u(null), tT: u(null), tL: u(null), tS: u(null), tW: u(null), tC: u(null), tV: u(null), tHit: u(null), tMean: u(null), uShare: u(1), uTop: u(60), tA: u(null), tN: u(null), tP: u(null), uStep: u(1), uTone: u(1), uFirst: u(0), uEnd: u(0), uLow: u(0), uAt: u(new T.Vector2()), tWas: u(null), tHeld: u(null), tMoments: u(null), uBefore: u(new T.Matrix4()), uEyeWas: u(v3()), uKeep: u(40), uWas: u(new T.Vector2(1, 1))};
  const pick = text => Object.fromEntries(Object.entries(shared).filter(([k]) => new RegExp('\\b' + k + '\\b').test(text)));
  const make = (name, text, outputs) => kernel(name, text, pick(text), {outputs});
  const seven = ['o0', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6'], K = {start: make('path start', START, seven), trace: make('path trace', TRACE), shade: make('path shade', SHADE, seven), shadow: make('path shadow', SHADOW), gather: make('path gather', GATHER), guide: make('path guide', GUIDE, ['o0', 'o1']), smooth: make('path smooth', SMOOTH), flow: make('path flow', FLOW, ['o0', 'o1']), seed: make('path seed', SEED, ['o0', 'o1']), settle: make('path settle', SETTLE)};
  let w = 0, h = 0, S = null, worker = null, ticket = 0, scene = null, samples = 0, front = 0, pending = null, held = null, turn = 0; const lastView = new T.Matrix4(), lastEye = new T.Vector3();
  const me = {
    get samples() { return samples; }, get ready() { return Boolean(scene); }, get size() { return [w, h]; }, info: {triangles: 0, tree: 0, build: 0, compile: 0},
    /** Programs in the background: they take some seconds the first time on Windows. */
    async warm() { me.info.compile = await compile(renderer, Object.values(K)); },
    /** Takes the scene as it stands now. The old picture goes on until the new tree is ready. Returns false when something newer was asked for. */
    async take(root, options) {
      const mine = ++ticket, t0 = performance.now(), c = collect(root, options); if (!c.n) { scene = null; return false; } const {mats, maps, uv, nor, mat, flag} = c;
      worker ??= new Worker(workerURL, {type: 'module'}); const answer = await new Promise((done, fail) => { worker.onmessage = e => { if (e.data.id === mine) done(e.data); }; worker.onerror = fail; pending?.(null); pending = done; worker.postMessage({id: mine, pos: c.pos}, [c.pos.buffer]); });
      if (!answer || mine !== ticket) return false; const {nodes, order, pos} = answer, n = c.n, tri = new Float32Array(12 * n), nn = new Uint32Array(4 * n), uvs = [];
      for (let i = 0; i < n; i++) {
        const s = order[i], p = 9 * s, q = 12 * i; tri[q] = pos[p]; tri[q + 1] = pos[p + 1]; tri[q + 2] = pos[p + 2]; tri[q + 3] = flag[s]; for (let k = 0; k < 3; k++) { tri[q + 4 + k] = pos[p + 3 + k] - pos[p + k]; tri[q + 8 + k] = pos[p + 6 + k] - pos[p + k]; } tri[q + 7] = mat[s];
        nn[4 * i] = nor[3 * s]; nn[4 * i + 1] = nor[3 * s + 1]; nn[4 * i + 2] = nor[3 * s + 2]; const layer = mats[mat[s]][19]; if (layer > 0) { uvs.push(uv[3 * s], uv[3 * s + 1], uv[3 * s + 2], layer); nn[4 * i + 3] = uvs.length / 4; }
      }
      drop(); const all = new Float32Array(4 * MAT * mats.length); mats.forEach((m, i) => all.set(m, 4 * MAT * i));
      scene = {nodes: table(...rows(nodes, WIDE)), tri: table(...rows(tri, WIDE)), nor: table(...rows(nn, WIDE)), uv: table(...rows(new Uint32Array(uvs.length ? uvs : 4), WIDE)), mat: table(all, MAT, mats.length), maps: labelSheet(maps)};
      shared.tNodes.value = scene.nodes; shared.tTri.value = scene.tri; shared.tNor.value = scene.nor; shared.tUv.value = scene.uv; shared.tMat.value = scene.mat; shared.tMaps.value = scene.maps; me.info.triangles = n; me.info.tree = answer.ms; me.info.build = performance.now() - t0; me.restart(); return true;
    },
    /** carry: what the pictures so far have found out is taken along to the new size. */
    resize(width, height, carry = false) {
      if (width === w && height === h && S) return; if (carry) keep(true); else leave(); w = width; h = height; free(); const two = (kinds, rows = h) => [sheets(w, rows, kinds), sheets(w, rows, kinds)]; me.band = Math.min(h, Math.max(64, Math.floor(2.4e6 / w)));
      S = {path: two(['f4', 'f4', 'h4', 'f4', 'f4', 'h4', 'h4'], me.band), hit: sheets(w, me.band, ['f4']), seen: sheets(w, me.band, ['b4']), mean: two(['f4']), guide: two(['h4', 'f4']), soft: [0, 1].map(() => sheets(w, h, ['h4'], {smooth: true}))}; held = null; shared.uSize.value.set(w, h); me.restart();
    },
    restart() { samples = 0; },
    /** Lamps, bench and camera of this picture. */
    prepare(camera, {plane = null, lens = null, bounces = 5} = {}) {
      const f = floor(), b = backdrop(), inv = shared.uUnproject.value, mm = U.uMm.value, lamps = studioLamps(), near = areas(); shared.uSkin.value = .004 / mm; shared.uFloor.value.set(f.normal.x, f.normal.y, f.normal.z, -f.level); shared.uFloorC.value.copy(f.colour); shared.uMiddle.value.copy(f.middle); shared.uReach.value = f.reach;
      shared.uDeep.value.copy(b.deep); shared.uGlow.value.copy(b.glow); shared.uBack.value.set(b.at.x, b.at.y, b.at.z, b.aspect); if (plane) shared.uCut.value.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant); else shared.uCut.value.set(0, 0, 0, 1);
      shared.uSky.value.setRGB(...lamps.sky); shared.uHorizon.value.setRGB(...lamps.horizon); shared.uBench.value.setRGB(...lamps.bench); shared.uSun.value.set(U.uSunDir.value.x, U.uSunDir.value.y, U.uSunDir.value.z, Math.cos(lamps.sunSpread)); shared.uSunC.value.copy(U.uSunColor.value).multiplyScalar(1 / Math.sin(lamps.sunSpread) ** 2);
      let n = 0; const put = (c, a, v, e, edge, close) => { if (n >= LAMPS) return; shared.uLc.value[n].set(c.x, c.y, c.z, .25); shared.uLu.value[n].set(a.x, a.y, a.z, 0); shared.uLv.value[n].set(v.x, v.y, v.z, edge); shared.uLe.value[n].set(e.r, e.g, e.b, close ? 1 : 0); n++; };
      for (const l of lamps.boxes) put(l.at, l.u, l.v, l.colour, l.edge, false); for (const a of near) put(a.at, a.u, a.w, a.colour, 0, true); shared.uLampN.value = n;
      shared.uProject.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); inv.copy(shared.uProject.value).invert(); const e = camera.matrixWorld.elements; shared.uEye.value.set(e[12], e[13], e[14]); shared.uRight.value.set(e[0], e[1], e[2]); shared.uUp.value.set(e[4], e[5], e[6]); shared.uPixel.value = 2 / (camera.projectionMatrix.elements[5] * h);
      if (lens) shared.uLens.value.set(lens.radius, lens.focus, lens.blades ?? 0, 0); else shared.uLens.value.set(0, 1, 0, 0); shared.uLast.value = bounces - 1; shared.uTexSize.value = surfaces?.size || 1024;
    },
    /** Rows that can be worked on at once. */
    band: 64,
    /** One sample for the part [x, y, w, h] of the picture, at most `band` rows high; without a part for all of it. */
    step(part) {
      if (!scene || !S) return false; if (!part) { for (let y = 0; y < h; y += me.band) me.step([0, y, w, Math.min(me.band, h - y)]); return true; }
      const s = shared, P = S.path, small = [0, 0, part[2], part[3]], run = (k, target, full = false) => k.run(renderer, target, full ? part : small); s.uAt.value.set(part[0], part[1]); s.uSample.value = stepAt >= 0 ? stepAt : samples;
      const link = i => { const t = P[i].textures; s.tO.value = t[0]; s.tD.value = t[1]; s.tT.value = t[2]; s.tL.value = t[3]; s.tS.value = t[4]; s.tW.value = t[5]; s.tC.value = t[6]; };
      let a = 0; run(K.start, P[0]); for (let b = 0; b <= s.uLast.value; b++) {
        link(a); s.uBounce.value = b; run(K.trace, S.hit); s.tHit.value = S.hit.texture; s.tV.value = S.seen.texture;
        if (b === 0) { s.uShare.value = 1 / (samples + 1); s.tA.value = S.guide[front].textures[0]; s.tN.value = S.guide[front].textures[1]; run(K.guide, S.guide[1 - front], true); }
        run(K.shade, P[1 - a]); a = 1 - a; link(a); run(K.shadow, S.seen);
      }
      s.tV.value = S.seen.texture; s.tMean.value = S.mean[front].texture; s.uShare.value = 1 / (samples + 1); run(K.gather, S.mean[1 - front], true); return true;
    },
    /** All parts of the sample are done: it counts from now on. */
    finish() { samples++; front = 1 - front; },
    get mean() { return S?.mean[front].texture; }, get meanTarget() { return S?.mean[front]; },
    /** The mean without its noise. strength 0 to 1. */
    clean(strength = 1, low = 0) {
      const s = shared, part = [low, 0, w - low, h]; s.uLow.value = low; const G = S.guide[front].textures; s.tA.value = G[0]; s.tN.value = G[1]; let from = S.mean[front], a = 0; const steps = [1, 2, 4, 8, 16];
      steps.forEach((k, i) => { s.tP.value = from.texture; s.uStep.value = k; s.uTone.value = Math.max(.02, 2.2 * strength / Math.sqrt(samples + 1) * (i ? .7 ** i : 1) * 3); s.uFirst.value = i === 0 ? 1 : 0; s.uEnd.value = i === steps.length - 1 ? 1 : 0; K.smooth.run(renderer, S.soft[a], part); from = S.soft[a]; a = 1 - a; }); return from.texture;
    },
    /** One picture while the camera moves: a sample per point and everything the pictures before have found out. low: first column that is seen. */
    live(camera, options, low = 0) {
      if (!past && samples >= SURE) keep(false); const s = shared, part = [low, 0, w - low, h]; if (!S.held) S.held = [sheets(w, h, ['h4', 'h4']), sheets(w, h, ['h4', 'h4'])]; frame = (frame + 1) % 60000; me.prepare(camera, options); samples = 0; const n = frame; for (let y = 0; y < h; y += me.band) { samples = 0; stepAt = n; me.step([low, y, w - low, Math.min(me.band, h - y)]); } stepAt = -1; front = 1 - front;
      const A = S.guide[front].textures, next = S.held[1 - turn], was = past ?? {size: [w, h], held: S.held[turn], guide: S.guide[1 - front], view: lastView, eye: lastEye}; s.tP.value = S.mean[front].texture; s.tA.value = A[0]; s.tN.value = A[1]; s.tWas.value = was.guide.textures[1]; s.tHeld.value = was.held.textures[0]; s.tMoments.value = was.held.textures[1]; s.uBefore.value.copy(was.view); s.uEyeWas.value.copy(was.eye); s.uWas.value.set(...was.size); s.uKeep.value = past || held ? 48 : 1; s.uLow.value = low; K.flow.run(renderer, next, part); leave(); turn = 1 - turn; held = true; lastView.copy(s.uProject.value); lastEye.copy(s.uEye.value);
      s.tMoments.value = next.textures[1]; let from = next.textures[0], a = 0; [1, 2, 4, 8].forEach((k, i) => { s.tP.value = from; s.uStep.value = k; s.uEnd.value = i === 3 ? 1 : 0; K.settle.run(renderer, S.soft[a], part); from = S.soft[a].texture; a = 1 - a; }); return from;
    },
    /** The view jumped or the parts changed: nothing of the old pictures fits. */
    forget() { held = null; leave(); },
    kernels: K, shared, get sheets() { return S; },
    dispose() { ticket++; worker?.terminate(); worker = null; pending?.(null); leave(); free(); drop(); for (const k of Object.values(K)) k.dispose(); none.dispose(); noneU.dispose(); },
  };
  let frame = 0, stepAt = -1;
  /** What was found out so far, for the next moving picture: {size, held, guide, view, eye, own: sheets that are given back after use}. A still picture of enough samples is worth more than the last moving one. */
  let past = null; const SURE = 12;
  function leave() { if (past) for (const t of past.own) t.dispose(); past = null; }
  function keep(going) {                                     // going: these sheets are about to be thrown away
    leave(); const still = samples >= SURE; if (!S || !still && !held) return; const guide = S.guide[front]; let sheet = S.held?.[turn];
    if (still) { sheet = sheets(w, h, ['h4', 'h4']); shared.tP.value = S.mean[front].texture; shared.tA.value = guide.textures[0]; shared.uKeep.value = Math.min(48, samples); K.seed.run(renderer, sheet); }
    past = {size: [w, h], held: sheet, guide, view: (still ? shared.uProject.value : lastView).clone(), eye: (still ? shared.uEye.value : lastEye).clone(), own: going ? [sheet, guide] : still ? [sheet] : []};
  }
  function free() { if (!S) return; for (const t of Object.values(S).flat()) if (!past?.own.includes(t)) t.dispose(); S = null; held = null; }
  function drop() { if (scene) for (const t of Object.values(scene)) t.dispose(); scene = null; }
  return me;
}
