/**
 * Dust that floats through the light: a grain is as bright as the light at its place, so the beam can be seen the way it is seen in a real
 * room. Only for High Rendering; this file is loaded with it.
 */
import * as T from 'three';

const GRAINS = 1500;
/** volume: the mesh of density.js. The dust hangs on it and goes with it. */
export function addDust(volume) {
  const u = volume.material.uniforms, e = u.extent.value, seed = new Float32Array(4 * GRAINS); let a = 90210; const rnd = () => (a = a * 16807 % 2147483647) / 2147483647; for (let i = 0; i < seed.length; i++) seed[i] = rnd();
  const geometry = new T.BufferGeometry(); geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(3 * GRAINS), 3)); geometry.setAttribute('seed', new T.BufferAttribute(seed, 4));
  const size = {value: new T.Vector2(1, 1)}, material = new T.ShaderMaterial({transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, clipping: true, uniforms: {density: u.density, extent: u.extent, tint: u.tint, flow: u.flow, gain: u.gain, size},
    vertexShader: /* glsl */`
      attribute vec4 seed; uniform highp sampler3D density; uniform vec3 extent; uniform vec2 size; uniform float flow, gain; varying float glow;
      #include <clipping_planes_pars_vertex>
      void main() {
        float t = flow * (.012 + .02 * seed.w); vec3 q = fract(seed.xyz + vec3(sin(t * 2.1 + seed.y * 40.) * .02 + t * .16, -t * .55, cos(t * 1.7 + seed.x * 40.) * .02 + t * .11));
        vec4 mvPosition = modelViewMatrix * vec4((q - .5) * extent, 1.); gl_Position = projectionMatrix * mvPosition; float px = (.09 + .20 * seed.w * seed.w) * projectionMatrix[1][1] * size.y * .5 / gl_Position.w;
        gl_PointSize = clamp(px * 2.4, 1.6, 9.); glow = textureLod(density, q.xzy, 0.).r * gain * (.35 + 1.5 * seed.w) * min(1., px * 1.3) * (.6 + .4 * sin(t * 23. + seed.z * 60.));
        if (glow < .01) gl_Position = vec4(2., 2., 2., 1.);
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 tint; varying float glow;
      #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
        vec2 d = gl_PointCoord * 2. - 1.; float a = exp(-dot(d, d) * 3.2) - .04; if (a <= 0.) discard; gl_FragColor = vec4(mix(tint, vec3(1.), .45) * 2.6, a * glow);
      }`});
  const dust = new T.Points(geometry, material); dust.name = 'Dust'; dust.userData.stage = 'glow'; dust.frustumCulled = false; dust.renderOrder = 6; dust.raycast = () => {}; material.clippingPlanes = volume.material.clippingPlanes;
  material.onBeforeRender = renderer => { const t = renderer.getRenderTarget(), y = t ? t.viewport.w : renderer.getDrawingBufferSize(new T.Vector2()).y; if (y !== size.value.y) { size.value.y = y; material.uniformsNeedUpdate = true; } };
  volume.add(dust); return dust;
}
