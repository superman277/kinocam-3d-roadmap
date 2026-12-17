/**
 * Paints a thermal solution (thermal.js) onto the installed LED head in the
 * 3D viewport. The solved cross-section field is uploaded as a texture over
 * the solver grid (Y across the line, Z up; |Y| by symmetry) and every hot
 * surface reads it per pixel in the holder frame, with bicubic filtering:
 * the colour resolution is the solver's (0.5 or 0.25 mm), independent of how
 * coarse the meshes are. Cells outside the solid hold their nearest solid
 * neighbour, so edges never sample air. detach() restores the materials.
 */
import * as T from 'three';
import {turbo} from './thermal.js';

const HOT = /heatsink|housing|pcb|ceramic|tim|Custom_Holder|Custom_Heatsink/i;
const COLD = /optic|emitter|glow|die|reflector|mirror|lens|rod|carrier|fastener|hex_socket|fan|hood|fitting|collet|hose|airflow|coolant|bend/i;

let lutTexture = null;
function turboLUT() {
  if (lutTexture) return lutTexture;
  const data = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = turbo(i / 255);
    data.set([Math.round(255 * r), Math.round(255 * g), Math.round(255 * b), 255], 4 * i);
  }
  lutTexture = new T.DataTexture(data, 256, 1);
  lutTexture.colorSpace = T.SRGBColorSpace;
  lutTexture.magFilter = lutTexture.minFilter = T.LinearFilter;
  lutTexture.needsUpdate = true;
  return lutTexture;
}

export function attachThermalView(view, channel, model, liftMm = 0) {
  const {bar} = view.getLedHardware(channel);
  if (!bar) throw new Error('No LED head installed');
  bar.updateMatrixWorld(true);
  const {nx, nz, y0, z0, res, nearest, N} = model;
  const data = new Uint8Array(nx * nz);
  const field = new T.DataTexture(data, nx, nz, T.RedFormat, T.UnsignedByteType);
  field.magFilter = field.minFilter = T.LinearFilter;
  field.wrapS = field.wrapT = T.ClampToEdgeWrapping;
  field.unpackAlignment = 1;
  field.needsUpdate = true;
  const uniforms = {
    fieldMap: {value: field}, lut: {value: turboLUT()},
    toBar: {value: new T.Matrix4().copy(bar.matrixWorld).invert()},
    grid: {value: new T.Vector4(y0, z0, nx * res, nz * res)},
    texel: {value: new T.Vector2(1 / nx, 1 / nz)},
    lift: {value: liftMm},
  };
  // Match the section legend without exposure, ACES, or coloured studio reflections.
  const junction = new T.MeshBasicMaterial({toneMapped: false});
  junction.name = 'LED junction temperature';
  const material = new T.MeshBasicMaterial({toneMapped: false});
  material.name = 'Thermal map';
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 toBar;\nuniform float lift;\nvarying vec2 vSection;\nvarying vec3 vViewPoint;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vViewPoint = mvPosition.xyz;
        vec4 local = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          local = instanceMatrix * local;
        #endif
        vec4 barP = toBar * modelMatrix * local;
        vSection = barP.yz * 1000. + vec2(0., lift);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D fieldMap;
        uniform sampler2D lut;
        uniform vec4 grid;
        uniform vec2 texel;
        varying vec2 vSection;
        varying vec3 vViewPoint;
        // Cubic B-spline from four bilinear taps (Sigg & Hadwiger).
        float cubicField(vec2 uv){
          vec2 st = uv / texel - .5;
          vec2 i = floor(st), f = st - i;
          vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6.;
          vec2 w1 = (4. - 6. * f * f + 3. * f * f * f) / 6.;
          vec2 w2 = (1. + 3. * f + 3. * f * f - 3. * f * f * f) / 6.;
          vec2 w3 = f * f * f / 6.;
          vec2 g0 = w0 + w1, g1 = w2 + w3;
          vec2 h0 = (i - 1. + w1 / g0 + .5) * texel;
          vec2 h1 = (i + 1. + w3 / g1 + .5) * texel;
          return g0.y * (g0.x * texture2D(fieldMap, h0).r + g1.x * texture2D(fieldMap, vec2(h1.x, h0.y)).r)
               + g1.y * (g0.x * texture2D(fieldMap, vec2(h0.x, h1.y)).r + g1.x * texture2D(fieldMap, h1).r);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 section = vec2(abs(vSection.x), vSection.y);
        vec2 suv = clamp((section - grid.xy) / grid.zw, texel * .5, 1. - texel * .5);
        vec3 heatCol = texture2D(lut, vec2(clamp(cubicField(suv), 0., 1.), .5)).rgb;
        // Use neutral illumination, so shading reveals fin depth without changing hue.
        vec3 face = normalize(cross(dFdx(vViewPoint), dFdy(vViewPoint)));
        float key = max(0., dot(face, normalize(vec3(-.65, .9, .7))));
        diffuseColor.rgb = heatCol * (.36 + .64 * key);`);
  };
  const ghost = new T.MeshStandardMaterial({color: 0x2a2d35, roughness: .6, metalness: .2, transparent: true,
    opacity: .28, depthWrite: false});
  const targets = [], dimmed = [];
  const shown = o => { for (let p = o; p && p !== bar; p = p.parent) if (!p.visible) return false; return true; };
  bar.traverse(o => {
    if (!o.isMesh || !shown(o)) return;
    const names = [o.name, o.parent?.name, ...[o.material].flat().map(x => x?.name)].join(' ');
    if (/emitter|die_core|led_die/i.test(names)) {
      targets.push([o, o.material]);
      o.material = junction;
      return;
    }
    if (!HOT.test(names) || COLD.test(names)) {
      // Moving parts and see-through items keep their own material.
      if (/fan|hood|airflow|coolant|hose|bend|fitting|collet/i.test(names)) return;
      dimmed.push([o, o.material]);
      o.material = ghost;
      return;
    }
    targets.push([o, o.material]);
    o.material = material;
  });
  let range = [20, 80];
  return {
    meshCount: targets.length,
    setRange(lo, hi) { range = [lo, Math.max(lo + .2, hi)]; },
    /** values: Float32Array over the model grid (deg C). */
    update(values, tj) {
      const [lo, hi] = range, k = 255 / (hi - lo);
      junction.color.setRGB(...turbo((tj - lo) / (hi - lo)), T.SRGBColorSpace);
      for (let n = 0; n < N; n++) {
        const m = nearest[n];
        const v = m >= 0 ? values[m] : lo;
        data[n] = Math.max(0, Math.min(255, Math.round((v - lo) * k)));
      }
      field.needsUpdate = true;
      uniforms.toBar.value.copy(bar.matrixWorld).invert();
      view.invalidate?.();
    },
    detach() {
      for (const [o, mat] of targets) o.material = mat;
      for (const [o, mat] of dimmed) o.material = mat;
      material.dispose(); junction.dispose(); ghost.dispose(); field.dispose();
      view.invalidate?.();
    },
  };
}
