/**
 * Calculating with the graphics chip: every result is a picture, every step a shader that fills one. Used by the ray tracer and by the
 * solvers for heat, air and light.
 */
import * as T from 'three';

const triangle = new T.BufferGeometry(); triangle.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const camera = new T.Camera();

/** kinds: one entry per picture: 'f4' 4 x 32 bit, 'f1' 1 x 32 bit, 'h4' 4 x 16 bit, 'h2', 'h1', 'b4' 4 x 8 bit. smooth: values between the points may be asked for. */
const KIND = {f4: [T.RGBAFormat, T.FloatType], f2: [T.RGFormat, T.FloatType], f1: [T.RedFormat, T.FloatType], h4: [T.RGBAFormat, T.HalfFloatType], h2: [T.RGFormat, T.HalfFloatType], h1: [T.RedFormat, T.HalfFloatType], b4: [T.RGBAFormat, T.UnsignedByteType], b1: [T.RedFormat, T.UnsignedByteType]};
export function sheets(w, h, kinds, {smooth = false, wrap = false} = {}) {
  const t = new T.WebGLRenderTarget(w, h, {count: kinds.length, depthBuffer: false, generateMipmaps: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter, colorSpace: T.NoColorSpace});
  t.textures.forEach((x, i) => { const [format, type] = KIND[kinds[i]]; x.format = format; x.type = type; x.minFilter = x.magFilter = smooth ? T.LinearFilter : T.NearestFilter; x.wrapS = x.wrapT = wrap ? T.RepeatWrapping : T.ClampToEdgeWrapping; });
  t.scissorTest = true; return t;
}
/** Values as a picture that shaders can read. data: Float32Array, Uint32Array or Uint8Array, channels 1, 2 or 4. */
export function table(data, w, h, channels = 4, {smooth = false} = {}) {
  const whole = data instanceof Uint32Array, format = whole ? {1: T.RedIntegerFormat, 2: T.RGIntegerFormat, 4: T.RGBAIntegerFormat}[channels] : {1: T.RedFormat, 2: T.RGFormat, 4: T.RGBAFormat}[channels];
  const t = new T.DataTexture(data, w, h, format, whole ? T.UnsignedIntType : data instanceof Uint8Array ? T.UnsignedByteType : T.FloatType);
  if (whole) t.internalFormat = {1: 'R32UI', 2: 'RG32UI', 4: 'RGBA32UI'}[channels]; t.minFilter = t.magFilter = smooth ? T.LinearFilter : T.NearestFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}
/** Pads values to whole rows of the given width. */
export function rows(data, width, channels = 4) { const n = Math.ceil(data.length / channels), h = Math.max(1, Math.ceil(n / width)), out = new data.constructor(width * h * channels); out.set(data); return [out, width, h]; }

/** One step of a calculation. outputs: names of the values it writes, one per picture of its target. */
export function kernel(name, body, uniforms, {outputs = ['o0'], blend = null, defines = {}} = {}) {
  const material = new T.RawShaderMaterial({glslVersion: T.GLSL3, name, uniforms, defines, depthTest: false, depthWrite: false, blending: T.NoBlending,
    vertexShader: 'in vec3 position; void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D; precision highp sampler2DArray; precision highp sampler3D;\n${outputs.map((o, i) => `layout(location = ${i}) out highp vec4 ${o};`).join('\n')}\n${body}`});
  if (blend) Object.assign(material, blend);
  const mesh = new T.Mesh(triangle, material), scene = new T.Scene(); mesh.frustumCulled = false; scene.add(mesh); scene.matrixWorldAutoUpdate = false;
  return {
    name, material, uniforms: material.uniforms, scene,
    /** Runs over the whole target, or over the part [x, y, w, h] of it. */
    run(renderer, target, part = null) {
      const auto = renderer.autoClear; renderer.autoClear = false; if (target) { if (part) { target.viewport.set(0, 0, target.width, target.height); target.scissor.set(...part); } else { target.viewport.set(0, 0, target.width, target.height); target.scissor.set(0, 0, target.width, target.height); } }
      renderer.setRenderTarget(target); renderer.render(scene, camera); renderer.autoClear = auto;
    },
    dispose() { material.dispose(); },
  };
}
/** Builds the programs of many steps in the background. Returns the time it took in ms. */
export async function compile(renderer, kernels, target = null) {
  const t = performance.now(), back = renderer.getRenderTarget(); renderer.setRenderTarget(target); const jobs = kernels.map(k => renderer.compileAsync(k.scene, camera)); renderer.setRenderTarget(back); await Promise.all(jobs); return performance.now() - t;
}

/** Real time the graphics chip needs, where the browser tells it (EXT_disjoint_timer_query_webgl2). read(ms) is called a few pictures later. */
export function stopwatch(renderer) {
  const gl = renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), open = []; let on = null;
  return {
    able: Boolean(ext),
    start(read) { if (!ext || on || open.length > 6) return; on = gl.createQuery(); on.read = read; gl.beginQuery(ext.TIME_ELAPSED_EXT, on); },
    stop() { if (!on) return; gl.endQuery(ext.TIME_ELAPSED_EXT); open.push(on); on = null; },
    poll() { while (open.length && gl.getQueryParameter(open[0], gl.QUERY_RESULT_AVAILABLE)) { const q = open.shift(); if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) q.read(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); } },
    dispose() { for (const q of open) gl.deleteQuery(q); open.length = 0; },
  };
}
/** Random numbers without patterns: PCG. seed: uvec4 that is different for every point and picture. */
export const RANDOM = /* glsl */`
  uvec4 seed;
  uvec4 pcg() { uvec4 v = seed * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> 16u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; seed += uvec4(1u, 7u, 13u, 29u); return v; }
  vec4 rnd4() { return vec4(pcg() >> 8u) * 5.9604645e-8; }`;
