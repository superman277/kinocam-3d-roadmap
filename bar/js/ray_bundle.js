/**
 * Traced rays as soft ribbons of light, one draw for all of them. Lines of WebGL are one pixel wide and jagged; a ribbon keeps its
 * width at every distance and fades towards its sides. Bright pulses run along every ray from the LED to the flour.
 * Coordinates: bar frame of the trace (mm). The caller places the mesh with the matrix of the bar.
 */
import * as T from 'three';

const TARGET = {uv: [.50, .34, 1], nir: [1, .27, .10]}, SPILL = [.27, .25, .58], LOST = [.36, .39, .47];

/** paths: [{pts: [[x, u, w], ...], status}]. Returns {geometry, material} or null. */
export function rayBundle(paths, d, {spill = true, maxRays = 400, flow, flowOn, gain}) {
  const t = d.tilt * Math.PI / 180, A = [], B = [], C = [], R = []; let shown = 0;
  for (const {pts, status} of paths) {
    const last = pts[pts.length - 1], Y = d.yAim + (d.L - last[2]) * Math.sin(t) + last[1] * Math.cos(t), hit = status === 'flour' && Math.abs(Y) <= 2 && Math.abs(last[0]) <= 25;
    if (!hit && !spill || Math.abs(last[0]) > 110 || Math.abs(Y) > 78) continue;
    if (shown++ >= maxRays) break;
    const own = .62 + .48 * (shown * .7548 % 1), c = (status !== 'flour' ? LOST : hit ? TARGET[d.led === 'nir' ? 'nir' : 'uv'] : SPILL).map(v => v * own), phase = (shown * .618) % 1 * 60;      // rays differ a little in brightness: neighbours can be told apart
    for (let s = 0, way = 0; s + 1 < pts.length; s++) {
      const p = pts[s], q = pts[s + 1], next = way + Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      A.push(p[0], p[1], p[2]); B.push(q[0], q[1], q[2]); C.push(...c, hit ? 1 : .55); R.push(way + phase, next + phase); way = next;
    }
  }
  if (!A.length) return null;
  shown = Math.min(shown, maxRays);
  const geometry = new T.InstancedBufferGeometry(), put = (name, a, n) => geometry.setAttribute(name, new T.InstancedBufferAttribute(new Float32Array(a), n));
  geometry.setAttribute('position', new T.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3)); geometry.setIndex([0, 1, 2, 0, 2, 3]);
  put('from', A, 3); put('to', B, 3); put('tint', C, 4); put('run', R, 2); geometry.instanceCount = A.length / 3;
  const pixel = new T.Vector2(1, 1), material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, forceSinglePass: true, toneMapped: false, clipping: true,
    // few rays are drawn bright and a little wider, thousands of them thin and faint: the picture keeps the same brightness
    uniforms: {pixel: {value: pixel}, wide: {value: Math.max(1.15, Math.min(1.9, 1.9 - .22 * Math.log10(shown / 64 + 1)))}, power: {value: .86 * (130 / Math.max(130, shown)) ** .40}, flow, flowOn, gain},
    vertexShader: /* glsl */`
      attribute vec3 from, to; attribute vec4 tint; attribute vec2 run; uniform vec2 pixel; uniform float wide; varying vec4 vTint; varying vec2 vAt;
      #include <clipping_planes_pars_vertex>
      void main() {
        vec4 a = modelViewMatrix * vec4(from, 1.), b = modelViewMatrix * vec4(to, 1.), mvPosition = mix(a, b, position.x), p = projectionMatrix * a, q = projectionMatrix * b;
        vec2 way = (q.xy / max(q.w, 1e-3) - p.xy / max(p.w, 1e-3)) * pixel; way = length(way) > 1e-4 ? normalize(way) : vec2(1., 0.);
        gl_Position = mix(p, q, position.x); gl_Position.xy += vec2(-way.y, way.x) * position.y * (wide + .5) / pixel * gl_Position.w * 2.;
        vTint = tint; vAt = vec2(position.y * (wide + .5), mix(run.x, run.y, position.x));
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float wide, power, flow, flowOn, gain; varying vec4 vTint; varying vec2 vAt;
      #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
        float side = clamp(1. - abs(vAt.x) / (wide + .5), 0., 1.), body = side * side * (3. - 2. * side);
        float pulse = pow(fract((vAt.y - flow * 46.) / 60.), 5.);
        float a = clamp(body * power * gain * vTint.a * mix(.72, .50 + .80 * pulse, flowOn), 0., 1.);
        gl_FragColor = vec4((vTint.rgb * 1.12 + vec3(.55) * pulse * flowOn) * a, a);      // covers what lies behind and shines a little: many rays do not add up to white
      }`,
    blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendEquation: T.AddEquation,
  });
  material.blending = T.CustomBlending;
  const size = new T.Vector2();
  material.onBeforeRender = renderer => { renderer.getDrawingBufferSize(size); if (!size.equals(pixel)) { pixel.copy(size); material.uniformsNeedUpdate = true; } };
  return {geometry, material};
}
