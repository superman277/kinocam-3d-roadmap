/**
 * Draws the air of air3d.js as a volume: slices square to the view from the back to the front, every point with its own start so that no steps show.
 * Smoke throws its own shadow and takes the colour of its temperature; the other two pictures show only the warmth or only the speed.
 */
import * as T from 'three';
import {look} from './air3d.js';

export const MODES = {smoke: 0, heat: 1, speed: 2};
/** lut: colour scale as a picture. linear: {value} 0 when the picture is worked out in real light and toned later. */
export function createAirMesh(air, {lut, cover}) {
  const u = value => ({value}), {box, h, origin, uniforms: A} = air, size = new T.Vector3(box[1] - box[0], box[3] - box[2], box[5] - box[4]), middle = new T.Vector3((box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2);
  const way = new T.Vector3(0, 1, 0), a = new T.Vector3(), b = new T.Vector3(), reach = new T.Vector3(1, 1, 1), eye = new T.Vector3(), back = new T.Matrix4(), geo = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1)); geo.instanceCount = 48;
  const U = {uN: A.uN, uAcross: A.uAcross, uSheet: A.uSheet, tC: u(null), tL: u(null), tV: u(null), lut: u(lut), cover, way: u(way), a: u(a), b: u(b), reach: u(reach), middle: u(middle), origin: u(new T.Vector3(...origin)), cell: u(h), slices: u(48), size: u(size), uMode: u(0), uTop: u(20), uFast: u(.6), uDense: u(1), uShow: u(0), uLamp: u(new T.Vector3(1, 1, 1)), uJit: u(0)};
  const material = new T.ShaderMaterial({uniforms: U, transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendEquation: T.AddEquation, side: T.DoubleSide, depthWrite: false, forceSinglePass: true, toneMapped: false,
    vertexShader: /* glsl */`uniform vec3 way, a, b, reach, middle; uniform float slices; varying vec3 vAt; varying vec4 vDeep;
      void main() { float layer = (float(gl_InstanceID) + .5) / slices - .5; vAt = middle + a * (position.x * reach.x) + b * (position.y * reach.y) - way * (layer * reach.z); gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt, 1.); vec4 w = projectionMatrix * modelViewMatrix * vec4(way, 0.); vDeep = vec4(gl_Position.zw, w.zw); }`,
    fragmentShader: /* glsl */`precision highp sampler2D; precision highp int;
      uniform ivec3 uN; uniform int uAcross, uMode; uniform vec2 uSheet; uniform sampler2D tC, tL, tV, lut; uniform vec3 way, reach, origin, size, middle, uLamp; uniform float cell, slices, uTop, uFast, uDense, uShow, cover, uJit; varying vec3 vAt; varying vec4 vDeep;
      ${air.grid.slice(air.grid.indexOf('  /** Where a place'))} ${look('tC')} ${look('tL')} ${look('tV')}
      void main() {
        float start = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uJit) - .5, thick = reach.z / slices; vec2 zw = vDeep.xy + vDeep.zw * (start * thick); gl_FragDepth = clamp(zw.x / zw.y * .5 + .5, 0., 1.); vec3 p = vAt + way * (start * thick), e = abs(p - middle) / size; if (max(e.x, max(e.y, e.z)) > .5) discard;
        vec3 q = (p - origin) / cell; vec4 c = at_tC(q); vec3 rim = smoothstep(vec3(.5), vec3(.40), e); float edge = rim.x * rim.y * rim.z, warm = clamp(c.x / uTop, 0., 1.), d; vec3 col;
        if (uMode == 0) { d = c.y * 2.3; if (d < .006) discard; float lit = at_tL(q).x; vec3 tint = pow(texture2D(lut, vec2(.12 + .80 * warm, .5)).rgb, vec3(2.2)); vec3 grey = vec3(.66, .69, .74); col = mix(grey, tint * .95 + .10, smoothstep(.04, .55, warm) * .62) * (uLamp * (.10 + 1.05 * lit) + vec3(.16, .18, .21)); }
        else if (uMode == 1) { d = smoothstep(.015, .5, warm) * .75; if (d < .004) discard; col = pow(texture2D(lut, vec2(.05 + .90 * warm, .5)).rgb, vec3(2.2)); }
        else { vec3 v = vec3(at_tV(q - vec3(.5, 0., 0.)).x, at_tV(q - vec3(0., .5, 0.)).y, at_tV(q - vec3(0., 0., .5)).z); float s = clamp(length(v) / uFast, 0., 1.); d = smoothstep(.06, .75, s) * .55; if (d < .004) discard; col = pow(texture2D(lut, vec2(.05 + .90 * s, .5)).rgb, vec3(2.2)); }
        float f = 1. - exp(-d * edge * uDense * uShow * thick * .038); if (cover > .5) col = pow(col / (1. + .25 * col), vec3(1. / 2.2)); gl_FragColor = vec4(col * f, f);
      }`});
  const mesh = new T.Mesh(geo, material); mesh.name = 'Air_volume'; mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.raycast = () => {}; mesh.userData = {stage: 'haze', ownGeometry: true, ownMaterial: true, noBox: true};
  const span = v => Math.abs(v.x) * size.x + Math.abs(v.y) * size.y + Math.abs(v.z) * size.z; let fine = 48;
  mesh.onBeforeRender = (renderer, _s, cam) => {
    back.copy(mesh.matrixWorld).invert(); eye.setFromMatrixPosition(cam.matrixWorld).applyMatrix4(back); way.copy(middle).sub(eye).normalize(); a.crossVectors(way, Math.abs(way.z) < .95 ? b.set(0, 0, 1) : b.set(1, 0, 0)).normalize(); b.crossVectors(a, way).normalize(); reach.set(span(a), span(b), span(way));
    const mist = renderer.getRenderTarget()?.isMist; geo.instanceCount = U.slices.value = mist ? fine : Math.min(fine, fine > 100 ? 96 : 40); const t = air.textures; U.tC.value = t.air; U.tL.value = t.light; U.tV.value = t.speed; U.uJit.value = (U.uJit.value + .618034) % 1; material.uniformsNeedUpdate = true;
  };
  return {mesh, uniforms: U, set slices(n) { fine = n; }, dispose() { mesh.removeFromParent(); geo.dispose(); material.dispose(); }};
}
