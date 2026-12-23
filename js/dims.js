/**
 * Dimensions for the enclosure design, per tab (Instrument, Lighting Lab,
 * Thermal). Every value is either exact from the parametric build
 * (config/dimensions.json, the same numbers Blender uses) or measured from
 * the visible meshes in the scene, in mm, world frame: X across the belt,
 * Y downstream, Z up from the mean flour surface under the VIS station.
 * Each group folds open in the menu, can be drawn as dimension lines in the
 * 3D view (ticking it flies the view to it) and the tables can be copied
 * (tab-separated) or downloaded as CSV. All values are design estimates.
 */
import * as T from 'three';
import {holderEnvelope, HOLDER, WATER, FAN} from './holder.js';
import {morph} from './morph.js';

const COLORS = ['#7dd3fc', '#fbbf24', '#a78bfa', '#34d399', '#f472b6', '#fb923c'];
export const fmtMM = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)).replace(/\.0+$/, '');
const fmt = fmtMM;

/**
 * Posts and cables stretch with the camera height. Their ready-made box covers the whole travel, so it is worked out from the
 * points as they are now, once per position.
 */
const stretched = new WeakMap();
function stretchedBox(o, out) {
  const key = o.morphTargetInfluences.map(v => v.toFixed(4)).join() + '|' + o.matrixWorld.elements.map(v => v.toFixed(5)).join();
  let known = stretched.get(o);
  if (known?.key !== key) {
    const box = new T.Box3(), p = new T.Vector3();
    for (let i = 0, n = o.geometry.attributes.position.count; i < n; i++) box.expandByPoint(o.getVertexPosition(i, p));
    stretched.set(o, known = {key, box: box.applyMatrix4(o.matrixWorld)});
  }
  return out.copy(known.box);
}
/** World bounding box (mm) of the visible meshes under an object. without: names of parts and groups that do not count. */
function boxOf(obj, without = null) {
  if (!obj) return null;
  obj.updateMatrixWorld(true);
  const box = new T.Box3(), tmp = new T.Box3();
  // Switched-off parts do not count. The object itself does, also while the line close-up takes the head out of sight.
  const shown = o => { for (let p = o; p && p !== obj.parent; p = p.parent) if (!p.visible || without?.test(p.name)) return false; return true; };
  obj.traverse(o => {
    if (!o.isMesh || !shown(o) || o.userData.noBox || /Airflow|Coolant_Flow|Fan_Blur/.test(o.name)) return;
    if (o.morphTargetInfluences?.length) stretchedBox(o, tmp);
    else {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
    }
    box.union(tmp);
  });
  if (box.isEmpty()) return null;
  return {min: box.min.clone().multiplyScalar(1000), max: box.max.clone().multiplyScalar(1000)};
}
const size = b => [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z];

/** Three dims (X, Y, Z) of a box, drawn on its outer edges. */
function boxDims(name, tag, b, color) {
  const [sx, sy, sz] = size(b);
  return [
    {name: name + ' · across the belt', tag: tag + ' X', value: sx, a: [b.min.x, b.min.y, b.min.z], b: [b.max.x, b.min.y, b.min.z], dir: [0, -1, 0], off: 10, color},
    {name: name + ' · along the belt', tag: tag + ' Y', value: sy, a: [b.max.x, b.min.y, b.min.z], b: [b.max.x, b.max.y, b.min.z], dir: [1, 0, 0], off: 10, color},
    {name: name + ' · height', tag: tag + ' Z', value: sz, a: [b.max.x, b.min.y, b.min.z], b: [b.max.x, b.min.y, b.max.z], dir: [1, -1, 0].map(v => v / Math.SQRT2), off: 12, color},
  ];
}

export function createDimsController({getSceneView, getMetrics, getDesign, getOpticsPreset, groupsForTab}) {
  const panels = {studio: document.getElementById('studio-dims'), optics: document.getElementById('lab-dims'), thermal: document.getElementById('th-dims')};
  // Nothing is drawn until a group is ticked: the views stay clean by default.
  const enabled = {studio: new Set(), optics: new Set(), thermal: new Set()};
  const open = {studio: new Set(), optics: new Set(), thermal: new Set()};
  let tab = 'studio', groups = [], timer = 0, lastKey = '', pushKey = '';

  function station(view, i) {
    const s = view.scene.getObjectByName(i ? 'Station2_NIR' : 'Station1_VIS');
    if (!s) return new T.Vector3();
    s.updateMatrixWorld(true);
    return new T.Vector3().setFromMatrixPosition(s.matrixWorld).multiplyScalar(1000);
  }
  function barToWorld(view, ch, p) {
    const {bar} = view.getLedHardware(ch);
    bar.updateMatrixWorld(true);
    return new T.Vector3(p[0] / 1000, p[1] / 1000, p[2] / 1000).applyMatrix4(bar.matrixWorld).multiplyScalar(1000).toArray();
  }

  /* ---------------- Instrument ---------------- */
  function studioGroups(view) {
    const d = view.getConfig(), m = getMetrics(), H = m.height_mm;
    const k = d.kinocam, o = d.objective, c = d.conveyor, A = o.pupil_to_mount_mm;
    const st = station(view, 0), y0 = st.y;
    const fl = c.flour_thickness_mm, top = H + A + k.height_mm;
    const camBox = {min: new T.Vector3(-k.depth_x_mm / 2, y0 - k.width_y_mm / 2, H + A), max: new T.Vector3(k.depth_x_mm / 2, y0 + k.width_y_mm / 2, top)};
    const g = [];
    const r = o.barrel_diameter_mm / 2;
    g.push({id: 'camera', name: 'KinoCam & objective', view: [1, -.35, .12], dims: [
      ...boxDims('KinoCam body', 'Body', camBox, COLORS[0]),
      {name: 'Objective length (mount → front)', tag: 'Objective', value: A, a: [r, y0 - r, H], b: [r, y0 - r, H + A], dir: [0, -1, 0], off: 14, color: COLORS[0]},
      {name: 'Objective Ø', tag: 'Ø', value: o.barrel_diameter_mm, a: [-r, y0, H + A * .4], b: [r, y0, H + A * .4], dir: [0, -1, 0], off: 30, color: COLORS[0]},
    ]});
    // Heights: each dimension starts on the feature it measures (dashed
    // extension lines from the objective front, camera top, belt, bench).
    const xf = k.depth_x_mm / 2 + 3, yb = y0 - k.width_y_mm / 2;
    const step = i => 16 + 24 * i;
    g.push({id: 'heights', name: 'Heights (Z)', view: [1, -.12, .08], dims: [
      {name: 'Objective front → mean flour (working distance)', tag: 'Objective → flour', value: H, a: [r * .7, yb, 0], b: [r * .7, yb, H], dir: [0, -1, 0], off: step(0), color: COLORS[1]},
      {name: 'Mean flour → camera top', tag: 'Flour → camera top', value: top, a: [xf, yb, 0], b: [xf, yb, top], dir: [0, -1, 0], off: step(1), color: COLORS[1]},
      {name: 'Belt surface → camera top', tag: 'Belt → camera top', value: top + fl, a: [xf, yb, -fl], b: [xf, yb, top], dir: [0, -1, 0], off: step(2), color: COLORS[1]},
      {name: 'Bench → belt surface', tag: 'Bench → belt', value: -fl - c.floor_z_mm, a: [xf, yb, c.floor_z_mm], b: [xf, yb, -fl], dir: [0, -1, 0], off: step(1), color: COLORS[1]},
      {name: 'Flour layer (mean, ±' + fmt(c.flour_pv_mm / 2) + ' mm relief)', tag: 'Flour', value: fl, a: [m.belt_width_mm / 2, yb - 10, -fl], b: [m.belt_width_mm / 2, yb - 10, 0], dir: [1, 0, 0], off: 8, color: COLORS[1]},
    ]});
    const sp = d.station_spacing_mm;
    g.push({id: 'line', name: 'Line, belt & stations', view: [.55, -.25, 1], dims: [
      {name: 'Imaging line width on flour', tag: 'Line', value: m.fov_x_mm, a: [-m.fov_x_mm / 2, y0, .5], b: [m.fov_x_mm / 2, y0, .5], dir: [0, 1, 0], off: 24, color: COLORS[2]},
      {name: 'Belt width', tag: 'Belt', value: m.belt_width_mm, a: [-m.belt_width_mm / 2, y0 - 40, -fl], b: [m.belt_width_mm / 2, y0 - 40, -fl], dir: [0, -1, 0], off: 8, color: COLORS[2]},
      {name: 'Station spacing VIS → NIR (optical axes)', tag: 'Spacing', value: sp, a: [0, y0, H + A + k.height_mm * .5], b: [0, y0 + sp, H + A + k.height_mm * .5], dir: [1, 0, 0], off: k.depth_x_mm / 2 + 22, color: COLORS[2]},
    ]});
    // Suggested enclosure around one optical head: camera + objective + LED head, +10 mm.
    {
      const bar = boxOf(view.getLedHardware('UV').bar);
      // The camera's mounting ears (15.5 mm each side in Y) are part of the head.
      const head = {min: camBox.min.clone(), max: camBox.max.clone()};
      head.min.y -= 15.5; head.max.y += 15.5;
      if (bar) { head.min.min(bar.min); head.max.max(bar.max); }
      head.min.x = Math.min(head.min.x, -r);
      head.min.addScalar(-10); head.max.addScalar(10);
      head.min.z = Math.max(0, head.min.z);       // no margin below the flour surface
      g.push({id: 'enclosure', name: 'Head enclosure (VIS, +10 mm)', dims: boxDims('Head enclosure (VIS, +10 mm)', 'Enclosure', head, '#86efac')});
    }
    // The suggested frame only when it is shown (Rig → Suggested mounting frame).
    const all = view.isFrameVisible?.() === false ? null : (view.frameParts?.() || []).map(o => boxOf(o)).filter(Boolean)
      .reduce((a, b) => a ? {min: a.min.min(b.min), max: a.max.max(b.max)} : b, null);
    if (all) {
      g.push({id: 'gantry', name: 'Mounting frame (example)', dims: boxDims('Mounting frame', 'Frame', all, COLORS[3])});
    }
    // the head itself, without the cables and the clamp on the rail (the enclosure above counts them)
    const headBox = ch => boxOf(view.getLedHardware(ch).bar, /^(FixedRailMount|Lead_end)$/), bar = headBox('UV');
    const headDims = (id, name, tag, b, y, color, look) => g.push({id, name, view: look, dims: [
      ...boxDims(tag, tag, b, color),
      {name: 'Lowest point → mean flour', tag: 'Gap to flour', value: b.min.z, a: [b.max.x + 4, y, 0], b: [b.max.x + 4, y, b.min.z], dir: [1, 0, 0], off: 6, color},
    ]});
    if (bar) headDims('led', 'UV head (installed)', 'UV head', bar, y0, COLORS[4]);
    const bar2 = headBox('NIR');
    if (bar2) headDims('led2', 'NIR head (installed)', 'NIR head', bar2, y0 + sp, '#fca5a5', [1, .42, .5]);   // from downstream: the UV head stands in front on the other side
    // the T-Lights of the heads that have them: a B01 bar has one box for both bars instead
    const lights = ['TLight_1', 'TLight_2'].map(n => view.scene.getObjectByName(n)).filter(o => o?.visible), pc = boxOf(view.scene.getObjectByName('PC_Indus_Chassis'));
    const tl = d.t_light, p = d.pc_indus;
    if (lights.length) {
      const at = lights[0].getWorldPosition(new T.Vector3()).multiplyScalar(1000);   // middle of the housing: the ear and the plugs stick out on one side
      const tb = {min: new T.Vector3(at.x - tl.depth_x_mm / 2, at.y - tl.width_y_mm / 2, c.floor_z_mm + 2), max: new T.Vector3(at.x + tl.depth_x_mm / 2, at.y + tl.width_y_mm / 2, c.floor_z_mm + 2 + tl.height_mm)};
      g.push({id: 'tlight', name: `T-Light driver (×2${lights.length > 1 ? ' per head' : lights[0].name === 'TLight_2' ? ', NIR head' : ', UV head'})`, view: [-.12, -1, 1.05], dims: boxDims('T-Light box', 'T-Light', tb, COLORS[5])});
    }
    if (pc) g.push({id: 'pc', name: 'Industrial PC & monitor', dims: [
      ...boxDims('Industrial PC (with fins, feet)', 'PC', pc, COLORS[5]),
      {name: 'Monitor (W × H)', value: p.monitor_width_mm, text2: fmt(p.monitor_height_mm), noDraw: true},
    ]});
    return g;
  }

  /* ---------------- Lighting Lab ---------------- */
  function labGroups(view) {
    const preset = getOpticsPreset?.(), tm = preset?.thermal_model, geo = preset?.geometry;
    if (!tm) return [];
    const ch = 'UV', st = station(view, 0);
    const W = (p) => barToWorld(view, ch, p);
    const lift = geo?.mount_lift_mm ?? 0;
    const F = [tm.F1[0], tm.F1[1] - lift];
    const length = tm.leds_per_row * tm.led_pitch_mm;
    const optics = view.getLedHardware(ch).bar?.getObjectByName('LED_Optics_UV');
    const ob = boxOf(optics);
    const g = [{id: 'led', name: 'Rows & aim (UV head)', view: [1, -.08, .1], dims: [
      {name: 'LED window height above the mean flour', tag: 'LED height', value: tm.F1[1], a: W([34, F[0], -lift]), b: W([34, F[0], F[1]]), dir: [1, 0, 0], off: 4, color: COLORS[0]},
      {name: 'Row offset from the line (Y)', tag: 'Row offset', value: tm.F1[0], a: W([34, 0, F[1]]), b: W([34, F[0], F[1]]), dir: [0, 0, 1], off: 8, color: COLORS[0]},
      {name: 'LED → line (aim distance)', tag: 'Aim', value: Math.hypot(tm.F1[0], tm.F1[1]), a: W([34, -F[0], F[1]]), b: W([34, 0, -lift]), dir: [1, 0, 0], off: 2, color: COLORS[0]},
      {name: 'Row tilt from vertical (deg)', value: geo?.tilt_deg ?? 35, noDraw: true, deg: true},
      {name: `LED row length (${tm.leds_per_row} × ${tm.led_pitch_mm.toFixed(2)} mm pitch)`, tag: 'Row', value: length, a: W([-length/2, -F[0], F[1] + 1]), b: W([length/2, -F[0], F[1] + 1]), dir: [0, -1, 0], off: 10, color: COLORS[0]},
    ]}];
    if (ob) g.push({id: 'optics', name: 'Reflectors / optics', view: [1, -.3, .25], dims: [
      ...boxDims('Optics envelope', 'Optics', ob, COLORS[2]),
      {name: 'Lowest optic point → mean flour', tag: 'Gap to flour', value: ob.min.z, a: [ob.max.x + 4, st.y, 0], b: [ob.max.x + 4, st.y, ob.min.z], dir: [1, 0, 0], off: 6, color: COLORS[2]},
    ]});
    return g;
  }

  /* ---------------- Thermal ---------------- */
  function thermalGroups(view) {
    const des = getDesign?.();
    if (!des?.tm) return [];
    const {form, tm, liftMm, cooling} = des;
    const W = p => barToWorld(view, 'UV', [p[0], p[1], p[2] - liftMm]);
    const env = holderEnvelope(form, tm), e = env.section.extent, fin = env.section.fin;
    const g = [{id: 'holder', name: form.short, view: [1, -.55, .45], dims: [
      {name: 'Holder length X (with end plates)', tag: 'Length', value: env.x[1] - env.x[0], a: W([env.x[0], env.y[0], env.z[1]]), b: W([env.x[1], env.y[0], env.z[1]]), dir: [0, 0, 1], off: 8, color: COLORS[0]},
      {name: 'Holder width Y', tag: 'Width', value: env.y[1] - env.y[0], a: W([env.x[1], env.y[0], env.z[1]]), b: W([env.x[1], env.y[1], env.z[1]]), dir: [0, 0, 1], off: 8, color: COLORS[0]},
      {name: 'Holder height Z (lowest part → top)', tag: 'Height', value: env.z[1] - env.z[0], a: W([env.x[1], env.y[1], env.z[0]]), b: W([env.x[1], env.y[1], env.z[1]]), dir: [1, 0, 0], off: 10, color: COLORS[0]},
      {name: 'Top of the holder above the mean flour', value: env.z[1], noDraw: true},
    ]}];
    if (form.kind === 'mono') {
      const s = [{name: 'Camera slot width', tag: 'Slot', value: 2 * e.ySlot, a: W([env.x[1], -e.ySlot, e.zTop + 2]), b: W([env.x[1], e.ySlot, e.zTop + 2]), dir: [1, 0, 0], off: 6, color: COLORS[1]},
        {name: 'Base top above the mean flour', tag: 'Base top', value: e.zTop, a: W([env.x[0], e.yOut, 0]), b: W([env.x[0], e.yOut, e.zTop]), dir: [-1, 0, 0], off: 8, color: COLORS[1]},
        {name: 'End plates (rear / front bridge)', value: HOLDER.END, noDraw: true}];
      if (fin) {
        s.push({name: (fin.type === 'pin' ? 'Pin' : 'Fin') + ' height', tag: 'Fins', value: fin.h, a: W([env.x[0], e.yOut, e.zTop]), b: W([env.x[0], e.yOut, e.zTip]), dir: [-1, 0, 0], off: 8, color: COLORS[1]});
        if (fin.type === 'xcut') s.push({name: 'Fin pitch (' + fin.n + ' × ' + fin.t + ' mm plates)', tag: 'Pitch', value: fin.pitch,
          a: W([-(form.L || HOLDER.L) / 2 + fin.pitch * .5, e.yOut, e.zTip]), b: W([-(form.L || HOLDER.L) / 2 + fin.pitch * 1.5, e.yOut, e.zTip]), dir: [0, 0, 1], off: 5, color: COLORS[1]});
      }
      g.push({id: 'features', name: 'Slot, base & fins', view: [1, -.15, .35], dims: s});
    }
    if (cooling === 'fan') g.push({id: 'fans', name: 'Fans', dims: [{name: 'Fan size (4 per head)', value: FAN.size_mm, noDraw: true}, {name: 'Fan depth', value: FAN.depth_mm, noDraw: true}]});
    if (cooling === 'water' && env.section.channel) {
      const c = env.section.channel;
      const ub = boxOf(view.scene.getObjectByName('Remote_Cooler'));
      const w = [{name: 'Coolant channel Ø', value: 2 * c.r, noDraw: true},
        {name: 'Channel centre above the mean flour', tag: 'Channel', value: c.z, a: W([env.x[0] - 12, c.y, 0]), b: W([env.x[0] - 12, c.y, c.z]), dir: [-1, 0, 0], off: 6, color: COLORS[3]}];
      if (ub) {
        w.push(...boxDims('Remote cooler', 'Cooler', {min: ub.min.clone().setY(WATER.unit_pos_mm[1] - WATER.unit_mm[1] / 2), max: ub.max.clone().setY(WATER.unit_pos_mm[1] + WATER.unit_mm[1] / 2)}, COLORS[3]));
        w.push({name: 'Line → remote cooler (X)', tag: 'Line → cooler', value: -WATER.unit_pos_mm[0], a: [0, WATER.unit_pos_mm[1], -40], b: [WATER.unit_pos_mm[0], WATER.unit_pos_mm[1], -40], dir: [0, 0, 1], off: 0, color: COLORS[3]});
      }
      g.push({id: 'water', name: 'Water loop', view: [.7, -.7, .55], dims: w});
    }
    return g;
  }

  function buildFor(t, view) {
    if(groupsForTab) return groupsForTab(t);
    try {
      return t === 'optics' ? labGroups(view) : t === 'thermal' ? thermalGroups(view) : t === 'studio' ? studioGroups(view) : [];
    } catch (err) { console.warn('KinoCam: dimensions', err); return []; }
  }
  function build() {
    const view = getSceneView?.();
    return view?.getConfig ? buildFor(tab, view) : [];
  }

  /** Unit of a value: mm unless it says something else, '' for a number of pieces. */
  const unit = d => d.deg ? 'deg' : d.unit ?? 'mm', valueText = d => d.deg ? fmt(d.value) + '°' : `${fmt(d.value)}${d.text2 ? ' × ' + d.text2 : ''} ${unit(d)}`.trim();
  function render() {
    const el = panels[tab];
    if (!el) return;
    const on = enabled[tab], op = open[tab];
    morph(el, `
      <div class="dims-actions">
        <button class="btn-outline btn-xs" type="button" data-dims-all="1">Show all</button>
        <button class="btn-outline btn-xs" type="button" data-dims-all="0">Hide all</button>
      </div>` + groups.map((gr, i) => `
      <details class="dims-group" data-dims-fold="${gr.id}" ${op.has(gr.id) ? 'open' : ''}>
        <summary><input type="checkbox" data-dims-group="${gr.id}" ${on.has(gr.id) ? 'checked' : ''} aria-label="Show ${gr.name} in 3D">
          <span>${gr.name}</span><span class="dims-count">${gr.dims.length}</span>
          <span class="dims-swatch" style="background:${gr.dims.find(d => d.color)?.color || COLORS[i % COLORS.length]}"></span></summary>
        <div class="dims-rows">${gr.dims.map(d => `<span>${d.name}</span><strong>${valueText(d)}</strong>`).join('')}</div>
      </details>`).join('') + `
      <div class="dims-actions">
        <button class="btn-outline btn-xs" type="button" data-dims-copy>Copy table</button>
        <button class="btn-outline btn-xs" type="button" data-dims-csv>CSV</button>
      </div>
      ${groupsForTab?'':'<p class="dims-note">in mm · measured from the flour below the VIS camera</p>'}`);
  }

  function push() {
    const view = getSceneView?.();
    if (!view?.setDimensions) return;
    const on = enabled[tab];
    const list = [];
    for (const gr of groups) if (on.has(gr.id)) for (const d of gr.dims) if (!d.noDraw && d.a)
      list.push({...d, group: gr.id, text: (d.tag ? d.tag + '  ' : '') + fmt(d.value) + ' mm'});
    const key = tab + JSON.stringify(list.map(d => [d.a, d.b, d.text].flat().map(v => typeof v === 'number' ? v.toFixed(2) : v)));
    if (key === pushKey) return;
    pushKey = key;
    view.setDimensions(list);
  }

  function refresh() {
    groups = build();
    const key = tab + JSON.stringify(groups.map(g => [g.id, g.dims.map(d => d.value.toFixed(2))]));
    if (key !== lastKey) { lastKey = key; render(); }
    push();
  }

  /** Fly the view to a group's dimension lines. */
  function focus(gr) {
    const view = getSceneView?.();
    if (!view?.frameBox) return;
    const pts = [];
    for (const d of gr.dims) if (d.a && !d.noDraw) {
      const off = d.off ?? 10, dir = d.dir || [0, 0, 1];
      for (const p of [d.a, d.b]) { pts.push(p); pts.push(p.map((v, i) => v + dir[i] * off)); }
    }
    if (!pts.length) return;
    const min = [0, 1, 2].map(i => Math.min(...pts.map(p => p[i]))), max = [0, 1, 2].map(i => Math.max(...pts.map(p => p[i])));
    view.frameBox(min, max, gr.view);
  }

  /** Every group of every tab (for the report), with the current values. */
  function allTables() {
    const view = getSceneView?.();
    if (!view?.getConfig) return [];
    const out = [];
    for (const [t, label] of [['studio', 'Instrument'], ['optics', 'Lighting Lab'], ['thermal', 'Thermal']])
      for (const gr of buildFor(t, view)) for (const d of gr.dims) out.push([label, gr.name, d.name, d.deg ? fmt(d.value) : fmt(d.value) + (d.text2 ? ' x ' + d.text2 : ''), unit(d)]);
    return out;
  }

  function table() {
    const rows = [['Group', 'Dimension', 'Value', 'Unit']];
    for (const gr of groups) for (const d of gr.dims) rows.push([gr.name, d.name, fmt(d.value) + (d.text2 ? ' x ' + d.text2 : ''), unit(d)]);
    return rows;
  }

  for (const [t, el] of Object.entries(panels)) {
    el?.addEventListener('change', e => {
      const id = e.target.dataset?.dimsGroup;
      if (!id) return;
      if (e.target.checked) {
        enabled[t].add(id);
        const gr = groups.find(g => g.id === id);
        if (gr) focus(gr);
      } else enabled[t].delete(id);
      push();
    });
    el?.addEventListener('toggle', e => {
      const id = e.target.dataset?.dimsFold;
      if (!id) return;
      if (e.target.open) open[t].add(id); else open[t].delete(id);
    }, true);
    el?.addEventListener('click', e => {
      // The checkbox in a summary must tick, not fold the group.
      if (e.target.matches('summary input')) { e.stopPropagation(); return; }
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.dimsAll) {
        enabled[t] = new Set(b.dataset.dimsAll === '1' ? groups.map(g => g.id) : []);
        lastKey = pushKey = ''; refresh();
      } else if ('dimsCopy' in b.dataset) {
        navigator.clipboard?.writeText(table().map(r => r.join('\t')).join('\n')).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy table'; }, 1200); });
      } else if ('dimsCsv' in b.dataset) {
        const csv = table().map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}));
        a.download = `kinocam_dimensions_${tab}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
    });
  }
  // Heights, line length and the holder follow the live state.
  function loop() { refresh(); timer = setTimeout(loop, 600); }

  return {
    onSceneReady() { refresh(); clearTimeout(timer); loop(); },
    onTab(name) { tab = name; lastKey = pushKey = ''; refresh(); },
    refresh() { lastKey = pushKey = ''; refresh(); },
    allTables,
  };
}
