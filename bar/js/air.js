/**
 * Cooling air as fine threads that follow the stream: slow bright pulses run along every thread. Their colour is the temperature of the
 * air on the same scale as the metal. The way is the real one, the speed is not to scale.
 */
import * as T from 'three';
import {lutTexture} from './heat_look.js';

const STEPS = 44;
/** glsl: vec3 way(vec4 seed, float s, float time): place at s = 0 to 1 along the thread, and float share(vec4 seed, vec3 p): warmth, 0 = room, 1 = leaving the cooler. */
function threads(seeds, glsl, {speed, wide, pulses, fade = [.13, .66], tint = null}) {
  const strip = [], index = []; for (let i = 0; i <= STEPS; i++) { strip.push(i / STEPS, -1, 0, i / STEPS, 1, 0); if (i < STEPS) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3); }
  const geo = new T.InstancedBufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(strip, 3)); geo.setIndex(index); geo.setAttribute('seed', new T.InstancedBufferAttribute(new Float32Array(seeds.flat()), 4)); geo.instanceCount = seeds.length / 2;      // the second half is for High Rendering
  const u = {time: {value: 0}, warm: {value: 1}, pixel: {value: new T.Vector2(1, 1)}, wide: {value: wide}, lut: {value: lutTexture()}, room: {value: 0}, leaves: {value: .2}, show: {value: 0}, power: {value: 1}};
  const material = new T.ShaderMaterial({uniforms: u, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, forceSinglePass: true, toneMapped: false, clipping: true,
    vertexShader: /* glsl */`
      attribute vec4 seed; uniform float time, wide; uniform vec2 pixel; varying vec3 vT; varying vec2 vAt;
      #include <clipping_planes_pars_vertex>
      ${glsl}
      void main() {
        float s = position.x; vec3 p = way(seed, s, time), q = way(seed, s + .012, time);
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mvPosition; vec4 e = projectionMatrix * modelViewMatrix * vec4(q, 1.);
        vec2 d = (e.xy / e.w - gl_Position.xy / gl_Position.w) * pixel; d = length(d) > 1e-4 ? normalize(d) : vec2(0., 1.);
        float px = max(1.4, wide * projectionMatrix[1][1] * pixel.y * .5 / gl_Position.w);
        gl_Position.xy += vec2(-d.y, d.x) * position.y * px / pixel * gl_Position.w * 2.;
        vT = vec3(s, share(seed, p), seed.w); vAt = vec2(position.y, min(1., wide * projectionMatrix[1][1] * pixel.y * .5 / gl_Position.w / 1.4));
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float time, room, leaves, show, power; uniform sampler2D lut; varying vec3 vT; varying vec2 vAt;
      #include <clipping_planes_pars_fragment>
      void main() {
        #include <clipping_planes_fragment>
        float side = 1. - vAt.x * vAt.x, ends = smoothstep(0., ${fade[0].toFixed(2)}, vT.x) * (1. - smoothstep(${fade[1].toFixed(2)}, 1., vT.x)), p = fract(vT.x * ${pulses.toFixed(2)} - time * ${speed.toFixed(3)} + vT.z * 7.);
        float a = side * ends * (.10 + .62 * p * p * p) * mix(.55, 1., vAt.y);
        vec3 c = pow(texture2D(lut, vec2(mix(room, leaves, vT.y) * .99609 + .00195, .5)).rgb, vec3(2.2)); ${tint ? `c = mix(c, vec3(${tint.map(v => v.toFixed(2)).join()}), .72);` : 'c = mix(c, vec3(dot(c, vec3(.33))) + .28, .30);'}
        gl_FragColor = vec4(c * a * show * power, 1.);
        #include <colorspace_fragment>
      }`, blendSrc: T.OneFactor, blendDst: T.OneFactor});
  material.blending = T.CustomBlending; const size = new T.Vector2();
  material.onBeforeRender = renderer => { renderer.getDrawingBufferSize(size); if (!size.equals(u.pixel.value)) { u.pixel.value.copy(size); material.uniformsNeedUpdate = true; } };
  const mesh = new T.Mesh(geo, material); mesh.frustumCulled = false; mesh.renderOrder = 9; mesh.visible = false; mesh.raycast = () => {}; mesh.userData = {stage: 'glow', ownGeometry: true, ownMaterial: true};
  return {mesh, wanted: true,
    set rich(on) { geo.instanceCount = on ? seeds.length : seeds.length / 2; u.power.value = on ? .74 : 1; },
    /** Strength 0 to 1, and air temperatures on the colour scale: of the room and where it leaves. */
    set(strength, room, out) { u.show.value = strength; u.room.value = Math.max(0, Math.min(1, room)); u.leaves.value = Math.max(0, Math.min(1, out)); },
    clip(planes) { const was = material.clippingPlanes?.length || 0; material.clippingPlanes = planes; if (was !== planes.length) material.needsUpdate = true; },
    step(dt) { u.time.value += Math.min(dt, .05); }};
}
const random = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;

/** Still air: it is drawn in below the upright fins, warms up between them and leaves as a slowly waving plume. sink: outline in the head frame.
 * x0, n: first thread and number of threads along the line. join: how far both plumes lean towards each other above the head. */
export function risingAir({y, base, h, z0, len, x0 = -90, n = 19, join = 10}) {
  const rnd = random(7), seeds = [];
  for (let twice = 0; twice < 2; twice++) for (const side of [1, -1]) for (let c = 0; c < n; c++) for (let k = 0; k < 3; k++) seeds.push([x0 + 10 * c + (rnd() - .5) * 3.4, side * (y + base + 3 + (h - base) * (k + .15 + .7 * rnd()) / 3), rnd(), rnd()]);
  const air = threads(seeds, /* glsl */`
    vec3 way(vec4 seed, float s, float time) {
      float z = mix(${(z0 - 62).toFixed(1)}, ${(z0 + len + 128).toFixed(1)}, s), side = sign(seed.y), low = clamp((${z0.toFixed(1)} - z) / 62., 0., 1.), high = max(0., z - ${(z0 + len).toFixed(1)}) / 128.;
      float x = seed.x + low * low * (abs(seed.x) < 30. ? sign(seed.x + .1) * (34. - abs(seed.x)) : seed.x * .10), y = seed.y + side * low * low * 34.;
      float wave = high * high * 15. + high * 3.; x += sin(z * .036 - time * 1.5 + seed.z * 19.) * wave * .8 - seed.x * .16 * high; y += sin(z * .031 - time * 1.2 + seed.z * 11. + 2.) * wave - side * ${join.toFixed(1)} * high;
      return vec3(x, y, z);
    }
    float share(vec4 seed, vec3 p) { return smoothstep(${z0.toFixed(1)}, ${(z0 + len * .9).toFixed(1)}, p.z) * (1. - .45 * smoothstep(${(z0 + len).toFixed(1)}, ${(z0 + len + 128).toFixed(1)}, p.z)); }`, {speed: .62, wide: .62, pulses: 1.6});
  air.mesh.name = 'Warm_air'; return air;
}
/** Water-cooled head: in at -X through the carrier on +Y, across on the drawer side, back through the other carrier. It is drawn through the metal. Lengths in mm, head frame. */
export function waterFlow({y = 29.2, z = 67, x0 = -134, x1 = 70.7, r = 2.4} = {}) {
  const rnd = random(5), seeds = [], a = x1 - x0, b = 2 * y; for (let twice = 0; twice < 2; twice++) for (let i = 0; i < 12; i++) { const q = Math.sqrt((i + .5) / 12) * r, t = i * 2.399963 + twice * 1.3; seeds.push([q * Math.cos(t), q * Math.sin(t), rnd(), rnd()]); }
  const water = threads(seeds, /* glsl */`
    vec3 way(vec4 seed, float s, float time) {
      float d = s * ${(2 * a + b).toFixed(1)};
      if (d < ${a.toFixed(1)}) return vec3(${x0.toFixed(1)} + d, ${y.toFixed(1)} + seed.x, ${z.toFixed(1)} + seed.y);
      if (d < ${(a + b).toFixed(1)}) return vec3(${x1.toFixed(1)} + seed.x, ${y.toFixed(1)} - (d - ${a.toFixed(1)}), ${z.toFixed(1)} + seed.y);
      return vec3(${x1.toFixed(1)} - (d - ${(a + b).toFixed(1)}), ${(-y).toFixed(1)} - seed.x, ${z.toFixed(1)} + seed.y);
    }
    float share(vec4 seed, vec3 p) { return p.y > 0. ? .3 : .8; }`, {speed: 1.5, wide: .34, pulses: 7, fade: [.04, .95], tint: [.10, .34, .62]});
  water.mesh.name = 'Cooling_water'; /* lies inside the metal */ water.mesh.material.depthTest = false; return water;
}
/** Head with fans: in through the grilles at +X, warm out at -X, both beside the belt. */
export function blownAir({y = 57.2, z = 65, inlet = 101, outlet = -97, wide = 15, high = 25} = {}) {
  const rnd = random(11), seeds = []; for (let twice = 0; twice < 2; twice++) for (const side of [1, -1]) for (let i = 0; i < 48; i++) { const r = Math.sqrt((i + .5) / 48), a = i * 2.399963 + twice * 1.3; seeds.push([side * y, r * Math.cos(a), r * Math.sin(a), rnd()]); }
  const air = threads(seeds, /* glsl */`
    vec3 way(vec4 seed, float s, float time) {
      float x = mix(${(inlet + 118).toFixed(1)}, ${(outlet - 178).toFixed(1)}, s), before = clamp((x - ${inlet.toFixed(1)}) / 118., 0., 1.), after = clamp((${outlet.toFixed(1)} - x) / 178., 0., 1.);
      float k = 1. + 1.9 * before * before + 1.05 * after, sway = after * after * 11., t = time * 2.6;
      return vec3(x, seed.x + seed.y * ${wide.toFixed(1)} * k + sin(x * .045 + t + seed.w * 17.) * sway, ${z.toFixed(1)} + seed.z * ${high.toFixed(1)} * k + sin(x * .039 + t * .8 + seed.w * 29.) * sway + 20. * after * after);
    }
    float share(vec4 seed, vec3 p) { return smoothstep(60., -70., p.x) * (1. - .5 * smoothstep(${outlet.toFixed(1)}, ${(outlet - 178).toFixed(1)}, p.x)); }`, {speed: 1.05, wide: .66, pulses: 2.2});
  air.mesh.name = 'Cooling_air'; return air;
}
