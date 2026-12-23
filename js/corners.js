/**
 * Dark corners for moving pictures: how much of the sky every point of the parts can see. It is measured on the graphics chip with the
 * depth maps the stage draws anyway for the shadows on the bench, read back once, and stored with the points (attribute "fx", look.js).
 * So a picture that moves looks like the one at rest, at no cost per picture.
 */
import * as T from 'three';
import {U, morphGLSL} from './look.js';

const WIDE = 1024, LIMIT = 900000;

export function createCorners(renderer, createPass) {
  const uniforms = {map: {value: null}, matrix: {value: null}, way: {value: new T.Vector3()}, lift: {value: 0}, first: {value: 0}, rows: {value: 1}, weight: {value: 1}, uMorph: U.uMorph};
  // one pixel per point: every direction of the sky adds what it sees
  const material = new T.ShaderMaterial({uniforms, depthTest: false, depthWrite: false, toneMapped: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, transparent: true,
    vertexShader: `${morphGLSL}\nuniform mat4 matrix; uniform vec3 way; uniform float lift, first, rows, weight; varying vec4 seen;
      void main() {
        vec3 p = (modelMatrix * vec4(moved(position), 1.)).xyz, n = normalize(mat3(modelMatrix) * normal); float w = max(0., dot(n, way)) * weight, i = first + float(gl_VertexID);
        seen = vec4((matrix * vec4(p + n * lift, 1.)).xyz, w); gl_PointSize = 1.; gl_Position = vec4((mod(i, ${WIDE}.) + .5) / ${WIDE}. * 2. - 1., (floor(i / ${WIDE}.) + .5) / rows * 2. - 1., 0., 1.);
      }`,
    fragmentShader: 'uniform highp sampler2DShadow map; varying vec4 seen; void main() { vec3 c = seen.xyz; float v = c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1. ? 1. : texture(map, c); gl_FragColor = vec4(v * seen.w, seen.w, 0., 1.); }'});
  const share = createPass('varying vec2 vUv; uniform sampler2D t; void main() { vec2 m = texture2D(t, vUv).rg; gl_FragColor = vec4(m.g > .001 ? 1. - m.r / m.g : 0.); }', {t: {value: null}});
  const room = new T.Scene(), eye = new T.Camera(); room.matrixWorldAutoUpdate = false;
  let list = [], sums = null, run = 0;
  // the points borrow their numbers from the parts: let go of them first, or three.js would free them for the parts too
  const bin = () => { for (const {q} of list) { for (const k of Object.keys(q.geometry.attributes)) q.geometry.deleteAttribute(k); q.geometry.dispose(); } room.clear(); sums?.dispose(); sums = null; list = []; };
  return {
    material,
    /** meshes: everything that stands still. Forgets a measurement that is not finished yet. */
    begin(meshes) {
      bin(); run++; let n = 0;
      for (const m of meshes) {
        const g = m.geometry, count = g.attributes.position?.count; if (!count || !g.attributes.normal || m.isInstancedMesh || g.morphAttributes.position || n + count > LIMIT) continue;
        const points = new T.BufferGeometry(); for (const k of ['position', 'normal', 'travel']) if (g.attributes[k]) points.setAttribute(k, g.attributes[k]);
        const q = new T.Points(points, material), first = n; q.frustumCulled = false; q.matrixAutoUpdate = q.matrixWorldAutoUpdate = false; q.matrixWorld.copy(m.matrixWorld);
        q.onBeforeRender = () => { uniforms.first.value = first; material.uniformsNeedUpdate = true; };
        room.add(q); list.push({g, q, first, count}); n += count;
      }
      if (!n) return;
      uniforms.rows.value = Math.ceil(n / WIDE);
      sums = new T.WebGLRenderTarget(WIDE, uniforms.rows.value, {type: T.HalfFloatType, format: T.RGFormat, depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false}); sums.fresh = true;
    },
    /** One direction of the sky. map: its depth map (look.js, createShade). weight: the part of the sky it stands for. */
    add(map, way, weight = 1) {
      if (!sums) return; const auto = renderer.autoClear, back = renderer.getRenderTarget(); renderer.autoClear = sums.fresh; sums.fresh = false;
      uniforms.map.value = map.depth; uniforms.matrix.value = map.matrix; uniforms.way.value.copy(way); uniforms.weight.value = weight; uniforms.lift.value = 1.6 * 2 * map.radius / map.size;
      const alpha = renderer.getClearAlpha(); renderer.setClearAlpha(0); renderer.setRenderTarget(sums); renderer.render(room, eye); renderer.setClearAlpha(alpha); renderer.autoClear = auto; renderer.setRenderTarget(back);
    },
    /** Reads the result without making the page wait and stores it with the points. */
    async end() {
      if (!sums) return; const mine = run, rows = uniforms.rows.value, out = new T.WebGLRenderTarget(WIDE, rows, {depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false}), back = renderer.getRenderTarget();
      share.uniforms.t.value = sums.texture; renderer.setRenderTarget(out); share.draw(renderer); renderer.setRenderTarget(back);
      const px = new Uint8Array(4 * WIDE * rows), todo = list.map(({g, first, count}) => ({g, first, count})); bin();
      const gl = renderer.getContext(), wait = renderer.readRenderTargetPixelsAsync(out, 0, 0, WIDE, rows, px); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);      // nobody else has to know about it meanwhile
      try { await wait; } catch { out.dispose(); return; }
      out.dispose(); if (mine !== run) return;
      for (const {g, first, count} of todo) {
        let fx = g.attributes.fx; if (!fx) g.setAttribute('fx', fx = new T.BufferAttribute(new Uint8Array(4 * count), 4, true));
        for (let i = 0; i < count; i++) fx.array[4 * i] = px[4 * (first + i)]; fx.needsUpdate = true;
      }
    },
    dispose() { run++; bin(); material.dispose(); share.dispose(); },
  };
}
