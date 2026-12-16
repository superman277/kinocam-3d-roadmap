/**
 * Dimensions for the enclosure design, per tab (Instrument, Lighting Lab,
 * Thermal). Every value is either exact from the parametric build
 * (config/dimensions.json, the same numbers Blender uses) or measured from
 * the visible meshes in the scene, in mm, world frame: X across the belt,
 * Y downstream, Z up from the mean flour surface under the VIS station.
 * Each group can be drawn as dimension lines in the 3D view; the tables can
 * be copied (tab-separated) or downloaded as CSV.
 */
import * as T from 'three';
import {holderEnvelope, HOLDER, WATER, FAN} from './holder.js';

const COLORS = ['#7dd3fc', '#fbbf24', '#a78bfa', '#34d399', '#f472b6', '#fb923c'];
const fmt = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)).replace(/\.0+$/, '');

/** World bounding box (mm) of the visible meshes under an object. */
function boxOf(obj) {
  if (!obj) return null;
  obj.updateMatrixWorld(true);
  const box = new T.Box3(), tmp = new T.Box3();
  const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  obj.traverse(o => {
    if (!o.isMesh || !shown(o) || /Airflow|Coolant_Flow|Fan_Blur/.test(o.name)) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
    box.union(tmp);
  });
  if (box.isEmpty()) return null;
  return {min: box.min.clone().multiplyScalar(1000), max: box.max.clone().multiplyScalar(1000)};
}
const size = b => [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z];

/** Three dims (X, Y, Z) of a box, drawn on its outer edges. */
function boxDims(name, b, color, {skip = ''} = {}) {
  const [sx, sy, sz] = size(b), out = [];
  if (!skip.includes('x')) out.push({name: name + ' · X', value: sx, a: [b.min.x, b.min.y, b.min.z], b: [b.max.x, b.min.y, b.min.z], dir: [0, -1, 0], off: 10, color});
  if (!skip.includes('y')) out.push({name: name + ' · Y', value: sy, a: [b.max.x, b.min.y, b.min.z], b: [b.max.x, b.max.y, b.min.z], dir: [1, 0, 0], off: 10, color});
  if (!skip.includes('z')) out.push({name: name + ' · Z', value: sz, a: [b.max.x, b.min.y, b.min.z], b: [b.max.x, b.min.y, b.max.z], dir: [1, -1, 0].map(v => v / Math.SQRT2), off: 12, color});
  return out;
}

export function createDimsController({getSceneView, getMetrics, getDesign, getOpticsPreset}) {
  const panels = {studio: document.getElementById('studio-dims'), optics: document.getElementById('lab-dims'), thermal: document.getElementById('th-dims')};
  // Nothing is drawn until a group is ticked: the views stay clean by default.
  const enabled = {studio: new Set(), optics: new Set(), thermal: new Set()};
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
    const fl = c.flour_thickness_mm;
    const camBox = {min: new T.Vector3(-k.depth_x_mm / 2, y0 - k.width_y_mm / 2, H + A), max: new T.Vector3(k.depth_x_mm / 2, y0 + k.width_y_mm / 2, H + A + k.height_mm)};
    const g = [];
    g.push({id: 'camera', name: 'KinoCam & objective', dims: [
      ...boxDims('KinoCam body', camBox, COLORS[0]),
      {name: 'Objective length (mount → front)', value: A, a: [o.barrel_diameter_mm / 2, y0 - o.barrel_diameter_mm / 2, H], b: [o.barrel_diameter_mm / 2, y0 - o.barrel_diameter_mm / 2, H + A], dir: [0, -1, 0], off: 14, color: COLORS[0]},
      {name: 'Objective Ø', value: o.barrel_diameter_mm, a: [-o.barrel_diameter_mm / 2, y0, H + A * .4], b: [o.barrel_diameter_mm / 2, y0, H + A * .4], dir: [0, -1, 0], off: 26, color: COLORS[0]},
    ]});
    // Heights stand side by side upstream of the VIS head (readable from the front and in 3/4 views).
    const xh = -k.depth_x_mm / 2 - 12;
    const yk = i => y0 - k.width_y_mm / 2 - 26 - 22 * i;
    g.push({id: 'heights', name: 'Heights (Z)', dims: [
      {name: 'Objective front → mean flour (working distance)', value: H, a: [xh, yk(0), 0], b: [xh, yk(0), H], dir: [0, -1, 0], off: 0, color: COLORS[1]},
      {name: 'Mean flour → camera top', value: H + A + k.height_mm, a: [xh, yk(1), 0], b: [xh, yk(1), H + A + k.height_mm], dir: [0, -1, 0], off: 0, color: COLORS[1]},
      {name: 'Belt surface → camera top', value: H + A + k.height_mm + fl, a: [xh, yk(2), -fl], b: [xh, yk(2), H + A + k.height_mm], dir: [0, -1, 0], off: 0, color: COLORS[1]},
      {name: 'Bench → belt surface', value: -fl - c.floor_z_mm, a: [xh, yk(3), c.floor_z_mm], b: [xh, yk(3), -fl], dir: [0, -1, 0], off: 0, color: COLORS[1]},
      {name: 'Flour layer (mean, ±' + fmt(c.flour_pv_mm / 2) + ' mm relief)', value: fl, a: [m.belt_width_mm / 2 + 4, y0 - 40, -fl], b: [m.belt_width_mm / 2 + 4, y0 - 40, 0], dir: [1, 0, 0], off: 8, color: COLORS[1]},
    ]});
    const sp = d.station_spacing_mm;
    g.push({id: 'line', name: 'Line, belt & stations', dims: [
      {name: 'Imaging line length (slit on the flour)', value: m.fov_x_mm, a: [-m.fov_x_mm / 2, y0 + 30, .5], b: [m.fov_x_mm / 2, y0 + 30, .5], dir: [0, 1, 0], off: 0, color: COLORS[2]},
      {name: 'Belt width', value: m.belt_width_mm, a: [-m.belt_width_mm / 2, y0 - 60, -fl], b: [m.belt_width_mm / 2, y0 - 60, -fl], dir: [0, -1, 0], off: 6, color: COLORS[2]},
      {name: 'Station spacing VIS → NIR (optical axes)', value: sp, a: [k.depth_x_mm / 2 + 20, y0, H + A + k.height_mm * .5], b: [k.depth_x_mm / 2 + 20, y0 + sp, H + A + k.height_mm * .5], dir: [1, 0, 0], off: 0, color: COLORS[2]},
    ]});
    const gantry = boxOf(view.scene.getObjectByName('Gantry_Base'));
    const carriage = boxOf(view.scene.getObjectByName('Gantry_Z_Carriage'));
    if (gantry && carriage) {
      const all = {min: gantry.min.clone().min(carriage.min), max: gantry.max.clone().max(carriage.max)};
      // Suggested enclosure around one optical head: camera + objective + LED head, +10 mm.
      const bars = ['UV', 'NIR'].map(ch => boxOf(view.getLedHardware(ch).bar)).filter(Boolean);
      const head = {min: camBox.min.clone(), max: camBox.max.clone()};
      if (bars[0]) { head.min.min(bars[0].min); head.max.max(bars[0].max); }
      head.min.x = Math.min(head.min.x, -o.barrel_diameter_mm / 2);
      head.min.addScalar(-10); head.max.addScalar(10);
      g.push({id: 'gantry', name: 'Gantry & head enclosure', dims: [
        ...boxDims('Gantry overall', all, COLORS[3]),
        ...boxDims('Head enclosure (VIS, +10 mm)', head, '#86efac'),
      ]});
    }
    const bar = boxOf(view.getLedHardware('UV').bar);
    if (bar) g.push({id: 'led', name: 'LED head (installed)', dims: [
      ...boxDims('LED head', bar, COLORS[4]),
      {name: 'Lowest LED-head point → mean flour', value: bar.min.z, a: [bar.max.x + 8, y0, 0], b: [bar.max.x + 8, y0, bar.min.z], dir: [1, 0, 0], off: 0, color: COLORS[4]},
    ]});
    const t1 = boxOf(view.scene.getObjectByName('TLight_1')), pc = boxOf(view.scene.getObjectByName('PC_Indus_Chassis'));
    const tl = d.t_light, p = d.pc_indus;
    const dims = [];
    if (t1) {
      const tb = {min: new T.Vector3((t1.min.x + t1.max.x) / 2 - tl.depth_x_mm / 2, (t1.min.y + t1.max.y) / 2 - tl.width_y_mm / 2, c.floor_z_mm + 2),
        max: new T.Vector3((t1.min.x + t1.max.x) / 2 + tl.depth_x_mm / 2, (t1.min.y + t1.max.y) / 2 + tl.width_y_mm / 2, c.floor_z_mm + 2 + tl.height_mm)};
      dims.push(...boxDims('T-Light box', tb, COLORS[5]));
    }
    if (pc) dims.push(...boxDims('Industrial PC (with fins, feet)', pc, COLORS[5]));
    dims.push({name: 'Monitor (W × H)', value: p.monitor_width_mm, text2: fmt(p.monitor_height_mm), noDraw: true});
    g.push({id: 'drivers', name: 'T-Lights & industrial PC', dims});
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
    const optics = view.getLedHardware(ch).bar?.getObjectByName('LED_Optics_UV');
    const ob = boxOf(optics);
    const g = [{id: 'led', name: 'Rows & aim (UV head)', dims: [
      {name: 'LED window height above the mean flour', value: tm.F1[1], a: W([30, F[0], -lift]), b: W([30, F[0], F[1]]), dir: [1, 0, 0], off: 6, color: COLORS[0]},
      {name: 'Row offset from the line (Y)', value: tm.F1[0], a: W([30, 0, F[1]]), b: W([30, F[0], F[1]]), dir: [0, 0, 1], off: 8, color: COLORS[0]},
      {name: 'LED → line (aim distance)', value: Math.hypot(tm.F1[0], tm.F1[1]), a: W([0, F[0], F[1]]), b: W([0, 0, -lift]), dir: [1, 0, 0], off: 0, color: COLORS[0]},
      {name: 'Row tilt from vertical (deg)', value: geo?.tilt_deg ?? 35, noDraw: true},
      {name: 'LED row length (13 × 4 mm pitch)', value: 52, a: W([-26, -F[0], F[1] + 1]), b: W([26, -F[0], F[1] + 1]), dir: [0, -1, 0], off: 10, color: COLORS[0]},
    ]}];
    if (ob) g.push({id: 'optics', name: 'Reflectors / optics', dims: [
      ...boxDims('Optics envelope', ob, COLORS[2]),
      {name: 'Lowest optic point → mean flour', value: ob.min.z, a: [ob.max.x + 6, st.y, 0], b: [ob.max.x + 6, st.y, ob.min.z], dir: [1, 0, 0], off: 0, color: COLORS[2]},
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
    const g = [{id: 'holder', name: form.short, dims: [
      {name: 'Holder length X (with end plates)', value: env.x[1] - env.x[0], a: W([env.x[0], env.y[0], env.z[1]]), b: W([env.x[1], env.y[0], env.z[1]]), dir: [0, 0, 1], off: 8, color: COLORS[0]},
      {name: 'Holder width Y', value: env.y[1] - env.y[0], a: W([env.x[1], env.y[0], env.z[1]]), b: W([env.x[1], env.y[1], env.z[1]]), dir: [0, 0, 1], off: 8, color: COLORS[0]},
      {name: 'Holder height Z (lowest part → top)', value: env.z[1] - env.z[0], a: W([env.x[1], env.y[1], env.z[0]]), b: W([env.x[1], env.y[1], env.z[1]]), dir: [1, 0, 0], off: 10, color: COLORS[0]},
      {name: 'Top of the holder above the mean flour', value: env.z[1], noDraw: true},
    ]}];
    if (form.kind === 'mono') {
      const s = [{name: 'Camera slot width', value: 2 * e.ySlot, a: W([env.x[1], -e.ySlot, e.zTop + 2]), b: W([env.x[1], e.ySlot, e.zTop + 2]), dir: [1, 0, 0], off: 6, color: COLORS[1]},
        {name: 'Base top above the mean flour', value: e.zTop, a: W([env.x[0], e.yOut, 0]), b: W([env.x[0], e.yOut, e.zTop]), dir: [-1, 0, 0], off: 8, color: COLORS[1]},
        {name: 'End plates (rear / front bridge)', value: HOLDER.END, noDraw: true}];
      if (fin) {
        s.push({name: (fin.type === 'pin' ? 'Pin' : 'Fin') + ' height', value: fin.h, a: W([env.x[0], e.yOut, e.zTop]), b: W([env.x[0], e.yOut, e.zTip]), dir: [-1, 0, 0], off: 8, color: COLORS[1]});
        if (fin.type === 'xcut') s.push({name: 'Fin pitch (' + fin.n + ' × ' + fin.t + ' mm plates)', value: fin.pitch,
          a: W([-HOLDER.L / 2 + fin.pitch * .5, e.yOut, e.zTip]), b: W([-HOLDER.L / 2 + fin.pitch * 1.5, e.yOut, e.zTip]), dir: [0, 0, 1], off: 5, color: COLORS[1]});
      }
      g.push({id: 'features', name: 'Slot, base & fins', dims: s});
    }
    if (cooling === 'fan') g.push({id: 'fans', name: 'Fans', dims: [{name: 'Fan size (4 per head)', value: FAN.size_mm, noDraw: true}, {name: 'Fan depth', value: FAN.depth_mm, noDraw: true}, {name: 'Tilt outward (deg)', value: FAN.tilt_deg, noDraw: true}]});
    if (cooling === 'water' && env.section.channel) {
      const c = env.section.channel;
      const unit = view.scene.getObjectByName('Remote_Cooler');
      const ub = boxOf(unit);
      const w = [{name: 'Coolant channel Ø', value: 2 * c.r, noDraw: true},
        {name: 'Channel centre above the mean flour', value: c.z, a: W([env.x[0] - 12, c.y, 0]), b: W([env.x[0] - 12, c.y, c.z]), dir: [-1, 0, 0], off: 6, color: COLORS[3]}];
      if (ub) {
        w.push(...boxDims('Remote cooler', {min: ub.min.clone().setY(WATER.unit_pos_mm[1] - WATER.unit_mm[1] / 2), max: ub.max.clone().setY(WATER.unit_pos_mm[1] + WATER.unit_mm[1] / 2)}, COLORS[3]));
        w.push({name: 'Line → remote cooler (X)', value: -WATER.unit_pos_mm[0], a: [0, WATER.unit_pos_mm[1], -40], b: [WATER.unit_pos_mm[0], WATER.unit_pos_mm[1], -40], dir: [0, 0, 1], off: 0, color: COLORS[3]});
      }
      g.push({id: 'water', name: 'Water loop', dims: w});
    }
    return g;
  }

  function build() {
    const view = getSceneView?.();
    if (!view?.getConfig) return [];
    try {
      return tab === 'optics' ? labGroups(view) : tab === 'thermal' ? thermalGroups(view) : tab === 'studio' ? studioGroups(view) : [];
    } catch (err) { console.warn('KinoCam: dimensions', err); return []; }
  }

  function render() {
    const el = panels[tab];
    if (!el) return;
    const on = enabled[tab];
    el.innerHTML = groups.map((gr, i) => `
      <div class="dims-group">
        <label><input type="checkbox" data-dims-group="${gr.id}" ${on.has(gr.id) ? 'checked' : ''}> ${gr.name}
          <span class="dims-swatch" style="background:${gr.dims.find(d => d.color)?.color || COLORS[i % COLORS.length]}"></span></label>
        <div class="dims-rows">${gr.dims.map(d => `<span>${d.name}</span><strong>${fmt(d.value)}${d.text2 ? ' × ' + d.text2 : ''} mm</strong>`).join('').replace(/\(deg\)<\/span><strong>([\d.]+) mm/g, '(deg)</span><strong>$1°')}</div>
      </div>`).join('') + `
      <div class="dims-actions">
        <button class="btn-outline btn-xs" type="button" data-dims-all="1">Show all</button>
        <button class="btn-outline btn-xs" type="button" data-dims-all="0">Hide all</button>
        <button class="btn-outline btn-xs" type="button" data-dims-copy>Copy table</button>
        <button class="btn-outline btn-xs" type="button" data-dims-csv>CSV</button>
      </div>
      <p class="dims-note">Values in mm, world frame: X across the belt, Y downstream, Z up from the mean flour under the VIS station. Exact from the parametric build or measured on the visible 3D parts.</p>`;
  }

  function push() {
    const view = getSceneView?.();
    if (!view?.setDimensions) return;
    const on = enabled[tab];
    const list = [];
    for (const gr of groups) if (on.has(gr.id)) for (const d of gr.dims) if (!d.noDraw && d.a) list.push({...d, text: fmt(d.value) + ' mm'});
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

  function table() {
    const rows = [['Group', 'Dimension', 'mm']];
    for (const gr of groups) for (const d of gr.dims) rows.push([gr.name, d.name, fmt(d.value) + (d.text2 ? ' x ' + d.text2 : '')]);
    return rows;
  }

  for (const [t, el] of Object.entries(panels)) {
    el?.addEventListener('change', e => {
      const id = e.target.dataset?.dimsGroup;
      if (!id) return;
      if (e.target.checked) enabled[t].add(id); else enabled[t].delete(id);
      push();
    });
    el?.addEventListener('click', e => {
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
  };
}
