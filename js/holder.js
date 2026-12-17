/**
 * KinoCam illuminator: LED holder + heatsink designs (pure geometry, mm).
 *
 * One source of truth for the 2D thermal solver (thermal.js) and the 3D
 * models (heatsink3d.js). Coordinates are the LED bar frame: X along the
 * imaged line, Y across it (+Y = row A, -Y = row B, mirror symmetric), Z up
 * from the mean flour plane. Each LED row is described by preset.thermal_model:
 *   F1 = LED face centre (Y, Z), a = optical axis (towards the line),
 *   t = across-board direction, P(u, w) = F1 + u t + w a.
 * The MCPCB occupies u in [-2.25, 4.75], w in [-2.83, -1.23]; the LED face is
 * at w = -1.23, the board back (thermal pad, then holder) at w = -2.83.
 *
 * kind 'row'  : the drawn comb. One small heatsink bolted behind each board.
 * kind 'mono' : integrated holder. Two machined 6061 half-blocks whose
 *   inclined faces carry the boards, joined by a rear end plate (which takes
 *   the hanger arm) and a front bridge, with an 8 mm camera slot between the
 *   halves along the whole line. A 2.5 mm slot wall rises to the fin tips so
 *   the warm plume never crosses the camera's line of sight. Fins, pins, or a
 *   drilled coolant channel sit on or in the half-blocks.
 */
export const BOARD = Object.freeze({u: [-2.25, 4.75], w: [-2.83, -1.23], led: [-1.75, 1.75]});
export const HOLDER = Object.freeze({
  L: 60,            // half-block length along the line (X); the MCPCB is 58.2 mm
  END: 4,           // rear end plate and front bridge thickness (X)
  SLOT: 8,          // camera slot between the halves (Y)
  WALL: 2.5,        // slot wall (plume shield) thickness
  FACE_U: 6.0,      // contact face runs 1.25 mm past the outer board edge
  material: '6061-T6 aluminium, black anodised (bead blasted)',
  tim: '0.3 mm silicone thermal pad, 3 W/m·K, 0.1 K·cm²/W',
});

/**
 * 30 mm fans in extraction. On cross-cut and pin holders they sit flush on
 * the outer face of the fin field (two per side cover the 60 x 30 mm face):
 * air is drawn down into the open fin channels, crosses them and leaves
 * through the fans and a 35° louvre, up and outward, away from the flour and
 * the camera slot. The pure extrusion (channels along the line) keeps a hood
 * on top with the fans tilted 25° outward.
 */
export const FAN = Object.freeze({
  size_mm: 30, depth_mm: 10, per_row: 2, gap_mm: 4, tilt_deg: 25,
  q_max_m3s: 1.9e-3,   // free-air flow of one fan (~4 CFM)
  p_max_pa: 22,        // static pressure of one fan
  power_w: 0.45, rpm: 7500, blades: 7,
  label: '2 × 30 mm fans per side, flush on the outer fin face, extraction, 35° louvre',
});

/** Remote liquid cooler, far from the belt (on the bench behind the gantry). */
export const WATER = Object.freeze({
  flow_lpm: 0.5,            // per head
  channel_d_mm: 4,          // drilled along each half-block
  radiator_RK_W: 0.11,      // 120 mm radiator + 120 mm fan at ~1200 rpm, water-to-air
  loop_C_JK: 820,           // coolant (0.15 L) + radiator + pump thermal mass
  pump_w: 2.4, fan_w: 1.1,
  hose: '6/4 mm PU tubing, push-in fittings',
  unit_mm: [60, 150, 155],  // remote cooler envelope X, Y, Z
  unit_pos_mm: [-285, 80],  // X, Y of its centre on the bench (station spacing / 2)
  label: 'Drilled Ø4 mm channel behind each board, 0.5 L/min per head, remote 120 mm radiator',
});

export const FORMS = Object.freeze([
  {
    id: 'mono_xcut', short: 'Integrated cross-cut', label: 'Integrated holder · cross-cut plate fins', kind: 'mono',
    zTop: 34, yOut: 30, fin: {type: 'xcut', t: 1.2, n: 11, h: 30}, cooling: ['passive', 'fan'],
    process: 'Extruded 6063 profile, gang-saw cross-cut fins, CNC faces and slot, black anodised',
    note: 'Boards bolt straight onto the half-blocks: one thermal interface, vertical channels for natural convection.',
  },
  {
    id: 'mono_large', short: 'Integrated large', label: 'Integrated holder · large cross-cut (zero airflow)', kind: 'mono',
    zTop: 36, yOut: 36, fin: {type: 'xcut', t: 1.6, n: 11, h: 40}, cooling: ['passive', 'fan'],
    process: 'Extruded 6063 profile, cross-cut, CNC, black anodised',
    note: 'The largest passive holder (no air moved near the flour). Check the junction at the full 72 W nominal (2 T-Lights × 2 × 18 W per head): fans or water may be needed.',
  },
  {
    // Sized with the 2D solver for the full nominal drive (72 W per head,
    // 2 bars x 1 T-Light x 2 x 18 W) with zero forced air: steady Tj about
    // 81 °C Nichia, 77 °C CUN66A1G, 85 °C CUN6GF1A at 25 °C ambient.
    // Fin gap 6.9 mm (natural-convection optimum for 100 mm tall plates);
    // 80 mm long (11 mm past each end of the 58.2 mm board).
    id: 'mono_xl', short: 'Integrated XL passive', label: 'Integrated holder · XL passive cross-cut (72 W, zero airflow)', kind: 'mono',
    zTop: 36, yOut: 65, L: 80, fin: {type: 'xcut', t: 2, n: 9, h: 100}, cooling: ['passive'],
    process: 'Extruded or bonded 6063 fin stack on a CNC 6061 base, cross-cut, black anodised',
    note: 'Sized for the full 72 W per head with no fan: junction below 90 °C at 25 °C ambient for all three UV LEDs (about 1.1 kg per head, 88 × 130 mm, fins to 136 mm above the flour). Only 30 mm stays between the two heads at the 160 mm pitch, and the warm plume rises towards the camera above the fin tips.',
  },
  {
    id: 'mono_pins', short: 'Integrated pins', label: 'Integrated holder · round pin fins', kind: 'mono',
    zTop: 34, yOut: 30, fin: {type: 'pin', d: 3, pitchY: 5.6, pitchX: 6, h: 28}, cooling: ['passive', 'fan'],
    process: 'Cold-forged 1050 pins on a CNC 6061 base, or 5-axis machined',
    note: 'Air reaches the pins from every side: the best fit for extraction fans.',
  },
  {
    id: 'mono_long', short: 'Integrated extrusion', label: 'Integrated holder · fins along the line (pure extrusion)', kind: 'mono',
    zTop: 34, yOut: 30, fin: {type: 'long', t: 1.6, n: 5, h: 30}, cooling: ['passive', 'fan'],
    process: 'One extruded 6063 profile cut to length: cheapest, no fin machining',
    note: 'Channels run along the line: air enters only at the two ends.',
  },
  {
    id: 'mono_skived', short: 'Integrated skived', label: 'Integrated holder · skived dense fins (fan-ready)', kind: 'mono',
    zTop: 33, yOut: 28, fin: {type: 'xcut', t: 0.5, n: 30, h: 24}, cooling: ['passive', 'fan'],
    process: 'Skived copper-free 6063 fins on a CNC base',
    note: '0.5 mm fins at 2 mm pitch: chokes natural convection, very strong with fans.',
  },
  {
    id: 'water', short: 'Water-cooled holder', label: 'Water-cooled holder · drilled cold plate + remote cooler', kind: 'mono',
    zTop: 30, yOut: 25, fin: null, channel: {d: 4, u: 1.25, w: -5.85}, cooling: ['water'],
    process: 'CNC 6061 half-blocks, gun-drilled Ø4 channel, front U-bend, rear push-in fittings',
    note: 'Compact and silent at the belt: the only fan is on the remote radiator, 0.3 m away.',
  },
  {
    id: 'comb', short: 'Drawn comb (per row)', label: 'Drawn comb per row (as modelled, not integrated)', kind: 'row', glb: true,
    base: {t: 5}, fin: {type: 'xcut', t: 1.15, n: 15, h: 30}, L: 64, cooling: ['passive', 'fan'],
    process: 'Two separate extruded combs screwed behind the boards; carrier frame holds the optics',
    note: 'The original drawing: two parts and two interfaces per head, fins tilted 35°.',
  },
]);

export function formById(id) {
  return FORMS.find(f => f.id === id) || FORMS[0];
}

/** P(u, w) of a row in (Y, Z) mm. */
export function rowPoint(tm, u, w) {
  return [tm.F1[0] + u * tm.t[0] + w * tm.a[0], tm.F1[1] + u * tm.t[1] + w * tm.a[1]];
}
/** (u, w) of a point (Y, Z) of row A. */
export function rowCoords(tm, y, z) {
  const dy = y - tm.F1[0], dz = z - tm.F1[1];
  return [dy * tm.t[0] + dz * tm.t[1], dy * tm.a[0] + dz * tm.a[1]];
}
const rowRect = (tm, u0, u1, w0, w1) => [rowPoint(tm, u0, w0), rowPoint(tm, u1, w0), rowPoint(tm, u1, w1), rowPoint(tm, u0, w1)];

/** Z of the board-back plane (w = -2.83) at a given Y. */
function contactZ(tm, y) {
  const [y0, z0] = rowPoint(tm, 0, BOARD.w[0]);
  return z0 + (y - y0) * tm.t[1] / tm.t[0];
}

/** Derived fin numbers of a form (mm). */
export function finGeometry(form) {
  const f = form.fin;
  if (!f) return null;
  const L = form.L || HOLDER.L;
  if (f.type === 'xcut') {
    const pitch = L / f.n;
    return {...f, pitch, gap: pitch - f.t, phi: f.t / pitch};
  }
  if (f.type === 'pin') {
    return {...f, gap: Math.min(f.pitchY, f.pitchX) - f.d, phi: Math.PI * f.d * f.d / 4 / (f.pitchY * f.pitchX)};
  }
  return {...f};   // 'long': resolved plate by plate
}

/**
 * Cross-section of one half (row A, Y >= 0), mm. Regions in priority order:
 *   pcb   : MCPCB (rotated rectangle)
 *   body  : solid aluminium polygon(s)
 *   fin   : homogenised fin field {phi, pitch} (cross-cut plates)
 *   pin   : homogenised pin columns {phi along X}
 * channel: coolant channel circle {y, z, r} or null.
 */
export function holderSection(form, tm) {
  const regions = [];
  const B = BOARD;
  regions.push({kind: 'pcb', pts: rowRect(tm, B.u[0], B.u[1], B.w[0], B.w[1])});
  const fg = finGeometry(form);
  let channel = null, extent = {};
  if (form.kind === 'row') {
    const t = form.base.t, h = form.fin.h;
    const wb = B.w[0] - t, wt = wb - h;
    regions.push({kind: 'body', pts: rowRect(tm, B.u[0], B.u[1], B.w[0], wb)});
    regions.push({kind: 'fin', pts: rowRect(tm, B.u[0] + .15, B.u[1] - .15, wb, wt), fin: fg,
      channelH: h, tilt: true});
    extent = {wBase: wb, wTip: wt};
  } else {
    // The slot wall stands where the board-back plane is still 3 mm below the
    // top face (never closer to the line than half the 8 mm camera slot).
    const zt = form.zTop, yo = form.yOut;
    const [yp, zp] = rowPoint(tm, 0, B.w[0]);
    const ys = Math.max(HOLDER.SLOT / 2, yp + (zt - 3 - zp) * tm.t[0] / tm.t[1]);
    const [yf, zf] = rowPoint(tm, HOLDER.FACE_U, B.w[0]);
    // Half-block: contact face on the board-back plane from the slot wall to
    // just past the outer board edge, horizontal underside out to yOut.
    regions.push({kind: 'body', pts: [[ys, contactZ(tm, ys)], [yf, zf], [yo, zf], [yo, zt], [ys, zt]]});
    if (fg) {
      const h = fg.h, y0 = ys + HOLDER.WALL;
      regions.push({kind: 'body', pts: [[ys, zt], [y0, zt], [y0, zt + h], [ys, zt + h]]});  // slot wall
      if (fg.type === 'xcut') {
        regions.push({kind: 'fin', pts: [[y0, zt], [yo, zt], [yo, zt + h], [y0, zt + h]], fin: fg, channelH: h});
      } else if (fg.type === 'long') {
        const span = yo - y0, n = fg.n, gap = (span - n * fg.t) / n;
        fg.gap = gap; fg.pitch = gap + fg.t;
        for (let k = 0; k < n; k++) {
          const a = y0 + gap + k * fg.pitch;   // the first gap opens next to the wall
          regions.push({kind: 'body', pts: [[a, zt], [a + fg.t, zt], [a + fg.t, zt + h], [a, zt + h]], plate: true});
        }
      } else {
        const n = Math.max(1, Math.floor((yo - y0) / fg.pitchY));
        const pad = ((yo - y0) - n * fg.pitchY) / 2;
        fg.columns = [];
        for (let k = 0; k < n; k++) {
          const c = y0 + pad + fg.pitchY * (k + .5);
          fg.columns.push(c);
          regions.push({kind: 'pin', pts: [[c - fg.d / 2, zt], [c + fg.d / 2, zt], [c + fg.d / 2, zt + h], [c - fg.d / 2, zt + h]],
            fin: fg, phiX: Math.PI * fg.d / 4 / fg.pitchX});
        }
      }
    }
    if (form.channel) {
      const [cy, cz] = rowPoint(tm, form.channel.u, form.channel.w);
      channel = {y: cy, z: cz, r: form.channel.d / 2};
    }
    extent = {ySlot: ys, yOut: yo, zTop: zt, zTip: zt + (fg ? fg.h : 0), zFace: zf, yFace: yf, zSlot: contactZ(tm, ys)};
  }
  let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const r of regions) for (const [y, z] of r.pts) {
    y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  return {form, tm, regions, channel, fin: fg, extent, bounds: {y0, y1, z0, z1}};
}

/** Envelope of a whole head (both halves), mm, for dimensions and framing. */
export function holderEnvelope(form, tm) {
  const s = holderSection(form, tm), L = form.L || HOLDER.L;
  const xr = form.kind === 'mono' ? [-L / 2 - HOLDER.END, L / 2 + HOLDER.END] : [-L / 2, L / 2];
  return {x: xr, y: [-s.bounds.y1, s.bounds.y1], z: [s.bounds.z0, s.bounds.z1], section: s};
}

export function pointInPolygon(y, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, zi] = pts[i], [yj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && y < (yj - yi) * (z - zi) / (zj - zi) + yi) inside = !inside;
  }
  return inside;
}
