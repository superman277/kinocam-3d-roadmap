/**
 * Paints a thermal solution (thermal.js) onto the installed LED head in the
 * 3D viewport: heatsink, MCPCB and LED packages get per-vertex colours from the
 * field, everything else in the head is dimmed. detach() restores materials.
 */
import * as T from 'three';
import {makeFieldSampler, turbo} from './thermal.js';

const MM = .001;
const HOT = /heatsink|housing|pcb|ceramic|tim/i;

export function attachThermalView(view, channel, model, liftMm = 0) {
  const {bar} = view.getLedHardware(channel);
  if (!bar) throw new Error('No LED head installed');
  bar.updateMatrixWorld(true);
  const toBar = new T.Matrix4().copy(bar.matrixWorld).invert();
  const sampler = makeFieldSampler(model, liftMm);
  const material = new T.MeshStandardMaterial({vertexColors: true, roughness: .46, metalness: .08, envMapIntensity: .55});
  material.name = 'Thermal map';
  // Read the colour map at full strength regardless of the studio lighting.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vColor.rgb * .4;');
  };
  const ghost = new T.MeshStandardMaterial({color: 0x2a2d35, roughness: .6, metalness: .2, transparent: true,
    opacity: .28, depthWrite: false});
  const targets = [], dimmed = [];
  const point = new T.Vector3(), m = new T.Matrix4();
  const shown = o => { for (let p = o; p && p !== bar; p = p.parent) if (!p.visible) return false; return true; };
  bar.traverse(o => {
    if (!o.isMesh || !shown(o)) return;
    const names = [o.name, o.parent?.name, ...[o.material].flat().map(x => x?.name)].join(' ');
    // The central optics carrier and the screws are not part of the solved
    // conduction path (they would only show a clamped, misleading value).
    if (!HOT.test(names) || /optic|emitter|glow|die|reflector|mirror|lens|rod|carrier|fastener|hex_socket/i.test(names)) {
      dimmed.push([o, o.material]);
      o.material = ghost;
      return;
    }
    const geo = o.geometry, pos = geo.attributes.position, n = pos.count;
    m.multiplyMatrices(toBar, o.matrixWorld);
    const xc = new Float32Array(n), zc = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      point.fromBufferAttribute(pos, i).applyMatrix4(m).divideScalar(MM);
      xc[i] = point.y; zc[i] = point.z;   // KinoCam Y = across the line, Z = up
    }
    const old = geo.getAttribute('color');
    const colors = new T.BufferAttribute(new Float32Array(3 * n), 3);
    colors.setUsage(T.DynamicDrawUsage);
    geo.setAttribute('color', colors);
    targets.push({mesh: o, material: o.material, geo, xc, zc, colors, old});
    o.material = material;
  });
  let range = [20, 80];
  const rgb = new T.Color();
  return {
    vertexCount: targets.reduce((s, t) => s + t.xc.length, 0),
    setRange(lo, hi) { range = [lo, Math.max(lo + 1, hi)]; },
    update(field) {
      const [lo, hi] = range, span = hi - lo;
      for (const t of targets) {
        const arr = t.colors.array;
        for (let i = 0; i < t.xc.length; i++) {
          const [r, g, b] = turbo((sampler(field, t.xc[i], t.zc[i]) - lo) / span);
          rgb.setRGB(r, g, b, T.SRGBColorSpace);   // stored linear
          arr[3 * i] = rgb.r; arr[3 * i + 1] = rgb.g; arr[3 * i + 2] = rgb.b;
        }
        t.colors.needsUpdate = true;
      }
      view.invalidate?.();
    },
    detach() {
      for (const t of targets) {
        t.mesh.material = t.material;
        if (t.old) t.geo.setAttribute('color', t.old); else t.geo.deleteAttribute('color');
      }
      for (const [o, mat] of dimmed) o.material = mat;
      material.dispose(); ghost.dispose();
      view.invalidate?.();
    },
  };
}
