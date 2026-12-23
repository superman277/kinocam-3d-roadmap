/**
 * Turns the parts of a three.js scene into plain lists for the ray tracer: triangles in world coordinates, their normals, and a table of
 * materials. It understands what the studio (look.js, weld.js, finishes.js) stores with the parts, so a traced picture shows the same
 * finishes, labels, cut faces and glass as the drawn one.
 */
import * as T from 'three';
import {U} from '../look.js';

/** What a triangle can be. CUT: the section plane takes part of it away. EYE: only seen by the camera (room of a moving part). BOUNCE: only by reflected light. */
export const CUT = 1, EYE = 2, BOUNCE = 4, GLASS = 8;
/** Kinds of material: solid, clear, left open for a part that is drawn on top, see-through sheet, flour. */
export const SOLID = 0, CLEAR = 1, OPEN = 2, VEIL = 3, FLOUR = 4;
export const MAT = 9;                                       // pictures points per material
const LAYER = 1024, LAYERS = 24, KINDS = {1: [.55, 0, .13, 1], 2: [.12, .55, .055, 2], 3: [.35, .24, .075, 3], 4: [.5, 0, .08, 4]};

const oct = (x, y, z) => { const s = 1 / (Math.abs(x) + Math.abs(y) + Math.abs(z) || 1); let a = x * s, b = y * s; if (z < 0) { const t = (1 - Math.abs(b)) * (a >= 0 ? 1 : -1); b = (1 - Math.abs(a)) * (b >= 0 ? 1 : -1); a = t; } const q = v => Math.round(Math.max(-1, Math.min(1, v)) * 32767) & 65535; return (q(b) << 16 | q(a)) >>> 0; };
const half2 = (u, v) => (T.DataUtils.toHalfFloat(Math.max(-60000, Math.min(60000, v))) << 16 | T.DataUtils.toHalfFloat(Math.max(-60000, Math.min(60000, u)))) >>> 0;

/** Number of the finish class: 1 blasted or anodised, 2 brushed metal, 3 anodised with brushing marks, 0 none. */
export const classOf = f => f?.w ?? 0;

/**
 * scene: up to date matrices. flour: albedo of the powder. still: moving parts are taken as they stand (for photographs), instead of leaving
 * room for them. Returns {n, pos, nor, mat, flag, uv, mats, maps, key}.
 */
export function collect(scene, {still = false, grey = [.22, .22, .24]} = {}) {
  const parts = [], mats = [], seen = new Map(), maps = [], mapOf = new Map(); let n = 0;
  (function walk(o, group) {
    if (!o.visible) return; group = o.userData.stage ?? group;
    if (o.isMesh && !o.userData.welded && !o.userData.isHole && group !== 'glow' && group !== 'haze' && group !== 'ground') parts.push([o, group]);
    for (const c of o.children) walk(c, group);
  })(scene, undefined);
  const lists = [];
  for (const [o, group] of parts) {
    if (group === 'moving' && !still) {
      if (o.userData.hole !== null) lists.push({o, geo: o.userData.hole ?? o.geometry, flag: EYE, kind: OPEN});
      lists.push({o, geo: o.geometry, flag: BOUNCE, kind: null});
    } else if (o.material.isShaderMaterial && o.material.name !== 'Flour') { lists.push({o, geo: o.geometry, flag: EYE, kind: OPEN}); lists.push({o, geo: o.geometry, flag: BOUNCE, kind: null}); }
    else lists.push({o, geo: o.geometry, flag: 0, kind: null});
  }
  for (const l of lists) { const g = l.geo, c = g.index ? g.index.count : g.attributes.position?.count ?? 0, r = g.drawRange, first = Math.max(0, r.start), last = Math.min(c, r.start + r.count); l.first = first; l.last = last; l.times = l.o.isInstancedMesh ? l.o.count : 1; n += Math.floor((last - first) / 3) * l.times; }
  const pos = new Float32Array(9 * n), nor = new Uint32Array(3 * n), mat = new Uint16Array(n), flag = new Uint8Array(n), uv = new Uint32Array(3 * n), M = new T.Matrix4(), I = new T.Matrix4(), Q = new T.Matrix3(), v = new T.Vector3(), w = new T.Vector3(); let at = 0;

  function mapNumber(t) {
    if (!t?.image) return 0; if (!mapOf.has(t)) { if (maps.length >= LAYERS) return 0; maps.push(t); mapOf.set(t, maps.length); } return mapOf.get(t);
  }
  /** Row of the table for a material as it is used on one object. own: colour, metal, ... of a welded part. */
  function material(m, o, kind, own, inverse) {
    const look = m.userData?.look, key = [m.uuid, kind, own?.key ?? '', inverse.id].join('|'); if (seen.has(key)) return seen.get(key);
    const e = m.emissive ? [m.emissive.r * m.emissiveIntensity, m.emissive.g * m.emissiveIntensity, m.emissive.b * m.emissiveIntensity] : [0, 0, 0], fin = own ? KINDS[own.kind] ?? [0, 0, 0, 0] : look?.uFinish ? [look.uFinish.value.x, look.uFinish.value.y, look.uFinish.value.z, classOf(look.uFinish.value)] : [0, 0, 0, 0];
    const base = own ? own.colour : m.color ? [m.color.r, m.color.g, m.color.b] : grey, cap = own ? U.uCaps.value[own.cap] : look?.uCap?.value ?? U.uCaps.value[0], glass = look?.uGlass?.value, clear = Boolean(m.defines?.GLASS) && (glass?.x > 0);
    let k = kind ?? (clear ? CLEAR : m.transparent && m.opacity < .97 ? VEIL : m.name === 'Flour' ? FLOUR : SOLID); if (m.isShaderMaterial && k === SOLID) k = SOLID;
    const x = inverse.m, row = new Float32Array(4 * MAT);
    row.set([...base, own ? own.metal : m.metalness ?? 0,   own ? own.rough : m.roughness ?? .8, look?.uCoat?.value ?? 0, k, m.opacity ?? 1,   ...(own ? base.map(c => c * own.glow * 2.2) : e), (own ? own.part : 0) + (look?.uPart?.value ?? 0),   ...fin,
      cap.r, cap.g, cap.b, m.map && !own ? mapNumber(m.map) : 0,   glass?.x ?? 1, glass?.y ?? 0, glass?.z ?? 1, 1.475,   x[0], x[4], x[8], x[12],   x[1], x[5], x[9], x[13],   x[2], x[6], x[10], x[14]]);
    if (m.name === 'Flour') row.set([.74, .70, .63, 0, .95, 0], 0);
    mats.push(row); seen.set(key, mats.length - 1); return mats.length - 1;
  }

  /** Height of the flour (mm) as its shader makes it (bedGLSL in shaders.js). */
  function flourHeight(m) {
    const u = m.uniforms, bed = u.bed.value, station = u.station.value, k = bed.z / 4.2959620498, size = u.sizeMM.value; if (!(bed.z > 0)) return () => 0;
    const waves = [[5, .02, 1], [9, -.05, .65], [16, .069, .4], [27, -.11, .24], [51, .22, .13], [83, .46, .075]].map(([a, b, c]) => [b, a * 6.28318530718 / bed.y, c * k]);
    return (x, y, slope) => { const px = x * size.x / 40, py = y + station - bed.x; let h = 0, sx = 0, sy = 0; for (const [b, a, c] of waves) { const t = b * px + a * py, q = c * Math.cos(t); h += c * Math.sin(t); sx += b * q; sy += a * q; } if (slope) { slope[0] = sx; slope[1] = sy; } return h; };
  }

  const slope = [0, 0];
  for (const l of lists) {
    const {o, geo: g, kind} = l, tall = still && o.material.name === 'Flour' && o.material.uniforms?.bed ? flourHeight(o.material) : null, P = g.attributes.position, N = g.attributes.normal, X = g.attributes.uv, index = g.index, travel = g.attributes.travel, weldC = g.attributes.mr && g.attributes.color ? g.attributes : null, mm = U.uMorph.value;
    const morph = (o.morphTargetInfluences?.length && g.morphAttributes.position && l.geo === o.geometry) ? g.morphAttributes.position.map((a, i) => [a, o.morphTargetInfluences[i] || 0]).filter(q => q[1] > 0) : [], relative = g.morphTargetsRelative, groups = Array.isArray(o.material) && g.groups.length ? g.groups : [{start: l.first, count: l.last - l.first, materialIndex: 0}], list = [o.material].flat();
    for (let inst = 0; inst < l.times; inst++) {
      M.copy(o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(inst, I); M.multiply(I); } Q.getNormalMatrix(M); const turned = M.determinant() < 0, inverse = {m: I.copy(M).invert().elements.slice(), id: o.uuid + inst}, q = M.elements, r = Q.elements;
      for (const part of groups) {
        const m = list[part.materialIndex] ?? list[0]; if (m.visible === false) continue; const cut = m.clippingPlanes?.length ? CUT : 0, end = Math.min(l.last, part.start + part.count), hasMap = m.map?.image && X && !weldC && kind === null; let fixed = -1, fixedFlag = 0;
        if (!weldC || kind !== null) { fixed = material(m, o, kind, null, inverse); fixedFlag = mats[fixed][6] === CLEAR ? GLASS : 0; }
        for (let i = Math.max(l.first, part.start); i + 2 < end; i += 3) {
          for (let c = 0; c < 3; c++) {
            const corner = turned ? 2 - c : c, k = index ? index.getX(i + corner) : i + corner; let x = P.getX(k), y = P.getY(k), z = P.getZ(k);
            if (travel) { const f = travel.getW(k), s = f < .5 ? mm.x : f > 1.5 ? mm.y : 0; if (s) { x += travel.getX(k) * s; y += travel.getY(k) * s; z += travel.getZ(k) * s; } }
            let hilly = false; if (tall && z > -.5) { z = tall(x, y, slope); hilly = o.name === 'Flour_Top'; } for (const [a, s] of morph) { x += (a.getX(k) - (relative ? 0 : P.getX(k))) * s; y += (a.getY(k) - (relative ? 0 : P.getY(k))) * s; z += (a.getZ(k) - (relative ? 0 : P.getZ(k))) * s; }
            const d = 9 * at + 3 * c; pos[d] = q[0] * x + q[4] * y + q[8] * z + q[12]; pos[d + 1] = q[1] * x + q[5] * y + q[9] * z + q[13]; pos[d + 2] = q[2] * x + q[6] * y + q[10] * z + q[14];
            if (hilly) nor[3 * at + c] = oct(r[0] * -slope[0] + r[3] * -slope[1] + r[6], r[1] * -slope[0] + r[4] * -slope[1] + r[7], r[2] * -slope[0] + r[5] * -slope[1] + r[8]); else if (N) { const a = N.getX(k), b = N.getY(k), e = N.getZ(k); nor[3 * at + c] = oct(r[0] * a + r[3] * b + r[6] * e, r[1] * a + r[4] * b + r[7] * e, r[2] * a + r[5] * b + r[8] * e); }
            if (hasMap) uv[3 * at + c] = half2(X.getX(k), m.map.flipY ? 1 - X.getY(k) : X.getY(k));
          }
          let id = fixed, extraFlag = fixedFlag;
          if (id < 0) {
            const k = index ? index.getX(i) : i, C = weldC.color, R = weldC.mr, F = weldC.fx, whole = R.getW(k) >= .5; if (whole) id = material(m, o, kind, null, inverse); else {
              const key = [C.getX(k), C.getY(k), C.getZ(k), R.getX(k), R.getY(k), R.getZ(k), F.getY(k), F.getZ(k), F.getW(k)].map(a => a.toFixed(3)).join(), short = inverse.id + key;
              if (!seen.has(short)) seen.set(short, material(m, o, kind, {key, colour: [C.getX(k) ** 2, C.getY(k) ** 2, C.getZ(k) ** 2], metal: R.getX(k), rough: R.getY(k), glow: R.getZ(k), part: Math.round(F.getY(k) * 255), kind: Math.round(F.getZ(k) * 255), cap: Math.round(F.getW(k) * 255)}, inverse)); id = seen.get(short);
            }
          }
          mat[at] = id; flag[at] = l.flag | cut | extraFlag; at++;
        }
      }
    }
  }
  return {n: at, pos: at === n ? pos : pos.slice(0, 9 * at), nor, mat, flag, uv, mats, maps};
}

/** Labels and prints as layers of one picture. */
export function labelSheet(maps) {
  const n = Math.max(1, maps.length), data = new Uint8Array(4 * LAYER * LAYER * n), c = new OffscreenCanvas(LAYER, LAYER), g = c.getContext('2d', {willReadFrequently: true});
  maps.forEach((t, i) => { g.clearRect(0, 0, LAYER, LAYER); try { g.drawImage(t.image, 0, 0, LAYER, LAYER); data.set(g.getImageData(0, 0, LAYER, LAYER).data, 4 * LAYER * LAYER * i); } catch { /* a picture of another site stays plain */ } });
  const a = new T.DataArrayTexture(data, LAYER, LAYER, n); a.format = T.RGBAFormat; a.type = T.UnsignedByteType; a.minFilter = T.LinearMipmapLinearFilter; a.magFilter = T.LinearFilter; a.wrapS = a.wrapT = T.RepeatWrapping; a.generateMipmaps = true; a.needsUpdate = true; return a;
}
