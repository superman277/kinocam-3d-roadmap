/**
 * The bench under the machine and the backdrop behind it. The bench has no end: it fades into the backdrop, so no horizon cuts
 * through a picture. Its shadows come from the plane light of the stage (stage.js).
 */
import * as T from 'three';
import {U, lightGLSL, highAware} from './look.js';

const pickUniforms = keys => Object.fromEntries(keys.map(k => [k, U[k]]));
export const LIGHT = pickUniforms(['uEnv', 'uSH', 'uFrame', 'uRoom', 'uEnvGain', 'uSunDir', 'uSunColor', 'uSunMap', 'uSunMatrix', 'uSunSoft', 'uMm', 'uGrain']);
const COOL = {deep: new T.Color(.0105, .0125, .0165), glow: new T.Color(.044, .050, .061)};

/** Backdrop: a soft light behind the machine, drawn first and never in the way. glow: middle and size on the picture. */
export function createBackdrop() {
  const uniforms = {deep: {value: COOL.deep}, glow: {value: COOL.glow}, at: {value: new T.Vector3(0, .12, 1.05)}, aspect: {value: 1.6}};
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({uniforms, depthTest: false, depthWrite: false, fog: false,
    vertexShader: 'varying vec2 q; void main() { q = position.xy; gl_Position = vec4(position.xy, 1., 1.); }',
    fragmentShader: `varying vec2 q; uniform vec3 deep, glow, at; uniform float aspect;
      void main() { vec2 d = (q - at.xy) * vec2(aspect, 1.) / at.z; gl_FragColor = vec4(mix(deep, glow, exp(-dot(d, d) * .85)), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #ifdef TONE_MAPPING
          gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;
        #endif
      }`}));
  mesh.name = 'Backdrop'; mesh.frustumCulled = false; mesh.renderOrder = -1000; mesh.userData.stage = 'ground'; mesh.userData.noBox = true; mesh.raycast = () => {};
  return {mesh, uniforms};
}

/** The bench: dark satin table. light: a plane light, up: 'z' or 'y', middle: [x, y] on the plane, reach: radius in world units. */
export function createBench({z, light, up = 'z', middle = [0, 0], reach = 3.4}) {
  const zUp = up === 'z', geometry = new T.CircleGeometry(reach, 72); if (!zUp) geometry.rotateX(-Math.PI / 2);
  const uniforms = {...LIGHT, ...light.uniforms, middle: {value: new T.Vector2(...middle)}, reach: {value: reach}, base: {value: new T.Color(.040, .044, .051)}};
  const mesh = new T.Mesh(geometry, new T.ShaderMaterial({uniforms, transparent: true, depthWrite: true,
    vertexShader: 'varying vec3 P; void main() { vec4 w = modelMatrix * vec4(position, 1.); P = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `#include <common>\nvarying vec3 P; uniform vec2 middle; uniform float reach; uniform vec3 base; uniform sampler2D uGrain; ${lightGLSL} ${light.glsl}
      /*HIGH_PARS*/
      void main() {
        vec2 q = ${zUp ? 'P.xy' : 'vec2(P.x, -P.z)'}; vec3 N = ${zUp ? 'vec3(0., 0., 1.)' : 'vec3(0., 1., 0.)'}, V = normalize(cameraPosition - P); vec2 l = planeLight(q);
        float d = length(q - middle) / reach, nv = max(.02, dot(N, V)), open = l.x * l.x;
        vec4 g = texture2D(uGrain, q * uMm * .0021) - .5, f = texture2D(uGrain, q * uMm * .043) - .5; float rough = .42 + .03 * f.a, benchMetal = 0.; vec3 own = base * (1. + .03 * g.a), n = N;
        /*HIGH_TABLE*/
        vec3 c = own * (1. - benchMetal) * (skyLight(n) * l.x + uSunColor * max(0., dot(n, uSunDir)) * l.y);
        c += mirrored(reflect(-V, n), P, rough) * (mix(vec3(.035), own, benchMetal) + .55 * pow(1. - nv, 4.)) * open;
        vec3 H = normalize(uSunDir + V); float nh = max(0., dot(n, H)), a = max(.004, rough * rough * rough * rough * 1.93), k = nh * nh * (a - 1.) + 1.; c += uSunColor * min(3., a / (k * k)) * mix(vec3(.010), own * .25, benchMetal) * l.y;
        float solid = 1. - smoothstep(.16, .96, d);
        /*HIGH_BENCH*/
        gl_FragColor = vec4(c, solid);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #ifdef TONE_MAPPING
          gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;
        #endif
      }`}));
  mesh.position[zUp ? 'z' : 'y'] = z; if (zUp) mesh.position.set(middle[0], middle[1], z); else mesh.position.set(middle[0], z, -middle[1]);
  highAware(mesh.material, 'bench'); mesh.name = 'Bench'; mesh.renderOrder = -900; mesh.userData.stage = 'ground'; mesh.userData.noBox = true;
  return mesh;
}
