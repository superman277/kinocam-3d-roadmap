/**
 * High Rendering: a second, much richer picture for computers with a graphics card. Nothing of this file is loaded before somebody
 * presses the button (highSwitch in ui.js), and everything it owns is given back when it is switched off.
 *
 * What it adds to the studio (look.js) and the stage (stage.js):
 *   - light is kept in full range (HDR) up to a last pass with bloom, tone curve and sharp upscaling
 *   - the bench mirrors the machine. The mirror image is traced per pixel: sharp where a part touches, soft further away
 *   - light bounces: flour, light line, LEDs and screen light the parts around them, and metal mirrors them. Both are traced against the
 *     real surfaces (rectangles), so nothing is guessed from the picture
 *   - glass bends what lies behind it; the way through the round rod is worked out exactly
 *   - more than twice as many shadow and sky samples, finer flour, dust in the light
 *   - real surfaces: grain, brushing, weave, flour and bench come from studio/textures.js in true size
 *   - what a camera adds: exposure, tone curve, grain of the film, darker corners, colour fringes. All of it is chosen in the Studio menu
 *
 * The stage draws, this file knows how. All names of shared values start with h.
 */
import * as T from 'three';
import {U, extra, TONE} from './look.js';

const MANY = 8, V3 = () => new T.Vector3();
/**
 * Undoes the tone curve for colours that have to come out as given: temperature scale, light map, screen of the computer. The curve turns
 * very bright colours pale. Strong colours are kept a little darker instead, so an orange of the scale never looks pink.
 */
const EXACT = /* glsl */`{
      vec3 k = max(gl_FragColor.rgb, vec3(0.)); float top = max(k.r, max(k.g, k.b)); k *= min(1., mix(.85, .965, smoothstep(.03, .25, min(k.r, min(k.g, k.b)))) / max(top, 1e-4)); top = max(k.r, max(k.g, k.b));
      if (top > .70) { float peak = .09 / (1. - top) + .40, g = 1. - 1. / (.17 * (peak - top) + 1.); k = max(vec3(0.), (k - g * top) / (1. - g)) * peak / top; }
      float x = min(k.r, min(k.g, k.b)); k += (x > .0472 ? x + .0328 : (-.18 + sqrt(.0324 + 20.5 * max(x, 0.))) / 10.25) - x; gl_FragColor.rgb = k;
    }`;

function shaderText(up) {
  const z = up === 'z', UP = z ? 'vec3(0., 0., 1.)' : 'vec3(0., 1., 0.)', flat = p => z ? `(${p}).xy` : `vec2((${p}).x, -(${p}).z)`, high = p => z ? `(${p}).z` : `(${p}).y`;
  const pars = /* glsl */`
  uniform highp sampler2DArray uTexA, uTexB; uniform vec4 uTex[5]; uniform vec3 uTint[5]; uniform float uTexOn, uRelief, hMirrorOn; uniform mat4 modelMatrix;
  uniform sampler2D hFlour, hBench, hMirror, hBehind; uniform highp sampler2D hMirrorDepth; uniform vec4 hFlourBox, hFlourRect, hBenchBox, hMirrorLens, hView; uniform vec3 hFlourTint, hBenchTint, hMirrorEye, hTilt;
  uniform float hFlourZ, hBenchZ; uniform mat4 hMirrorMatrix, hEyeMatrix; uniform vec4 uGlass; uniform int hAreas; uniform vec3 hAreaC[${MANY}], hAreaU[${MANY}], hAreaW[${MANY}], hAreaL[${MANY}];
  vec2 hShare(sampler2D t, vec4 box, vec2 q) { vec4 m = texture2D(t, (q - box.xy) / (box.zw - box.xy)); return vec2(m.r / max(m.g, .001), m.b / max(m.a, .001)); }
  /** Light that leaves the flour or the bench at a place, with the shadows that lie on it. */
  vec3 hShine(sampler2D t, vec4 box, vec3 tint, vec2 q) { vec2 l = hShare(t, box, q); return tint * (skyLight(${UP}) * l.x + uSunColor * (max(0., dot(${UP}, uSunDir)) * l.y)); }
  float hEdge(vec3 a, vec3 b, vec3 n) { float c = clamp(dot(a, b), -.9999, .9999); return dot(cross(a, b), n) * acos(c) / sqrt(1. - c * c); }
  /** Light on a matt surface from everything bright close by. */
  vec3 hGlow(vec3 P, vec3 N) {
    vec3 sum = vec3(0.); float h = ${high('P')} - hFlourZ;
    if (h > 0.) {                                            // the bed of flour: exact share of the half space it fills
      vec4 r = hFlourRect; vec3 a, b, c, d; ${z ? 'a = vec3(r.xy, hFlourZ); b = vec3(r.zy, hFlourZ); c = vec3(r.zw, hFlourZ); d = vec3(r.xw, hFlourZ);' : 'a = vec3(r.x, hFlourZ, -r.y); b = vec3(r.z, hFlourZ, -r.y); c = vec3(r.z, hFlourZ, -r.w); d = vec3(r.x, hFlourZ, -r.w);'}
      a = normalize(a - P); b = normalize(b - P); c = normalize(c - P); d = normalize(d - P);
      float f = -(hEdge(a, b, N) + hEdge(b, c, N) + hEdge(c, d, N) + hEdge(d, a, N)) * .159155; if (f > 0.) sum += hShine(hFlour, hFlourBox, hFlourTint, clamp(${flat('P + N * h * .6')}, r.xy, r.zw)) * f;
    }
    for (int i = 0; i < ${MANY}; i++) {                      // long narrow lights: light line, rows of LEDs, screen
      if (i >= hAreas) break;
      vec3 C = hAreaC[i] - P, A = hAreaU[i], W = hAreaW[i], n = normalize(cross(A, W)); float la = length(A), w = length(W); A /= la; float x = -dot(C, A); vec3 q = C + A * clamp(x, -la, la); float r2 = dot(q, q) + w * w * .5, r = sqrt(r2); q /= r;
      float side = length(C + A * x) + w * .5, f = max(0., dot(N, q)) * max(0., -dot(q, n)) * w / side * (atan((la - x) / side) + atan((la + x) / side)) * .3183;
      sum += hAreaL[i] * min(f, 1.);
    }
    return sum;
  }
  /** What a mirror sees nearby: flour, bench with its shadows, lights. The studio stays where nothing is hit. */
  vec3 hNear(vec3 P, vec3 R, float rough, vec3 env) {
    float down = -dot(R, ${UP}), wide = rough * rough * 1.3;
    if (down > .008) {
      float t = (${high('P')} - hBenchZ) / down; if (t > 0.) { vec2 q = ${flat('P + R * t')}; float far = length(max(abs(q - (hBenchBox.xy + hBenchBox.zw) * .5) - (hBenchBox.zw - hBenchBox.xy) * .42, 0.)) * uMm; env = mix(env, hShine(hBench, hBenchBox, hBenchTint, q) + env * .10, .92 * (1. - smoothstep(0., 420., far)) * smoothstep(.008, .10, down)); }
      t = (${high('P')} - hFlourZ) / down; if (t > 0.) { vec2 q = ${flat('P + R * t')}, d = abs(q - (hFlourRect.xy + hFlourRect.zw) * .5) - (hFlourRect.zw - hFlourRect.xy) * .5; float s = .8 / uMm + wide * t; env = mix(env, hShine(hFlour, hFlourBox, hFlourTint, clamp(q, hFlourRect.xy, hFlourRect.zw)), smoothstep(s, -s, d.x) * smoothstep(s, -s, d.y)); }
    }
    for (int i = 0; i < ${MANY}; i++) {
      if (i >= hAreas) break;
      vec3 A = hAreaU[i], W = hAreaW[i], C = hAreaC[i] - P, n = normalize(cross(A, W)); float k = -dot(R, n), t = -dot(C, n) / max(k, 1e-4); if (k < .01 || t <= 0.) continue;
      vec3 q = R * t - C; float la = length(A), lw = length(W), s = .3 / uMm + wide * t, x = abs(dot(q, A)) / la - la, y = abs(dot(q, W)) / lw - lw;
      env += hAreaL[i] * smoothstep(s, -s, x) * smoothstep(s, -s, y) * min(1., lw / max(s, 1e-6));
    }
    return env;
  }`;
  return {pars,
    env: 'env = hNear(P, R, rough, env);',
    light: 'light += matt * hGlow(P, N) * aoTint;',
    out: EXACT,
    over: 'gl_FragColor.a = 1. - pow(1. - clamp(gl_FragColor.a, 0., 1.), 2.2);',      // colours laid over the bright flour stay as clear as in the standard picture
    // clear parts: the picture behind them, moved to where the light really comes from, and a mirror image on top
    glass: /* glsl */`
      if (!cap && uGlass.x > 0.) {
        vec3 a = refract(-V, N, .685), X = vec3(1., 0., 0.), b, Q; float way, round_ = uGlass.y / uMm; bool lost = false;
        if (round_ > 0. && abs(dot(N, X)) < .5) {             // round rod along the line: to the other side of the circle and out again
          vec3 s = a - X * dot(a, X); way = max(0., -2. * round_ * dot(N, s) / max(dot(s, s), 1e-5)); Q = P + a * way; vec3 m = Q - (P - N * round_); m = normalize(m - X * dot(m, X));
          b = refract(a, -m, 1.46); lost = dot(b, b) < .01; if (lost) b = reflect(a, -m);
        } else { way = uGlass.x / uMm / max(.30, -dot(a, N)); Q = P + a * way; b = refract(a, -normalize(N + V), 1.46); if (dot(b, b) < .01) b = -V; }
        vec4 to = hEyeMatrix * vec4(Q + b * (7. / uMm), 1.); vec2 uv = clamp(to.xy / to.w * .5 + .5, .002, .998); vec3 back = texture2D(hBehind, uv * hView.xy).rgb; if (lost) back = mix(back, hNear(Q, b, .1, mirrored(b, Q, .1)), .7);
        else back += (round_ > 0. ? .5 : .10) * max(vec3(0.), mirrored(b, Q, .12) - mirrored(-V, Q, .3));      // lamps of the studio that the glass bends into view
        vec3 deep = pow(max(base, vec3(.002)), vec3(way * uMm / uGlass.x * uGlass.z)); vec3 sharp = reflect(-V, N);
        light = back * deep * (1. - fg) * mix(.72, 1., nv) + hNear(P, sharp, .04, mirrored(sharp, P, .04)) * fg * ao + (nl > 0. ? uSunColor * min(8., ggx(max(0., dot(N, normalize(uSunDir + V))), .0016)) * .03 * sunLight(P, N) : vec3(0.)) + emissive;
        light += vec3(.030, .036, .044) * pow(1. - nv, 2.) * ao; diffuseColor.a = 1.;      // edges of real glass are never quite dark
      }`,
    // the bench: the mirror image of the machine, softer the further away the mirrored part is
    bench: /* glsl */`
      {
        vec3 T1 = normalize(cross(N, V)), T2 = cross(N, T1); float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); vec4 sum = vec4(0.); int taps = hTilt.z > .5 ? 1 : 6;
        for (int i = 0; i < 6; i++) {
          if (i >= taps) break;
          vec2 x = taps == 1 ? fract(hTilt.xy + vec2(noise, noise * 61.8)) : vec2((float(i) + noise) / 6., fract(float(i) * .618034 + noise)); float r = .19 * rough * rough * sqrt(-2. * log(1. - x.x * .985)), a = 6.2831853 * x.y;
          vec3 R = reflect(-V, normalize(N + (T1 * cos(a) + T2 * sin(a)) * r)), Hh = P; float t = 110. / uMm;
          for (int k = 0; k < 3; k++) {                       // where does the ray end? the depth of the mirror image tells
            vec4 m = hMirrorMatrix * vec4(k == 0 ? P : P + R * t, 1.); vec2 uv = m.xy / m.w * .5 + .5; if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) break; Hh = vec3(uv, 1.); if (k == 2) break;
            float z = texture2D(hMirrorDepth, uv * hMirrorLens.zw).r; if (z < 1.) { float view = hMirrorLens.x * hMirrorLens.y / (hMirrorLens.y - z * (hMirrorLens.y - hMirrorLens.x)); t = max(0., length((k == 0 ? P : P + R * t) - hMirrorEye) * view / m.w - length(P - hMirrorEye)); }
          }
          if (Hh.z == 1.) { vec4 s = texture2D(hMirror, Hh.xy * hMirrorLens.zw); sum += vec4(min(s.rgb, vec3(4.)), 1.) * s.a; }
        }
        sum *= hMirrorOn / float(taps); vec3 share = mix(vec3(.050), own, benchMetal) + .62 * pow(1. - nv, 4.) * (1. - rough); c += (sum.rgb - mirrored(reflect(-V, n), P, rough) * open * sum.a) * share * solid;
        c += own * (1. - benchMetal) * hGlow(P, N);
      }`,
    grain: `if (uTexOn > .5) { vec4 X = uTex[3], h = texture(uTexA, vec3(q * X.x, 3.)), k = texture(uTexB, vec3(q * X.x, 3.)), h2 = texture(uTexA, vec3(q.yx * X.x * .31 + .37, 3.)); s = normalize(vSlope); s = normalize(s + vec3((h.xy * 2. - 1.) * .85 * uRelief + (h2.xy * 2. - 1.) * .35 + b.xy * .8 + c.xy * .35, 0.)); albedo = min(vec3(.800, .758, .690) * uTint[3] * k.rgb * 2. * (1. + .16 * c.a + .10 * b.a), vec3(.97)) * (1. + (h.w - .5) * .9); }
      else { vec4 fine = texture2D(uGrain, q * .29 + .5) - .5; s = normalize(s + vec3(fine.xy * 1.25, 0.)); albedo *= 1. + .30 * fine.a; }`,
    table: `if (uTexOn > .5) { vec4 X = uTex[4]; vec3 k = vec3(q * uMm * X.x, 4.); vec4 h = texture(uTexA, k), w = texture(uTexB, k), w2 = texture(uTexB, vec3(q.yx * uMm * X.x * .237 + .41, 4.)); vec2 s = (h.xy * 2. - 1.) * X.y * uRelief; own = min(base * uTint[4] * w.rgb * 2. * (.86 + .28 * dot(w2.rgb, vec3(.3333))), vec3(.92)); rough = clamp((rough + X.z) * (1. + (h.z - .5) * 1.5), .04, 1.); n = normalize(N + ${z ? 'vec3(s, 0.)' : 'vec3(s.x, 0., -s.y)'}); benchMetal = clamp(w.a * 2. - 1., 0., 1.); }`,
    flour: 'col += albedo * hGlow(vWorld + vUp * (.4 / uMm), N) * .9;',
  };
}

/**
 * up: 'z' or 'y'. flour: {light, z, rect: [x0, y0, x1, y1]}, bench: {light, z}. areas(): lights near the parts, [{at, u, w, colour}] in world units.
 * bloom(): strength of the glow around bright things. 0 while colours stand for numbers: a glow would mix neighbouring colours.
 */
export function createHigh({renderer, createPass, up = 'z', flour, bench, areas, bloom = () => .055, exact = () => false, surfaces, samples = 4}) {
  const half = (samples = 0, depth = false, texture = false) => {
    const t = new T.WebGLRenderTarget(4, 4, {type: T.HalfFloatType, format: T.RGBAFormat, depthBuffer: depth, samples, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false, resolveDepthBuffer: texture}); t.scissorTest = true;
    if (texture) { t.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType); t.depthTexture.minFilter = t.depthTexture.magFilter = T.NearestFilter; }
    return t;
  };
  // sheet: while something moves, with smooth edges. rest: on top of the still picture, whose edges are smooth already
  const sheet = half(samples, true, true), rest = half(0, true), aux = half(), mirror = half(0, true, true), steps = Array.from({length: 5}, () => half()), eye = new T.PerspectiveCamera(); eye.matrixAutoUpdate = eye.matrixWorldAutoUpdate = false;
  const list = n => Array.from({length: n}, V3);
  Object.assign(U, {hFlour: {value: null}, hBench: {value: null}, hMirror: {value: mirror.texture}, hMirrorDepth: {value: mirror.depthTexture}, hBehind: {value: aux.texture}, hFlourBox: {value: new T.Vector4()}, hFlourRect: {value: new T.Vector4()}, hBenchBox: {value: new T.Vector4()},
    hMirrorLens: {value: new T.Vector4(.1, 10, 1, 1)}, hView: {value: new T.Vector4(1, 1, 0, 0)}, hFlourTint: {value: new T.Color(.74, .70, .63)}, hBenchTint: {value: new T.Color(.040, .044, .051)}, hMirrorEye: {value: V3()}, hTilt: {value: V3()}, hFlourZ: {value: 0}, hBenchZ: {value: 0},
    hMirrorOn: {value: 1}, uRelief: {value: 1.5}, ...surfaces.uniforms, hMirrorMatrix: {value: new T.Matrix4()}, hEyeMatrix: {value: new T.Matrix4()}, hAreas: {value: 0}, hAreaC: {value: list(MANY)}, hAreaU: {value: list(MANY)}, hAreaW: {value: list(MANY)}, hAreaL: {value: list(MANY)}});
  Object.assign(extra, shaderText(up), {key: '/high-' + up});

  /* ---------------- last pass */
  const step = {value: new T.Vector2()}, from = {value: null}, part = {value: new T.Vector4(1, 1, 1, 1)};
  const head = 'varying vec2 vUv; uniform sampler2D t; uniform vec2 texel; uniform vec4 part; vec3 at(vec2 q) { return min(texture2D(t, clamp(q, vec2(0.), part.zw) ).rgb, vec3(60.)); }';
  // bright parts, first at half size. The weight keeps single glaring pixels from flickering
  const bright = createPass(`${head} void main() { vec2 q = vUv * part.xy; vec3 s = vec3(0.); float w = 0.; for (int i = 0; i < 4; i++) { vec2 o = vec2(i & 1, i >> 1) * 2. - 1.; vec3 c = at(q + o * texel); float l = max(c.r, max(c.g, c.b)), k = 1. / (1. + l); s += c * max(0., l - .92) / max(l, 1e-4) * k; w += k; } gl_FragColor = vec4(s / w, 1.); }`, {t: from, texel: step, part});
  const down = createPass(`${head} void main() { vec2 q = vUv * part.xy; vec3 s = at(q) * 4.; for (int i = 0; i < 4; i++) s += at(q + (vec2(i & 1, i >> 1) * 2. - 1.) * texel) * 3.; gl_FragColor = vec4(s / 16., 1.); }`, {t: from, texel: step, part});
  const add = {blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneFactor};
  const rise = createPass(`${head} void main() { vec2 q = vUv * part.xy, d = texel; vec3 s = at(q) * 4. + (at(q + vec2(d.x, 0.)) + at(q - vec2(d.x, 0.)) + at(q + vec2(0., d.y)) + at(q - vec2(0., d.y))) * 2. + at(q + d) + at(q - d) + at(q + vec2(d.x, -d.y)) + at(q + vec2(-d.x, d.y)); gl_FragColor = vec4(s / 16. * .85, 1.); }`, {t: from, texel: step, part}, add);
  const last = createPass(/* glsl */`
    varying vec2 vUv; uniform sampler2D t, glow; uniform vec4 part, size; uniform float bloom, soft, expo, vig, noise, fringe, time; uniform int curve; const float toneMappingExposure = 1.; ${TONE}
    vec3 film(vec3 c) { c *= .72; return clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0., 1.); }
    vec3 gentle(vec3 v) {                                    // colours of bright light fade to white slowly (AgX)
      v = mat3(.842479062253094, .0423282422610123, .0423756549057051, .0784335999999992, .878468636469772, .0784336, .0792237451477643, .0791661274605434, .879142973793104) * v; v = (clamp(log2(max(v, vec3(1e-10))), -12.47393, 4.026069) + 12.47393) / 16.5; vec3 a = v * v, b = a * a;
      v = 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + .4298 * a + .1191 * v - .00232; v = mat3(1.19687900512017, -.0528968517574562, -.0529716355144438, -.0980208811401368, 1.15190312990417, -.0980434501171241, -.0990297440797205, -.0989611768448433, 1.15107367264116) * v; return clamp(pow(max(v, vec3(0.)), vec3(2.2)), 0., 1.);
    }
    vec3 px(vec2 q) { return max(texture2D(t, min(q, part.zw)).rgb, vec3(0.)); }
    /** Sharp enlargement (Catmull-Rom in five look-ups). */
    vec3 large(vec2 q) {
      vec2 p = q * size.xy, c = floor(p - .5) + .5, f = p - c, w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), g = w1 + w2, o = w2 / g; vec2 a = (c - 1.) * size.zw, b = (c + o) * size.zw, d = (c + 2.) * size.zw;
      vec3 s = px(vec2(b.x, a.y)) * (g.x * w0.y) + px(vec2(a.x, b.y)) * (w0.x * g.y) + px(b) * (g.x * g.y) + px(vec2(d.x, b.y)) * (w3.x * g.y) + px(vec2(b.x, d.y)) * (g.x * w3.y); return max(s / (g.x * w0.y + w0.x * g.y + g.x * g.y + w3.x * g.y + g.x * w3.y), vec3(0.));
    }
    void main() {
      vec2 q = vUv * part.xy, e = vUv - .5; vec3 c = soft > .5 ? large(q) : px(q); if (fringe > 0.) { vec2 d = e * dot(e, e) * fringe * part.xy; c.r = px(q + d).r; c.b = px(q - d).b; } c += texture2D(glow, q).rgb * bloom;
      c *= expo * (1. - vig * smoothstep(.30, .95, dot(e, e) * 1.9));          // a lens darkens the corners a little
      c = curve == 1 ? film(c) : curve == 2 ? gentle(c) : CustomToneMapping(c); c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, c));
      if (noise > 0.) { uvec3 v = uvec3(gl_FragCoord.xy, time) * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; float r = (float(v.x >> 8u) + float(v.y >> 8u)) * 5.9604645e-8 - 1.;      // whole numbers: a sine turns into stripes for large values
        c += r * noise * (.35 + .65 * (1. - abs(2. * dot(c, vec3(.333)) - 1.))); }
      c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.; gl_FragColor = vec4(c, 1.);
    }`, {t: {value: sheet.texture}, glow: {value: steps[0].texture}, part, size: {value: new T.Vector4()}, bloom: {value: .055}, soft: {value: 0}, expo: {value: 1}, vig: {value: .16}, noise: {value: 0}, fringe: {value: 0}, time: {value: 0}, curve: {value: 0}});
  /**
   * Steady edges while the camera moves: every picture looks at another place in the pixel and is mixed with the ones before, moved to where their
   * points are now (temporal anti-aliasing). What does not fit to its neighbours is thrown away, so nothing leaves a trail.
   */
  const history = [half(), half()], steady = createPass(/* glsl */`varying vec2 vUv; uniform sampler2D t, old; uniform highp sampler2D deep; uniform vec4 part, size; uniform mat4 back, before; uniform float share;
    vec3 sq(vec3 c) { return c / (1. + max(c.r, max(c.g, c.b))); } vec3 un(vec3 c) { return c / max(1e-3, 1. - max(c.r, max(c.g, c.b))); }
    void main() { vec2 q = vUv * part.xy; vec3 c = sq(texture2D(t, q).rgb), a = c, b = c * c; float z = texture2D(deep, q).r; for (int i = 0; i < 8; i++) { vec2 o = vec2(i < 3 ? i - 1 : i == 3 ? -1 : i == 4 ? 1 : i - 6, i < 3 ? -1 : i < 5 ? 0 : 1) * size.zw; vec3 n = sq(texture2D(t, min(q + o, part.zw)).rgb); a += n; b += n * n; z = min(z, texture2D(deep, min(q + o, part.zw)).r); }
      a /= 9.; vec3 w = sqrt(max(vec3(0.), b / 9. - a * a)) * 1.15 + .002; vec4 p = back * vec4(vUv * 2. - 1., z * 2. - 1., 1.); p = before * vec4(p.xyz / p.w, 1.); vec2 u = p.xy / p.w * .5 + .5; float k = u.x < 0. || u.y < 0. || u.x > 1. || u.y > 1. ? 1. : share;
      vec3 h = clamp(sq(texture2D(old, min(u * part.xy, part.zw)).rgb), a - w, a + w); gl_FragColor = vec4(un(mix(h, c, k)), 1.); }`,
    {t: {value: null}, old: {value: null}, deep: {value: sheet.depthTexture}, part, size: {value: new T.Vector4()}, back: {value: new T.Matrix4()}, before: {value: new T.Matrix4()}, share: {value: 1}});
  let page = 0, last3 = 0, turnNo = 0; const now4 = new T.Matrix4();
  const same = createPass('varying vec2 vUv; uniform sampler2D t; void main() { gl_FragColor = texture2D(t, vUv); }', {t: {value: null}});
  const mat = new T.Matrix4(), bx = V3(), by = V3(), bz = V3(), at = V3(); let w = 4, h = 4, scale = 1;

  /** Size of the part of a sheet that is used: all of it at rest, less while something moves on a slow chip. */
  function area(t, k = scale) { const x = Math.max(1, Math.round(t.width * k)), y = Math.max(1, Math.round(t.height * k)); t.viewport.set(0, 0, x, y); t.scissor.set(0, 0, x, y); return t; }
  const pass = (p, source, target) => { from.value = source.texture; step.value.set(1 / source.width, 1 / source.height); const sx = source.viewport.z / source.width, sy = source.viewport.w / source.height; part.value.set(sx, sy, sx - .5 / source.width, sy - .5 / source.height); renderer.setRenderTarget(target); p.draw(renderer); };
  const look = {bounce: true, mirror: true, bloom: 1, exposure: 0, vignette: .16, grain: 0, fringe: 0, curve: 0, taa: false};
  const me = {
    sheet, rest, aux, mirror, eye, PASSES: 96, SKIES: 128, look, samples, surfaces,
    /** What the menu changes: bounce, mirror, bloom (times), exposure (stops), vignette, grain, fringe, curve (0 true colours, 1 film, 2 gentle), taa, relief. */
    set(o) { Object.assign(look, o); U.hMirrorOn.value = look.mirror ? 1 : 0; if (o.relief !== undefined) U.uRelief.value = o.relief; if (!look.taa) last3 = 0; },
    /** Place in the pixel for the next moving picture, or null. */
    jitter() { if (!look.taa) return null; const i = turnNo++ % 16 + 1, h = b => { let f = 1, r = 0, k = i; while (k > 0) { f /= b; r += f * (k % b); k = Math.floor(k / b); } return r - .5; }; return [h(2), h(3)]; },
    /** Mixes a moving picture with the ones before. camera: without the shift inside the pixel. */
    calm(camera) {
      const k = steady.uniforms; now4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); k.back.value.copy(now4).invert(); k.t.value = sheet.texture; k.old.value = history[page].texture; k.size.value.set(w, h, 1 / w, 1 / h); k.share.value = last3 === scale ? .10 : 1; const sx = sheet.viewport.z / w, sy = sheet.viewport.w / h; part.value.set(sx, sy, sx - .5 / w, sy - .5 / h);
      page = 1 - page; area(history[page]); const auto = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(history[page]); steady.draw(renderer); renderer.autoClear = auto; k.before.value.copy(now4); last3 = scale; return history[page];
    },
    /** The view stood still or jumped: the pictures before do not count any more. */
    forget() { last3 = 0; },
    resize(width, height) { w = width; h = height; sheet.setSize(w, h); rest.setSize(w, h); aux.setSize(w, h); for (const q of history) q.setSize(w, h); last3 = 0; mirror.setSize(Math.ceil(w * .7), Math.ceil(h * .7)); let x = w, y = h; for (const s of steps) { x = Math.max(2, x >> 1); y = Math.max(2, y >> 1); s.setSize(x, y); } last.uniforms.size.value.set(w, h, 1 / w, 1 / h); },
    /** Values that can change from picture to picture. k: used share of the sheets. still: number of the pass at rest, or -1. */
    prepare(camera, k = 1, still = -1) {
      scale = k; for (const t of [sheet, rest, aux, mirror, ...steps]) area(t);
      U.hFlour.value = flour.light.uniforms.uPlane.value; U.hFlourBox.value.copy(flour.light.uniforms.uPlaneBox.value); U.hFlourRect.value.fromArray(flour.rect()); U.hFlourZ.value = flour.z(); U.hBench.value = bench.light.uniforms.uPlane.value; U.hBenchBox.value.copy(bench.light.uniforms.uPlaneBox.value); U.hBenchZ.value = bench.z();
      const lights = look.bounce ? areas().slice(0, MANY) : []; U.hAreas.value = lights.length; if (!look.bounce) U.hFlourZ.value = 1e6; lights.forEach((l, i) => { U.hAreaC.value[i].copy(l.at); U.hAreaU.value[i].copy(l.u); U.hAreaW.value[i].copy(l.w); U.hAreaL.value[i].set(l.colour.r, l.colour.g, l.colour.b); });
      U.hEyeMatrix.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); U.hView.value.set(sheet.viewport.z / w, sheet.viewport.w / h, 0, 0); U.hTilt.value.set(still < 0 ? 0 : (still * .7548776662) % 1, still < 0 ? 0 : (still * .5698402910) % 1, still < 0 ? 0 : 1);
    },
    /** The camera behind the mirror: same lens, looking up from below the bench. */
    reflect(camera) {
      const zUp = up === 'z', level = bench.z(), turn = v => { if (zUp) v.z = -v.z; else v.y = -v.y; return v; }; camera.matrixWorld.extractBasis(bx, by, bz); at.setFromMatrixPosition(camera.matrixWorld); if (zUp) at.z = 2 * level - at.z; else at.y = 2 * level - at.y;
      eye.matrixWorld.makeBasis(turn(bx).negate(), turn(by), turn(bz)).setPosition(at); eye.matrixWorldInverse.copy(eye.matrixWorld).invert(); eye.projectionMatrix.copy(camera.projectionMatrix); eye.projectionMatrix.elements[8] *= -1; eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert(); eye.near = camera.near; eye.far = camera.far;
      U.hMirrorMatrix.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse); U.hMirrorEye.value.copy(at); U.hMirrorLens.value.set(camera.near, camera.far, mirror.viewport.z / mirror.width, mirror.viewport.w / mirror.height); return eye;
    },
    /** The mirror image gets blurred: the light that bounces is left out there. */
    simple(draw) { const keep = [U.hAreas.value, U.hFlourZ.value, U.hBenchZ.value]; U.hAreas.value = 0; U.hFlourZ.value = U.hBenchZ.value = 1e6; draw(); [U.hAreas.value, U.hFlourZ.value, U.hBenchZ.value] = keep; },
    /** Is the bench in front of the camera at all? */
    above(camera) { return look.mirror && (up === 'z' ? camera.position.z : camera.position.y) > bench.z() + 1e-6; },
    copy(source, target) { same.uniforms.t.value = source.texture; renderer.setRenderTarget(target); same.draw(renderer); },
    /** Bloom, tone curve, screen. */
    finish(source = sheet, screen = null) {
      const auto = renderer.autoClear; renderer.autoClear = false; const true_ = exact(), k = last.uniforms; k.bloom.value = bloom() * look.bloom; k.expo.value = true_ ? 1 : 2 ** look.exposure; k.vig.value = look.vignette; k.noise.value = look.grain * .10; k.fringe.value = look.fringe * .030; k.curve.value = true_ ? 0 : look.curve; k.time.value = look.grain ? performance.now() % 997 : 0;
      last.uniforms.t.value = source.texture; pass(bright, source, steps[0]); for (let i = 1; i < steps.length; i++) pass(down, steps[i - 1], steps[i]); for (let i = steps.length - 1; i > 0; i--) pass(rise, steps[i], steps[i - 1]);
      const sx = sheet.viewport.z / w, sy = sheet.viewport.w / h; part.value.set(sx, sy, sx - .5 / w, sy - .5 / h); last.uniforms.soft.value = scale < .999 ? 1 : 0; renderer.setRenderTarget(screen); last.draw(renderer); renderer.autoClear = auto;
    },
    sleep() { for (const t of [sheet, rest, aux, mirror, ...history, ...steps]) t.dispose(); last3 = 0; },
    /** quiet: another one of these takes over, the additions to the shaders stay. */
    dispose(quiet = false) {
      this.sleep(); for (const p of [bright, down, rise, last, same, steady]) p.dispose(); if (quiet) return; extra.on = false; for (const k of ['pars', 'env', 'light', 'glass', 'out', 'bench', 'flour', 'grain', 'table', 'over', 'key']) extra[k] = '';
      for (const k of ['hFlour', 'hBench', 'hMirror', 'hMirrorDepth', 'hBehind']) U[k].value = null;
    },
  };
  return me;
}
