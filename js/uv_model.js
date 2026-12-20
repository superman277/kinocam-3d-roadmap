// Procedural 3D model of the Nichia UV head (both bars), installed on the UV mount.
// Built in bar-local millimetres (x along, u across, w towards the flour) and
// placed per bar with the tilt and aim distance. Mount frame: X along, Y across, Z up (m).
//
// Holder concept: a sealed LED cartridge (board, ZWB2 window, snap-on end caps,
// keyed connector) locates on dowel pins in two end plates fixed to the rig.
// The heatsink is a plain cut extrusion with no holes: it slides through the
// O-frame windows of both end plates and two captive thumbscrews with disc
// springs push pressure shoes on the fin tips, so the sink presses the board
// through a reusable graphite pad. Swap the sink: back off two thumbscrews and
// slide it out sideways. Swap the LEDs or the optic: unclip the cartridge.
import * as T from 'three';
import {turbo} from './thermal.js';
import {CARTRIDGE} from './uv_optics.js';

export const STEPS = ['Assembled', 'Thumbscrews and disc springs', 'Pressure shoes', 'Heatsink (slides out sideways)',
  'Graphite pad', 'Cartridge off the dowel pins', 'Optic module', 'ZWB2 window', 'LED board'];

const RAD = Math.PI / 180;
const mat = (color, o = {}) => new T.MeshStandardMaterial({color, roughness: .5, metalness: .4, ...o});

/** Clip a convex polygon [[u,w]...] to nu*u + nw*w >= k. */
function clip(poly, nu, nw, k) {
  const out = [], f = p => nu * p[0] + nw * p[1] - k;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if (fa * fb < 0) { const t = fa / (fa - fb); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
  }
  return out;
}
const rect = (u0, u1, w0, w1) => [[u0, w0], [u1, w0], [u1, w1], [u0, w1]];

/** Prism: polygon in (u, w), extruded along x from x0 to x1. */
function prism(poly, x0, x1, holes = []) {
  const s = new T.Shape(poly.map(([u, w]) => new T.Vector2(u, w)));
  for (const h of holes) s.holes.push(h);
  const g = new T.ExtrudeGeometry(s, {depth: x1 - x0, bevelEnabled: false, curveSegments: 28});
  // Shape (u, w) and extrusion z -> (x, u, w).
  g.applyMatrix4(new T.Matrix4().set(0, 0, 1, x0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
  return g;
}
const box = (x0, x1, u0, u1, w0, w1) => {
  const g = new T.BoxGeometry(x1 - x0, u1 - u0, w1 - w0);
  g.translate((x0 + x1) / 2, (u0 + u1) / 2, (w0 + w1) / 2);
  return g;
};
const cylX = (r, x0, x1, u, w, seg = 40) => {
  const g = new T.CylinderGeometry(r, r, x1 - x0, seg);
  g.rotateZ(Math.PI / 2); g.translate((x0 + x1) / 2, u, w);
  return g;
};
const cylW = (r, w0, w1, x, u, seg = 28) => {
  const g = new T.CylinderGeometry(r, r, w1 - w0, seg);
  g.rotateX(Math.PI / 2); g.translate(x, u, (w0 + w1) / 2);
  return g;
};
/** Thin sheet through a polyline in (u, w), from x0 to x1. */
function sheet(pts, x0, x1) {
  const pos = [], idx = [];
  pts.forEach(([u, w]) => pos.push(x0, u, w, x1, u, w));
  for (let i = 0; i < pts.length - 1; i++) { const a = 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/**
 * build(d): d from prepareHead (with geo). Returns {root, explode(p), steps, setHeat(result, frame), heatMode(on),
 * setSinkVisible(on), dispose(), sideMatrix(s)}.
 */
export function buildUvHead(d) {
  const g = d.geo, A = d.deg * RAD, si = Math.sin(A), co = Math.cos(A);
  const root = new T.Group();
  root.name = 'LED_Bar_UV';
  root.userData.uvHead = true;
  root.scale.setScalar(.001);
  const M = {
    sink: mat(0x2b2f36, {metalness: .55, roughness: .52, name: 'UVHead_Anodised_Sink'}),
    frame: mat(0x3a4250, {metalness: .6, roughness: .42, name: 'UVHead_Frame'}),
    cart: mat(0x1d2128, {metalness: .45, roughness: .48, name: 'UVHead_Cartridge'}),
    cap: mat(0x2d6cdf, {metalness: .1, roughness: .55, name: 'UVHead_EndCap'}),
    steel: mat(0xc9d3dc, {metalness: .85, roughness: .3, name: 'UVHead_Steel'}),
    knob: mat(0x15171b, {metalness: .1, roughness: .7, name: 'UVHead_Knob'}),
    pad: mat(0x5c6066, {metalness: .2, roughness: .9, name: 'UVHead_Graphite'}),
    pcb: mat(0x1f6f64, {metalness: .2, roughness: .6, name: 'UVHead_MCPCB'}),
    led: mat(0xe6e1d5, {metalness: .05, roughness: .5, name: 'UVHead_LED_Ceramic'}),
    die: new T.MeshStandardMaterial({color: 0xc9b6ff, emissive: 0x8a5cff, emissiveIntensity: 1.6, roughness: .3, name: 'UV_Emitter_Die'}),
    zwb: new T.MeshPhysicalMaterial({color: 0x4b1f86, roughness: .08, metalness: 0, transparent: true, opacity: .78, name: 'UVHead_ZWB2', side: T.DoubleSide}),
    glass: new T.MeshPhysicalMaterial({color: 0xd8f1ff, roughness: .04, metalness: 0, transparent: true, opacity: .38, name: 'UVHead_Silica', side: T.DoubleSide}),
    mirror: mat(0xe8edf2, {metalness: 1, roughness: .12, name: 'UVHead_UV_Aluminium', side: T.DoubleSide}),
    plug: mat(0xe9e5da, {metalness: .05, roughness: .6, name: 'UVHead_Connector'}),
  };
  const parts = [], heatCells = [], leds = [], solids = [];
  const sides = [];
  const half = d.span / 2, U0 = -d.inset, U1 = d.depth - d.inset, top = -2.98, baseW = top - d.base, tip = baseW - d.height;
  const cartX = 40, plateX0 = 40.3, plateX1 = 46.3, kind = g.kind, reflector = kind === 'ellipse' || kind === 'facet';

  for (const s of [1, -1]) {
    const side = new T.Group();
    side.name = 'UV_Head_Bar_' + (s > 0 ? 'A' : 'B');
    side.matrixAutoUpdate = false;
    side.matrix.set(1, 0, 0, 0, 0, s * co, -s * si, s * d.L * si, 0, -si, -co, d.L * co, 0, 0, 0, 1);
    root.add(side);
    sides.push(side);
    const add = (parent, geo, material, name, moves = []) => {
      const m = new T.Mesh(geo, material);
      m.name = name; m.castShadow = true; m.receiveShadow = true;
      m.userData.base = new T.Vector3();
      m.userData.moves = moves;
      parent.add(m);
      parts.push(m); solids.push(m);
      return m;
    };
    const opt = new T.Group();
    opt.name = s > 0 ? 'LED_Optics_UV' : 'LED_Optics_UV_B';
    side.add(opt);
    // Moves: [stage, dx, du, dw]. Cartridge parts carry stage 5 and their own.
    // The cartridge leaves away from the flour, through the O-frames, once the sink is out.
    const CART = [5, 0, 0, -24], OPT = [6, 0, 0, 22], WIN = [7, 0, 0, 12], BOARD = [8, 0, 0, -16];

    // --- Heatsink: base plate and fins, no holes.
    add(side, box(-half, half, U0, U1, baseW, top), M.sink, 'UVHead_Holder_Heatsink_Base', [[3, half + 70, 0, 0]]);
    const fins = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), M.sink, d.fins);
    fins.name = 'UVHead_Holder_Heatsink_Fins';
    const mx = new T.Matrix4();
    for (let i = 0; i < d.fins; i++) {
      const x = -half + d.thick / 2 + i * (d.span - d.thick) / Math.max(1, d.fins - 1);
      mx.compose(new T.Vector3(x, (U0 + U1) / 2, (baseW + tip) / 2), new T.Quaternion(), new T.Vector3(d.thick, d.depth, d.height));
      fins.setMatrixAt(i, mx);
    }
    fins.castShadow = fins.receiveShadow = true;
    fins.userData.base = new T.Vector3(); fins.userData.moves = [[3, half + 70, 0, 0]];
    side.add(fins); parts.push(fins); solids.push(fins);

    // --- Graphite pad (reusable, 0.2 mm, same area resistance as 0.05 mm paste).
    add(side, box(-36, 36, -12, 12, -3.1, -2.93), M.pad, 'UVHead_Graphite_Pad', [[4, -(half + 80), 0, 0]]);

    // --- LED board and NVSU233B packages.
    add(side, box(-36, 36, -12, 12, -2.93, -1.33), M.pcb, 'UVHead_LED_Board', [CART, BOARD]);
    for (const x of d.xs) {
      const p = add(side, box(x - 1.75, x + 1.75, -1.75, 1.75, -1.33, -.02), M.led, 'UVHead_LED_Package', [CART, BOARD]);
      leds.push({mesh: p, x, s});
      add(side, box(x - .65, x + .65, -.65, .65, -.02, 0), M.die, 'UVHead_LED_Die', [CART, BOARD]);
    }

    // --- Cartridge body: two side rails (cross-section), front bridges outside the window, end caps.
    // Lip height: the window face under a reflector, below a close lens, else 5.2 mm.
    const lipTop = reflector ? d.face : kind === 'lens' ? Math.max(d.face + .5, Math.min(5.2, d.g)) : 5.2;
    const lipU = 13 - (lipTop + .6) / 5.8 * 6.6;
    for (const k of [1, -1]) {
      let poly = [[12.1, -3.03], [13, -3.03], [13, -.6]];
      if (reflector) poly.push([lipU, d.face], [6.05, d.face]);
      else poly.push([lipU, lipTop], [4.4, lipTop], [4.4, d.face]);
      poly.push([6.05, d.face], [6.05, d.face - d.t], [2.75, d.face - d.t], [2.75, -1.33], [12.1, -1.33]);
      poly = poly.filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]).map(([u, w]) => [k * u, w]);
      if (k < 0) poly.reverse();
      add(side, prism(poly, -36, 36), M.cart, 'UVHead_Holder_Cartridge_Rail', [CART]);
    }
    for (const k of [1, -1]) {
      // Solid front bridge between the window end and the end cap.
      add(side, box(k > 0 ? 25 : -36, k > 0 ? 36 : -25, -6.05, 6.05, -1.33, lipTop), M.cart, 'UVHead_Holder_Cartridge_Bridge', [CART]);
      const cap = add(side, prism(CARTRIDGE.map(([u, w]) => [u, Math.min(w, lipTop)]), k > 0 ? 36 : -cartX, k > 0 ? cartX : -36), M.cap,
        'UVHead_Holder_EndCap', [CART, [8, k * 10, 0, 0]]);
      cap.userData.cap = true;
      if (k > 0) add(side, box(cartX, cartX + 7, -4, 4, -2.2, 1), M.plug, 'UVHead_Holder_Connector', [CART, [8, 10, 0, 0]]);
    }

    // --- ZWB2 window (in the optics group so the Lighting Lab ghosts it like glass).
    add(opt, box(-25, 25, -6, 6, d.face - d.t, d.face), M.zwb, 'UVHead_ZWB2_Window', [CART, WIN]);

    // --- Optic module.
    if (kind === 'rod') {
      const {r, wc} = g.rod;
      add(opt, cylX(r, -29.75, 29.75, 0, wc, 48), M.glass, 'UVHead_Rod', [CART, OPT]);
      for (const k of [1, -1]) {
        const hole = new T.Path(); hole.absarc(0, wc, r + .08, 0, Math.PI * 2, true);
        const e = r + 5.5;
        add(side, prism([[-e, d.face], [e, d.face], [e, wc + r + 1.4], [-e, wc + r + 1.4]], k > 0 ? 24.5 : -30, k > 0 ? 30 : -24.5, [hole]), M.cart,
          'UVHead_Holder_Rod_Ear', [CART, OPT]);
      }
    } else if (kind === 'lens') {
      const L = g.lens, pts = [];
      for (let k = 0; k <= 24; k++) { const u = L.hw - k * 2 * L.hw / 24; pts.push([u, L.cw + Math.sqrt(Math.max(0, L.R * L.R - u * u))]); }
      const poly = [[-L.hw, L.wp], [L.hw, L.wp], ...pts];
      for (let k = 0; k < 4; k++) add(opt, prism(poly, -28 + 14 * k + .05, -28 + 14 * (k + 1) - .05), M.glass, 'UVHead_Lens_LJ4918', [CART, OPT]);
      for (const k of [1, -1]) {
        add(side, box(-28, 28, k > 0 ? L.hw : -L.hw - 1.6, k > 0 ? L.hw + 1.6 : -L.hw, lipTop, Math.max(L.et, lipTop + 1)), M.cart, 'UVHead_Holder_Lens_Clamp', [CART, OPT]);
        add(side, box(k > 0 ? 28 : -30, k > 0 ? 30 : -28, -L.hw - 1.6, L.hw + 1.6, lipTop, L.wv + .5), M.cart, 'UVHead_Holder_Lens_End', [CART, OPT]);
      }
    } else if (reflector) {
      const E = g.ell;
      for (const k of [1, -1]) {
        let pts;
        if (kind === 'facet') pts = g.facets[k > 0 ? 1 : 0];
        else { pts = []; for (let j = 0; j <= 40; j++) { const w = d.face + (E.lim[k] - d.face) * j / 40; pts.push([k * E.half(w), w]); } }
        add(opt, sheet(pts, -26, 26), M.mirror, 'UVHead_Mirror_Wall', [CART, OPT]);
        // Saddle behind the sheet (machined or printed), 1.2 mm.
        const back = pts.map(([u, w]) => [u + k * 1.2, w]).reverse();
        const poly = [...pts, ...back];
        if (k < 0) poly.reverse();
        add(side, prism(poly, -27.5, 27.5), M.cart, 'UVHead_Holder_Saddle', [CART, OPT]);
      }
      for (const k of [1, -1]) {
        const outline = [];
        for (let j = 0; j <= 20; j++) { const w = d.face + (E.lim[1] - d.face) * j / 20; outline.push([E.half(w), w]); }
        for (let j = 20; j >= 0; j--) { const w = d.face + (E.lim[-1] - d.face) * j / 20; outline.push([-E.half(w), w]); }
        add(opt, prism(outline, k > 0 ? 26 : -26.6, k > 0 ? 26.6 : -26), M.mirror, 'UVHead_End_Mirror', [CART, OPT]);
      }
    }

    // --- Clamp frame: two O-frame end plates (fixed to the rig), dowel pins, shoes, thumbscrews.
    // Pieces are clipped 3.5 mm above the mean flour plane so nothing reaches the belt edge.
    const above = poly => clip(poly, -si, -co, 3.5 - d.L * co);
    const uc = (U0 + U1) / 2;
    for (const k of [1, -1]) {
      const x0 = k > 0 ? plateX0 : -plateX1, x1 = k > 0 ? plateX1 : -plateX0;
      // O-frame around the sink, slot for the connector, and a lip over the end cap: the sink
      // pressure holds the cartridge against the lips, two dowels per lip locate it.
      const bars = [rect(U0 - 6, U0 - .6, tip - 14, -2.4), rect(U0 - 6, U1 + 6, tip - 14, tip - 8), rect(U1 + .6, U1 + 6, tip - 14, -2.4),
        rect(U0 - 6, -4.6, -2.4, 1.2), rect(4.6, U1 + 6, -2.4, 1.2), rect(-13.5, 13.5, 1.2, lipTop + 1)];
      for (const b of bars) {
        const p = above(b);
        if (p.length >= 3) add(side, prism(p, x0, x1), M.frame, 'UVHead_Holder_EndPlate', []);
      }
      const lip = above(rect(-6.4, 6.4, lipTop, lipTop + 1));
      if (lip.length >= 3) add(side, prism(lip, k > 0 ? 37 : -plateX0, k > 0 ? plateX0 : -37), M.frame, 'UVHead_Holder_EndPlate_Lip', []);
      for (const u of [-4, 4]) add(side, cylW(1.2, lipTop - 2.5, lipTop + 1, k * 38.6, u, 16), M.steel, 'UVHead_Holder_Dowel', []);
      const xs = k * (plateX0 + plateX1) / 2;
      add(side, box(xs - 9, xs + 9, U0, U1, tip - 4, tip), M.frame, 'UVHead_Holder_Pressure_Shoe', [[2, 0, 0, -16]]);
      add(side, cylW(2.5, tip - 15, tip - 4, xs, uc), M.steel, 'UVHead_Holder_Thumbscrew_Shank', [[1, 0, 0, -30], [2, 0, 0, -16]]);
      add(side, cylW(6, tip - 21, tip - 16, xs, uc, 24), M.knob, 'UVHead_Holder_Thumbscrew_Knob', [[1, 0, 0, -30], [2, 0, 0, -16]]);
      add(side, cylW(5, tip - 16, tip - 14, xs, uc, 24), M.steel, 'UVHead_Holder_Disc_Springs', [[1, 0, 0, -30], [2, 0, 0, -16]]);
    }
  }

  let progress = 0;
  function explode(p) {
    progress = Math.max(0, Math.min(8, p));
    for (const m of parts) {
      const v = m.userData.base.clone();
      for (const [st, dx, du, dw] of m.userData.moves) {
        const t = T.MathUtils.smoothstep(progress, st - 1, st);
        v.x += dx * t; v.y += du * t; v.z += dw * t;
      }
      m.position.copy(v);
    }
  }

  // --- Heat cells from rod_heat (half model x >= 0, mirrored), per bar.
  let heatOn = false, heatData = null;
  function heatMode(on, result) {
    heatOn = Boolean(on && result);
    for (const c of heatCells) { c.removeFromParent(); c.geometry.dispose(); c.material.dispose(); c.dispose(); }
    heatCells.length = 0;
    if (!heatOn) { for (const m of solids) m.visible = !/Heatsink/.test(m.name) || sinkOn; return; }
    heatData = result;
    const rows = [];
    result.boxes.forEach(([k, x, u, w, l, b, h], i) => {
      if (k === 5 && kind !== 'rod') return;
      for (const sx of x < 1e-6 ? [1] : [1, -1]) rows.push([i, sx * x, u, w, l, b, h]);
    });
    for (const side of sides) {
      const cells = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial({color: 0xffffff, name: 'UVHead_Heat_Cell'}), rows.length);
      cells.name = 'UVHead_Heat_Cells';
      const m4 = new T.Matrix4();
      rows.forEach(([, x, u, w, l, b, h], j) => { m4.makeScale(l * .985, b * .985, h * .985); m4.setPosition(x, u, w); cells.setMatrixAt(j, m4); });
      cells.userData.ids = rows.map(r => r[0]);
      side.add(cells);
      heatCells.push(cells);
    }
    // Keep the LEDs and the optic glass visible (coloured by temperature or as glass).
    for (const m of solids) m.visible = /LED_Package|Rod|Lens|Mirror|End_Mirror/.test(m.name);
  }
  function setHeat(result, frame, lo, hi) {
    if (!heatOn || !heatCells.length) return;
    const n = result.boxes.length, C = new T.Color();
    // Same colour scale as the Thermal tab section and chart.
    const col = t => { const [r, g2, b] = turbo(Math.max(0, Math.min(1, (t - lo) / Math.max(1e-6, hi - lo)))); return C.setRGB(r, g2, b, T.SRGBColorSpace); };
    for (const cells of heatCells) {
      const ids = cells.userData.ids;
      for (let j = 0; j < ids.length; j++) cells.setColorAt(j, col(result.values[frame * n + ids[j]]));
      cells.instanceColor.needsUpdate = true;
    }
    const row = result.led[frame];
    // led rows: [solder..., junction..., in, rad] for x >= 0; map each package to its mirror index.
    const half2 = row.length ? (row.length - 2) / 2 : 0;
    for (const {mesh, x} of leds) {
      const k = d.xs.filter(v => v >= -1e-7).findIndex(v => Math.abs(v - Math.abs(x)) < 1e-6);
      const tj = row[half2 + Math.max(0, k)];
      if (Number.isFinite(tj)) { mesh.material = mesh.material === M.led ? M.led.clone() : mesh.material; mesh.material.color.copy(col(tj)); }
    }
  }
  let sinkOn = true;
  function setSinkVisible(on) {
    sinkOn = Boolean(on);
    for (const m of solids) if (/Heatsink/.test(m.name)) m.visible = sinkOn && !heatOn;
  }
  function dispose() {
    root.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
    });
    for (const m of Object.values(M)) m.dispose();
    for (const {mesh} of leds) if (mesh.material !== M.led) mesh.material.dispose();
  }
  explode(0);
  return {root, explode, steps: STEPS, get progress() { return progress; }, heatMode, setHeat, setSinkVisible, dispose,
    get heatOn() { return heatOn; }, data: () => heatData, d};
}
