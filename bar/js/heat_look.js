/**
 * Surfaces coloured by their temperature. The colour is always exactly the one of the legend; light and shadow only make it darker,
 * so shapes can be read and values stay right. Where a part is cut open, its cut face shows the temperature inside, at any angle.
 */
import * as T from 'three';
import {LIGHT} from '../../js/bench.js';
import {U, lightGLSL, cutSettings, cutVertexPars, cutVertex, highAware, insideGLSL} from '../../js/look.js';
import {turbo} from './colormaps.js';

let lut = null;
/** The colour scale as a picture, 256 steps. */
export function lutTexture() {
  if (lut) return lut;
  const a = new Uint8Array(1024); for (let i = 0; i < 256; i++) { const c = turbo(i / 255); a.set([255 * c[0], 255 * c[1], 255 * c[2], 255], 4 * i); }
  lut = new T.DataTexture(a, 256, 1, T.RGBAFormat); lut.minFilter = lut.magFilter = T.LinearFilter; lut.needsUpdate = true; return lut;
}

const VERTEX = /* glsl */`
  #include <clipping_planes_pars_vertex>
  ${cutVertexPars}
  varying vec3 vPart, vEye, vNor, vWorld;
  VARY
  void main() {
    vec3 here = position;
    vec4 world = modelMatrix * vec4(here, 1.); vNor = mat3(modelMatrix) * normal;${insideGLSL('1.')}
    vWorld = world.xyz; vPart = here;
    vEye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);      // the eye seen from the part: its frame is only turned or mirrored
    vec4 mvPosition = viewMatrix * world; gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
    ${cutVertex}
    BODY
  }`;
const FRAGMENT = /* glsl */`
  #include <common>
  #include <clipping_planes_pars_fragment>
  varying vec3 vPart, vEye, vNor, vWorld; uniform sampler2D uAo, lut; uniform vec4 uAoInfo;
  ${lightGLSL}
  VARY
  /** Temperature on the scale, 0 to 1. p: place in the frame of the part, n: outside of the surface there. Below 0: not solved here. */
  float level(vec3 p, vec3 n);
  void main() {
    vec3 p = vPart, N = normalize(vNor), P = vWorld; bool cap = false; float near = 1.;
    #if NUM_CLIPPING_PLANES > 0
      vec4 cut = clippingPlanes[0];
      #ifndef HARD_CUT
        if (dot(vClipPosition, cut.xyz) > cut.w) discard;
      #endif
      if (!gl_FrontFacing) { cap = true; near = cut.w / dot(vClipPosition, cut.xyz); p = vEye + (vPart - vEye) * near; }      // looking into the part: the place on the cut
    #else
      if (!gl_FrontFacing) N = -N;
    #endif
    float v = level(p, N); vec3 c = v < 0. ? vec3(.05, .06, .075) : pow(texture2D(lut, vec2(clamp(v, 0., 1.) * .99609 + .00195, .5)).rgb, vec3(2.2));
    if (!cap) {
      vec3 V = normalize(cameraPosition - P); float nl = max(0., dot(N, uSunDir)), sun = nl > 0. ? sunLight(P, N) : 0., up = (uFrame * N).z * .5 + .5, ao = mix(1., texture2D(uAo, gl_FragCoord.xy * uAoInfo.xy).r, uAoInfo.z);
      float facing = max(0., dot(N, V)), light = (.22 + .15 * up + .09 * facing) * ao + .50 * nl * sun; c *= min(1., light);
      vec3 H = normalize(uSunDir + V); c += vec3(.055) * pow(max(0., dot(N, H)), 40.) * sun + vec3(.05) * pow(1. - facing, 4.) * ao;
    }
    gl_FragColor = vec4(c, 1.);
    /*HIGH_OUT*/
    #include <colorspace_fragment>
  }`;
/** glsl: the function level() and what it needs. vary and body: more varyings and what fills them in the vertex shader. */
export function heatSurface(uniforms, glsl, {vary = '', body = '', head = ''} = {}) {
  return highAware(new T.ShaderMaterial({
    ...cutSettings(), uniforms: {...LIGHT, uAo: U.uAo, uAoInfo: U.uAoInfo, lut: {value: lutTexture()}, ...uniforms}, side: T.DoubleSide, clipping: true, toneMapped: false,
    vertexShader: head + VERTEX.replace('VARY', vary).replace('BODY', body), fragmentShader: FRAGMENT.replace('VARY', vary) + glsl,
  }), 'heat');
}

/** Solved voxels as a 3D picture: smooth colours instead of steps, and a true colour on every cut. Frame of the bar: x from the middle, u, w. */
export function createHeatVolume() {
  const uniforms = {field: {value: null}, gridMin: {value: new T.Vector3()}, cell: {value: 1}, junction: {value: 0}, xEnd: {value: 1e4}}; let volume = null, model = null, seen = [];
  const glsl = /* glsl */`
    uniform highp sampler3D field; uniform vec3 gridMin; uniform float cell, junction, xEnd;
    /** Mean of the cells around a point that belong to the part (0: to any). */
    float solved(vec3 p, int part) {
      vec3 q = (vec3(abs(p.x), p.yz) - gridMin) / cell - .5; ivec3 b = ivec3(floor(q)), lim = textureSize(field, 0) - 1; vec3 f = q - vec3(b); float sum = 0., w = 0.;
      for (int i = 0; i < 8; i++) {
        ivec3 o = ivec3(i & 1, i >> 1 & 1, i >> 2); vec2 v = texelFetch(field, clamp(b + o, ivec3(0), lim), 0).rg; int m = int(v.g * 255. + .5);
        if (part > 0 ? m == part : m > 0) { vec3 s = mix(1. - f, f, vec3(o)); float k = s.x * s.y * s.z + 1e-4; sum += v.r * k; w += k; }
      }
      if (w > 0.) return sum / w;
      float best = 100., found = -1.;
      for (int i = 0; i < 64; i++) {
        ivec3 o = ivec3(i & 3, i >> 2 & 3, i >> 4) - 1; vec2 v = texelFetch(field, clamp(b + o, ivec3(0), lim), 0).rg; int m = int(v.g * 255. + .5); vec3 e = vec3(o) - f; float d = dot(e, e);
        if ((part > 0 ? m == part : m > 0) && d < best) { best = d; found = v.r; }
      }
      return found;
    }`;
  return {uniforms, glsl,
    /** s: {info, nodeOf, mat, T, lo, hi, tj}. Returns true when something changed. */
    show(s) {
      if (!s?.T) return false;
      if (s === model && seen[0] === s.T && seen[1] === s.lo && seen[2] === s.hi) return false;
      const {nx, nu, nw, h, uMin, wMin, xEnd} = s.info, N = s.mat.length;
      if (s !== model) {
        volume?.dispose(); model = s; volume = new T.Data3DTexture(new Uint8Array(2 * N), nx, nu, nw); Object.assign(volume, {format: T.RGFormat, type: T.UnsignedByteType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, unpackAlignment: 1});
        for (let q = 0; q < N; q++) volume.image.data[2 * q + 1] = s.nodeOf[q] < 0 ? 0 : s.mat[q];
        uniforms.field.value = volume; uniforms.cell.value = h; uniforms.gridMin.value.set(0, uMin, wMin); uniforms.xEnd.value = xEnd ?? 1e4;
      }
      const d = volume.image.data, k = 255 / Math.max(1e-6, s.hi - s.lo); for (let q = 0; q < N; q++) { const n = s.nodeOf[q]; if (n >= 0) d[2 * q] = Math.max(0, Math.min(255, Math.round((s.T[n] - s.lo) * k))); }
      uniforms.junction.value = Math.max(0, Math.min(1, (s.tj - s.lo) / Math.max(1e-6, s.hi - s.lo))); volume.needsUpdate = true; seen = [s.T, s.lo, s.hi]; return true;
    },
    dispose() { volume?.dispose(); volume = model = null; seen = []; uniforms.field.value = null; }};
}
